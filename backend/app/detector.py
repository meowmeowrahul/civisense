"""Optional local person detector and lightweight frame-to-frame tracker."""

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from .schemas import PersonDetection
from .vision import ZoneGeometryStore


@dataclass
class Track:
    track_id: int
    center: tuple[float, float]
    missed: int = 0


class CentroidTracker:
    """Simple local tracker; IDs are short-lived and intended for MVP visualization."""

    def __init__(self, max_distance: float = 70, max_missed: int = 8):
        self.max_distance = max_distance
        self.max_missed = max_missed
        self.next_id = 1
        self.tracks: dict[int, Track] = {}

    def assign(self, boxes: list[tuple[float, float, float, float]]) -> list[int]:
        centers = [((x1 + x2) / 2, (y1 + y2) / 2) for x1, y1, x2, y2 in boxes]
        unmatched = set(self.tracks)
        assigned: list[int] = []
        for center in centers:
            candidates = sorted(
                ((np.hypot(center[0] - track.center[0], center[1] - track.center[1]), track_id)
                 for track_id, track in self.tracks.items() if track_id in unmatched),
            )
            if candidates and candidates[0][0] <= self.max_distance:
                track_id = candidates[0][1]
                unmatched.remove(track_id)
                self.tracks[track_id].center = center
                self.tracks[track_id].missed = 0
            else:
                track_id = self.next_id
                self.next_id += 1
                self.tracks[track_id] = Track(track_id, center)
            assigned.append(track_id)
        for track_id in unmatched:
            self.tracks[track_id].missed += 1
            if self.tracks[track_id].missed > self.max_missed:
                del self.tracks[track_id]
        return assigned


class PersonDetector:
    def __init__(self, model_path: str, confidence: float = 0.35, imgsz: int = 960):
        path = Path(model_path).expanduser().resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Model weights not found: {path}")
        try:
            from ultralytics import YOLO
        except ImportError as error:
            raise RuntimeError("Install optional vision dependencies: pip install -r requirements-vision.txt") from error
        self.model = YOLO(str(path))
        self.confidence = confidence
        self.imgsz = imgsz

    def detect(self, frame: np.ndarray, zone_id: str | None, geometry: ZoneGeometryStore,
               tracker: CentroidTracker) -> list[PersonDetection]:
        masked = geometry.mask(zone_id, frame) if zone_id else frame
        results = self.model.predict(
            masked, conf=self.confidence, classes=[0], imgsz=self.imgsz, verbose=False,
        )
        raw: list[tuple[float, float, float, float, float]] = []
        for result in results:
            if result.boxes is None:
                continue
            for box in result.boxes:
                x1, y1, x2, y2 = (float(value) for value in box.xyxy[0].tolist())
                raw.append((x1, y1, x2, y2, float(box.conf[0])))
        ids = tracker.assign([row[:4] for row in raw])
        detections = []
        for track_id, (x1, y1, x2, y2, confidence) in zip(ids, raw):
            foot = ((x1 + x2) / 2, y2)
            ground = None
            if zone_id:
                try:
                    ground = geometry.project(zone_id, foot)
                except KeyError:
                    pass
            detections.append(PersonDetection(
                track_id=track_id, confidence=confidence,
                box_xyxy=(x1, y1, x2, y2), foot_point=foot,
                ground_point_m=ground, zone_id=zone_id,
            ))
        return detections
