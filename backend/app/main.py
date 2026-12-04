from contextlib import asynccontextmanager
import asyncio
from pathlib import Path
import re

import cv2
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

if __package__:
    from .analytics import CameraAnalyticsWorker
    from .actuator import Esp32Actuator
    from .camera import CameraWorker
    from .detector import CentroidTracker, PersonDetector
    from .schemas import ActuatorAlert, ActuatorConfig, CameraCreate, ModelLoadRequest, ModelSettings, PipelineStatus, SimulationTelemetry, ZoneCalibration, ZoneROI
    from .vision import ZoneGeometryStore
else:  # Also support `uvicorn main:app` from inside backend/.
    from analytics import CameraAnalyticsWorker
    from actuator import Esp32Actuator
    from camera import CameraWorker
    from detector import CentroidTracker, PersonDetector
    from schemas import ActuatorAlert, ActuatorConfig, CameraCreate, ModelLoadRequest, ModelSettings, PipelineStatus, SimulationTelemetry, ZoneCalibration, ZoneROI
    from vision import ZoneGeometryStore

cameras: dict[str, CameraWorker] = {}
latest_simulation: dict = {"connected": False, "telemetry": None}
zone_geometry = ZoneGeometryStore()
person_detector: PersonDetector | None = None
trackers: dict[str, CentroidTracker] = {}
camera_analytics: dict[str, CameraAnalyticsWorker] = {}
esp32 = Esp32Actuator()
UPLOAD_DIR = Path(__file__).resolve().parents[1] / "uploads"
MAX_UPLOAD_BYTES = 500 * 1024 * 1024


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    for analytics in list(camera_analytics.values()):
        await analytics.stop()
    for camera in list(cameras.values()):
        await camera.stop()


app = FastAPI(title="CiviSense Edge API", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                   allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/api/v1/pipeline", response_model=PipelineStatus)
async def pipeline_status():
    return PipelineStatus(cameras=[worker.health for worker in cameras.values()])


async def start_camera_analytics(camera_id: str, zone_id: str | None) -> None:
    camera_analytics[camera_id] = CameraAnalyticsWorker(
        camera_id, zone_id, cameras[camera_id], zone_geometry, lambda: person_detector,
        esp32.send_alert,
    )
    await camera_analytics[camera_id].start()


@app.get("/api/v1/cameras/{camera_id}/analytics")
async def camera_analytics_status(camera_id: str):
    analytics = camera_analytics.get(camera_id)
    if analytics is None:
        raise HTTPException(404, "Camera not found")
    return analytics.snapshot()


@app.put("/api/v1/actuator/config")
async def configure_actuator(payload: ActuatorConfig):
    try:
        esp32.configure(payload.ip)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {"configured": True, "ip": payload.ip}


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
    return {"loaded": person_detector is not None,
            "tracker": "centroid-mvp" if person_detector else None}


@app.post("/api/v1/vision/model")
async def load_vision_model(payload: ModelLoadRequest):
    global person_detector
    try:
        detector = await asyncio.to_thread(
            PersonDetector, payload.model_path, payload.confidence, payload.imgsz,
        )
    except FileNotFoundError as error:
        raise HTTPException(404, str(error)) from error
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from error
    person_detector = detector
    trackers.clear()
    return {"loaded": True, "model_path": payload.model_path,
            "confidence": payload.confidence, "imgsz": payload.imgsz, "classes": ["person"]}


@app.put("/api/v1/vision/model/settings")
async def update_vision_model_settings(payload: ModelSettings):
    if person_detector is None:
        raise HTTPException(409, "Load a person model before changing inference settings")
    if payload.imgsz not in {640, 960, 1280}:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    person_detector.confidence = payload.confidence
    person_detector.imgsz = payload.imgsz
    return {"updated": True, "confidence": payload.confidence, "imgsz": payload.imgsz}


async def save_upload(upload: UploadFile, allowed_suffixes: set[str]) -> Path:
    suffix = Path(upload.filename or "").suffix.lower()
    if suffix not in allowed_suffixes:
        raise HTTPException(415, f"Unsupported file type. Allowed: {', '.join(sorted(allowed_suffixes))}")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^a-zA-Z0-9_.-]", "_", Path(upload.filename or "upload").name)
    destination = UPLOAD_DIR / safe_name
    stem, extension = destination.stem, destination.suffix
    index = 1
    while destination.exists():
        destination = UPLOAD_DIR / f"{stem}_{index}{extension}"
        index += 1
    total = 0
    try:
        with destination.open("wb") as file_handle:
            while chunk := await upload.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "Upload exceeds the 500 MB limit")
                file_handle.write(chunk)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()
    return destination


@app.post("/api/v1/uploads/model")
async def upload_model(file: UploadFile = File(...), confidence: float = Form(0.35),
                       imgsz: int = Form(960)):
    global person_detector
    import asyncio

    if not 0 <= confidence <= 1:
        raise HTTPException(422, "Confidence must be between 0 and 1")
    if imgsz not in {640, 960, 1280}:
        raise HTTPException(422, "Image size must be 640, 960, or 1280")
    path = await save_upload(file, {".pt", ".onnx", ".engine"})
    try:
        person_detector = await asyncio.to_thread(PersonDetector, str(path), confidence, imgsz)
    except Exception as error:
        path.unlink(missing_ok=True)
        if isinstance(error, RuntimeError):
            raise HTTPException(503, str(error)) from error
        raise HTTPException(422, f"Could not load model: {error}") from error
    trackers.clear()
    return {"loaded": True, "filename": path.name, "confidence": confidence, "imgsz": imgsz}


@app.post("/api/v1/uploads/video", status_code=201)
async def upload_video(file: UploadFile = File(...), camera_id: str = Form(...),
                       zone_id: str = Form("platform")):
    if not re.fullmatch(r"[\w-]{1,64}", camera_id):
        raise HTTPException(422, "Camera ID may contain letters, numbers, underscores, and hyphens")
    if camera_id in cameras:
        raise HTTPException(409, "Camera ID already exists")
    path = await save_upload(file, {".mp4", ".avi", ".mov", ".mkv"})
    worker = CameraWorker(camera_id, str(path))
    cameras[camera_id] = worker
    await worker.start()
    await start_camera_analytics(camera_id, zone_id)
    return {"camera_id": camera_id, "filename": path.name, "status": "STARTING"}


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
    tracker = trackers.setdefault(camera_id, CentroidTracker())
    try:
        detections = await asyncio.to_thread(
            person_detector.detect, frame, zone_id, zone_geometry, tracker,
        )
    except Exception as error:
        raise HTTPException(500, f"Frame analysis failed: {error}") from error
    return {"camera_id": camera_id, "zone_id": zone_id,
            "detection_count": len(detections),
            "detections": [detection.model_dump() for detection in detections]}


@app.get("/api/v1/cameras/{camera_id}/stream")
async def stream_camera(camera_id: str, zone_id: str | None = None):
    worker = cameras.get(camera_id)
    if worker is None:
        raise HTTPException(404, "Camera not found")

    async def frames():
        import asyncio

        while camera_id in cameras:
            frame = worker.latest_frame()
            if frame is not None:
                annotated = frame.copy()
                analytics = camera_analytics.get(camera_id)
                for detection in analytics.detections if analytics else []:
                    x1, y1, x2, y2 = (int(value) for value in detection.box_xyxy)
                    cv2.rectangle(annotated, (x1, y1), (x2, y2), (48, 220, 91), 2)
                    label = f"ID {detection.track_id} · {detection.confidence:.2f}"
                    cv2.putText(annotated, label, (x1, max(18, y1 - 7)),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.55, (48, 220, 91), 2,
                                cv2.LINE_AA)
                ok, encoded = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if ok:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + encoded.tobytes() + b"\r\n"
            await asyncio.sleep(0.2)

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame")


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
    return {"zone_id": zone_id, "calibrated": True, "area_sqm": payload.area_sqm}


@app.put("/api/v1/zones/{zone_id}/roi")
async def configure_roi(zone_id: str, payload: ZoneROI):
    if zone_id != payload.zone_id:
        raise HTTPException(422, "Path zone_id must match payload zone_id")
    try:
        zone_geometry.set_roi(payload)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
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
    return {"zone_id": zone_id, "image_point": {"x": x, "y": y},
            "ground_point_m": {"x": ground_x, "y": ground_y}}


@app.post("/api/v1/cameras", status_code=201)
async def add_camera(payload: CameraCreate):
    if payload.camera_id in cameras:
        raise HTTPException(409, "Camera ID already exists")
    worker = CameraWorker(payload.camera_id, payload.source)
    cameras[payload.camera_id] = worker
    await worker.start()
    await start_camera_analytics(payload.camera_id, payload.zone_id)
    return worker.health


@app.delete("/api/v1/cameras/{camera_id}", status_code=204)
async def remove_camera(camera_id: str):
    worker = cameras.pop(camera_id, None)
    if worker is None:
        raise HTTPException(404, "Camera not found")
    analytics = camera_analytics.pop(camera_id, None)
    if analytics:
        await analytics.stop()
    await worker.stop()
