"""Continuous per-camera detection and zone density analytics."""

import asyncio
from collections import deque
from datetime import UTC, datetime
import logging
import time
from typing import Awaitable, Callable

from .camera import CameraWorker
from .detector import CentroidTracker, PersonDetector
from .schemas import CameraAnalytics, CameraStatus, PersonDetection
from .vision import ZoneGeometryStore

logger = logging.getLogger(__name__)


def compute_inflow_and_ttt(
    history: deque[tuple[float, int]] | list[tuple[float, int]],
    current_count: int,
    area_sqm: float | None,
    warning_threshold: float | None,
    window_seconds: float = 20.0,
    max_ttt_seconds: int = 120,
    min_span_seconds: float = 2.0,
) -> tuple[float | None, int | None]:
    """Estimate net inflow (/min) and time-to-Level-2 (s) via linear regression."""
    if len(history) < 2:
        return None, None
    latest_time = history[-1][0]
    window = [(stamp, count) for stamp, count in history if latest_time - stamp <= window_seconds]
    if len(window) < 2 or (window[-1][0] - window[0][0]) < min_span_seconds:
        return None, None

    t_mean = sum(stamp for stamp, _ in window) / len(window)
    c_mean = sum(count for _, count in window) / len(window)
    denom = sum((stamp - t_mean) ** 2 for stamp, _ in window)
    if denom <= 1e-6:
        return None, None

    rate = sum((stamp - t_mean) * (count - c_mean) for stamp, count in window) / denom
    inflow_per_min = rate * 60.0

    ttt_seconds: int | None = None
    if rate > 0 and area_sqm and warning_threshold is not None:
        target_count = warning_threshold * area_sqm
        if current_count < target_count:
            seconds = (target_count - current_count) / rate
            if 0 < seconds <= max_ttt_seconds:
                ttt_seconds = round(seconds)

    return inflow_per_min, ttt_seconds


class CameraAnalyticsWorker:
    def __init__(
        self,
        camera_id: str,
        zone_id: str | None,
        camera: CameraWorker,
        geometry: ZoneGeometryStore,
        detector: Callable[[], PersonDetector | None],
        alert_callback: Callable[[int, str, int], Awaitable[dict]],
        *,
        escalate_seconds: float = 3.0,
        fast_track_seconds: float = 1.5,
        clear_seconds: float = 5.0,
        ttt_window_seconds: float = 20.0,
        ttt_trigger_seconds: int = 120,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.camera_id = camera_id
        self.zone_id = zone_id
        self.camera = camera
        self.geometry = geometry
        self.detector_source = detector
        self.alert_callback = alert_callback
        self.escalate_seconds = escalate_seconds
        self.fast_track_seconds = fast_track_seconds
        self.clear_seconds = clear_seconds
        self.ttt_window_seconds = ttt_window_seconds
        self.ttt_trigger_seconds = ttt_trigger_seconds
        self.clock = clock

        self.tracker = CentroidTracker()
        self.detect_lock = asyncio.Lock()
        self.history: deque[tuple[float, int]] = deque(maxlen=300)
        self.updated_at: datetime | None = None
        self.detections: list[PersonDetection] = []
        self.inference_fps = 0.0
        self.error: str | None = None
        self.alert_level = 0
        self.pending_level = 0
        self.pending_since: float | None = None
        self.task: asyncio.Task | None = None
        self._alert_tasks: set[asyncio.Task] = set()

    def set_zone(self, zone_id: str | None) -> None:
        if zone_id != self.zone_id:
            self.zone_id = zone_id
            self.reset_state()

    def reset_state(self) -> None:
        self.tracker = CentroidTracker()
        self.history.clear()
        self.detections = []
        self.updated_at = None
        self.inference_fps = 0.0
        self.error = None
        self.pending_level = self.alert_level
        self.pending_since = None

    async def start(self) -> None:
        self.task = asyncio.create_task(self._run(), name=f"analytics-{self.camera_id}")

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass
            self.task = None
        for alert_task in list(self._alert_tasks):
            alert_task.cancel()
        if self._alert_tasks:
            await asyncio.gather(*self._alert_tasks, return_exceptions=True)
            self._alert_tasks.clear()

    def _dispatch_alert(self, level: int, zone: str, count: int) -> None:
        task = asyncio.create_task(
            self.alert_callback(level, zone, count),
            name=f"alert-{self.camera_id}-{level}",
        )
        self._alert_tasks.add(task)

        def _on_done(done_task: asyncio.Task) -> None:
            self._alert_tasks.discard(done_task)
            if done_task.cancelled():
                return
            exc = done_task.exception()
            if exc is not None:
                logger.exception("Alert callback failed for camera %s", self.camera_id, exc_info=exc)

        task.add_done_callback(_on_done)

    async def _run(self) -> None:
        while True:
            started = self.clock()
            frame = self.camera.latest_frame()
            detector = self.detector_source()
            if (
                frame is not None
                and detector is not None
                and self.camera.health.status != CameraStatus.DISCONNECTED
            ):
                try:
                    async with self.detect_lock:
                        detections = await asyncio.to_thread(
                            detector.detect, frame.copy(), self.zone_id, self.geometry, self.tracker,
                        )
                    now = self.clock()
                    self.detections = detections
                    self.history.append((now, len(detections)))
                    await self._confirm_alert_level(len(detections), now=now)
                    self.updated_at = datetime.now(UTC)
                    self.error = None
                    self.inference_fps = 1 / max(0.001, now - started)
                except Exception as error:
                    self.detections = []
                    self.error = str(error)
                    self.inference_fps = 0.0
                    await self._confirm_alert_level(None, now=self.clock())
            else:
                self.detections = []
                self.inference_fps = 0.0
                await self._confirm_alert_level(None, now=started)

            await asyncio.sleep(max(0.03, 0.2 - (self.clock() - started)))

    def _compute_raw_level(self, count: int | None) -> int:
        if count is None:
            return 0
        geometry = self.geometry.zones.get(self.zone_id or "")
        if not (geometry and geometry.area_sqm and geometry.calibration):
            return 0
        density = count / geometry.area_sqm
        low, warning, critical = geometry.calibration.thresholds
        density_level = 3 if density > critical else 2 if density >= warning else 1 if density >= low else 0
        _, ttt = compute_inflow_and_ttt(
            self.history,
            count,
            geometry.area_sqm,
            warning,
            window_seconds=self.ttt_window_seconds,
            max_ttt_seconds=self.ttt_trigger_seconds,
        )
        ttt_level = 1 if (ttt is not None and ttt <= self.ttt_trigger_seconds) else 0
        return max(density_level, ttt_level)

    async def _confirm_alert_level(self, count: int | None, now: float | None = None) -> None:
        stamp = self.clock() if now is None else now
        raw_level = self._compute_raw_level(count)

        if raw_level == self.alert_level:
            self.pending_level = raw_level
            self.pending_since = None
            return

        if raw_level != self.pending_level or self.pending_since is None:
            self.pending_level = raw_level
            self.pending_since = stamp
            if (raw_level > self.alert_level and self.escalate_seconds > 0) or (
                raw_level < self.alert_level and self.clear_seconds > 0
            ):
                return

        if raw_level > self.alert_level:
            required = self.fast_track_seconds if raw_level >= 3 else self.escalate_seconds
        else:
            required = self.clear_seconds

        if stamp - self.pending_since >= required:
            self.alert_level = raw_level
            self.pending_since = None
            self._dispatch_alert(raw_level, self.zone_id or "unknown", count or 0)

    def snapshot(self) -> CameraAnalytics:
        detections = self.detections
        count = len(detections)
        geometry = self.geometry.zones.get(self.zone_id or "")
        area = geometry.area_sqm if geometry else None
        density = count / area if area else None
        warning = geometry.calibration.thresholds[1] if geometry and geometry.calibration else None

        inflow, ttt = compute_inflow_and_ttt(
            self.history,
            count,
            area,
            warning,
            window_seconds=self.ttt_window_seconds,
            max_ttt_seconds=self.ttt_trigger_seconds,
        )

        return CameraAnalytics(
            camera_id=self.camera_id,
            zone_id=self.zone_id,
            model_loaded=self.detector_source() is not None,
            detection_count=count,
            density_per_sqm=round(density, 2) if density is not None else None,
            alert_level=self.alert_level,
            net_inflow_per_min=round(inflow, 1) if inflow is not None else None,
            ttt_seconds=ttt,
            inference_fps=round(self.inference_fps, 2),
            updated_at=self.updated_at,
            error=self.error,
            detections=detections,
        )
