import asyncio
import cv2
import httpx
import numpy as np
import pytest

from app.actuator import Esp32Actuator, validate_actuator_target
from app.camera import CameraWorker
from app.schemas import CameraStatus


def _write_test_clip(path, frame_count: int = 8) -> None:
    writer = cv2.VideoWriter(
        str(path),
        cv2.VideoWriter_fourcc(*"mp4v"),
        20.0,
        (160, 120),
    )
    assert writer.isOpened()
    try:
        for i in range(frame_count):
            frame = np.full((120, 160, 3), 80 + i * 10, dtype=np.uint8)
            cv2.putText(frame, f"F{i}", (20, 70), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2)
            writer.write(frame)
    finally:
        writer.release()


def test_camera_worker_loops_file_and_computes_fps(tmp_path):
    clip = tmp_path / "sample.mp4"
    _write_test_clip(clip, frame_count=6)

    async def scenario():
        worker = CameraWorker("replay-test", str(clip))
        await worker.start()
        try:
            for _ in range(40):
                if worker.health.frames_received >= 9 and worker.health.fps > 0:
                    break
                await asyncio.sleep(0.05)
            assert worker.health.frames_received >= 9  # looped past 6 frames
            assert worker.health.fps > 0
            assert worker.health.status != CameraStatus.DISCONNECTED
        finally:
            await worker.stop()
        assert worker.capture is None

    asyncio.run(scenario())


def test_camera_worker_inspect_faults():
    worker = CameraWorker("cam", "0", dark_threshold=18.0, blur_threshold=12.0, frozen_seconds=2.0)
    dark = np.zeros((64, 64, 3), dtype=np.uint8)
    worker._inspect(dark, now=1.0, fps=10.0)
    assert worker.health.status == CameraStatus.DARK
    assert worker.health.fps == 10.0

    blurry = np.full((64, 64, 3), 120, dtype=np.uint8)
    worker._inspect(blurry, now=2.0, fps=12.0)
    assert worker.health.status == CameraStatus.OBSTRUCTED

    worker._inspect(blurry, now=4.5, fps=12.0)
    assert worker.health.status == CameraStatus.FROZEN


def test_actuator_ssrf_validation_and_mock_transport():
    for bad in ("127.0.0.1", "localhost", "169.254.169.254", "0.0.0.0", "[::1]", "192.168.1.2/admin"):
        with pytest.raises(ValueError):
            validate_actuator_target(bad, allow_local=False)

    assert validate_actuator_target("192.168.1.42", allow_local=False) == "192.168.1.42"
    assert validate_actuator_target("esp32.local:8080", allow_local=False) == "esp32.local:8080"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/alert":
            assert request.url.params["level"] == "2"
            return httpx.Response(200, json={"ok": True})
        if request.url.path == "/status":
            return httpx.Response(200, json={"level": 2, "acked": False})
        return httpx.Response(404)

    async def scenario():
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        actuator = Esp32Actuator(client=client)
        actuator.configure("192.168.1.42", allow_local=False)
        delivery = await actuator.send_alert(2, "platform", 22)
        assert delivery["sent"] is True
        status = await actuator.status()
        assert status["connected"] is True
        assert status["device"]["level"] == 2
        await client.aclose()

    asyncio.run(scenario())
