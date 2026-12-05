from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, Field, model_validator


class CameraStatus(StrEnum):
    STARTING = "STARTING"
    ACTIVE = "ACTIVE"
    DISCONNECTED = "DISCONNECTED"
    FROZEN = "FROZEN"
    DARK = "DARK"
    OBSTRUCTED = "OBSTRUCTED"


class CameraCreate(BaseModel):
    camera_id: str = Field(min_length=1, max_length=64, pattern=r"^[\w-]+$")
    source: str = Field(min_length=1, description="Local device index, video path, or RTSP URL")
    zone_id: str | None = None


class CameraZoneUpdate(BaseModel):
    zone_id: str | None = Field(default=None, max_length=64)


class CameraHealth(BaseModel):
    camera_id: str
    status: CameraStatus
    checked_at: datetime
    zone_id: str | None = None
    fps: float = 0
    mean_luminance: float | None = None
    sharpness: float | None = None
    frames_received: int = 0
    message: str | None = None


class ZoneCalibration(BaseModel):
    zone_id: str = Field(min_length=1, max_length=64)
    image_points: list[tuple[float, float]] = Field(min_length=4, max_length=4)
    ground_points_m: list[tuple[float, float]] = Field(min_length=4, max_length=4)
    area_sqm: float = Field(gt=0)
    thresholds: tuple[float, float, float] = (1.5, 2.5, 4.0)

    @model_validator(mode="after")
    def validate_threshold_order(self):
        if not 0 < self.thresholds[0] < self.thresholds[1] < self.thresholds[2]:
            raise ValueError("Density thresholds must be positive and increase from advisory to critical")
        return self


class ZoneROI(BaseModel):
    zone_id: str = Field(min_length=1, max_length=64)
    polygon: list[tuple[float, float]] = Field(min_length=3, max_length=100)


class ZoneVisionStatus(BaseModel):
    zone_id: str
    calibrated: bool
    roi_configured: bool
    area_sqm: float | None = None


class ModelLoadRequest(BaseModel):
    model_path: str = Field(min_length=1, description="Filename in uploads/ or path in an allowlisted model directory")
    confidence: float = Field(default=0.35, ge=0, le=1)
    imgsz: int = Field(default=960, ge=320, le=1280)


class ModelSettings(BaseModel):
    confidence: float = Field(ge=0, le=1)
    imgsz: int = Field(ge=320, le=1280)


class UploadModelSelectRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    confidence: float = Field(default=0.35, ge=0, le=1)
    imgsz: int = Field(default=960, ge=320, le=1280)


class UploadVideoSelectRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    camera_id: str = Field(min_length=1, max_length=64, pattern=r"^[\w-]+$")
    zone_id: str | None = Field(default="platform", max_length=64)


class PersonDetection(BaseModel):
    track_id: int
    confidence: float
    box_xyxy: tuple[float, float, float, float]
    foot_point: tuple[float, float]
    ground_point_m: tuple[float, float] | None = None
    zone_id: str | None = None


class CameraAnalytics(BaseModel):
    camera_id: str
    zone_id: str | None = None
    model_loaded: bool
    detection_count: int = 0
    density_per_sqm: float | None = None
    alert_level: int = 0
    net_inflow_per_min: float | None = None
    ttt_seconds: int | None = None
    inference_fps: float = 0
    updated_at: datetime | None = None
    error: str | None = None
    detections: list[PersonDetection] = []


class ActuatorConfig(BaseModel):
    ip: str = Field(min_length=1, max_length=255, pattern=r"^[A-Za-z0-9.\[\]:-]+$")


class ActuatorAlert(BaseModel):
    level: int = Field(ge=1, le=3)
    zone: str = Field(min_length=1, max_length=64)
    count: int = Field(ge=0)


class PipelineStatus(BaseModel):
    service: str = "civisense-edge"
    stages: list[str] = [
        "acquisition", "camera_health", "roi", "calibration",
        "detection_tracking", "movement", "risk", "alerting",
    ]
    cameras: list[CameraHealth]


class SimulationTelemetry(BaseModel):
    scenario: str
    people_count: int = Field(ge=0)
    peak_density: float = Field(ge=0)
    alert_level: int = Field(ge=0, le=3)
    mean_speed_mps: float = Field(ge=0)
    ttt_seconds: int | None = Field(default=None, ge=0)
    zones: list[dict]
