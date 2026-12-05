"""Local JSON state persistence and upload storage helpers."""

from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

MODEL_SUFFIXES = {".pt", ".onnx", ".engine"}
VIDEO_SUFFIXES = {".mp4", ".avi", ".mov", ".mkv"}


def compute_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    """Compute hex SHA-256 digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def find_duplicate_upload(upload_dir: Path, size_bytes: int, sha256_hex: str) -> Path | None:
    """Return an existing file in upload_dir matching both size and SHA-256."""
    if not upload_dir.exists():
        return None
    for candidate in sorted(upload_dir.iterdir()):
        if not candidate.is_file() or candidate.name.startswith(".tmp-"):
            continue
        try:
            if candidate.stat().st_size == size_bytes and compute_sha256(candidate) == sha256_hex:
                return candidate
        except OSError:
            continue
    return None


def resolve_upload_file(upload_dir: Path, filename: str) -> Path:
    """Resolve a filename strictly inside upload_dir without path traversal."""
    if not filename or "/" in filename or "\\" in filename or filename in {".", ".."}:
        raise ValueError("Invalid upload filename")
    base = upload_dir.resolve()
    target = (base / filename).resolve()
    if target.parent != base:
        raise ValueError("Invalid upload filename")
    return target


def list_uploads(upload_dir: Path, active_sources: set[str] | None = None) -> dict[str, list[dict[str, Any]]]:
    """List uploaded model and video files sorted newest first."""
    models: list[dict[str, Any]] = []
    videos: list[dict[str, Any]] = []
    if not upload_dir.exists():
        return {"models": models, "videos": videos}

    active_resolved: set[Path] = set()
    for src in active_sources or set():
        try:
            active_resolved.add(Path(src).resolve())
        except OSError:
            pass

    entries = sorted(
        (p for p in upload_dir.iterdir() if p.is_file() and not p.name.startswith(".tmp-")),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for path in entries:
        suffix = path.suffix.lower()
        stat = path.stat()
        item = {
            "filename": path.name,
            "size_bytes": stat.st_size,
            "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=UTC).isoformat(),
            "in_use": path.resolve() in active_resolved,
        }
        if suffix in MODEL_SUFFIXES:
            models.append(item)
        elif suffix in VIDEO_SUFFIXES:
            videos.append(item)
    return {"models": models, "videos": videos}


def resolve_allowed_model_path(raw_path: str, allowed_dirs: list[Path]) -> Path:
    """Resolve a model path and enforce that it resides inside an allowlisted directory."""
    candidate = Path(raw_path).expanduser()
    resolved_dirs = [directory.resolve() for directory in allowed_dirs]
    if not candidate.is_absolute() and resolved_dirs:
        candidate = resolved_dirs[0] / candidate
    resolved = candidate.resolve()
    if not any(resolved.is_relative_to(directory) for directory in resolved_dirs):
        raise PermissionError(
            "Model path must reside inside the configured uploads or allowlisted model directory"
        )
    if not resolved.is_file():
        raise FileNotFoundError(f"Model weights not found: {resolved}")
    if resolved.suffix.lower() not in MODEL_SUFFIXES:
        raise ValueError(f"Unsupported model format: {resolved.suffix}")
    return resolved


class StateStore:
    """Atomic JSON persistence for zones, cameras, model config, and ESP32 settings."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def load(self) -> dict[str, Any]:
        if not self.path.exists():
            return {"zones": {}, "cameras": {}, "actuator": {}, "model": None}
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            logger.warning("Failed to load persisted state from %s: %s", self.path, error)
            return {"zones": {}, "cameras": {}, "actuator": {}, "model": None}
        if not isinstance(data, dict):
            return {"zones": {}, "cameras": {}, "actuator": {}, "model": None}
        return {
            "zones": data.get("zones") if isinstance(data.get("zones"), dict) else {},
            "cameras": data.get("cameras") if isinstance(data.get("cameras"), dict) else {},
            "actuator": data.get("actuator") if isinstance(data.get("actuator"), dict) else {},
            "model": data.get("model") if isinstance(data.get("model"), dict) else None,
        }

    def save(self, state: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.path.with_name(f".{self.path.name}.tmp-{os.getpid()}")
        try:
            tmp_path.write_text(json.dumps(state, indent=2, sort_keys=True), encoding="utf-8")
            os.replace(tmp_path, self.path)
        finally:
            tmp_path.unlink(missing_ok=True)
