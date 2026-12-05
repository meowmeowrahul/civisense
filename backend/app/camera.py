"""Local-only camera capture and frame health checks. Frames stay in process memory."""

import asyncio
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
import logging
import time

import cv2
import numpy as np

from .schemas import CameraHealth, CameraStatus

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
        self._executor: ThreadPoolExecutor | None = None
        self._last_hash: int | None = None
        self._same_since = 0.0
        self._frame_times: deque[float] = deque(maxlen=30)
        self._source_fps = 0.0
        self._closed = False

    @property
    def _is_file_source(self) -> bool:
        return not self.source.isdecimal() and not self.source.lower().startswith(
            ("rtsp://", "http://", "https://", "rtmp://")
        )

    def _open(self) -> cv2.VideoCapture:
        source: int | str = int(self.source) if self.source.isdecimal() else self.source
        capture = cv2.VideoCapture(source)
        # Keep RTSP buffering low where supported; harmless for local files/devices.
        capture.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if not self._is_file_source:
            for prop_name, timeout_ms in (
                ("CAP_PROP_OPEN_TIMEOUT_MSEC", 5000),
                ("CAP_PROP_READ_TIMEOUT_MSEC", 5000),
            ):
                prop = getattr(cv2, prop_name, None)
                if prop is not None:
                    capture.set(prop, timeout_ms)
        self._source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0) if capture.isOpened() else 0.0
        return capture

    def _ensure_open_and_read(self) -> tuple[bool, bool, np.ndarray | None]:
        """Open capture if needed and read one frame. Runs exclusively on self._executor."""
        if self.capture is None or not self.capture.isOpened():
            if self.capture is not None:
                self.capture.release()
            self.capture = self._open()
            if not self.capture.isOpened():
                return False, False, None

        ok, frame = self.capture.read()
        if (not ok or frame is None) and self._is_file_source and self.capture is not None:
            # Replay clips loop cleanly at EOF instead of reporting DISCONNECTED.
            if self.capture.set(cv2.CAP_PROP_POS_FRAMES, 0):
                ok, frame = self.capture.read()
            if not ok or frame is None:
                self.capture.release()
                self.capture = self._open()
                if self.capture.isOpened():
                    ok, frame = self.capture.read()

        if not ok or frame is None:
            if self.capture is not None:
                self.capture.release()
                self.capture = None
            return True, False, None
        return True, True, frame

    def _release_capture(self) -> None:
        if self.capture is not None:
            self.capture.release()
            self.capture = None

    async def start(self) -> None:
        self._closed = False
        if self._executor is None:
            self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"cam-{self.camera_id}")
        self._task = asyncio.create_task(self._run(), name=f"camera-{self.camera_id}")

    async def stop(self) -> None:
        self._closed = True
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        if self._executor is not None:
            loop = asyncio.get_running_loop()
            await loop.run_in_executor(self._executor, self._release_capture)
            self._executor.shutdown(wait=True)
            self._executor = None
        else:
            self._release_capture()

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        while not self._closed:
            assert self._executor is not None
            opened, ok, frame = await loop.run_in_executor(self._executor, self._ensure_open_and_read)
            if not opened:
                self._frame_times.clear()
                self._set_health(CameraStatus.DISCONNECTED, fps=0.0, message="Unable to open video source")
                await asyncio.sleep(2)
                continue
            if not ok or frame is None:
                self._frame_times.clear()
                self._set_health(CameraStatus.DISCONNECTED, fps=0.0, message="Frame read failed; reconnecting")
                await asyncio.sleep(1)
                continue

            self.frame = frame
            self.health.frames_received += 1
            now = time.monotonic()
            self._frame_times.append(now)
            measured_fps = 0.0
            if len(self._frame_times) >= 2:
                elapsed = self._frame_times[-1] - self._frame_times[0]
                if elapsed > 0:
                    measured_fps = round((len(self._frame_times) - 1) / elapsed, 2)
            self._inspect(frame, now=now, fps=measured_fps)

            # File-backed VideoCapture reads as fast as possible; pace replay clips
            # to their encoded frame rate so the live stream plays at normal speed.
            if self._is_file_source and 1 <= self._source_fps <= 120:
                await asyncio.sleep(1 / self._source_fps)

    def _set_health(self, status: CameraStatus, message: str | None = None, **metrics: float) -> None:
        self.health.status = status
        self.health.checked_at = datetime.now(UTC)
        self.health.message = message
        for key, value in metrics.items():
            setattr(self.health, key, value)

    def _inspect(self, frame: np.ndarray, now: float | None = None, fps: float = 0.0) -> None:
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        luminance = float(gray.mean())
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        # Downsample before hashing to make frozen-frame checks inexpensive.
        sample = cv2.resize(gray, (32, 18), interpolation=cv2.INTER_AREA)
        digest = hash(sample.tobytes())
        stamp = time.monotonic() if now is None else now
        if digest != self._last_hash:
            self._last_hash, self._same_since = digest, stamp
        elapsed = stamp - self._same_since

        status, message = CameraStatus.ACTIVE, None
        if elapsed >= self.frozen_seconds:
            status, message = CameraStatus.FROZEN, "Identical frames exceed freeze threshold"
        elif luminance < self.dark_threshold:
            status, message = CameraStatus.DARK, "Frame is below minimum luminance"
        elif sharpness < self.blur_threshold:
            status, message = CameraStatus.OBSTRUCTED, "Frame sharpness is below obstruction threshold"
        self._set_health(status, message, fps=fps, mean_luminance=luminance, sharpness=sharpness)

    def latest_frame(self) -> np.ndarray | None:
        return self.frame
