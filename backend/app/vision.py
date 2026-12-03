"""Zone geometry utilities for ROI masking and image-to-ground projection."""

from dataclasses import dataclass

import cv2
import numpy as np

from .schemas import ZoneCalibration, ZoneROI


@dataclass
class ZoneGeometry:
    calibration: ZoneCalibration | None = None
    roi: ZoneROI | None = None
    homography: np.ndarray | None = None

    @property
    def area_sqm(self) -> float | None:
        return self.calibration.area_sqm if self.calibration else None


class ZoneGeometryStore:
    def __init__(self) -> None:
        self.zones: dict[str, ZoneGeometry] = {}

    def set_calibration(self, config: ZoneCalibration) -> None:
        source = np.asarray(config.image_points, dtype=np.float32)
        target = np.asarray(config.ground_points_m, dtype=np.float32)
        if abs(cv2.contourArea(source)) < 1 or abs(cv2.contourArea(target)) < 0.01:
            raise ValueError("Calibration points must form non-degenerate quadrilaterals")
        matrix = cv2.getPerspectiveTransform(source, target)
        if not np.isfinite(matrix).all() or abs(np.linalg.det(matrix)) < 1e-12:
            raise ValueError("Calibration points do not produce a valid transform")
        geometry = self.zones.setdefault(config.zone_id, ZoneGeometry())
        geometry.calibration = config
        geometry.homography = matrix

    def set_roi(self, config: ZoneROI) -> None:
        points = np.asarray(config.polygon, dtype=np.float32)
        if abs(cv2.contourArea(points)) < 1:
            raise ValueError("ROI polygon must enclose a non-zero image area")
        geometry = self.zones.setdefault(config.zone_id, ZoneGeometry())
        geometry.roi = config

    def project(self, zone_id: str, point: tuple[float, float]) -> tuple[float, float]:
        geometry = self.zones.get(zone_id)
        if geometry is None or geometry.homography is None:
            raise KeyError(zone_id)
        source = np.asarray([[[point[0], point[1]]]], dtype=np.float32)
        result = cv2.perspectiveTransform(source, geometry.homography)[0, 0]
        return float(result[0]), float(result[1])

    def mask(self, zone_id: str, frame: np.ndarray) -> np.ndarray:
        """Return a copy of a frame with pixels outside the configured ROI zeroed."""
        geometry = self.zones.get(zone_id)
        if geometry is None or geometry.roi is None:
            return frame.copy()
        polygon = np.rint(geometry.roi.polygon).astype(np.int32)
        mask = np.zeros(frame.shape[:2], dtype=np.uint8)
        cv2.fillPoly(mask, [polygon], 255)
        return cv2.bitwise_and(frame, frame, mask=mask)
