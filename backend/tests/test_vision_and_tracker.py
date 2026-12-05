import numpy as np
import pytest
from pydantic import ValidationError

from app.detector import CentroidTracker
from app.schemas import ZoneCalibration, ZoneROI
from app.vision import ZoneGeometryStore


def test_zone_roi_masking_and_validation():
    store = ZoneGeometryStore()
    with pytest.raises(ValueError):
        store.set_roi(ZoneROI(zone_id="z1", polygon=[(0, 0), (10, 0), (20, 0)]))

    store.set_roi(ZoneROI(zone_id="z1", polygon=[(10, 10), (30, 10), (30, 30), (10, 30)]))
    frame = np.full((40, 40, 3), 255, dtype=np.uint8)
    masked = store.mask("z1", frame)

    assert masked[0, 0].tolist() == [0, 0, 0]
    assert masked[20, 20].tolist() == [255, 255, 255]


def test_zone_calibration_homography_and_thresholds():
    with pytest.raises(ValidationError):
        ZoneCalibration(
            zone_id="z1",
            image_points=[(0, 0), (100, 0), (100, 100), (0, 100)],
            ground_points_m=[(0, 0), (10, 0), (10, 10), (0, 10)],
            area_sqm=100,
            thresholds=(2.5, 1.5, 4.0),
        )

    store = ZoneGeometryStore()
    store.set_calibration(
        ZoneCalibration(
            zone_id="z1",
            image_points=[(0, 0), (100, 0), (100, 100), (0, 100)],
            ground_points_m=[(0, 0), (10, 0), (10, 5), (0, 5)],
            area_sqm=50,
            thresholds=(1.5, 2.5, 4.0),
        )
    )
    gx, gy = store.project("z1", (50, 50))
    assert gx == pytest.approx(5.0, abs=1e-3)
    assert gy == pytest.approx(2.5, abs=1e-3)

    with pytest.raises(KeyError):
        store.project("missing", (10, 10))


def test_centroid_tracker_assigns_and_expires():
    tracker = CentroidTracker(max_distance=20, max_missed=1)
    first = tracker.assign([(0, 0, 10, 10), (50, 50, 60, 60)])
    assert first == [1, 2]

    # Small movement keeps track IDs; missing track 2 increments missed count.
    second = tracker.assign([(2, 2, 12, 12)])
    assert second == [1]
    assert 2 in tracker.tracks

    # One more miss expires track 2.
    third = tracker.assign([(3, 3, 13, 13)])
    assert third == [1]
    assert 2 not in tracker.tracks

    # Far box receives a fresh ID.
    fourth = tracker.assign([(3, 3, 13, 13), (200, 200, 210, 210)])
    assert fourth == [1, 3]
