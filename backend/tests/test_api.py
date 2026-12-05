import asyncio
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import main
from app.actuator import Esp32Actuator
from app.storage import StateStore
from app.vision import ZoneGeometryStore


def _make_mp4_bytes(tmp_path) -> bytes:
    clip = tmp_path / "seed.mp4"
    writer = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"mp4v"), 15.0, (96, 72))
    assert writer.isOpened()
    try:
        for i in range(4):
            frame = np.full((72, 96, 3), 90 + i * 20, dtype=np.uint8)
            writer.write(frame)
    finally:
        writer.release()
    return clip.read_bytes()


@pytest.fixture()
def isolated_app(tmp_path, monkeypatch):
    uploads = tmp_path / "uploads"
    uploads.mkdir()
    state_file = tmp_path / "data" / "state.json"

    monkeypatch.setattr(main, "UPLOAD_DIR", uploads)
    monkeypatch.setattr(main, "STATE_FILE", state_file)
    monkeypatch.setattr(main, "state_store", StateStore(state_file))
    monkeypatch.setattr(main, "zone_geometry", ZoneGeometryStore())
    monkeypatch.setattr(main, "cameras", {})
    monkeypatch.setattr(main, "camera_analytics", {})
    monkeypatch.setattr(main, "trackers", {})
    monkeypatch.setattr(main, "person_detector", None)
    monkeypatch.setattr(main, "current_model_path", None)
    monkeypatch.setattr(main, "esp32", Esp32Actuator())

    with TestClient(main.app) as client:
        yield client, uploads, state_file


def test_health_and_zones_roundtrip_and_persistence(isolated_app):
    client, _, state_file = isolated_app
    assert client.get("/health").json() == {"status": "ok"}

    roi_resp = client.put(
        "/api/v1/zones/platform/roi",
        json={"zone_id": "platform", "polygon": [[0, 0], [100, 0], [100, 100], [0, 100]]},
    )
    assert roi_resp.status_code == 200

    cal_resp = client.put(
        "/api/v1/zones/platform/calibration",
        json={
            "zone_id": "platform",
            "image_points": [[0, 0], [100, 0], [100, 100], [0, 100]],
            "ground_points_m": [[0, 0], [10, 0], [10, 10], [0, 10]],
            "area_sqm": 100,
        },
    )
    assert cal_resp.status_code == 200
    assert state_file.exists()

    proj = client.get("/api/v1/zones/platform/project?x=50&y=50")
    assert proj.status_code == 200
    assert proj.json()["ground_point_m"]["x"] == pytest.approx(5.0, abs=1e-2)

    # Clear in-memory store and verify restore_persisted_state reloads it.
    main.zone_geometry.zones.clear()
    asyncio.run(main.restore_persisted_state())
    assert "platform" in main.zone_geometry.zones


def test_upload_deduplication_zone_switch_and_delete(isolated_app, tmp_path):
    client, uploads, _ = isolated_app
    video_bytes = _make_mp4_bytes(tmp_path)

    resp1 = client.post(
        "/api/v1/uploads/video",
        data={"camera_id": "cam-a", "zone_id": "platform"},
        files={"file": ("clip.mp4", video_bytes, "video/mp4")},
    )
    assert resp1.status_code == 201
    assert resp1.json()["deduplicated"] is False

    # Identical content uploaded under another name deduplicates to existing file.
    resp2 = client.post(
        "/api/v1/uploads/video",
        data={"camera_id": "cam-b", "zone_id": "concourse"},
        files={"file": ("clip_copy.mp4", video_bytes, "video/mp4")},
    )
    assert resp2.status_code == 201
    assert resp2.json()["deduplicated"] is True
    assert resp2.json()["filename"] == "clip.mp4"
    assert len(list(uploads.iterdir())) == 1

    # Switch cam-a zone via API.
    zone_resp = client.put("/api/v1/cameras/cam-a/zone", json={"zone_id": "concourse"})
    assert zone_resp.status_code == 200
    assert zone_resp.json()["zone_id"] == "concourse"
    assert main.camera_analytics["cam-a"].zone_id == "concourse"

    # Snapshot endpoint returns JPEG frame once camera has a frame.
    main.cameras["cam-a"].frame = np.zeros((72, 96, 3), dtype=np.uint8)
    snap_resp = client.get("/api/v1/cameras/cam-a/snapshot")
    assert snap_resp.status_code == 200
    assert snap_resp.headers["content-type"] == "image/jpeg"

    # Cannot delete file while cameras are using it.
    del_conflict = client.delete("/api/v1/uploads/clip.mp4")
    assert del_conflict.status_code == 409

    # Path traversal is rejected in both path params and JSON filenames.
    assert client.delete("/api/v1/uploads/..%5Csecret.txt").status_code == 422
    assert client.post(
        "/api/v1/uploads/video/select",
        json={"filename": "../secret.mp4", "camera_id": "cam-bad", "zone_id": "platform"},
    ).status_code == 422

    # Remove cameras, then reuse via select and finally delete.
    assert client.delete("/api/v1/cameras/cam-a").status_code == 204
    assert client.delete("/api/v1/cameras/cam-b").status_code == 204

    sel = client.post(
        "/api/v1/uploads/video/select",
        json={"filename": "clip.mp4", "camera_id": "cam-c", "zone_id": "platform"},
    )
    assert sel.status_code == 201
    assert client.delete("/api/v1/cameras/cam-c").status_code == 204
    assert client.delete("/api/v1/uploads/clip.mp4").status_code == 204
    assert list(uploads.iterdir()) == []


def test_model_allowlist_and_actuator_ssrf(isolated_app, tmp_path):
    client, _, _ = isolated_app
    outside_model = tmp_path / "evil.pt"
    outside_model.write_bytes(b"not-a-model")

    resp = client.post("/api/v1/vision/model", json={"model_path": str(outside_model)})
    assert resp.status_code == 403

    assert client.put("/api/v1/actuator/config", json={"ip": "127.0.0.1"}).status_code == 422
    assert client.put("/api/v1/actuator/config", json={"ip": "169.254.169.254"}).status_code == 422
    ok = client.put("/api/v1/actuator/config", json={"ip": "192.168.1.50"})
    assert ok.status_code == 200
    assert ok.json()["ip"] == "192.168.1.50"
