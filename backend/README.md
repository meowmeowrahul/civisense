# CiviSense edge backend

Python 3.11+ local FastAPI service. Camera frames are processed in memory. Files uploaded through the dashboard are stored under `backend/uploads/` for replay/model use; they are ignored by Git.

```sh
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

OpenAPI docs are at `/docs`. Register a local device index, file, or RTSP URL with `POST /api/v1/cameras`, for example `{"camera_id":"entrance","source":"0"}`. Inspect current camera states and the planned pipeline stages at `GET /api/v1/pipeline`.

The capture loop reconnects on read failure and checks luminance, Laplacian sharpness, and repeated frames. The thresholds are starter defaults and need calibration against the target camera and scene. Movement analysis, density/trend risk, and alerting remain the next pipeline layers.

## Enable person detection

Install the optional detector dependency and provide a local Ultralytics-compatible weights file (for example, a person-detection ONNX/PT model already present on the edge device):

```sh
pip install -r requirements-vision.txt
```

Load the model with `POST /api/v1/vision/model` and body `{"model_path":"/absolute/path/to/weights.pt","confidence":0.35,"imgsz":960}`. Inference image size accepts 640, 960, or 1280 and defaults to 960. Larger values can improve small/distant person detection at the cost of inference speed and memory. The service only loads an existing local file. After registering a camera, call `POST /api/v1/cameras/{camera_id}/analyze?zone_id=platform` to analyze its latest frame. Results include person boxes, confidence, a short-lived track ID, foot point, and calibrated ground point when that zone has calibration configured. `GET /api/v1/vision/model` reports whether a model is loaded.

The included centroid tracker is a lightweight MVP for visualization and may lose identities during occlusion or dense crossings. It is not a substitute for a production multi-object tracker. Each camera now runs a background inference loop targeting 5 FPS; actual speed depends on the edge device, model, and configured image size. `GET /api/v1/cameras/{camera_id}/analytics` exposes counts, calibrated density, alert level, recent net inflow, and a linear time-to-Level-2 estimate. The live stream reuses these detections, avoiding duplicate inference for the video overlay.

The dashboard's **Vision setup** panel can upload model files (`.pt`, `.onnx`, `.engine`) and replay clips (`.mp4`, `.avi`, `.mov`, `.mkv`), each up to 500 MB. Replay uploads create a camera automatically. Model upload requires the optional `requirements-vision.txt` dependencies. The live dashboard view reads `/api/v1/cameras/{camera_id}/stream` as an MJPEG stream and overlays green person boxes when a model is loaded. Choose **Play demo** to switch to the synthetic floor plan and its statistics.

## Configure a zone for vision processing

Set the monitored image polygon (coordinates are in source-frame pixels):

```json
PUT /api/v1/zones/platform/roi
{
  "zone_id": "platform",
  "polygon": [[120, 80], [980, 80], [1120, 680], [60, 680]]
}
```

Calibrate the same zone by pairing four image points with their measured floor coordinates in metres. Keep both point lists in the same corner order:

```json
PUT /api/v1/zones/platform/calibration
{
  "zone_id": "platform",
  "image_points": [[120, 80], [980, 80], [1120, 680], [60, 680]],
  "ground_points_m": [[0, 0], [12, 0], [12, 8], [0, 8]],
  "area_sqm": 96
}
```

`GET /api/v1/zones` reports which zones have ROI and calibration configured. `GET /api/v1/zones/platform/project?x=500&y=300` projects an image coordinate onto the calibrated ground plane. Zone settings currently live in memory and reset when the API restarts; detection uses the ROI and analytics uses the homography, area, and density thresholds.

## ESP32 alert delivery

Set the ESP32 address in the dashboard's **ESP32 alert unit** panel or with `PUT /api/v1/actuator/config` and body `{"ip":"192.168.1.42"}`. When a camera's confirmed density alert level changes, the backend calls `GET http://<ip>/alert?level=2&zone=<zone_id>&count=<people>` (the zone and level are dynamic). Escalation requires three consecutive inference samples; clearing/de-escalation requires five. The dashboard polls `GET /api/v1/actuator/status`, which proxies the ESP32 `/status` response, including `level` and `acked`.

The ESP32 endpoint should return a successful HTTP status for `/alert` and JSON from `/status`, for example `{"level":2,"acked":false}`. Delivery failures are recorded and shown in the dashboard; the backend does not retry automatically yet.
