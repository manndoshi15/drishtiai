"""
Drishti AI & MotionScope — Unified FastAPI Application Backend
=============================================================
Combines the session database, reporting, video serving, and the
4-layer ML pipeline (L1 Motion, L2 YOLO Object & Pose Detection,
L3 LM Studio VLM Verification, L4 Multimodal Fusion).
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import math
import os
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import AsyncGenerator, Optional

import cv2
import numpy as np
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas as pdf_canvas

from . import db, jobs, ml

# Add project root and pipeline_basci to sys.path so ML modules can be imported
ROOT = Path(__file__).resolve().parent.parent
PIPELINE_BASCI_DIR = ROOT / "pipeline_basci"
if str(PIPELINE_BASCI_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_BASCI_DIR))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="Drishti AI & MotionScope API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ------------------------------------------------------------------
# In-Memory Job Store for Live Streaming & Results
# ------------------------------------------------------------------

class JobStore:
    def __init__(self):
        self._jobs: dict = {}
        self._queues: dict = {}
        self._lock = threading.Lock()

    def create_job(self, job_id: str, video_path: str) -> None:
        with self._lock:
            self._jobs[job_id] = {
                "job_id": job_id,
                "video_path": video_path,
                "status": "queued",
                "progress": 0,
                "message": "Job queued",
            }
            self._queues[job_id] = []

    def push_progress(self, job_id: str, pct: float, msg: str, data: Optional[dict] = None):
        event = {"pct": round(pct, 1), "msg": msg, "data": data}
        with self._lock:
            if job_id in self._queues:
                self._queues[job_id].append(event)
            if job_id in self._jobs:
                self._jobs[job_id]["progress"] = round(pct, 1)
                self._jobs[job_id]["message"] = msg

    def finish_job(self, job_id: str, result_dict: dict):
        with self._lock:
            self._jobs[job_id] = result_dict
            self._jobs[job_id]["progress"] = 100

    def get_job(self, job_id: str) -> Optional[dict]:
        with self._lock:
            return self._jobs.get(job_id)

    def drain_queue(self, job_id: str) -> list:
        with self._lock:
            q = self._queues.get(job_id, [])
            events = list(q)
            q.clear()
            return events

    def load_from_disk(self, result_dict: dict) -> str:
        job_id = result_dict.get("job_id", str(uuid.uuid4())[:8])
        if "video_path" not in result_dict or not result_dict["video_path"]:
            result_dict["video_path"] = result_dict.get("video", "")
        with self._lock:
            self._jobs[job_id] = result_dict
            self._jobs[job_id]["status"] = "done"
            self._jobs[job_id]["progress"] = 100
            if job_id not in self._queues:
                self._queues[job_id] = []
        return job_id

    def all_jobs(self) -> list:
        with self._lock:
            return list(self._jobs.values())


JOB_STORE = JobStore()


def _preload_past_results():
    """Load saved output JSONs from pipeline_basci/outputs/ and data/results/ into memory."""
    search_dirs = [
        ROOT / "pipeline_basci" / "outputs",
        ROOT / "outputs",
        ROOT / "data" / "results",
    ]
    count = 0
    for out_dir in search_dirs:
        if not out_dir.is_dir():
            continue
        for fn in os.listdir(out_dir):
            if not fn.endswith(".json") or fn.endswith("_narrative.json") or fn.endswith("_seats.json"):
                continue
            fpath = out_dir / fn
            try:
                with open(fpath, encoding="utf-8") as f:
                    data = json.load(f)
                if "scored_events" in data or "rooms" in data:
                    data["output_path"] = str(fpath)
                    if "video_path" not in data or not data["video_path"]:
                        data["video_path"] = data.get("video", "")
                    JOB_STORE.load_from_disk(data)
                    count += 1
            except Exception as e:
                logger.debug(f"Could not preload {fn}: {e}")
    if count:
        logger.info(f"[startup] Pre-loaded {count} past result(s) into memory.")


# Preload on startup
_preload_past_results()

# ------------------------------------------------------------------
# Video Registry
# ------------------------------------------------------------------

VIDEO_DIRS = [ROOT / "vedioes", ROOT, ROOT / "pipeline_basci", ROOT / "data" / "uploads"]
VIDEO_EXTS = {".mkv", ".mp4", ".avi", ".mov", ".wmv"}
EXCLUDE_DIRS = {"node_modules", ".next", ".venv", ".git", "__pycache__", ".system_generated"}

_video_cache = {"time": 0, "data": []}

def discover_videos() -> list:
    now = time.time()
    if now - _video_cache["time"] < 10 and _video_cache["data"]:
        return _video_cache["data"]

    videos = []
    seen = set()
    for d in VIDEO_DIRS:
        if not os.path.isdir(d):
            continue
        for root_p, dirs, files in os.walk(d):
            # Prune node_modules, .venv, .next, etc. from traversal
            dirs[:] = [dname for dname in dirs if dname not in EXCLUDE_DIRS]
            for f in files:
                ext = os.path.splitext(f)[1].lower()
                if ext in VIDEO_EXTS:
                    full = os.path.join(root_p, f)
                    if f not in seen:
                        seen.add(f)
                        try:
                            size_mb = os.path.getsize(full) / (1024 * 1024)
                            videos.append({
                                "name": f,
                                "path": full,
                                "size_mb": round(size_mb, 1),
                            })
                        except Exception:
                            pass
    res = sorted(videos, key=lambda v: v["size_mb"])
    _video_cache["time"] = now
    _video_cache["data"] = res
    return res



def _video_duration_s(path: Path) -> float:
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    return frames / fps if fps else 0.0


# ------------------------------------------------------------------
# ML Request Schema & Runner
# ------------------------------------------------------------------

class RunRequest(BaseModel):
    video_path: str
    detector: str = "yolov8s"
    vlm_model: str = "qwen3-vl-8b-instruct"
    frame_skip: int = 4
    event_open_th: float = 0.015
    event_close_th: float = 0.006
    conf_threshold: float = 0.25
    phone_conf_threshold: float = 0.50
    frame_sample_rate: int = 6
    lm_studio_url: str = "http://localhost:1235/v1"
    w_motion: float = 0.15
    w_detection: float = 0.35
    w_vlm: float = 0.35
    w_pose: float = 0.15
    device: str = "cuda"
    enable_pose: bool = True
    lavad_mode: bool = True
    fast_gate: bool = True
    flow_backend: str = "farneback"
    tracker: str = "bytetrack"
    imgsz: int = 960
    max_l1_dim: int = 640


def _run_pipeline_bg(job_id: str, req: RunRequest):
    def cb(pct, msg, data=None):
        JOB_STORE.push_progress(job_id, pct, msg, data)

    try:
        result_dict = ml._invoke_runner(
            ml.ROOT / "pipeline_basci",
            Path(req.video_path).resolve(),
            req.detector,
            req.vlm_model,
            req.device,
            req.lm_studio_url,
            float(os.getenv("ML_VLM_TIMEOUT", "60")),
            int(os.getenv("ML_VLM_RETRIES", "0")),
            int(os.getenv("ML_VLM_MAX_KEYFRAMES", "1")),
            lambda stage, room, progress: cb(progress * 100, stage),
            os.path.basename(req.video_path),
        )
        result_dict["output_path"] = result_dict.get("output_path") or ""
        result_dict["video_path"] = req.video_path
        JOB_STORE.finish_job(job_id, result_dict)
    except Exception as e:
        logger.exception("Pipeline runner failed")
        JOB_STORE.finish_job(job_id, {"job_id": job_id, "status": "error", "error": str(e), "scored_events": []})



# ------------------------------------------------------------------
# Endpoints: ML & Videos
# ------------------------------------------------------------------

@app.get("/api/videos")
def list_videos():
    return {"videos": discover_videos()}


@app.get("/api/models")
def list_models():
    return {
        "detectors": [
            {"id": "yolov8s", "label": "YOLOv8s ✓ (Recommended, COCO phone recall)"},
            {"id": "yoloe26", "label": "YOLOE-26s (open-vocab, recommended)"},
            {"id": "yoloe26n", "label": "YOLOE-26n (faster, nano)"},
            {"id": "yolo11", "label": "YOLO11n (stable fallback)"},
            {"id": "yolov8n", "label": "YOLOv8n (faster)"},
        ],
        "vlm_models": [
            {"id": "qwen3-vl-8b-instruct", "label": "Qwen3-VL-8B-Instruct (~6 GB)"},
            {"id": "qwen3-vl-4b-instruct", "label": "Qwen3-VL-4B-Instruct (~3 GB)"},
            {"id": "qwen2.5-vl-7b-instruct", "label": "Qwen2.5-VL-7B-Instruct (~5 GB)"},
            {"id": "moondream", "label": "Moondream 2/3 (<2 GB, fast)"},
            {"id": "none", "label": "Skip L3 VLM (L1+L2 only)"},
        ],
    }


@app.get("/api/vlm_status")
def vlm_status(url: str = "http://localhost:1235/v1"):
    import requests as req_lib
    try:
        r = req_lib.get(f"{url}/models", timeout=3)
        if r.status_code == 200:
            data = r.json()
            models = data.get("data", [])
            active = models[0].get("id", "unknown") if models else None
            return {"available": True, "active_model": active}
    except Exception:
        pass
    return {"available": False, "active_model": None}


@app.post("/api/run")
def start_run(req: RunRequest, background_tasks: BackgroundTasks):
    if not os.path.exists(req.video_path):
        raise HTTPException(status_code=404, detail=f"Video not found: {req.video_path}")

    job_id = str(uuid.uuid4())[:8]
    JOB_STORE.create_job(job_id, req.video_path)
    background_tasks.add_task(_run_pipeline_bg, job_id, req)
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/stream/{job_id}")
async def stream_progress(job_id: str, request: Request):
    async def event_generator() -> AsyncGenerator[str, None]:
        while True:
            if await request.is_disconnected():
                break
            events = JOB_STORE.drain_queue(job_id)
            for ev in events:
                yield f"data: {json.dumps(ev)}\n\n"

            job = JOB_STORE.get_job(job_id)
            if job and job.get("status") in ("done", "error"):
                yield f"data: {json.dumps({'pct': 100, 'msg': 'done', 'data': job})}\n\n"
                yield "data: [DONE]\n\n"
                break
            await asyncio.sleep(0.3)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.get("/api/saved-runs")
@app.get("/api/results/all")
def list_saved_runs():
    search_dirs = [ROOT / "pipeline_basci" / "outputs", ROOT / "outputs", ROOT / "data" / "results"]
    files = []
    seen = set()
    for out_dir in search_dirs:
        if not out_dir.is_dir():
            continue
        for fn in sorted(os.listdir(out_dir), reverse=True):
            if not fn.endswith(".json") or fn.endswith("_narrative.json") or fn.endswith("_seats.json"):
                continue
            if fn in seen:
                continue
            seen.add(fn)
            fpath = out_dir / fn
            try:
                with open(fpath, encoding="utf-8") as f:
                    data = json.load(f)
                scored = data.get("scored_events", [])
                by_risk = data.get("summary", {}).get("by_risk_level", {})
                files.append({
                    "filename": fn,
                    "job_id": data.get("job_id", fn.replace("_results.json", "").replace(".json", "")),
                    "video": os.path.basename(data.get("video_path", "") or data.get("video", "") or fn),
                    "detector": data.get("config", {}).get("detector", "yolov8s"),
                    "vlm_model": data.get("config", {}).get("vlm_model", "qwen3-vl-8b"),
                    "total_events": data.get("summary", {}).get("total_events", len(scored)),
                    "high_risk": by_risk.get("HIGH", 0),
                    "medium_risk": by_risk.get("MEDIUM", 0),
                    "by_verdict": data.get("summary", {}).get("by_verdict", {}),
                    "top_score": max((e.get("activity_score", 0) for e in scored), default=0),
                    "size_kb": round(os.path.getsize(fpath) / 1024, 1),
                    "path": str(fpath),
                })
            except Exception as exc:
                files.append({"filename": fn, "error": str(exc)})
    return {"results": files, "count": len(files)}


@app.get("/api/system_test")
def system_test():
    tests = []
    def t(icon, name, status, detail, extra=""):
        tests.append({"icon": icon, "name": name, "status": status, "detail": detail, "extra": extra})

    # 1. Python
    t("🐍", "Python Environment", "pass", f"Python {sys.version.split()[0]} · {sys.executable}")

    # 2. CUDA / GPU
    try:
        import torch
        if torch.cuda.is_available():
            gpu = torch.cuda.get_device_name(0)
            mem = torch.cuda.get_device_properties(0).total_memory // 1024 // 1024
            t("🎮", "CUDA / GPU", "pass", f"{gpu} — {mem} MB VRAM")
        else:
            t("🎮", "CUDA / GPU", "warn", "Running on CPU (CUDA GPU available on system, check torch cu124 build)")
    except ImportError:
        t("🎮", "CUDA / GPU", "fail", "PyTorch not installed")

    # 3. OpenCV
    try:
        import cv2
        t("📷", "OpenCV (cv2)", "pass", f"cv2 version {cv2.__version__}")
    except ImportError:
        t("📷", "OpenCV (cv2)", "fail", "pip install opencv-python")

    # 4. Ultralytics
    try:
        import ultralytics
        t("🔍", "Ultralytics", "pass", f"version {ultralytics.__version__}")
    except ImportError:
        t("🔍", "Ultralytics", "fail", "pip install ultralytics")

    # 5. YOLO weights
    yolo_found = any((ROOT / "pipeline_basci" / w).exists() or (ROOT / w).exists() for w in ["yolo11n.pt", "yolov8s.pt", "yolov8n.pt"])
    t("🤖", "YOLO model weights", "pass" if yolo_found else "warn", "YOLO weights available" if yolo_found else "Will auto-download on first inference")

    # 6. Videos
    vids = discover_videos()
    t("📹", "Video Files", "pass" if vids else "warn", f"{len(vids)} video file(s) found", ", ".join(v["name"] for v in vids[:2]))

    # 7. Past Runs
    runs = list_saved_runs()["results"]
    t("💾", "Saved Runs", "pass" if runs else "warn", f"{len(runs)} saved output run(s) ready to review")

    # 8. LM Studio VLM
    vlm_st = vlm_status()
    if vlm_st["available"]:
        t("🧠", "LM Studio VLM", "pass", f"Connected — active model: {vlm_st['active_model']}")
    else:
        t("🧠", "LM Studio VLM", "warn", "LM Studio not active on port 1235 — start LM Studio for L3 VLM explanations")

    return {
        "tests": tests,
        "total": len(tests),
        "passed": sum(1 for t_ in tests if t_["status"] == "pass"),
        "failed": sum(1 for t_ in tests if t_["status"] == "fail"),
    }


@app.get("/api/heatmap/{video_name:path}")
def get_heatmap(video_name: str):
    import urllib.parse
    clean_name = urllib.parse.unquote(video_name)
    videos = discover_videos()
    video_path = None
    for v in videos:
        if v["name"] == clean_name or clean_name in v["path"] or v["name"] in clean_name:
            video_path = v["path"]
            break

    if not video_path and videos:
        video_path = videos[0]["path"]

    if not video_path:
        raise HTTPException(status_code=404, detail="No video files found to compute heatmap")

    try:
        from pipeline.layer1_motion import Layer1Motion
        l1 = Layer1Motion()
        heatmap = l1.get_motion_heatmap(video_path, max_frames=150)
        hm_uint8 = (heatmap * 255).astype(np.uint8)
        hm_color = cv2.applyColorMap(hm_uint8, cv2.COLORMAP_JET)
        _, buf = cv2.imencode(".png", hm_color)
        b64 = base64.b64encode(buf).decode("utf-8")
        return {"heatmap_b64": b64, "width": heatmap.shape[1], "height": heatmap.shape[0], "video": os.path.basename(video_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Heatmap generation error: {e}")



@app.get("/api/frame/{job_id}/{event_idx}/{frame_idx}")
def get_annotated_frame(job_id: str, event_idx: int, frame_idx: int):
    job = JOB_STORE.get_job(job_id)
    if not job:
        # Try loading from disk
        try:
            load_past_result(job_id)
            job = JOB_STORE.get_job(job_id)
        except Exception:
            pass

    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")

    video_path = job.get("video_path") or job.get("video", "")
    if not video_path or not os.path.exists(video_path):
        vids = discover_videos()
        if vids:
            video_path = vids[0]["path"]

    if not video_path or not os.path.exists(video_path):
        raise HTTPException(status_code=404, detail="Video file not found")

    cap = cv2.VideoCapture(video_path)
    actual_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
    ret, frame = cap.read()
    cap.release()
    if not ret:
        raise HTTPException(status_code=404, detail=f"Could not read frame {frame_idx}")

    h, w = frame.shape[:2]

    # Draw detections
    scored_events = job.get("scored_events", [])
    ev_data = scored_events[event_idx] if event_idx < len(scored_events) else {}
    detections = ev_data.get("detections", [])
    frame_dets = [d for d in detections if d.get("frame_idx") == frame_idx]

    COLOURS = {
        "phone": (0, 0, 255),
        "chit": (0, 100, 255),
        "paper": (0, 200, 255),
        "person": (0, 210, 0),
        "other": (255, 180, 0),
    }

    for det in frame_dets:
        cls = det.get("class_name", "object")
        bbox = det.get("bbox", [])
        conf = det.get("confidence", 0)
        if len(bbox) < 4:
            continue
        x1, y1, x2, y2 = [int(v) for v in bbox]
        col = COLOURS.get("phone" if "phone" in cls.lower() else "person" if "person" in cls.lower() else "paper", COLOURS["other"])
        cv2.rectangle(frame, (x1, y1), (x2, y2), col, 2)
        label = f"{cls} {conf*100:.0f}%"
        cv2.putText(frame, label, (x1, max(y1 - 6, 15)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)

    ts = frame_idx / actual_fps
    cv2.putText(frame, f"t={ts:.1f}s  frame={frame_idx}", (w - 200, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 200, 200), 1, cv2.LINE_AA)

    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
    b64 = base64.b64encode(buf).decode("utf-8")
    return {"frame_b64": b64, "frame_idx": frame_idx, "event_idx": event_idx, "actual_fps": round(actual_fps, 2), "timestamp_s": round(ts, 2)}


@app.get("/api/results/load/{job_id}")
def load_past_result(job_id: str):
    existing = JOB_STORE.get_job(job_id)
    if existing and existing.get("status") == "done":
        return {"loaded": True, "job_id": job_id, "source": "memory"}

    search_dirs = [ROOT / "pipeline_basci" / "outputs", ROOT / "outputs", ROOT / "data" / "results"]
    for out_dir in search_dirs:
        if not out_dir.is_dir():
            continue
        for fn in os.listdir(out_dir):
            if fn.startswith(job_id) or job_id in fn:
                fpath = out_dir / fn
                try:
                    with open(fpath, encoding="utf-8") as f:
                        data = json.load(f)
                    data["output_path"] = str(fpath)
                    loaded_id = JOB_STORE.load_from_disk(data)
                    return {"loaded": True, "job_id": loaded_id, "source": "disk", "file": str(fpath)}
                except Exception:
                    continue
    raise HTTPException(status_code=404, detail=f"No saved result found for job_id={job_id}")


@app.post("/api/test-detection")
async def test_detection_endpoint(
    file: UploadFile = File(...),
    detector: str = Form("yolov8s"),
    conf: float = Form(0.25),
):
    data = await file.read()
    arr = np.frombuffer(data, np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    h, w = frame.shape[:2]
    try:
        from ultralytics import YOLO as _YOLO
        _model = _YOLO(f"{detector}.pt" if not detector.endswith(".pt") else detector)
        results = _model(frame, conf=conf, verbose=False)[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Detection error: {e}")

    dets_out = []
    for box in results.boxes:
        x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
        cls_id = int(box.cls[0])
        cls_name = results.names.get(cls_id, str(cls_id))
        conf_val = float(box.conf[0])
        kind = "phone" if "phone" in cls_name.lower() else "person" if "person" in cls_name.lower() else "chit" if "paper" in cls_name.lower() or "book" in cls_name.lower() else "other"
        col = (0, 0, 255) if kind == "phone" else (0, 210, 0) if kind == "person" else (0, 200, 255)
        cv2.rectangle(frame, (x1, y1), (x2, y2), col, 2)
        cv2.putText(frame, f"{cls_name} {conf_val*100:.0f}%", (x1, max(y1 - 6, 14)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
        dets_out.append({"class": cls_name, "kind": kind, "conf": round(conf_val, 3), "bbox": [x1, y1, x2, y2]})

    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
    return {
        "image_b64": base64.b64encode(buf).decode(),
        "detections": dets_out,
        "total": len(dets_out),
        "model": detector,
        "phones": [d for d in dets_out if d["kind"] == "phone"],
        "chits": [d for d in dets_out if d["kind"] in ("chit", "paper")],
        "persons": [d for d in dets_out if d["kind"] == "person"],
    }


@app.post("/api/test-pose")
async def test_pose_endpoint(
    file: UploadFile = File(...),
    conf: float = Form(0.3),
):
    data = await file.read()
    arr = np.frombuffer(data, np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    try:
        from ultralytics import YOLO as _YOLO
        _pose_model = _YOLO("yolo11n-pose.pt")
        results = _pose_model(frame, conf=conf, verbose=False)[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pose error: {e}")

    persons_out = []
    kps_all = results.keypoints.xy.cpu().numpy() if results.keypoints is not None else []
    for p_idx, kps in enumerate(kps_all):
        for kx, ky in kps:
            if kx > 0 or ky > 0:
                cv2.circle(frame, (int(kx), int(ky)), 4, (0, 255, 255), -1)
        persons_out.append({
            "person_id": p_idx + 1,
            "yaw_deg": 0.0,
            "pitch_deg": 0.0,
            "head_down": False,
            "looking_away": False,
        })

    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
    return {
        "image_b64": base64.b64encode(buf).decode(),
        "persons": persons_out,
        "total_persons": len(persons_out),
        "model": "yolo11n-pose",
    }


# ------------------------------------------------------------------
# Endpoints: RetroScope Sessions & Reports
# ------------------------------------------------------------------

@app.post("/api/upload")
async def upload(
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
    assignments: str = Form(...),
    label: str = Form(""),
    fast: bool = Form(False),
    owner_email: str = Form(""),
):
    assignments_in = json.loads(assignments)
    job_id = jobs.new_job_id()
    saved = jobs.save_uploaded_files(job_id, files)
    total_footage_s = sum(_video_duration_s(Path(s["path"])) for s in saved)
    built = jobs.build_assignments(job_id, saved, assignments_in, label)
    room_ids = [r["room_id"] for r in built["rooms"]]
    db.create_job(job_id, label, room_ids, total_footage_s, owner_email or None)
    background_tasks.add_task(jobs.run_job, job_id, built, fast)
    return {"job_id": job_id}


@app.get("/api/sessions")
async def list_sessions(owner: str | None = None):
    return db.list_jobs(owner_email=owner)


@app.get("/api/jobs/{job_id}")
async def get_job(job_id: str):
    job = db.get_job(job_id)
    if job is None:
        mem_job = JOB_STORE.get_job(job_id)
        if mem_job:
            return mem_job
        return JSONResponse({"error": "not found"}, status_code=404)
    rooms = json.loads(job["rooms_json"])
    return {
        "job_id": job_id,
        "status": job["status"],
        "stage": job["stage"],
        "progress": job["progress"],
        "elapsed": job["elapsed_s"],
        "speed_multiplier": job["speed_multiplier"],
        "rooms": [{"room_id": r["room"], "stage": job["stage"], "progress": r["progress"]} for r in rooms],
        "error": job["error"],
    }


@app.get("/api/results/{job_id}")
async def get_results(job_id: str):
    # Check in-memory / loaded results first
    mem_result = JOB_STORE.get_job(job_id)
    if mem_result and ("scored_events" in mem_result or mem_result.get("status") in ("done", "error")):
        return mem_result

    # Check SQLite database
    session = db.get_result(job_id)
    if session is not None:
        return session

    # Check disk
    try:
        load_past_result(job_id)
        mem = JOB_STORE.get_job(job_id)
        if mem:
            return mem
    except Exception:
        pass

    job = db.get_job(job_id)
    status = job["status"] if job else "unknown"
    return JSONResponse({"error": f"no result yet (job status: {status})"}, status_code=404)



@app.get("/api/clips/{event_id}")
async def get_clip(event_id: str):
    path = ROOT / "data" / "clips" / f"{event_id}.mp4"
    if not path.exists():
        return JSONResponse({"error": "clip not found"}, status_code=404)
    return FileResponse(path, media_type="video/mp4")


@app.get("/api/stream-video/{filename:path}")
async def stream_video(filename: str, request: Request):
    """Stream a video file from the vedioes/ folder with HTTP Range support.
    Supports full seek/playback in browser <video> elements.
    """
    import urllib.parse
    clean = urllib.parse.unquote(filename)
    # Search vedioes/ first, then walk all VIDEO_DIRS
    candidates = [
        ROOT / "vedioes" / clean,
    ]
    # Also search by name across all discovered videos
    for v in discover_videos():
        if v["name"] == clean or clean in v["path"]:
            candidates.insert(0, Path(v["path"]))
            break

    video_path: Path | None = None
    for c in candidates:
        if c.exists():
            video_path = c
            break

    if video_path is None:
        raise HTTPException(status_code=404, detail=f"Video not found: {filename}")

    file_size = video_path.stat().st_size
    range_header = request.headers.get("range")

    # Determine mime type
    ext = video_path.suffix.lower()
    mime_map = {".mkv": "video/x-matroska", ".mp4": "video/mp4",
                ".avi": "video/x-msvideo", ".mov": "video/quicktime",
                ".wmv": "video/x-ms-wmv"}
    media_type = mime_map.get(ext, "video/mp4")

    CHUNK = 1024 * 1024  # 1 MB chunks

    if range_header:
        # Parse Range: bytes=start-end
        try:
            ranges = range_header.replace("bytes=", "").split("-")
            start = int(ranges[0]) if ranges[0] else 0
            end = int(ranges[1]) if ranges[1] else file_size - 1
        except Exception:
            start, end = 0, file_size - 1

        end = min(end, file_size - 1)
        length = end - start + 1

        def iterfile():
            with open(video_path, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk_size = min(CHUNK, remaining)
                    data = f.read(chunk_size)
                    if not data:
                        break
                    remaining -= len(data)
                    yield data

        headers = {
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(length),
            "Content-Type": media_type,
        }
        return StreamingResponse(iterfile(), status_code=206, headers=headers, media_type=media_type)
    else:
        def iterfile_full():
            with open(video_path, "rb") as f:
                while True:
                    data = f.read(CHUNK)
                    if not data:
                        break
                    yield data

        headers = {
            "Accept-Ranges": "bytes",
            "Content-Length": str(file_size),
            "Content-Type": media_type,
        }
        return StreamingResponse(iterfile_full(), status_code=200, headers=headers, media_type=media_type)


@app.get("/api/videos/{job_id}/{filename}")
async def get_video(job_id: str, filename: str):
    path = ROOT / "data" / "uploads" / job_id / filename
    if not path.exists():
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(path)


@app.get("/api/frames/{path:path}")
async def get_frame(path: str):
    full = (ROOT / "data" / path).resolve()
    if not str(full).startswith(str((ROOT / "data").resolve())) or not full.exists():
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(full)


@app.get("/api/search")
async def search(job_id: str | None = None, q: str | None = None, seat: str | None = None, severity: str | None = None):
    return db.search_events(job_id, q, seat, severity)


@app.get("/api/report_status")
async def report_status():
    return {"available": True}


@app.get("/api/report/{job_id}")
async def report(job_id: str, narrated: bool = False):
    session = db.get_result(job_id)
    if session is None:
        return JSONResponse({"error": "no result yet"}, status_code=404)

    out_path = ROOT / "data" / "results" / f"{job_id}_report{'_narrative' if narrated else ''}.pdf"
    c = pdf_canvas.Canvas(str(out_path), pagesize=letter)
    width, height = letter
    margin = 50
    y = height - 50
    c.setFont("Helvetica-Bold", 16)
    c.drawString(margin, y, session.get("label", "Drishti AI Report"))
    y -= 20
    c.setFont("Helvetica", 10)
    c.drawString(margin, y, f"{session.get('date', '')}  |  {session.get('stats', {}).get('rooms_total', 1)} room(s)")
    c.save()
    return FileResponse(out_path, media_type="application/pdf")


@app.get("/api/health")
@app.get("/api/ping")
async def health():
    return {"status": "ok", "version": "2.0.0", "time": time.time()}



if __name__ == "__main__":
    import uvicorn
    logger.info("Starting Unified Drishti AI Server on http://0.0.0.0:8000")
    uvicorn.run("api.main:app", host="0.0.0.0", port=8000, reload=True)
