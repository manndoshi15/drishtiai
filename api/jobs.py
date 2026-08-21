"""Background job runner. Wraps pipeline.run_pipeline in a FastAPI
BackgroundTask and writes progress to SQLite after each stage, so
ProcessingView polls real state instead of a spinner.
"""

from __future__ import annotations

import re
import time
import traceback
import uuid
from pathlib import Path

from . import db

ROOT = Path(__file__).resolve().parent.parent
UPLOADS_DIR = ROOT / "data" / "uploads"
DEFAULT_CONFIG = ROOT / "pipeline" / "config.yaml"

STAGES = [
    "Reading video",
    "Stabilizing",
    "Filtering noise",
    "Detecting seats",
    "Measuring motion",
    "Scoring activity",
    "Segmenting events",
    "Detecting objects",
    "Extracting clips",
    "Building analytics",
]
STAGE_INDEX = {name: i for i, name in enumerate(STAGES)}


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or "room"


def build_assignments(job_id: str, saved_files: list[dict], assignments_in: list[dict], label: str) -> dict:
    """assignments_in: [{"fileName","room","camera"}], saved_files carries
    the on-disk path for each fileName (files[] and assignments[] arrive
    as parallel arrays from the multipart upload)."""
    by_file = {f["fileName"]: f["path"] for f in saved_files}

    rooms_order: list[str] = []
    rooms_by_key: dict[str, dict] = {}
    seen_room_ids = set()

    for a in assignments_in:
        room_name = a["room"].strip()
        key = room_name.lower()
        if key not in rooms_by_key:
            room_id = _slugify(room_name)
            base_id = room_id
            n = 2
            while room_id in seen_room_ids:
                room_id = f"{base_id}-{n}"
                n += 1
            seen_room_ids.add(room_id)
            rooms_by_key[key] = {"room_id": room_id, "label": room_name, "cameras": []}
            rooms_order.append(key)

        room = rooms_by_key[key]
        cam_index = len(room["cameras"])
        camera_label = a.get("camera") or f"Camera {cam_index + 1}"
        room["cameras"].append(
            {
                "camera_id": f"{room['room_id']}-cam-{chr(ord('a') + cam_index)}",
                "label": camera_label,
                "video_path": by_file[a["fileName"]],
                "is_primary": cam_index == 0,
            }
        )

    return {
        "session_id": job_id,
        "label": label or "Untitled session",
        "date": time.strftime("%Y-%m-%d"),
        "rooms": [rooms_by_key[k] for k in rooms_order],
    }


def save_uploaded_files(job_id: str, files: list) -> list[dict]:
    """files: list of (filename, SpooledTemporaryFile-like) from FastAPI's
    UploadFile. Streams to disk under data/uploads/{job_id}/ rather than
    holding multi-GB uploads in memory."""
    job_dir = UPLOADS_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    saved = []
    for upload in files:
        dest = job_dir / upload.filename
        with open(dest, "wb") as out:
            while True:
                chunk = upload.file.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
        saved.append({"fileName": upload.filename, "path": str(dest.as_posix()), "size": dest.stat().st_size})
    return saved


API_BASE = "http://localhost:8000"  # matches api/main.py's uvicorn bind; see SPEC.md VITE_API for the frontend side


def rewrite_public_urls(session: dict, job_id: str) -> None:
    """The pipeline works entirely in local filesystem paths (that's what
    cv2 needs); a browser can't load those (`file://...` is refused, and
    VideoPane.jsx reads camera.video_path directly into <video src=...>
    with zero adaptation). Rewrite in place, after processing, to the
    URLs api/main.py actually serves -- keeps the pipeline package itself
    free of any HTTP concern."""
    for room in session.get("rooms", []):
        for camera in room.get("cameras", []):
            filename = Path(camera["video_path"]).name
            camera["video_path"] = f"{API_BASE}/api/videos/{job_id}/{filename}"
            if camera.get("reference_frame"):
                camera["reference_frame"] = f"{API_BASE}/api/frames/{camera['reference_frame']}"
        if room.get("heatmap"):
            room["heatmap"] = f"{API_BASE}/api/frames/{room['heatmap']}"


def run_job(job_id: str, assignments: dict, fast: bool = False) -> None:
    from pipeline import run as pipeline_run

    out_path = ROOT / "data" / "results" / f"{job_id}.json"

    def progress_cb(stage: str, room_id: str | None, room_progress: float) -> None:
        stage_i = STAGE_INDEX.get(stage, 0)
        overall = (stage_i + room_progress) / len(STAGES)
        db.update_job_stage(job_id, stage, room_id, room_progress, min(0.99, overall))

    try:
        result = pipeline_run.run_pipeline(
            assignments,
            DEFAULT_CONFIG,
            out_path,
            fast=fast,
            use_cache=True,
            progress_cb=progress_cb,
        )
        rewrite_public_urls(result["session"], job_id)
        db.complete_job(job_id, result["session"])
    except Exception:
        db.fail_job(job_id, traceback.format_exc())


def new_job_id() -> str:
    return f"job-{uuid.uuid4().hex[:12]}"
