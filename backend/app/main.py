import asyncio
from contextlib import asynccontextmanager
import hashlib
import logging
import os
from pathlib import Path
import re
import uuid

import cv2
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .actuator import Esp32Actuator
from .analytics import CameraAnalyticsWorker
from .camera import CameraWorker
from .detector import CentroidTracker, PersonDetector
from .schemas import (
    ActuatorAlert,
    ActuatorConfig,
    CameraCreate,
    CameraZoneUpdate,
    ModelLoadRequest,
    ModelSettings,
    PipelineStatus,
    SimulationTelemetry,
    UploadModelSelectRequest,
    UploadVideoSelectRequest,
    ZoneCalibration,
    ZoneROI,
)
from .storage import (
    MODEL_SUFFIXES,
    VIDEO_SUFFIXES,
    StateStore,
    find_duplicate_upload,
    list_uploads,
    resolve_allowed_model_path,
    resolve_upload_file,
)
from .vision import ZoneGeometryStore

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
UPLOAD_DIR = BACKEND_DIR / "uploads"
STATE_FILE = Path(os.getenv("CIVISENSE_STATE_FILE", str(BACKEND_DIR / "data" / "state.json")))
FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
ALLOWED_IMGSZ = {640, 960, 1280}

cameras: dict[str, CameraWorker] = {}
latest_simulation: dict = {"connected": False, "telemetry": None}
zone_geometry = ZoneGeometryStore()
person_detector: PersonDetector | None = None
current_model_path: str | None = None
trackers: dict[str, CentroidTracker] = {}
camera_analytics: dict[str, CameraAnalyticsWorker] = {}
esp32 = Esp32Actuator()
state_store = StateStore(STATE_FILE)


def get_allowed_model_dirs() -> list[Path]:
    dirs = [UPLOAD_DIR]
    extra = os.getenv("CIVISENSE_MODEL_DIRS", "")
    for item in extra.split(os.pathsep):
        cleaned = item.strip()
        if cleaned:
            dirs.append(Path(cleaned).expanduser())
    return dirs


def get_cors_origins() -> list[str]:
    raw = os.getenv("CIVISENSE_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _normalize_zone_id(zone_id: str | None) -> str | None:
    if zone_id is None:
        return None
    cleaned = zone_id.strip()
    return cleaned or None


def persist_state() -> None:
    zones_data: dict[str, dict] = {}
    for zone_id, geometry in zone_geometry.zones.items():
        zones_data[zone_id] = {
            "roi": geometry.roi.model_dump() if geometry.roi else None,
            "calibration": geometry.calibration.model_dump() if geometry.calibration else None,
        }
    cameras_data: dict[str, dict] = {}
    for camera_id, worker in cameras.items():
        analytics = camera_analytics.get(camera_id)
        cameras_data[camera_id] = {
            "source": worker.source,
            "zone_id": analytics.zone_id if analytics else worker.health.zone_id,
        }
    model_data = None
    if person_detector is not None and current_model_path is not None:
        model_data = {
            "model_path": current_model_path,
            "confidence": person_detector.confidence,
            "imgsz": person_detector.imgsz,
        }
    state_store.save({
        "zones": zones_data,
        "cameras": cameras_data,
        "actuator": {"ip": esp32.ip} if esp32.ip else {},
        "model": model_data,
    })


def _reset_all_tracking() -> None:
    trackers.clear()
    for worker in camera_analytics.values():
        worker.reset_state()


async def start_camera_analytics(camera_id: str, zone_id: str | None) -> None:
    normalized_zone = _normalize_zone_id(zone_id)
    cameras[camera_id].health.zone_id = normalized_zone
    camera_analytics[camera_id] = CameraAnalyticsWorker(
        camera_id,
        normalized_zone,
        cameras[camera_id],
        zone_geometry,
        lambda: person_detector,
        esp32.send_alert,
    )
    await camera_analytics[camera_id].start()


async def _register_camera(camera_id: str, source: str, zone_id: str | None) -> CameraWorker:
    normalized_zone = _normalize_zone_id(zone_id)
    worker = CameraWorker(camera_id, source)
    worker.health.zone_id = normalized_zone
    cameras[camera_id] = worker
    await worker.start()
    await start_camera_analytics(camera_id, normalized_zone)
    return worker


async def restore_persisted_state() -> None:
    global person_detector, current_model_path
    saved = state_store.load()

    for zone_id, entry in saved["zones"].items():
        if not isinstance(entry, dict):
            continue
        if entry.get("roi"):
            try:
                zone_geometry.set_roi(ZoneROI.model_validate(entry["roi"]))
            except Exception as error:
                logger.warning("Skipping persisted ROI for %s: %s", zone_id, error)
        if entry.get("calibration"):
            try:
                zone_geometry.set_calibration(ZoneCalibration.model_validate(entry["calibration"]))
            except Exception as error:
                logger.warning("Skipping persisted calibration for %s: %s", zone_id, error)

    actuator_ip = saved["actuator"].get("ip")
    if isinstance(actuator_ip, str) and actuator_ip:
        try:
            esp32.configure(actuator_ip)
        except ValueError as error:
            logger.warning("Skipping persisted actuator target %s: %s", actuator_ip, error)

    saved_model = saved.get("model")
    if isinstance(saved_model, dict) and saved_model.get("model_path") and person_detector is None:
        try:
            resolved = resolve_allowed_model_path(saved_model["model_path"], get_allowed_model_dirs())
            confidence = float(saved_model.get("confidence", 0.35))
            imgsz = int(saved_model.get("imgsz", 960))
            if imgsz in ALLOWED_IMGSZ and 0 <= confidence <= 1:
                person_detector = await asyncio.to_thread(PersonDetector, str(resolved), confidence, imgsz)
                current_model_path = str(resolved)
        except Exception as error:
            logger.warning("Skipping persisted model restoration: %s", error)

    for camera_id, entry in saved["cameras"].items():
        if camera_id in cameras or not isinstance(entry, dict):
            continue
        source = entry.get("source")
        zone_id = entry.get("zone_id")
        if not isinstance(source, str) or not source:
            continue
        if not source.isdecimal() and not source.lower().startswith(("rtsp://", "http://", "https://", "rtmp://")):
            if not Path(source).is_file():
                logger.warning("Skipping persisted camera %s; missing file %s", camera_id, source)
                continue
        try:
            await _register_camera(camera_id, source, zone_id)
        except Exception as error:
            logger.warning("Skipping persisted camera %s: %s", camera_id, error)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await esp32.startup()
    await restore_persisted_state()
    yield
    for analytics in list(camera_analytics.values()):
        await analytics.stop()
    for camera in list(cameras.values()):
        await camera.stop()
    await esp32.aclose()


app = FastAPI(title="CiviSense Edge API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/api/v1/pipeline", response_model=PipelineStatus)
async def pipeline_status():
    return PipelineStatus(cameras=[worker.health for worker in cameras.values()])


@app.get("/api/v1/cameras/{camera_id}/analytics")
async def camera_analytics_status(camera_id: str):
    analytics = camera_analytics.get(camera_id)
    if analytics is None:
        raise HTTPException(404, "Camera not found")
    return analytics.snapshot()


@app.put("/api/v1/cameras/{camera_id}/zone")
async def update_camera_zone(camera_id: str, payload: CameraZoneUpdate):
    worker = cameras.get(camera_id)
    analytics = camera_analytics.get(camera_id)
    if worker is None or analytics is None:
        raise HTTPException(404, "Camera not found")
    normalized = _normalize_zone_id(payload.zone_id)
    analytics.set_zone(normalized)
    worker.health.zone_id = normalized
    persist_state()
    return {"camera_id": camera_id, "zone_id": normalized}


@app.put("/api/v1/actuator/config")
async def configure_actuator(payload: ActuatorConfig):
    try:
        esp32.configure(payload.ip)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    persist_state()
    return {"configured": True, "ip": esp32.ip}


@app.get("/api/v1/actuator/status")
async def actuator_status():
    return await esp32.status()


@app.post("/api/v1/actuator/alert")
async def manually_send_actuator_alert(payload: ActuatorAlert):
    if not esp32.base_url:
        raise HTTPException(409, "Configure the ESP32 IP before activating sensors")
    delivery = await esp32.send_alert(payload.level, payload.zone, payload.count)
    if not delivery["sent"]:
        raise HTTPException(502, delivery.get("error", "ESP32 alert delivery failed"))
    return {"accepted": True, **delivery}


@app.get("/api/v1/vision/model")
async def vision_model_status():
    return {
        "loaded": person_detector is not None,
        "tracker": "centroid-mvp" if person_detector else None,
        "filename": Path(current_model_path).name if (person_detector and current_model_path) else None,
        "confidence": person_detector.confidence if person_detector else None,
        "imgsz": person_detector.imgsz if person_detector else None,
    }


async def _load_model_from_path(resolved: Path, confidence: float, imgsz: int) -> None:
    global person_detector, current_model_path
    if imgsz not in ALLOWED_IMGSZ:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    try:
        detector = await asyncio.to_thread(
            PersonDetector, str(resolved), confidence, imgsz,
        )
    except FileNotFoundError as error:
        raise HTTPException(404, str(error)) from error
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from error
    person_detector = detector
    current_model_path = str(resolved)
    _reset_all_tracking()
    persist_state()


@app.post("/api/v1/vision/model")
async def load_vision_model(payload: ModelLoadRequest):
    try:
        resolved = resolve_allowed_model_path(payload.model_path, get_allowed_model_dirs())
    except PermissionError as error:
        raise HTTPException(403, str(error)) from error
    except FileNotFoundError as error:
        raise HTTPException(404, str(error)) from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    await _load_model_from_path(resolved, payload.confidence, payload.imgsz)
    return {
        "loaded": True,
        "model_path": str(resolved),
        "filename": resolved.name,
        "confidence": payload.confidence,
        "imgsz": payload.imgsz,
        "classes": ["person"],
    }


@app.put("/api/v1/vision/model/settings")
async def update_vision_model_settings(payload: ModelSettings):
    if person_detector is None:
        raise HTTPException(409, "Load a person model before changing inference settings")
    if payload.imgsz not in ALLOWED_IMGSZ:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    person_detector.confidence = payload.confidence
    person_detector.imgsz = payload.imgsz
    persist_state()
    return {"updated": True, "confidence": payload.confidence, "imgsz": payload.imgsz}


async def save_upload(upload: UploadFile, allowed_suffixes: set[str]) -> tuple[Path, bool]:
    """Save upload with SHA-256 deduplication; returns (path, deduplicated)."""
    suffix = Path(upload.filename or "").suffix.lower()
    if suffix not in allowed_suffixes:
        raise HTTPException(415, f"Unsupported file type. Allowed: {', '.join(sorted(allowed_suffixes))}")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^a-zA-Z0-9_.-]", "_", Path(upload.filename or "upload").name)
    tmp_path = UPLOAD_DIR / f".tmp-{uuid.uuid4().hex}{suffix}"
    digest = hashlib.sha256()
    total = 0
    try:
        with tmp_path.open("wb") as file_handle:
            while chunk := await upload.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "Upload exceeds the 500 MB limit")
                digest.update(chunk)
                file_handle.write(chunk)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()

    existing = find_duplicate_upload(UPLOAD_DIR, total, digest.hexdigest())
    if existing is not None:
        tmp_path.unlink(missing_ok=True)
        return existing, True

    destination = UPLOAD_DIR / safe_name
    stem, extension = destination.stem, destination.suffix
    index = 1
    while destination.exists():
        destination = UPLOAD_DIR / f"{stem}_{index}{extension}"
        index += 1
    os.replace(tmp_path, destination)
    return destination, False


@app.get("/api/v1/uploads")
async def get_uploads():
    return list_uploads(UPLOAD_DIR, active_sources={worker.source for worker in cameras.values()})


@app.delete("/api/v1/uploads/{filename}", status_code=204)
async def delete_upload(filename: str):
    try:
        target = resolve_upload_file(UPLOAD_DIR, filename)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if not target.is_file():
        raise HTTPException(404, "Uploaded file not found")
    target_resolved = target.resolve()
    for camera_id, worker in cameras.items():
        try:
            if Path(worker.source).resolve() == target_resolved:
                raise HTTPException(409, f"File is currently in use by camera '{camera_id}'")
        except OSError:
            continue
    if current_model_path and Path(current_model_path).resolve() == target_resolved:
        raise HTTPException(409, "Model file is currently loaded")
    target.unlink()


@app.post("/api/v1/uploads/model")
async def upload_model(
    file: UploadFile = File(...),
    confidence: float = Form(0.35),
    imgsz: int = Form(960),
):
    if not 0 <= confidence <= 1:
        raise HTTPException(422, "Confidence must be between 0 and 1")
    if imgsz not in ALLOWED_IMGSZ:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    path, deduplicated = await save_upload(file, MODEL_SUFFIXES)
    try:
        await _load_model_from_path(path, confidence, imgsz)
    except HTTPException:
        if not deduplicated:
            path.unlink(missing_ok=True)
        raise
    except Exception as error:
        if not deduplicated:
            path.unlink(missing_ok=True)
        raise HTTPException(422, f"Could not load model: {error}") from error
    return {
        "loaded": True,
        "filename": path.name,
        "deduplicated": deduplicated,
        "confidence": confidence,
        "imgsz": imgsz,
    }


@app.post("/api/v1/uploads/model/select")
async def select_uploaded_model(payload: UploadModelSelectRequest):
    if payload.imgsz not in ALLOWED_IMGSZ:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    try:
        target = resolve_upload_file(UPLOAD_DIR, payload.filename)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if not target.is_file():
        raise HTTPException(404, "Uploaded model not found")
    if target.suffix.lower() not in MODEL_SUFFIXES:
        raise HTTPException(422, "Selected file is not a supported model")
    await _load_model_from_path(target, payload.confidence, payload.imgsz)
    return {
        "loaded": True,
        "filename": target.name,
        "confidence": payload.confidence,
        "imgsz": payload.imgsz,
    }


@app.post("/api/v1/uploads/video", status_code=201)
async def upload_video(
    file: UploadFile = File(...),
    camera_id: str = Form(...),
    zone_id: str = Form("platform"),
):
    if not re.fullmatch(r"[\w-]{1,64}", camera_id):
        raise HTTPException(422, "Camera ID may contain letters, numbers, underscores, and hyphens")
    if camera_id in cameras:
        raise HTTPException(409, "Camera ID already exists")
    path, deduplicated = await save_upload(file, VIDEO_SUFFIXES)
    await _register_camera(camera_id, str(path), zone_id)
    persist_state()
    return {
        "camera_id": camera_id,
        "filename": path.name,
        "deduplicated": deduplicated,
        "zone_id": _normalize_zone_id(zone_id),
        "status": "STARTING",
    }


@app.post("/api/v1/uploads/video/select", status_code=201)
async def select_uploaded_video(payload: UploadVideoSelectRequest):
    if payload.camera_id in cameras:
        raise HTTPException(409, "Camera ID already exists")
    try:
        target = resolve_upload_file(UPLOAD_DIR, payload.filename)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if not target.is_file():
        raise HTTPException(404, "Uploaded video not found")
    if target.suffix.lower() not in VIDEO_SUFFIXES:
        raise HTTPException(422, "Selected file is not a supported video")
    await _register_camera(payload.camera_id, str(target), payload.zone_id)
    persist_state()
    return {
        "camera_id": payload.camera_id,
        "filename": target.name,
        "zone_id": _normalize_zone_id(payload.zone_id),
        "status": "STARTING",
    }


@app.post("/api/v1/cameras/{camera_id}/analyze")
async def analyze_latest_frame(camera_id: str, zone_id: str | None = None):
    worker = cameras.get(camera_id)
    if worker is None:
        raise HTTPException(404, "Camera not found")
    if person_detector is None:
        raise HTTPException(503, "No person detection model loaded")
    frame = worker.latest_frame()
    if frame is None:
        raise HTTPException(503, "Camera has not produced a frame yet")

    analytics = camera_analytics.get(camera_id)
    requested_zone = _normalize_zone_id(zone_id)
    if analytics is not None and (requested_zone is None or requested_zone == analytics.zone_id):
        effective_zone = analytics.zone_id
        try:
            async with analytics.detect_lock:
                detections = await asyncio.to_thread(
                    person_detector.detect, frame.copy(), effective_zone, zone_geometry, analytics.tracker,
                )
        except Exception as error:
            raise HTTPException(500, f"Frame analysis failed: {error}") from error
    else:
        effective_zone = requested_zone
        tracker = trackers.setdefault(f"{camera_id}:{effective_zone or ''}", CentroidTracker())
        try:
            detections = await asyncio.to_thread(
                person_detector.detect, frame.copy(), effective_zone, zone_geometry, tracker,
            )
        except Exception as error:
            raise HTTPException(500, f"Frame analysis failed: {error}") from error

    return {
        "camera_id": camera_id,
        "zone_id": effective_zone,
        "detection_count": len(detections),
        "detections": [detection.model_dump() for detection in detections],
    }


@app.get("/api/v1/cameras/{camera_id}/stream")
async def stream_camera(camera_id: str):
    worker = cameras.get(camera_id)
    if worker is None:
        raise HTTPException(404, "Camera not found")

    async def frames():
        while camera_id in cameras:
            frame = worker.latest_frame()
            if frame is not None:
                annotated = frame.copy()
                analytics = camera_analytics.get(camera_id)
                for detection in analytics.detections if analytics else []:
                    x1, y1, x2, y2 = (int(value) for value in detection.box_xyxy)
                    cv2.rectangle(annotated, (x1, y1), (x2, y2), (48, 220, 91), 2)
                    label = f"ID {detection.track_id} · {detection.confidence:.2f}"
                    cv2.putText(
                        annotated,
                        label,
                        (x1, max(18, y1 - 7)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.55,
                        (48, 220, 91),
                        2,
                        cv2.LINE_AA,
                    )
                ok, encoded = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if ok:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + encoded.tobytes() + b"\r\n"
            await asyncio.sleep(0.2)

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame")


@app.get("/api/v1/cameras/{camera_id}/snapshot")
async def camera_snapshot(camera_id: str):
    worker = cameras.get(camera_id)
    if worker is None:
        raise HTTPException(404, "Camera not found")
    frame = worker.latest_frame()
    if frame is None:
        raise HTTPException(503, "Camera has not produced a frame yet")
    ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise HTTPException(500, "Could not encode frame")
    return Response(content=encoded.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.put("/api/v1/simulation/telemetry")
async def update_simulation(payload: SimulationTelemetry):
    latest_simulation.update(connected=True, telemetry=payload.model_dump())
    return {"accepted": True, "mode": "simulation"}


@app.get("/api/v1/simulation/telemetry")
async def get_simulation():
    return latest_simulation


@app.put("/api/v1/zones/{zone_id}/calibration")
async def calibrate_zone(zone_id: str, payload: ZoneCalibration):
    if zone_id != payload.zone_id:
        raise HTTPException(422, "Path zone_id must match payload zone_id")
    try:
        zone_geometry.set_calibration(payload)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    persist_state()
    return {"zone_id": zone_id, "calibrated": True, "area_sqm": payload.area_sqm}


@app.put("/api/v1/zones/{zone_id}/roi")
async def configure_roi(zone_id: str, payload: ZoneROI):
    if zone_id != payload.zone_id:
        raise HTTPException(422, "Path zone_id must match payload zone_id")
    try:
        zone_geometry.set_roi(payload)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    persist_state()
    return {"zone_id": zone_id, "roi_configured": True}


@app.get("/api/v1/zones")
async def list_zones():
    return [
        {
            "zone_id": zone_id,
            "calibrated": geometry.calibration is not None,
            "roi_configured": geometry.roi is not None,
            "area_sqm": geometry.calibration.area_sqm if geometry.calibration else None,
        }
        for zone_id, geometry in zone_geometry.zones.items()
    ]


@app.get("/api/v1/zones/{zone_id}/project")
async def project_point(zone_id: str, x: float, y: float):
    try:
        ground_x, ground_y = zone_geometry.project(zone_id, (x, y))
    except KeyError as error:
        raise HTTPException(404, "Zone has no calibration") from error
    return {
        "zone_id": zone_id,
        "image_point": {"x": x, "y": y},
        "ground_point_m": {"x": ground_x, "y": ground_y},
    }


@app.post("/api/v1/cameras", status_code=201)
async def add_camera(payload: CameraCreate):
    if payload.camera_id in cameras:
        raise HTTPException(409, "Camera ID already exists")
    worker = await _register_camera(payload.camera_id, payload.source, payload.zone_id)
    persist_state()
    return worker.health


@app.delete("/api/v1/cameras/{camera_id}", status_code=204)
async def remove_camera(camera_id: str, delete_upload: bool = False):
    worker = cameras.pop(camera_id, None)
    if worker is None:
        raise HTTPException(404, "Camera not found")
    analytics = camera_analytics.pop(camera_id, None)
    if analytics:
        await analytics.stop()
    await worker.stop()
    persist_state()

    if delete_upload:
        try:
            source_path = Path(worker.source).resolve()
            upload_root = UPLOAD_DIR.resolve()
        except OSError:
            return
        if source_path.parent == upload_root and source_path.is_file():
            still_used = any(
                Path(other.source).resolve() == source_path
                for other in cameras.values()
                if other.source
            )
            if not still_used:
                source_path.unlink(missing_ok=True)


if (FRONTEND_DIST / "index.html").is_file() and os.getenv("CIVISENSE_SERVE_FRONTEND", "1") != "0":
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_frontend(full_path: str):
        if full_path.startswith("api/") or full_path == "api" or full_path == "health":
            raise HTTPException(404, "Not found")
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            dist_root = FRONTEND_DIST.resolve()
            if candidate.is_relative_to(dist_root) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
