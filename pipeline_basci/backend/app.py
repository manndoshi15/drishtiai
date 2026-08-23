"""
MotionScope AI — FastAPI Backend
==================================
Runs the pipeline in a background thread and streams progress via SSE.
"""

import asyncio
import base64
import json
import logging
import os
import sys
import threading
import time
import uuid
from typing import AsyncGenerator, Optional

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException, Request, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# Add project root to path so we can import pipeline.*
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT_DIR)

from pipeline.pipeline_runner import PipelineRunner, RunConfig
from pipeline.taxonomy import is_phone_class, is_paper_class, is_person_class, is_suspicious_class, class_kind, is_chit_class

# ------------------------------------------------------------------
logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(__name__)

# ------------------------------------------------------------------
app = FastAPI(title="MotionScope AI", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve dashboard static assets (CSS, JS, images) when accessed via http://localhost:8000
DASHBOARD_DIR = os.path.join(ROOT_DIR, "dashboard")
if os.path.isdir(DASHBOARD_DIR):
    app.mount("/dashboard", StaticFiles(directory=DASHBOARD_DIR, html=True), name="dashboard")

# ------------------------------------------------------------------
# In-memory job store
# ------------------------------------------------------------------

class JobStore:
    def __init__(self):
        self._jobs: dict = {}      # job_id → RunResult.to_dict()
        self._queues: dict = {}    # job_id → list of SSE messages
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
        """Load a saved result back into memory so frame serving works."""
        job_id = result_dict.get("job_id", str(uuid.uuid4())[:8])
        # Normalise video path key — runner saves as "video", frame endpoint needs "video_path"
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
    """On startup: load all saved output JSONs into JOB_STORE so they're reviewable."""
    out_dir = os.path.join(ROOT_DIR, "outputs")
    if not os.path.isdir(out_dir):
        return
    count = 0
    for fn in os.listdir(out_dir):
        if not fn.endswith("_results.json"):
            continue
        fpath = os.path.join(out_dir, fn)
        try:
            with open(fpath, encoding="utf-8") as f:
                data = json.load(f)
            data["output_path"] = fpath
            # Normalise: runner saves "video"; frame endpoint needs "video_path"
            if "video_path" not in data or not data["video_path"]:
                data["video_path"] = data.get("video", "")
            JOB_STORE.load_from_disk(data)
            count += 1
        except Exception as e:
            logger.warning(f"Could not preload {fn}: {e}")
    if count:
        logger.info(f"[startup] Pre-loaded {count} past result(s) from outputs/")

# ------------------------------------------------------------------
# Video registry
# ------------------------------------------------------------------

VIDEO_DIRS = [ROOT_DIR]  # scan root for .mkv/.mp4/.avi etc.
VIDEO_EXTS = {".mkv", ".mp4", ".avi", ".mov", ".wmv"}


def discover_videos() -> list:
    videos = []
    for d in VIDEO_DIRS:
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            ext = os.path.splitext(f)[1].lower()
            if ext in VIDEO_EXTS:
                full = os.path.join(d, f)
                size_mb = os.path.getsize(full) / (1024 * 1024)
                videos.append({
                    "name": f,
                    "path": full,
                    "size_mb": round(size_mb, 1),
                })
    return sorted(videos, key=lambda v: v["size_mb"])


# ------------------------------------------------------------------
# Request schemas
# ------------------------------------------------------------------

class RunRequest(BaseModel):
    video_path: str
    detector: str = "yolov8s"                    # yolov8s has COCO 'cell phone' class natively
    vlm_model: str = "qwen3-vl-8b-instruct"      # matches LM Studio loaded model
    frame_skip: int = 6                           # L1: every 6th frame (~33% faster than 4)
    event_open_th: float = 0.015
    event_close_th: float = 0.006
    conf_threshold: float = 0.25                  # general YOLO floor (persons, objects)
    phone_conf_threshold: float = 0.50            # phone-specific: 37-49% is watermarks/bag straps
    frame_sample_rate: int = 6                    # L2: every 6th frame (was 3) — 2× faster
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
    imgsz: int = 960                              # was 1280 — 44% fewer pixels, ~1.5× faster L2
    max_l1_dim: int = 640                         # L1 downscale for faster optical flow


# ------------------------------------------------------------------
# Background job runner
# ------------------------------------------------------------------

def _run_pipeline_bg(job_id: str, req: RunRequest):
    def cb(pct, msg, data=None):
        JOB_STORE.push_progress(job_id, pct, msg, data)

    cfg = RunConfig(
        video_path=req.video_path,
        camera_id=os.path.basename(req.video_path),
        job_id=job_id,
        detector=req.detector,
        vlm_model=req.vlm_model,
        enable_pose=req.enable_pose,
        lavad_mode=req.lavad_mode,
        l1={
            "frame_skip":    req.frame_skip,
            "max_l1_dim":    req.max_l1_dim,
            "event_open_th": req.event_open_th,
            "event_close_th":req.event_close_th,
            "optical_flow":  True,
            "flow_backend":  req.flow_backend,
        },
        l2={
            "conf_threshold":       req.conf_threshold,
            "phone_conf_threshold": req.phone_conf_threshold,  # propagated from UI
            "frame_sample_rate":    req.frame_sample_rate,
            "device":               req.device,
            "tracker":              req.tracker,
            "imgsz":                req.imgsz,
        },
        l3={
            "lm_studio_url":    req.lm_studio_url,
            "max_keyframes":    2,                  # was 3 — each caption adds ~25s on 8B model
            "keyframe_quality": 85,
            "keyframe_max_dim": 768,
            "lavad_mode":       req.lavad_mode,
            "fast_gate":        req.fast_gate,
        },
        fusion_weights={
            "w_motion":    req.w_motion,
            "w_detection": req.w_detection,
            "w_vlm":       req.w_vlm,
            "w_pose":      req.w_pose,
        },
    )

    runner = PipelineRunner(cfg, progress_cb=cb)
    result = runner.run()
    result_dict = result.to_dict()
    # Ensure output_path and video_path are accessible for frame serving
    result_dict["output_path"] = result.output_path or ""
    result_dict["video_path"]  = req.video_path
    result_dict["config"] = {
        "detector":       req.detector,
        "vlm_model":      req.vlm_model,
        "tracker":        req.tracker,
        "flow_backend":   req.flow_backend,
        "lavad_mode":     req.lavad_mode,
        "frame_skip":     req.frame_skip,
        "conf_threshold": req.conf_threshold,
    }
    JOB_STORE.finish_job(job_id, result_dict)


# ------------------------------------------------------------------
# Endpoints
# ------------------------------------------------------------------

@app.get("/api/videos")
def list_videos():
    return {"videos": discover_videos()}


@app.get("/api/models")
def list_models():
    return {
        "detectors": [
            {"id": "yoloe26",    "label": "YOLOE-26s (open-vocab, recommended)"},
            {"id": "yoloe26n",   "label": "YOLOE-26n (faster, nano)"},
            {"id": "yolo26",     "label": "YOLO26n (standard)"},
            {"id": "yolo11",     "label": "YOLO11n (stable fallback)"},
            {"id": "yolov8",     "label": "YOLOv8n (mature, strong COCO phone recall)"},
            {"id": "yolov8s",    "label": "YOLOv8s (mature, higher accuracy)"},
            {"id": "yolo_world", "label": "YOLO-World (second opinion)"},
        ],
        "vlm_models": [
            {"id": "qwen3-vl-4b-instruct", "label": "Qwen3-VL-4B-Instruct  (~3 GB)"},
            {"id": "qwen3-vl-8b-instruct", "label": "Qwen3-VL-8B-Instruct  (~6 GB)"},
            {"id": "qwen3-vl-4b",         "label": "Qwen3-VL-4B  (~3 GB, faster)"},
            {"id": "qwen2.5-vl-7b-instruct", "label": "Qwen2.5-VL-7B-Instruct  (~5 GB)"},
            {"id": "moondream",            "label": "Moondream 2/3 (<2 GB, fast)"},
            {"id": "gemma",               "label": "Gemma 3/4 4B  (~3 GB)"},
            {"id": "llava",               "label": "LLaVA-OneVision (video-native)"},
            {"id": "none",                "label": "Skip L3 VLM (L1+L2 only)"},
        ],
    }


# ══════════════════════════════════════════════════════════════════════
# IMAGE TEST ENDPOINTS  — upload an image, get annotated result back
# ══════════════════════════════════════════════════════════════════════

from fastapi import UploadFile, File, Form

@app.post("/api/test-detection")
async def test_detection(
    file: UploadFile = File(...),
    detector: str = Form("yolov8s"),
    conf: float = Form(0.25),
):
    """
    Upload any image → run YOLO object detection → return annotated image + detection list.
    Colour coding: RED=phone, YELLOW=paper/chit, GREEN=person, CYAN=other.
    """
    import io
    data = await file.read()
    arr  = np.frombuffer(data, np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    h, w = frame.shape[:2]

    # ── Run YOLO ──────────────────────────────────────────────────────
    try:
        from ultralytics import YOLO as _YOLO
        _model = _YOLO(f"{detector}.pt" if not detector.endswith(".pt") else detector)
        results = _model(frame, conf=conf, verbose=False)[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Model error: {e}")

    # ── Draw boxes ────────────────────────────────────────────────────
    COLOURS = {
        "phone":  (0,   0,   255),   # RED — cell phone
        "chit":   (0,   100, 255),   # ORANGE — actual paper chit/note
        "paper":  (0,   200, 255),   # YELLOW — book/notebook
        "person": (0,   210, 0),     # GREEN
        "other":  (255, 180, 0),     # CYAN
    }
    dets_out = []
    for box in results.boxes:
        x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
        cls_id   = int(box.cls[0])
        cls_name = results.names.get(cls_id, str(cls_id))
        conf_val = float(box.conf[0])
        # Fine-grained colour: distinguish chit from book
        if is_phone_class(cls_name):
            kind = "phone"
        elif is_chit_class(cls_name):
            kind = "chit"
        elif is_paper_class(cls_name):
            kind = "paper"
        elif is_person_class(cls_name):
            kind = "person"
        else:
            kind = "other"
        col  = COLOURS.get(kind, COLOURS["other"])
        thick = 3 if kind == "phone" else (2 if kind in ("chit","paper") else 1)

        cv2.rectangle(frame, (x1, y1), (x2, y2), col, thick)
        label = f"{cls_name} {conf_val*100:.0f}%"
        (lw, lh), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 1)
        ly = max(y1 - 6, lh + 4)
        cv2.rectangle(frame, (x1, ly - lh - 4), (x1 + lw + 6, ly + 2), col, -1)
        cv2.putText(frame, label, (x1 + 2, ly - 2),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
        dets_out.append({"class": cls_name, "kind": kind,
                         "conf": round(conf_val, 3),
                         "bbox": [x1, y1, x2, y2]})

    # Legend
    legend_items = [
        ("RED = phone",          (0,   0,   255)),
        ("ORANGE = chit/note",   (0,   100, 255)),
        ("YELLOW = book/chit",   (0,   200, 255)),
        ("GREEN = person",       (0,   210, 0)),
    ]
    for i, (txt, col) in enumerate(legend_items):
        cv2.putText(frame, txt, (10, h - 10 - i*22),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1, cv2.LINE_AA)

    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    b64 = base64.b64encode(buf).decode()
    return {
        "image_b64":  b64,
        "detections": dets_out,
        "total":      len(dets_out),
        "model":      detector,
        "phones": [d for d in dets_out if d["kind"] == "phone"],
        "chits":  [d for d in dets_out if d["kind"] in ("chit","paper")],
        "persons":[d for d in dets_out if d["kind"] == "person"],
    }


# COCO 17-keypoint skeleton edges (pairs of keypoint indices)
_SKELETON = [
    (0,1),(0,2),(1,3),(2,4),          # head
    (5,6),                             # shoulders
    (5,7),(7,9),(6,8),(8,10),          # arms
    (5,11),(6,12),(11,12),             # torso
    (11,13),(13,15),(12,14),(14,16),   # legs
]
_KP_COLOURS = [
    (255,0,0),(255,85,0),(255,170,0),(255,255,0),(170,255,0),
    (85,255,0),(0,255,0),(0,255,85),(0,255,170),(0,255,255),
    (0,170,255),(0,85,255),(0,0,255),(85,0,255),(170,0,255),
    (255,0,255),(255,0,170),
]


@app.post("/api/test-pose")
async def test_pose(
    file: UploadFile = File(...),
    conf: float = Form(0.3),
):
    """
    Upload any image → run YOLO11n-pose → return image with full skeleton overlay
    (keypoints + limb connections) + per-person head-angle signals.
    """
    import math
    data  = await file.read()
    arr   = np.frombuffer(data, np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    h, w = frame.shape[:2]

    try:
        from ultralytics import YOLO as _YOLO
        _pose_model = _YOLO("yolo11n-pose.pt")
        results = _pose_model(frame, conf=conf, verbose=False)[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pose model error: {e}")

    persons_out = []
    kps_all = results.keypoints.xy.cpu().numpy() if results.keypoints is not None else []

    for p_idx, kps in enumerate(kps_all):
        colour = _KP_COLOURS[p_idx % len(_KP_COLOURS)]

        # Draw skeleton edges
        for a, b in _SKELETON:
            if a < len(kps) and b < len(kps):
                xa, ya = int(kps[a][0]), int(kps[a][1])
                xb, yb = int(kps[b][0]), int(kps[b][1])
                if (xa > 0 or ya > 0) and (xb > 0 or yb > 0):
                    cv2.line(frame, (xa, ya), (xb, yb), colour, 2, cv2.LINE_AA)

        # Draw keypoints
        for k_idx, (kx, ky) in enumerate(kps):
            if kx > 0 or ky > 0:
                kc = _KP_COLOURS[k_idx % len(_KP_COLOURS)]
                cv2.circle(frame, (int(kx), int(ky)), 5, kc, -1)
                cv2.circle(frame, (int(kx), int(ky)), 5, (255,255,255), 1)

        # Compute head signals for this person
        def _kp(idx):
            if idx < len(kps):
                x, y = float(kps[idx][0]), float(kps[idx][1])
                return (x, y) if (x > 0 or y > 0) else None
            return None

        nose, l_ear, r_ear = _kp(0), _kp(3), _kp(4)
        l_sh, r_sh         = _kp(5), _kp(6)
        yaw_deg = None
        pitch_deg = None
        head_down = False
        looking_away = False

        if l_sh and r_sh:
            sh_w  = abs(r_sh[0] - l_sh[0]) + 1e-6
            sh_mx = (l_sh[0] + r_sh[0]) / 2
            # Yaw from ear asymmetry
            if l_ear and r_ear:
                ear_mx = (l_ear[0] + r_ear[0]) / 2
                yaw_deg = round((ear_mx - sh_mx) / sh_w * 90, 1)
            elif l_ear and not r_ear:
                yaw_deg = -45.0
            elif r_ear and not l_ear:
                yaw_deg = 45.0
            # Pitch from nose vs shoulder
            if nose:
                sh_my = (l_sh[1] + r_sh[1]) / 2
                vr = (sh_my - nose[1]) / sh_w
                pitch_deg = round((vr - 0.7) * 90, 1)
                head_down = pitch_deg < -20
            if yaw_deg is not None:
                looking_away = abs(yaw_deg) > 30

        # Draw signal labels above person bounding box
        if results.boxes is not None and p_idx < len(results.boxes):
            bx1, by1, bx2, by2 = [int(v) for v in results.boxes.xyxy[p_idx].tolist()]
            label_y = max(by1 - 8, 16)
            signals = []
            if yaw_deg is not None:
                signals.append(f"yaw={yaw_deg:.0f}°")
            if pitch_deg is not None:
                signals.append(f"pitch={pitch_deg:.0f}°")
            if head_down:
                signals.append("HEAD DOWN ⚠")
            if looking_away:
                signals.append("LOOKING AWAY ⚠")
            label = f"Person {p_idx+1} | " + " | ".join(signals) if signals else f"Person {p_idx+1}"
            alert_col = (0, 0, 255) if (head_down or looking_away) else (0, 210, 0)
            cv2.rectangle(frame, (bx1, by1), (bx2, by2), alert_col, 2)
            (lw, lh), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
            cv2.rectangle(frame, (bx1, label_y - lh - 4), (bx1 + lw + 6, label_y + 2), (20,20,20), -1)
            cv2.putText(frame, label, (bx1 + 3, label_y - 2),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.48, alert_col, 1, cv2.LINE_AA)

        persons_out.append({
            "person_id": p_idx + 1,
            "yaw_deg": yaw_deg,
            "pitch_deg": pitch_deg,
            "head_down": head_down,
            "looking_away": looking_away,
        })

    # Keypoint legend
    kp_names = ["nose","l_eye","r_eye","l_ear","r_ear","l_sh","r_sh",
                 "l_elbow","r_elbow","l_wrist","r_wrist","l_hip","r_hip",
                 "l_knee","r_knee","l_ankle","r_ankle"]
    for i, name in enumerate(kp_names[:6]):
        col = _KP_COLOURS[i % len(_KP_COLOURS)]
        cv2.putText(frame, f"● {name}", (10, 16 + i*16),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.4, col, 1, cv2.LINE_AA)

    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    b64 = base64.b64encode(buf).decode()
    return {
        "image_b64": b64,
        "persons": persons_out,
        "total_persons": len(persons_out),
        "model": "yolo11n-pose",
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
    """SSE endpoint. Client receives progress events until job is done."""

    async def event_generator() -> AsyncGenerator[str, None]:
        while True:
            if await request.is_disconnected():
                break

            events = JOB_STORE.drain_queue(job_id)
            for ev in events:
                yield f"data: {json.dumps(ev)}\n\n"

            job = JOB_STORE.get_job(job_id)
            if job and job.get("status") in ("done", "error"):
                # Send final state
                yield f"data: {json.dumps({'pct': 100, 'msg': 'done', 'data': job})}\n\n"
                yield "data: [DONE]\n\n"
                break

            await asyncio.sleep(0.3)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.get("/api/results/{job_id}")
def get_results(job_id: str):
    job = JOB_STORE.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.get("/api/jobs")
def list_jobs():
    return {"jobs": JOB_STORE.all_jobs()}


@app.get("/api/system_test")
def system_test():
    """Run diagnostics on all pipeline components that can silently fail."""
    tests = []

    def t(icon, name, status, detail, extra=""):
        tests.append({"icon": icon, "name": name, "status": status,
                       "detail": detail, "extra": extra})

    # 1. Python env check
    import sys
    t("🐍", "Python Environment", "pass",
      f"Python {sys.version.split()[0]} · {sys.executable}")

    # 2. CUDA / GPU
    try:
        import torch
        if torch.cuda.is_available():
            gpu = torch.cuda.get_device_name(0)
            mem = torch.cuda.get_device_properties(0).total_memory // 1024 // 1024
            t("🎮", "CUDA / GPU", "pass", f"{gpu} — {mem} MB VRAM")
        else:
            t("🎮", "CUDA / GPU", "warn",
              "No CUDA GPU found — pipeline will run on CPU (much slower)")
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

    # 5. YOLO11n weights
    import os
    yolo11_path = os.path.join(ROOT_DIR, "yolo11n.pt")
    alt_yolo11 = os.path.expanduser("~/.cache/ultralytics/yolo11n.pt")
    if os.path.exists(yolo11_path):
        sz = os.path.getsize(yolo11_path) // 1024 // 1024
        t("🤖", "YOLO11n weights", "pass", f"yolo11n.pt — {sz} MB", yolo11_path)
    elif os.path.exists(alt_yolo11):
        t("🤖", "YOLO11n weights", "warn", "Found in cache (~/.cache), not in project root", alt_yolo11)
    else:
        t("🤖", "YOLO11n weights", "warn",
          "Not found locally — ultralytics will auto-download on first run (needs internet)")

    # 6. YOLOE-26s-seg-pf weights
    yoloe_path = os.path.join(ROOT_DIR, "yoloe-26s-seg-pf.pt")
    if os.path.exists(yoloe_path):
        sz = os.path.getsize(yoloe_path) // 1024 // 1024
        t("🔎", "YOLOE-26s-pf weights", "pass", f"yoloe-26s-seg-pf.pt — {sz} MB", yoloe_path)
    else:
        t("🔎", "YOLOE-26s-pf weights", "fail",
          "Missing! Run: python -c \"from ultralytics.utils.downloads import attempt_download_asset; attempt_download_asset('yoloe-26s-seg-pf.pt')\"")

    # 7. Videos
    videos = discover_videos()
    if videos:
        names = ", ".join(v["name"] for v in videos[:3])
        extra = f"{names}{' …' if len(videos) > 3 else ''}"
        t("📹", "Video Files", "pass", f"{len(videos)} video(s) found", extra)
    else:
        t("📹", "Video Files", "fail",
          f"No videos found in {ROOT_DIR}. Put .mkv/.mp4/.avi files in the project root.")

    # 8. Outputs directory
    out_dir = os.path.join(ROOT_DIR, "outputs")
    n_runs = len([f for f in os.listdir(out_dir) if f.endswith("_results.json")]) if os.path.isdir(out_dir) else 0
    t("💾", "Past Runs (outputs/)", "pass" if n_runs >= 0 else "warn",
      f"{n_runs} saved run(s) in outputs/", out_dir)

    # 9. LM Studio / VLM
    try:
        import requests as _req
        r = _req.get("http://localhost:1235/v1/models", timeout=3)
        data = r.json()
        models = [m.get("id","") for m in data.get("data", [])]
        if models:
            t("🧠", "LM Studio VLM", "pass",
              f"Connected — loaded: {models[0]}", f"All models: {', '.join(models)}")
        else:
            t("🧠", "LM Studio VLM", "warn",
              "LM Studio is running but no model is loaded. Load a VLM model in LM Studio.")
    except Exception as e:
        t("🧠", "LM Studio VLM", "fail",
          "LM Studio not reachable on port 1235. Start LM Studio and load a VLM model.",
          str(e)[:80])

    # 10. Pipeline import
    try:
        from pipeline.pipeline_runner import PipelineRunner, RunConfig
        from pipeline.layer4_fusion import Layer4Fusion
        t("⚙️", "Pipeline Modules", "pass",
          "All pipeline layers importable (L1–L4)")
    except Exception as e:
        t("⚙️", "Pipeline Modules", "fail", f"Import error: {e}")

    return {"tests": tests, "total": len(tests),
            "passed": sum(1 for t_ in tests if t_["status"] == "pass"),
            "failed": sum(1 for t_ in tests if t_["status"] == "fail")}



@app.get("/api/frame/{job_id}/{event_idx}/{frame_idx}")
def get_annotated_frame(job_id: str, event_idx: int, frame_idx: int):
    """
    Serve a single annotated frame as base64 JPEG with bounding boxes drawn.

    Colour coding:
      RED    — phone / mobile / smartphone
      YELLOW — chit / paper / note
      GREEN  — person
      CYAN   — other detected classes
      MAGENTA— seat exchange highlight

    Text overlay shows: [CLASS] [confidence%] (track ID if known)
    Bottom banner: verdict | score | risk level
    """
    job = JOB_STORE.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    # Try both key names: fresh runs store "video_path", disk JSONs store "video"
    video_path = job.get("video_path") or job.get("video", "")
    if not video_path or not os.path.exists(video_path):
        # Give a helpful error with what we did find
        raise HTTPException(
            status_code=404,
            detail=f"Video file not found: '{video_path}'. Keys in job: {list(job.keys())}"
        )

    scored_events = job.get("scored_events", [])
    if event_idx >= len(scored_events):
        raise HTTPException(status_code=404, detail="Event index out of range")

    # ── Grab the raw frame ─────────────────────────────────────────────
    cap = cv2.VideoCapture(video_path)
    actual_fps = cap.get(cv2.CAP_PROP_FPS) or 27.0  # read real FPS, don't hardcode
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
    ret, frame = cap.read()
    cap.release()
    if not ret:
        raise HTTPException(status_code=404, detail=f"Could not read frame {frame_idx}")

    h, w = frame.shape[:2]

    # ── Suspicious class whitelist ─────────────────────────────────────
    # Only draw boxes for objects relevant to exam cheating detection.
    # Anything else (chair, keyboard, monitor, mouse, microphone, payphone…) is
    # suppressed. Uses the shared taxonomy so this never disagrees with L2/L3/L4
    # about what counts as a phone (previously a naive "phone" in cls.lower()
    # check here drew a RED "phone" box around a microphone).
    def is_suspicious(cls: str) -> bool:
        return is_suspicious_class(cls)

    def box_colour(cls: str):
        if is_phone_class(cls):
            return (0, 0, 255), 3      # Bright RED, thick — highest priority
        if is_paper_class(cls):
            return (0, 200, 255), 2    # Yellow
        if is_person_class(cls):
            return (0, 210, 0), 1      # Green, thin — context only
        return (255, 200, 0), 2        # Cyan fallback

    # ── Load event data — try in-memory first, then disk ──────────────
    ev_data = {}
    in_memory_events = job.get("scored_events", [])
    if event_idx < len(in_memory_events):
        ev_data = in_memory_events[event_idx]

    # Fallback: load from disk JSON (used for past runs loaded via load_from_disk)
    if not ev_data:
        out_path = job.get("output_path", "")
        if out_path and os.path.exists(out_path):
            try:
                with open(out_path, encoding="utf-8") as f:
                    full = json.load(f)
                all_scored = full.get("scored_events", [])
                if event_idx < len(all_scored):
                    ev_data = all_scored[event_idx]
            except Exception:
                pass

    # ── Draw detections onto frame ─────────────────────────────────────
    try:
        detections = ev_data.get("detections", [])

        # Filter to exact frame first; if none match, fall back to the NEAREST
        # sampled frame's detections — NOT every detection in the whole event.
        # L2 only samples every frame_sample_rate-th frame, so most arbitrary
        # frame_idx requests (from the scrubber/keyframe list) won't have an
        # exact match. The old fallback dumped every detection from the
        # entire event onto one still frame — hundreds of boxes from dozens
        # of different moments overlaid on top of each other (the "why are
        # there so many green boxes" screenshots were this bug, not the
        # detector actually finding that much).
        frame_dets = [d for d in detections if d.get("frame_idx") == frame_idx]
        if not frame_dets and detections:
            # FIX: don't just pick the nearest frame by index — that often picks a
            # frame with no phone. Instead prefer the frame with the highest
            # confidence PHONE detection, falling back to nearest by index.
            phone_dets = [d for d in detections
                          if is_phone_class(d.get("class_name","")) and d.get("frame_idx") is not None]
            if phone_dets:
                best_phone = max(phone_dets, key=lambda d: d.get("confidence", 0))
                best_fi    = best_phone["frame_idx"]
                frame_dets = [d for d in detections if d.get("frame_idx") == best_fi]
            else:
                # Fallback: nearest sampled frame by index distance
                frame_idxs_seen = {d.get("frame_idx") for d in detections if d.get("frame_idx") is not None}
                if frame_idxs_seen:
                    nearest = min(frame_idxs_seen, key=lambda fi: abs(fi - frame_idx))
                    frame_dets = [d for d in detections if d.get("frame_idx") == nearest]

        # ── Live re-detect if no saved detections (old runs pre-fix) ───
        if not frame_dets:
            try:
                from ultralytics import YOLO as _YOLO
                _det_model = _YOLO("yolo11n.pt")
                _results = _det_model(frame, verbose=False, conf=0.25)[0]
                for box in _results.boxes:
                    x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
                    cls_id  = int(box.cls[0])
                    cls_name = _results.names.get(cls_id, str(cls_id))
                    # Only keep cheating-relevant classes
                    if not is_suspicious(cls_name):
                        continue
                    conf_val = float(box.conf[0])
                    frame_dets.append({
                        "bbox": [x1, y1, x2, y2],
                        "class_name": cls_name,
                        "confidence": conf_val,
                        "frame_idx": frame_idx,
                        "track_id": None,
                    })
            except Exception as _re:
                logger.debug(f"Live re-detect failed: {_re}")

        for det in frame_dets:
            cls  = det.get("class_name", "unknown")
            # Skip non-suspicious classes entirely
            if not is_suspicious(cls):
                continue
            bbox  = det.get("bbox", [])
            conf  = det.get("confidence", 0)
            tid   = det.get("track_id")
            if len(bbox) < 4:
                continue

            x1, y1, x2, y2 = [int(v) for v in bbox]
            colour, thickness = box_colour(cls)

            # Draw thick box
            cv2.rectangle(frame, (x1, y1), (x2, y2), colour, thickness)

            # Label (skip label for person to reduce clutter)
            if "person" not in cls.lower():
                label_parts = [cls, f"{conf*100:.0f}%"]
                if tid is not None:
                    label_parts.append(f"#{tid}")
                label = " ".join(label_parts)

                (lw, lh), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 1)
                ly = max(y1 - 6, lh + 4)
                cv2.rectangle(frame, (x1, ly - lh - 4), (x1 + lw + 4, ly + 2), colour, -1)
                cv2.putText(frame, label, (x1 + 2, ly - 2),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)

        # Seat exchange highlight
        if ev_data.get("seat_exchange_detected"):
            cv2.line(frame, (0, 0), (w, h), (255, 0, 255), 3)
            cv2.putText(frame, "SEAT EXCHANGE DETECTED", (10, h - 60),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 0, 255), 2, cv2.LINE_AA)

    except Exception as e:
        cv2.putText(frame, f"Box error: {e}", (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 1)

    # ── Bottom banner — verdict, score, risk ───────────────────────────
    verdict = ev_data.get("vlm_verdict", "")
    score   = ev_data.get("activity_score", 0)
    risk    = ev_data.get("risk_level", "")
    expl    = ev_data.get("vlm_explanation", "")[:80]

    RISK_COLOURS = {"HIGH": (0,0,220), "MEDIUM": (0,140,255), "LOW": (0,200,80), "NONE": (120,120,120)}
    banner_col = RISK_COLOURS.get(risk, (60, 60, 60))

    # Draw banner at bottom
    cv2.rectangle(frame, (0, h - 56), (w, h), (20, 20, 20), -1)
    cv2.rectangle(frame, (0, h - 56), (6, h), banner_col, -1)

    verdict_icons = {"phone_use":"PHONE USE","chit_use":"CHIT USE","seat_exchange":"SEAT SWAP",
                     "talking":"TALKING","false_positive":"FALSE POS","unclear":"UNCLEAR"}
    top_text = f"[{risk}]  {verdict_icons.get(verdict, verdict.upper())}  score={score:.3f}"
    cv2.putText(frame, top_text,   (12, h - 36), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255,255,255), 1, cv2.LINE_AA)
    cv2.putText(frame, expl or "", (12, h - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (180,180,180), 1, cv2.LINE_AA)

    # ── Timestamp overlay ──────────────────────────────────────────────
    ts  = frame_idx / actual_fps
    cv2.putText(frame, f"t={ts:.1f}s  frame={frame_idx}  fps={actual_fps:.1f}", (w - 260, 22),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 200, 200), 1, cv2.LINE_AA)

    # ── Encode to JPEG base64 ─────────────────────────────────────────
    _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 88])
    b64 = base64.b64encode(buf).decode("utf-8")
    return {"frame_b64": b64, "frame_idx": frame_idx, "event_idx": event_idx,
            "actual_fps": round(actual_fps, 2),
            "timestamp_s": round(frame_idx / actual_fps, 2)}


@app.get("/api/saved-runs")         # ← primary — never collides with /api/results/{job_id}
@app.get("/api/results/all")         # ← alias
def list_results():
    """List all saved pipeline result files from the outputs/ directory."""
    out_dir = os.path.join(ROOT_DIR, "outputs")
    os.makedirs(out_dir, exist_ok=True)
    files = []
    for fn in sorted(os.listdir(out_dir), reverse=True):
        if fn.endswith("_results.json"):
            fpath = os.path.join(out_dir, fn)
            try:
                with open(fpath, encoding="utf-8") as f:
                    data = json.load(f)
                files.append({
                    "filename": fn,
                    "job_id": data.get("job_id", fn.replace("_results.json", "")),
                    "video": os.path.basename(data.get("video_path", "") or data.get("video", "")),
                    "detector": data.get("config", {}).get("detector", ""),
                    "vlm_model": data.get("config", {}).get("vlm_model", ""),
                    "total_events": data.get("summary", {}).get("total_events", 0),
                    "high_risk": data.get("summary", {}).get("by_risk_level", {}).get("HIGH", 0),
                    "medium_risk": data.get("summary", {}).get("by_risk_level", {}).get("MEDIUM", 0),
                    "by_verdict": data.get("summary", {}).get("by_verdict", {}),
                    "top_score": max((e.get("activity_score", 0) for e in data.get("scored_events", [])), default=0),
                    "size_kb": round(os.path.getsize(fpath) / 1024, 1),
                    "path": fpath,
                })
            except Exception as exc:
                files.append({"filename": fn, "error": str(exc)})
    return {"results": files, "count": len(files)}



@app.get("/api/heatmap/{video_name}")
def get_heatmap(video_name: str):
    """Generate and return a motion heatmap as base64 PNG."""
    from pipeline.layer1_motion import Layer1Motion

    # Find video
    videos = discover_videos()
    video_path = None
    for v in videos:
        if v["name"] == video_name:
            video_path = v["path"]
            break

    if not video_path:
        raise HTTPException(status_code=404, detail="Video not found")

    l1 = Layer1Motion()
    heatmap = l1.get_motion_heatmap(video_path, max_frames=300)

    # Apply colormap
    hm_uint8 = (heatmap * 255).astype(np.uint8)
    hm_color = cv2.applyColorMap(hm_uint8, cv2.COLORMAP_JET)

    _, buf = cv2.imencode(".png", hm_color)
    b64 = base64.b64encode(buf).decode("utf-8")
    return {"heatmap_b64": b64, "width": heatmap.shape[1], "height": heatmap.shape[0]}


@app.get("/")
def root():
    # Serve the dashboard — open http://localhost:8000 in your browser (NOT file://)
    dashboard_path = os.path.join(ROOT_DIR, "dashboard", "index.html")
    if os.path.exists(dashboard_path):
        return FileResponse(dashboard_path)
    return {"message": "MotionScope AI API — open http://localhost:8000 in browser"}


@app.get("/api/results/load/{job_id}")
def load_past_result(job_id: str):
    """
    Load a specific past result from disk back into JOB_STORE.
    Needed when the server was restarted since the run completed.
    """
    # First check if it's already in memory
    existing = JOB_STORE.get_job(job_id)
    if existing and existing.get("status") == "done":
        return {"loaded": True, "job_id": job_id, "source": "memory"}

    # Try to find it on disk
    out_dir = os.path.join(ROOT_DIR, "outputs")
    candidates = [
        os.path.join(out_dir, f"{job_id}_results.json"),
        os.path.join(out_dir, f"{job_id}.json"),
    ]
    # Also scan all files for a matching job_id field
    for fn in os.listdir(out_dir) if os.path.isdir(out_dir) else []:
        if fn.endswith("_results.json"):
            candidates.append(os.path.join(out_dir, fn))

    for fpath in candidates:
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, encoding="utf-8") as f:
                data = json.load(f)
            if data.get("job_id") == job_id or fpath in candidates[:2]:
                data["output_path"] = fpath
                loaded_id = JOB_STORE.load_from_disk(data)
                return {"loaded": True, "job_id": loaded_id, "source": "disk", "file": fpath}
        except Exception as e:
            continue

@app.get("/api/sessions")
def list_sessions(owner: str = None):
    try:
        from api import db as _db
        return _db.list_jobs(owner_email=owner)
    except Exception:
        return []


@app.get("/api/report_status")
def report_status_check():
    return {"available": True}


if __name__ == "__main__":
    import uvicorn
    # Pre-load all past saved results so they're reviewable without re-running
    _preload_past_results()
    # IMPORTANT: Open http://localhost:8000 in your browser — do NOT open index.html directly
    logger.info("Dashboard: http://localhost:8000")
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=False)

