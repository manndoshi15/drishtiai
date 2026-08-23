"""
Pipeline Runner — L1 → L2 → L2b → L3 → L4 Orchestrator
====================================================
"""

import json
import logging
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Callable, Optional, List

logger = logging.getLogger(__name__)

ROOT_DIR    = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUTS_DIR = os.path.join(ROOT_DIR, "outputs")
os.makedirs(OUTPUTS_DIR, exist_ok=True)


# ------------------------------------------------------------------
# Warm model cache
# ------------------------------------------------------------------
# Loading YOLO/YOLOE weights (and, for YOLOE, re-binding the exam vocabulary
# via get_text_pe()/set_classes() — a CLIP-style text-encoding pass) is real,
# non-trivial cost. Previously every single PipelineRunner.run() call built a
# brand-new Layer2Detection/Layer2bPose from scratch and paid that cost again
# — a job queued right after another one waited on a full model reload before
# doing any actual work. These caches make the model load ONCE per backend
# process and get reused across runs (keyed by the config that actually
# changes the loaded model — backend/device — so switching detectors still
# loads the right one).
#
# Thread-safety note: FastAPI's BackgroundTasks can in principle run more than
# one job concurrently (we hit this directly — two runs sharing a GPU serialised
# each other badly). A shared model instance being called from two threads at
# once is not something ultralytics guarantees is safe, so each cache entry
# carries its own lock; callers must hold it for the duration of inference.
_MODEL_CACHE_LOCK = threading.Lock()
_L2_CACHE: dict = {}    # (backend, device) -> {"instance": Layer2Detection, "lock": threading.Lock}
_L2B_CACHE: dict = {}   # (backend, device) -> {"instance": Layer2bPose, "lock": threading.Lock}


def _get_cached_l2(config: dict):
    """Return a warm, already-model-loaded Layer2Detection + its call lock."""
    from pipeline.layer2_detection import Layer2Detection
    key = (config.get("backend"), config.get("device"))
    with _MODEL_CACHE_LOCK:
        entry = _L2_CACHE.get(key)
        if entry is None:
            inst = Layer2Detection(config=config)
            inst.load_model()   # pay the load/vocab-bind cost once, here
            entry = {"instance": inst, "lock": threading.Lock()}
            _L2_CACHE[key] = entry
        else:
            # Refresh tunable params (thresholds, imgsz, tracker, ...) without
            # touching the already-loaded model object.
            entry["instance"].cfg.update(config)
    return entry["instance"], entry["lock"]


def _get_cached_l2b(config: dict):
    """Return a warm, already-model-loaded Layer2bPose + its call lock."""
    from pipeline.layer2b_pose import Layer2bPose
    key = (config.get("backend"), config.get("device"))
    with _MODEL_CACHE_LOCK:
        entry = _L2B_CACHE.get(key)
        if entry is None:
            inst = Layer2bPose(config=config)
            inst.load_model()
            entry = {"instance": inst, "lock": threading.Lock()}
            _L2B_CACHE[key] = entry
        else:
            entry["instance"].cfg.update(config)
    return entry["instance"], entry["lock"]


def _get_video_duration(video_path: str) -> float:
    """Cheap metadata-only read (no frame decode) — used to scale the dashboard's
    activity timeline against the video's actual length."""
    try:
        import cv2
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return 0.0
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
        cap.release()
        return round(frames / fps, 2) if fps else 0.0
    except Exception:
        return 0.0


def _import_layers():
    from pipeline.layer1_motion    import Layer1Motion
    from pipeline.layer2_detection import Layer2Detection
    from pipeline.layer3_vlm       import Layer3VLM
    from pipeline.layer4_fusion    import Layer4Fusion
    return Layer1Motion, Layer2Detection, Layer3VLM, Layer4Fusion


# ------------------------------------------------------------------
# Config dataclass
# ------------------------------------------------------------------

@dataclass
class RunConfig:
    video_path: str
    camera_id: str           = ""
    job_id: str              = ""   # set by app.py so runner uses the same ID

    # L1
    l1: dict = field(default_factory=lambda: {
        "frame_skip": 4,           # FIX: 2→4 — halves L1 frames processed
        "max_l1_dim": 640,         # FIX: downscale to 640px before optical flow — 4x fewer pixels
        "event_open_th": 0.015,
        "event_close_th": 0.006,
        "optical_flow": True,
        "flow_backend": "farneback",
    })

    # L2 — FIX: yolov8s has native COCO 'cell phone' class (#67), no vocab binding needed.
    # yoloe26 binding often silently fails — falls back to full open-vocab and floods
    # detections with payphone/poker-card/microphone noise.
    detector: str = "yolov8s"
    l2: dict = field(default_factory=lambda: {
        "conf_threshold": 0.25,
        "phone_conf_threshold": 0.50,   # FIX: was 0.30 — 37-49% are watermarks/bag straps, not real phones
        "frame_sample_rate": 6,         # was 3 — halves YOLO inference count
        "imgsz": 960,                   # was 1280 — 44% fewer pixels, ~1.5× faster
        "device": "cuda",
        "tracker": "bytetrack",
    })

    # L2b — pose estimation
    enable_pose: bool = True
    l2b: dict = field(default_factory=lambda: {
        "backend": "yolo11n-pose",  # yolo11n-pose is the real model name (yolo26s-pose does NOT exist)
        "device": "cuda",
        "frame_sample_rate": 5,
        "conf_threshold": 0.3,
        "imgsz": 640,
    })

    # L2c — audio analysis: REMOVED. Exam-hall CCTV footage never has an audio
    # track, so the whole audio subsystem (ffmpeg extraction, Silero VAD,
    # pyannote diarization) was pure dead weight on every run.

    # L3
    vlm_model: str = "qwen3-vl-8b-instruct"  # FIX: match what user actually has loaded in LM Studio
    lavad_mode: bool = True    # use LAVAD-style temporal aggregation
    l3: dict = field(default_factory=lambda: {
        "lm_studio_url": "http://localhost:1235/v1",
        "max_keyframes": 2,     # SPEED: was 3 — 2 captions saves ~20s on 8B model per event
        "keyframe_quality": 85,
        "keyframe_max_dim": 768,
        "fast_gate": True,      # skips VLM entirely for clear false_positive/talking events
        "max_tokens": 200,      # SPEED: was 300 — shorter response = faster generation
    })

    # L4 — FIX: w_pose was missing — pose signals (talking, head-down, f_formation)
    # had ZERO weight in the final score despite L2b computing them.
    fusion_weights: dict = field(default_factory=lambda: {
        "w_motion":    0.15,
        "w_detection": 0.35,
        "w_vlm":       0.35,
        "w_pose":      0.15,   # FIX: was missing — pose now contributes to score
    })


# ------------------------------------------------------------------
# Run result
# ------------------------------------------------------------------

@dataclass
class RunResult:
    job_id: str
    video_path: str
    status: str
    start_time: float
    end_time: Optional[float]    = None
    error: Optional[str]         = None
    n_candidate_events: int      = 0
    n_scored_events: int         = 0
    summary: dict = field(default_factory=dict)
    scored_events: list = field(default_factory=list)
    output_path: Optional[str]   = None

    def to_dict(self):
        return {
            "job_id": self.job_id,
            "video_path": self.video_path,
            "status": self.status,
            "start_time": self.start_time,
            "end_time": self.end_time,
            "elapsed_s": round((self.end_time or time.time()) - self.start_time, 1),
            "error": self.error,
            "n_candidate_events": self.n_candidate_events,
            "n_scored_events": self.n_scored_events,
            "summary": self.summary,
            "scored_events": self.scored_events,
            "output_path": self.output_path,
        }


# ------------------------------------------------------------------
# Orchestrator
# ------------------------------------------------------------------

class PipelineRunner:
    """
    Runs the full L1 → L2 → L2b (pose) → L3 (VLM) → L4 (fusion) pipeline.
    (L2c audio was removed — exam-hall CCTV never has an audio track.)
    """

    def __init__(self, config: RunConfig, progress_cb: Optional[Callable] = None):
        self.cfg = config
        self.cb  = progress_cb or (lambda pct, msg, data=None: None)

    def _cb(self, pct: float, msg: str, data: dict = None):
        self.cb(pct, msg, data)
        logger.info(f"[{pct:5.1f}%] {msg}")

    def run(self) -> RunResult:
        # Use job_id from config if provided (set by app.py) so filename matches JOB_STORE key
        job_id = self.cfg.job_id or str(uuid.uuid4())[:8]
        result = RunResult(
            job_id=job_id,
            video_path=self.cfg.video_path,
            status="running",
            start_time=time.time(),
        )

        timings: dict = {}   # layer name → elapsed seconds, surfaced in the output JSON / dashboard

        def _mark(name: str, t_start: float):
            timings[name] = round(time.time() - t_start, 2)

        try:
            Layer1Motion, Layer2Detection, Layer3VLM, Layer4Fusion = _import_layers()

            video_duration_s = _get_video_duration(self.cfg.video_path)

            # ── Auto-scale speed based on video duration ──────────────────────
            # Goal: keep total processing time ≤ video_duration_s / 12
            # For a 1h video (3600s) → budget ~300s (5 min)
            # Strategy: increase frame_skip + disable pose for long videos
            if video_duration_s > 1800:    # > 30 min: aggressive speed mode
                auto_frame_skip = 30       # 1 frame/sec scanned by L1
                auto_l2_sample  = 15       # 1 YOLO inference / 0.5s of event
                auto_imgsz      = 640
                auto_pose       = False    # disable pose for speed
                self._cb(0, f"[TURBO] {video_duration_s/60:.0f}min video → auto frame_skip=30, pose OFF")
            elif video_duration_s > 600:   # > 10 min: moderate speed mode
                auto_frame_skip = 15
                auto_l2_sample  = 10
                auto_imgsz      = 640
                auto_pose       = False
                self._cb(0, f"[FAST] {video_duration_s/60:.0f}min video → auto frame_skip=15, pose OFF")
            else:                          # ≤ 10 min: standard quality mode
                auto_frame_skip = self.cfg.l1.get("frame_skip", 4)
                auto_l2_sample  = self.cfg.l2.get("frame_sample_rate", 6)
                auto_imgsz      = self.cfg.l2.get("imgsz", 960)
                auto_pose       = self.cfg.enable_pose

            # Merge auto-scaled params into layer configs
            l1_cfg = {**self.cfg.l1, "frame_skip": auto_frame_skip, "max_l1_dim": 480}
            l2_cfg = {
                **self.cfg.l2,
                "frame_sample_rate": auto_l2_sample,
                "imgsz": auto_imgsz,
                "conf_threshold": 0.20,
                "phone_conf_threshold": 0.15,
            }

            # ── L1 motion ────────────────────────────────────────────────────
            t0 = time.time()
            self._cb(0, f"L1: motion analysis on {os.path.basename(self.cfg.video_path)}")
            l1 = Layer1Motion(config=l1_cfg)
            events = l1.process_video(
                self.cfg.video_path,
                camera_id=self.cfg.camera_id or os.path.basename(self.cfg.video_path),
                progress_cb=lambda pct, msg: self._cb(pct, msg),
            )
            result.n_candidate_events = len(events)
            _mark("l1_motion_s", t0)
            self._cb(40, f"L1 done: {len(events)} candidate events ({timings['l1_motion_s']}s)")

            if not events:
                self._cb(100, "No motion events — video appears static")
                result.status = "done"
                result.end_time = time.time()
                result.summary = {"total_events": 0, "layer_timings_s": timings,
                                   "video_duration_s": video_duration_s}
                return result

            # ── L2 detection + tracking ───────────────────────────────────────
            t0 = time.time()
            self._cb(41, f"L2: detection ({self.cfg.detector}) on {len(events)} events")
            l2, l2_lock = _get_cached_l2({
                **l2_cfg,
                "backend": self.cfg.detector,
                "models_dir": os.path.join(ROOT_DIR, "models"),
            })
            with l2_lock:   # serialise concurrent inference calls on the shared model
                enriched = l2.process_events(
                    self.cfg.video_path, events,
                    progress_cb=lambda pct, msg: self._cb(pct, msg),
                )
            enriched_dicts = [e.to_dict() for e in enriched]
            _mark("l2_detection_s", t0)
            self._cb(70, f"L2 done: {len(enriched_dicts)} enriched events ({timings['l2_detection_s']}s)")

            # ── L2b pose ─────────────────────────────────────────────────────
            t0 = time.time()
            pose_signals = [None] * len(enriched_dicts)
            if auto_pose:
                try:
                    self._cb(71, "L2b: pose estimation + head angle analysis")
                    l2b, l2b_lock = _get_cached_l2b({**self.cfg.l2b})
                    with l2b_lock:
                        # FIX: pass enriched (L2 EnrichedEvent objects, have primary_person_bbox)
                        # NOT events (L1 CandidateEvent objects, missing bbox info for VLM cropping)
                        pose_signals = l2b.process_events(
                            self.cfg.video_path, enriched,
                            progress_cb=lambda pct, msg: self._cb(pct, msg),
                        )
                    _mark("l2b_pose_s", t0)
                    self._cb(74, f"L2b done ({timings['l2b_pose_s']}s)")
                except Exception as e:
                    _mark("l2b_pose_s", t0)
                    logger.warning(f"[L2b] Skipped due to error: {e}")

            # L2c audio — removed (exam-hall CCTV never has an audio track; see
            # RunConfig comment above). No extraction, no VAD, no model load, no
            # wasted seconds on it.

            # Attach pose signals to enriched event dicts
            for i, ev in enumerate(enriched_dicts):
                ev["pose_signal"] = pose_signals[i] if i < len(pose_signals) else None

            # ── L3 VLM verification ───────────────────────────────────────────
            t0 = time.time()
            self._cb(78, f"L3: VLM verification ({self.cfg.vlm_model})")
            l3 = Layer3VLM(config={
                **self.cfg.l3,
                "model_tag": self.cfg.vlm_model,
            })
            verified = l3.verify_events(
                self.cfg.video_path, enriched_dicts,
                progress_cb=lambda pct, msg: self._cb(pct, msg),
            )
            _mark("l3_vlm_s", t0)
            self._cb(95, f"L3 done ({timings['l3_vlm_s']}s)")

            # ── L4 fusion ─────────────────────────────────────────────────────
            t0 = time.time()
            self._cb(96, "L4: fusion scoring with pose signals")
            l4 = Layer4Fusion(weights=self.cfg.fusion_weights)
            scored = l4.fuse(verified)
            summary = l4.summary(scored)
            _mark("l4_fusion_s", t0)
            summary["layer_timings_s"] = timings
            summary["video_duration_s"] = video_duration_s
            top_msg = f"top score={scored[0].activity_score:.3f}" if scored else "no events"
            self._cb(99, f"L4 done: {len(scored)} events — {top_msg}")

            # ── Save output ───────────────────────────────────────────────────
            output = {
                "job_id": job_id,
                "video": self.cfg.video_path,
                "config": {
                    # Core selection
                    "detector": self.cfg.detector,
                    "vlm_model": self.cfg.vlm_model,
                    "lavad_mode": self.cfg.lavad_mode,
                    "pose_enabled": self.cfg.enable_pose,
                    # L1 params
                    "frame_skip": self.cfg.l1.get("frame_skip", 4),
                    "flow_backend": self.cfg.l1.get("flow_backend", "farneback"),
                    "event_open_th": self.cfg.l1.get("event_open_th", 0.015),
                    # L2 params
                    "conf_threshold": self.cfg.l2.get("conf_threshold", 0.15),
                    "phone_conf_threshold": self.cfg.l2.get("phone_conf_threshold", 0.10),
                    "imgsz": self.cfg.l2.get("imgsz", 1280),
                    "tracker": self.cfg.l2.get("tracker", "bytetrack"),
                    "frame_sample_rate": self.cfg.l2.get("frame_sample_rate", 3),
                    # L3 params
                    "lm_studio_url": self.cfg.l3.get("lm_studio_url", "http://localhost:1235/v1"),
                    "max_keyframes": self.cfg.l3.get("max_keyframes", 5),
                    # L4 fusion weights
                    "fusion_weights": self.cfg.fusion_weights,
                },
                "summary": summary,
                "scored_events": [e.to_dict() for e in scored],
            }
            out_path = os.path.join(OUTPUTS_DIR, f"{job_id}_results.json")
            with open(out_path, "w") as f:
                json.dump(output, f, indent=2)

            result.status = "done"
            result.end_time = time.time()
            result.n_scored_events = len(scored)
            result.summary = summary
            result.scored_events = [e.to_dict() for e in scored]
            result.output_path = out_path
            self._cb(100, f"Pipeline complete — {len(scored)} events → {out_path}",
                     data=result.to_dict())

        except Exception as e:
            import traceback
            logger.error(f"[PipelineRunner] Error:\n{traceback.format_exc()}")
            result.status = "error"
            result.error = str(e)
            result.end_time = time.time()
            self._cb(100, f"ERROR: {e}")

        return result


# ------------------------------------------------------------------
# CLI self-test
# ------------------------------------------------------------------
if __name__ == "__main__":
    import sys
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")

    video    = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    detector = sys.argv[2] if len(sys.argv) > 2 else "yolo11"
    vlm      = sys.argv[3] if len(sys.argv) > 3 else "qwen3-vl-4b"

    def progress(pct, msg, data=None):
        print(f"  [{pct:5.1f}%] {msg}")

    cfg    = RunConfig(video_path=video, detector=detector, vlm_model=vlm)
    runner = PipelineRunner(cfg, progress_cb=progress)
    result = runner.run()

    print(f"\n=== Run complete ===")
    print(f"  Status:  {result.status}")
    print(f"  Events:  {result.n_scored_events} scored (from {result.n_candidate_events} candidates)")
    print(f"  Elapsed: {(result.end_time or time.time()) - result.start_time:.1f}s")
    if result.output_path:
        print(f"  Output:  {result.output_path}")
    if result.error:
        print(f"  Error:   {result.error}")

