"""The single ML integration used by the Drishti backend.

pipeline_basci runs in a subprocess because both projects use the top-level
Python package name ``pipeline``.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

from pipeline import assemble

ROOT = Path(__file__).resolve().parent.parent


def run(assignments: dict, config_path: Path, output_path: Path, fast: bool, use_cache: bool, progress_cb) -> dict:
    return _run_developer(assignments, output_path, progress_cb, fast=fast)


def _run_developer(assignments: dict, output_path: Path, progress_cb, fast: bool = False) -> dict:
    legacy_root = Path(os.getenv("DEVELOPER_PIPELINE_ROOT", str(ROOT / "pipeline_basci"))).resolve()
    if not (legacy_root / "pipeline" / "pipeline_runner.py").is_file():
        raise FileNotFoundError(f"Developer pipeline runner not found: {legacy_root}")

    detector = os.getenv("ML_DETECTOR", "yolov8s")
    vlm_model = "none" if fast else os.getenv("ML_VLM_MODEL", "qwen3-vl-4b-instruct")
    device = os.getenv("ML_DEVICE", "cuda")
    lm_studio_url = os.getenv("LM_STUDIO_URL", "http://localhost:1235/v1")
    vlm_timeout = float(os.getenv("ML_VLM_TIMEOUT", "15"))
    vlm_retries = int(os.getenv("ML_VLM_RETRIES", "0"))
    vlm_keyframes = int(os.getenv("ML_VLM_MAX_KEYFRAMES", "1"))
    rooms = []
    metadata = {}
    total_rooms = max(len(assignments.get("rooms", [])), 1)
    for room_index, room in enumerate(assignments.get("rooms", []), 1):
        room_json, room_meta = _run_developer_room(room, legacy_root, detector, vlm_model, device, lm_studio_url, vlm_timeout, vlm_retries, vlm_keyframes, progress_cb)
        rooms.append(room_json)
        metadata[room["room_id"]] = room_meta
        progress_cb("Building analytics", room["room_id"], room_index / total_rooms)


    session = assemble.build_session_json(
        session_id=assignments.get("session_id", f"sess-{int(time.time())}"),
        label=assignments.get("label", "Untitled session"),
        date=assignments.get("date", time.strftime("%Y-%m-%d")),
        rooms=rooms,
        profile="developer",
    )
    problems = assemble.write_session(session, output_path)
    return {"session": session, "meta": metadata, "problems": problems, "wall_s": 0.0}


def _run_developer_room(room, legacy_root, detector, vlm_model, device, lm_studio_url, vlm_timeout, vlm_retries, vlm_keyframes, progress_cb):
    room_id = room["room_id"]
    seats = []
    events = []
    cameras_json = []
    started = time.time()
    for camera_index, camera in enumerate(room.get("cameras", [])):
        video_path = Path(camera["video_path"]).resolve()
        result = _invoke_runner(legacy_root, video_path, detector, vlm_model, device, lm_studio_url, vlm_timeout, vlm_retries, vlm_keyframes, progress_cb, room["room_id"])
        cameras_json.append(_camera_json(camera, video_path))
        for event_index, scored in enumerate(result.get("scored_events", []), 1):
            seat_id = f"{chr(ord('A') + camera_index)}{event_index}"
            seats.append({"id": seat_id, "row": camera_index + 1, "col": event_index, "bbox": [0, 0, 1, 1], "centroid": [0, 0]})
            events.append(_event_json(f"evt-{room_id}-{camera_index + 1:02d}-{event_index:02d}", room_id, seat_id, scored, cameras_json[-1]["camera_id"]))
    if not seats:
        seats = [{"id": "A1", "row": 1, "col": 1, "bbox": [0, 0, 1, 1], "centroid": [0, 0]}]
    max_end = max((event["end_s"] for event in events), default=0.0)
    timeline = [0.0] * max(1, int(max_end) + 1)
    for event in events:
        for second in range(int(event["start_s"]), min(len(timeline), int(event["end_s"]) + 1)):
            timeline[second] = max(timeline[second], event["peak_z"])
    return assemble.build_room_json(
        room_id=room_id, label=room.get("label", room_id), cameras=cameras_json, seats=seats, events=events,
        interactions=[], seat_scores=[[score for score in timeline] for _ in seats], timeline_scores=timeline,
        bin_s=1.0, heatmap_path="", duration_s=max(max_end, _duration_s(cameras_json)), processed_s=time.time() - started,
    ), {"provider": "developer", "detector": detector, "vlm_model": vlm_model}


def _invoke_runner(legacy_root, video_path, detector, vlm_model, device, lm_studio_url, vlm_timeout, vlm_retries, vlm_keyframes, progress_cb, room_id):
    code = (
        "import json; from pipeline.pipeline_runner import PipelineRunner, RunConfig; "
        f"cfg=RunConfig(video_path={str(video_path)!r}, detector={detector!r}, vlm_model={vlm_model!r}); "
        f"cfg.l2['device']={device!r}; cfg.l2['imgsz']=640; cfg.l3['lm_studio_url']={lm_studio_url!r}; "
        f"cfg.l3['timeout']={vlm_timeout!r}; cfg.l3['retry_on_fail']={vlm_retries!r}; "
        f"cfg.l3['max_keyframes']={vlm_keyframes!r}; cfg.l3['keyframe_max_dim']=512; "
        f"cfg.l3['fast_gate']=True; cfg.l3['lavad_mode']=False; "
        "result=PipelineRunner(cfg, progress_cb=lambda pct, msg, data=None: print('DRISHTI_PROGRESS='+json.dumps({'pct': pct, 'msg': msg}), flush=True)).run(); print('DRISHTI_RESULT='+json.dumps(result.to_dict()), flush=True)"
    )

    process = subprocess.Popen([sys.executable, "-c", code], cwd=legacy_root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    result = None
    output = []
    assert process.stdout is not None
    for line in process.stdout:
        output.append(line)
        if line.startswith("DRISHTI_PROGRESS="):
            progress = json.loads(line.removeprefix("DRISHTI_PROGRESS="))
            progress_cb(_stage_for_message(progress["msg"]), room_id, min(float(progress["pct"]) / 100, 0.99))
        elif line.startswith("DRISHTI_RESULT="):
            result = json.loads(line.removeprefix("DRISHTI_RESULT="))
    return_code = process.wait()
    if return_code or result is None:
        detail = "".join(output)[-2000:]
        raise RuntimeError(f"Developer ML inference failed: {detail}")
    if result.get("status") == "error":
        raise RuntimeError(result.get("error") or "Developer ML inference failed")
    return result


def _stage_for_message(message: str) -> str:
    message = message.lower()
    stages = (
        ("l1", "Reading video"),
        ("l2b", "Detecting seats"),
        ("l2:", "Detecting objects"),
        ("l3", "Detecting objects"),
        ("l4", "Scoring activity"),
        ("motion", "Measuring motion"),
    )
    return next((stage for marker, stage in stages if marker in message), "Building analytics")


def _camera_json(camera, video_path):
    return assemble.build_camera_json(camera["camera_id"], camera.get("label", "Camera"), str(video_path.as_posix()), 0.0, 0.0, "", 0.0, camera.get("is_primary", False), 1.0)


def _event_json(event_id, room_id, seat_id, scored, camera_id):
    objects = [{"label": d.get("class_name", "object"), "conf": d.get("confidence", 0.0), "bbox": d.get("bbox", [0, 0, 0, 0]), "quality_flag": "ok"} for d in scored.get("detections", [])]
    return assemble.build_event_json(
        event_id, room_id, seat_id, float(scored.get("start_ts", 0.0)), float(scored.get("end_ts", 0.0)),
        "red" if scored.get("risk_level") == "HIGH" else "yellow", round(float(scored.get("activity_score", 0.0)) * 5, 2),
        objects, [], [camera_id], camera_id, "", [], None,
    )


def _duration_s(cameras):
    return max((camera.get("duration_s", 0.0) for camera in cameras), default=0.0)