"""Local-only camera capture and frame health checks. Frames stay in process memory."""

import asyncio
import logging
import time
from datetime import UTC, datetime

import cv2
import numpy as np

if __package__:
    from .schemas import CameraHealth, CameraStatus
else:  # Also support imports when Uvicorn loads `main` as a top-level module.
    from schemas import CameraHealth, CameraStatus

logger = logging.getLogger(__name__)


class CameraWorker:
    def __init__(self, camera_id: str, source: str, dark_threshold: float = 18.0,
                 blur_threshold: float = 12.0, frozen_seconds: float = 3.0):
        self.camera_id = camera_id
        self.source = source
        self.dark_threshold = dark_threshold
        self.blur_threshold = blur_threshold
        self.frozen_seconds = frozen_seconds
        self.capture: cv2.VideoCapture | None = None
        self.frame: np.ndarray | None = None
        self.health = CameraHealth(camera_id=camera_id, status=CameraStatus.STARTING,
                                   checked_at=datetime.now(UTC))
        self._task: asyncio.Task | None = None
        self._last_hash: int | None = None
        self._same_since = 0.0
        self._closed = False

    def _open(self) -> cv2.VideoCapture:
        source: int | str = int(self.source) if self.source.isdecimal() else self.source
        capture = cv2.VideoCapture(source)
        # Keep RTSP buffering low where supported; harmless for local files/devices.
        capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        return capture

    async def start(self) -> None:
        self._closed = False
        self._task = asyncio.create_task(self._run(), name=f"camera-{self.camera_id}")

    async def stop(self) -> None:
        self._closed = True
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        if self.capture:
            self.capture.release()

    async def _run(self) -> None:
        while not self._closed:
            if self.capture is None or not self.capture.isOpened():
                if self.capture:
                    self.capture.release()
                self.capture = await asyncio.to_thread(self._open)
                if not self.capture.isOpened():
                    self._set_health(CameraStatus.DISCONNECTED, message="Unable to open video source")
                    await asyncio.sleep(2)
                    continue

            ok, frame = await asyncio.to_thread(self.capture.read)
            if not ok or frame is None:
                self.capture.release()
                self.capture = None
                self._set_health(CameraStatus.DISCONNECTED, message="Frame read failed; reconnecting")
                await asyncio.sleep(1)
                continue

            self.frame = frame
            self.health.frames_received += 1
            self._inspect(frame)
            # File-backed VideoCapture reads as fast as possible; pace replay clips
            # to their encoded frame rate so the live stream plays at normal speed.
            if not self.source.isdecimal() and not self.source.lower().startswith(("rtsp://", "http://", "https://")):
                fps = self.capture.get(cv2.CAP_PROP_FPS) if self.capture else 0
                if 1 <= fps <= 120:
                    await asyncio.sleep(1 / fps)

    def _set_health(self, status: CameraStatus, message: str | None = None, **metrics: float) -> None:
        self.health.status = status
        self.health.checked_at = datetime.now(UTC)
        self.health.message = message
        for key, value in metrics.items():
            setattr(self.health, key, value)

    def _inspect(self, frame: np.ndarray) -> None:
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        luminance = float(gray.mean())
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        # Downsample before hashing to make frozen-frame checks inexpensive.
        sample = cv2.resize(gray, (32, 18), interpolation=cv2.INTER_AREA)
        digest = hash(sample.tobytes())
        now = time.monotonic()
        if digest != self._last_hash:
            self._last_hash, self._same_since = digest, now
        elapsed = now - self._same_since

        status, message = CameraStatus.ACTIVE, None
        if elapsed >= self.frozen_seconds:
            status, message = CameraStatus.FROZEN, "Identical frames exceed freeze threshold"
        elif luminance < self.dark_threshold:
            status, message = CameraStatus.DARK, "Frame is below minimum luminance"
        elif sharpness < self.blur_threshold:
            status, message = CameraStatus.OBSTRUCTED, "Frame sharpness is below obstruction threshold"
        self._set_health(status, message, mean_luminance=luminance, sharpness=sharpness)

    def latest_frame(self) -> np.ndarray | None:
        return self.frame
