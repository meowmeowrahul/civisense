"""Continuous per-camera detection and zone density analytics."""

import asyncio
import time
from collections import deque
from datetime import UTC, datetime
from typing import Awaitable, Callable

from .camera import CameraWorker
from .detector import CentroidTracker, PersonDetector
from .schemas import CameraAnalytics, PersonDetection
from .vision import ZoneGeometryStore


class CameraAnalyticsWorker:
    def __init__(self, camera_id: str, zone_id: str | None, camera: CameraWorker,
                 geometry: ZoneGeometryStore, detector: Callable[[], PersonDetector | None],
                 alert_callback: Callable[[int, str, int], Awaitable[dict]]):
        self.camera_id = camera_id
        self.zone_id = zone_id
        self.camera = camera
        self.geometry = geometry
        self.detector_source = detector
        self.alert_callback = alert_callback
        self.tracker = CentroidTracker()
        self.history: deque[tuple[float, int]] = deque(maxlen=300)
        self.updated_at: datetime | None = None
        self.detections: list[PersonDetection] = []
        self.inference_fps = 0.0
        self.error: str | None = None
        self.alert_level = 0
        self.pending_level = 0
        self.pending_ticks = 0
        self.task: asyncio.Task | None = None

    async def start(self) -> None:
        self.task = asyncio.create_task(self._run(), name=f"analytics-{self.camera_id}")

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass

    async def _run(self) -> None:
        while True:
            started = time.monotonic()
            frame = self.camera.latest_frame()
            detector = self.detector_source()
            if frame is not None and detector is not None:
                try:
                    detections = await asyncio.to_thread(
                        detector.detect, frame.copy(), self.zone_id, self.geometry, self.tracker,
                    )
                    now = time.monotonic()
                    self.detections = detections
                    self.history.append((now, len(detections)))
                    await self._confirm_alert_level(len(detections))
                    self.updated_at = datetime.now(UTC)
                    self.error = None
                    self.inference_fps = 1 / max(0.001, now - started)
                except Exception as error:
                    self.error = str(error)
            await asyncio.sleep(max(0.03, 0.2 - (time.monotonic() - started)))

    async def _confirm_alert_level(self, count: int) -> None:
        geometry = self.geometry.zones.get(self.zone_id or "")
        raw_level = 0
        if geometry and geometry.area_sqm and geometry.calibration:
            density = count / geometry.area_sqm
            low, warning, critical = geometry.calibration.thresholds
            raw_level = 3 if density > critical else 2 if density >= warning else 1 if density >= low else 0

        if raw_level == self.alert_level:
            self.pending_level = raw_level
            self.pending_ticks = 0
            return
        if raw_level != self.pending_level:
            self.pending_level = raw_level
            self.pending_ticks = 1
        else:
            self.pending_ticks += 1
        required = 3 if raw_level > self.alert_level else 5
        if self.pending_ticks >= required:
            self.alert_level = raw_level
            self.pending_ticks = 0
            asyncio.create_task(self.alert_callback(raw_level, self.zone_id or "unknown", count))

    def snapshot(self) -> CameraAnalytics:
        detections = self.detections
        count = len(detections)
        geometry = self.geometry.zones.get(self.zone_id or "")
        area = geometry.area_sqm if geometry else None
        density = count / area if area else None
        level = self.alert_level

        inflow = None
        ttt = None
        if len(self.history) >= 2:
            now, current_count = self.history[-1]
            reference = next(((stamp, people) for stamp, people in self.history
                              if now - stamp >= 10), self.history[0])
            elapsed = now - reference[0]
            if elapsed > 0:
                rate = (current_count - reference[1]) / elapsed
                inflow = rate * 60
                if rate > 0 and area and geometry and geometry.calibration:
                    target_count = geometry.calibration.thresholds[1] * area
                    seconds = (target_count - current_count) / rate
                    if 0 < seconds <= 300:
                        ttt = round(seconds)

        return CameraAnalytics(
            camera_id=self.camera_id, zone_id=self.zone_id,
            model_loaded=self.detector_source() is not None,
            detection_count=count, density_per_sqm=round(density, 2) if density is not None else None,
            alert_level=level, net_inflow_per_min=round(inflow, 1) if inflow is not None else None,
            ttt_seconds=ttt, inference_fps=round(self.inference_fps, 2),
            updated_at=self.updated_at, error=self.error, detections=detections,
        )
