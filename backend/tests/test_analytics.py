import asyncio
import numpy as np

from app.analytics import CameraAnalyticsWorker, compute_inflow_and_ttt
from app.camera import CameraWorker
from app.schemas import ZoneCalibration
from app.vision import ZoneGeometryStore


class FakeClock:
    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += seconds
        return self.now


def _calibrated_geometry(zone_id: str = "platform", area_sqm: float = 10.0) -> ZoneGeometryStore:
    store = ZoneGeometryStore()
    store.set_calibration(
        ZoneCalibration(
            zone_id=zone_id,
            image_points=[(0, 0), (100, 0), (100, 100), (0, 100)],
            ground_points_m=[(0, 0), (5, 0), (5, 2), (0, 2)],
            area_sqm=area_sqm,
            thresholds=(1.5, 2.5, 4.0),  # 15, 25, 40 people for 10 sqm
        )
    )
    return store


def test_linear_regression_inflow_and_ttt():
    # Old samples outside 20s window should be ignored; recent 20s ramps +1 person/sec.
    history = [
        (0.0, 50),
        (80.0, 1),
        (90.0, 11),
        (100.0, 21),
    ]
    inflow, ttt = compute_inflow_and_ttt(history, current_count=21, area_sqm=10.0, warning_threshold=2.5)
    assert inflow == pytest.approx(60.0, abs=0.1)
    assert ttt == 4

    # Above warning threshold (25) -> ttt is None
    _, ttt_above = compute_inflow_and_ttt(history, current_count=26, area_sqm=10.0, warning_threshold=2.5)
    assert ttt_above is None


def test_hysteresis_timing_fast_track_and_clear_on_missing_frame():
    async def scenario():
        clock = FakeClock(10.0)
        cam = CameraWorker("cam1", "0")
        geom = _calibrated_geometry("platform", area_sqm=10.0)
        alerts: list[tuple[int, str, int]] = []

        async def on_alert(level: int, zone: str, count: int) -> dict:
            if level == 2:
                raise RuntimeError("transient callback failure should not crash worker")
            alerts.append((level, zone, count))
            return {"sent": True}

        worker = CameraAnalyticsWorker(
            "cam1", "platform", cam, geom, lambda: None, on_alert, clock=clock,
        )

        # Level 2 density (26 people / 10 m^2 = 2.6 >= 2.5) requires 3.0s elapsed.
        await worker._confirm_alert_level(26, now=clock.now)
        assert worker.alert_level == 0
        clock.advance(2.5)
        await worker._confirm_alert_level(26, now=clock.now)
        assert worker.alert_level == 0
        clock.advance(0.6)
        await worker._confirm_alert_level(26, now=clock.now)
        assert worker.alert_level == 2
        await asyncio.sleep(0)  # let alert task finish safely despite exception

        # Level 3 fast-tracks in 1.5s (45 people / 10 m^2 = 4.5 > 4.0).
        clock.advance(1.0)
        await worker._confirm_alert_level(45, now=clock.now)
        assert worker.alert_level == 2
        clock.advance(1.5)
        await worker._confirm_alert_level(45, now=clock.now)
        assert worker.alert_level == 3
        await asyncio.sleep(0)
        assert alerts == [(3, "platform", 45)]

        # Missing frame / failure passes count=None; clears to 0 after 5.0s.
        clock.advance(1.0)
        await worker._confirm_alert_level(None, now=clock.now)
        assert worker.alert_level == 3
        clock.advance(4.0)
        await worker._confirm_alert_level(None, now=clock.now)
        assert worker.alert_level == 3
        clock.advance(1.1)
        await worker._confirm_alert_level(None, now=clock.now)
        assert worker.alert_level == 0
        await asyncio.sleep(0)
        assert alerts == [(3, "platform", 45), (0, "platform", 0)]

    asyncio.run(scenario())


def test_proactive_level_1_trigger_from_ttt_and_zone_switch():
    async def scenario():
        clock = FakeClock(50.0)
        cam = CameraWorker("cam1", "0")
        geom = _calibrated_geometry("platform", area_sqm=10.0)
        alerts: list[tuple[int, str, int]] = []

        async def on_alert(level: int, zone: str, count: int) -> dict:
            alerts.append((level, zone, count))
            return {"sent": True}

        worker = CameraAnalyticsWorker(
            "cam1", "platform", cam, geom, lambda: None, on_alert, clock=clock,
        )
        # Density is 1.0 /m^2 (< 1.5 Level 1), but rising toward 25 at +0.5/sec -> TTT = 30s <= 120s.
        worker.history.extend([(40.0, 5), (45.0, 7), (50.0, 10)])
        await worker._confirm_alert_level(10, now=clock.now)
        assert worker.alert_level == 0
        clock.advance(3.1)
        await worker._confirm_alert_level(10, now=clock.now)
        assert worker.alert_level == 1

        # Switching zone resets tracker, detections, and history.
        worker.tracker.assign([(0, 0, 10, 10)])
        worker.set_zone("concourse")
        assert worker.zone_id == "concourse"
        assert len(worker.history) == 0
        assert len(worker.tracker.tracks) == 0

    asyncio.run(scenario())


def test_analytics_worker_run_clears_alert_when_detector_errors():
    class FailingDetector:
        def detect(self, frame, zone_id, geometry, tracker):
            raise RuntimeError("inference error")

    async def scenario():
        clock = FakeClock(10.0)
        cam = CameraWorker("cam1", "0")
        cam.frame = np.zeros((40, 40, 3), dtype=np.uint8)
        geom = _calibrated_geometry("platform", area_sqm=10.0)
        alerts: list[tuple[int, str, int]] = []

        async def on_alert(level: int, zone: str, count: int) -> dict:
            alerts.append((level, zone, count))
            return {"sent": True}

        worker = CameraAnalyticsWorker(
            "cam1", "platform", cam, geom, lambda: FailingDetector(), on_alert,
            clear_seconds=0.0, clock=clock,
        )
        worker.alert_level = 2

        task = asyncio.create_task(worker._run())
        await asyncio.sleep(0.05)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        assert worker.error == "inference error"
        assert worker.alert_level == 0
        assert alerts == [(0, "platform", 0)]

    asyncio.run(scenario())


import pytest
