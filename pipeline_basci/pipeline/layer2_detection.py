"""
Layer 2 — Object Detection & Tracking
=======================================
Runs ONLY on candidate event frames from L1.
Supports multiple backends: yoloe26, yolo26, yolo11, yolo_world.
Outputs events enriched with bounding boxes, class labels, confidence, track IDs.
"""

import cv2
import numpy as np
from dataclasses import dataclass, asdict, field
from typing import List, Optional, Dict, Callable, Tuple
import logging
import json
import os

try:
    from pipeline.taxonomy import is_phone_class, is_paper_class, is_person_class, is_suspicious_class, class_kind
except ImportError:   # allows `python pipeline/layer2_detection.py` standalone self-test
    from taxonomy import is_phone_class, is_paper_class, is_person_class, is_suspicious_class, class_kind

logger = logging.getLogger(__name__)


@dataclass
class Detection:
    frame_idx: int
    track_id: Optional[int]
    class_name: str
    confidence: float
    bbox: list   # [x1, y1, x2, y2]

    def to_dict(self):
        return asdict(self)


@dataclass
class SeatZone:
    zone_id: str
    polygon: list   # list of [x, y] points


@dataclass
class EnrichedEvent:
    """L1 event enriched with L2 detection + tracking results."""
    # --- copied from L1 ---
    camera_id: str
    start_frame: int
    end_frame: int
    start_ts: float
    end_ts: float
    roi_bbox: list
    motion_score: float
    peak_motion_score: float
    frame_count: int
    keyframes: list

    # --- L2 additions ---
    detections: list = field(default_factory=list)          # List[Detection.to_dict()]
    max_detection_confidence: float = 0.0
    detected_classes: list = field(default_factory=list)    # unique class names seen
    track_ids_seen: list = field(default_factory=list)
    seat_exchange_detected: bool = False
    seat_exchange_detail: Optional[str] = None
    detector_used: str = ""
    primary_person_bbox: Optional[list] = None              # [x1,y1,x2,y2] largest person det

    def to_dict(self):
        return asdict(self)


# ------------------------------------------------------------------
# Model loader
# ------------------------------------------------------------------

def _load_yolo_model(backend: str, models_dir: str = "models"):
    """
    Load a YOLO/YOLOE model by backend name.
    Ultralytics auto-downloads weights to ~/.cache/ultralytics on first run.
    Returns (model, is_open_vocab: bool)

    YOLOE variant guide:
      yoloe-26s-seg.pt   — standard text-prompt model. Supports set_classes()+get_text_pe().
                           This is the CORRECT model for exam-vocabulary binding.
      yoloe-26s-seg-pf.pt — prompt-FREE variant. Cannot be restricted to specific classes.
                             Uses all 4585 internal classes — DO NOT USE for this pipeline.

    Fallback chain:
      yoloe26  →  yoloe-26s-seg.pt (standard, supports set_classes)
               →  yoloe-26n-seg.pt (nano)
               →  yolo11n.pt       (COCO, always available, has 'cell phone' class)
    """
    os.makedirs(models_dir, exist_ok=True)

    try:
        from ultralytics import YOLO
    except ImportError:
        raise ImportError("ultralytics not installed. Run: pip install ultralytics")

    try:
        from ultralytics import YOLOE
        has_yoloe = True
    except ImportError:
        has_yoloe = False
        logger.warning("[L2] YOLOE not available — falling back to YOLO11n")

    backend = backend.lower()

    # ── YOLOE standard (text-prompt, NOT prompt-free) ────────────────────
    # Use yoloe-26s-seg.pt / yoloe-26n-seg.pt — these accept set_classes()+get_text_pe()
    # The -pf (prompt-free) variants CANNOT be restricted and will flood detected_classes
    # with thousands of garbage labels. Never use -pf for this pipeline.
    if backend in ("yoloe26", "yoloe26n") and has_yoloe:
        candidates = (
            ["yoloe-26s-seg.pt", "yoloe-26n-seg.pt"] if backend == "yoloe26"
            else ["yoloe-26n-seg.pt", "yoloe-26s-seg.pt"]
        )
        for model_file in candidates:
            try:
                logger.info(f"[L2] Loading YOLOE (text-prompt, non-pf): {model_file}")
                model = YOLOE(model_file)
                logger.info(f"[L2] YOLOE loaded OK: {model_file}")
                return model, True   # is_open_vocab=True — caller will bind vocab
            except Exception as e:
                logger.warning(f"[L2] YOLOE({model_file}) failed: {e} — trying next")
        logger.warning("[L2] All YOLOE variants failed — falling back to yolo11n")

    # ── YOLO-World ────────────────────────────────────────────────
    if backend == "yolo_world":
        try:
            logger.info("[L2] Loading YOLO-World: yolov8s-worldv2.pt")
            model = YOLO("yolov8s-worldv2.pt")
            return model, True
        except Exception as e:
            logger.warning(f"[L2] YOLO-World failed: {e} — falling back to yolo11n")

    # ── Standard closed-vocab YOLO (COCO 80 classes, has 'cell phone') ─────
    # yolov8s-seg: instance segmentation — more precise masks for phones/chits on desk
    standard_map = {
        "yolo26":    "yolo12n.pt",
        "yolo26s":   "yolo12s.pt",
        "yolo11":    "yolo11n.pt",
        "yolo11s":   "yolo11s.pt",
        "yolov8":    "yolov8n.pt",
        "yolov8s":   "yolov8s-seg.pt",   # ← segmentation model for phone/chit pixel masks
        "yolov8seg": "yolov8s-seg.pt",
        "yolov8n":   "yolov8n.pt",
    }
    model_file = standard_map.get(backend, "yolov8s-seg.pt")

    try:
        logger.info(f"[L2] Loading YOLO: {model_file}")
        model = YOLO(model_file)
        logger.info(f"[L2] YOLO loaded: {model_file}")
        return model, False
    except Exception as e:
        logger.warning(f"[L2] {model_file} failed ({e}) — falling back to yolov8s.pt")
        try:
            model = YOLO("yolov8s.pt")
            return model, False
        except Exception:
            model = YOLO("yolo11n.pt")
            return model, False



# ------------------------------------------------------------------
# Seat zone logic
# ------------------------------------------------------------------

def point_in_polygon(point: Tuple[float, float], polygon: list) -> bool:
    """Ray-casting polygon containment test."""
    x, y = point
    n = len(polygon)
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def detect_seat_exchange(
    track_history: Dict[int, List[Tuple[float, float]]],  # track_id → list of centroids
    seat_zones: List[SeatZone],
    min_frames_in_zone: int = 5,
) -> Tuple[bool, Optional[str]]:
    """
    Detect seat exchange: if a person moves from zone A to zone B,
    and another person moves from zone B to zone A, within the same event window.
    """
    if not seat_zones:
        return False, None

    # Build zone assignment history per track
    # zone_sequence[track_id] = list of zone_ids (one per frame) or None
    zone_seq: Dict[int, List[Optional[str]]] = {}
    for tid, centroids in track_history.items():
        seq = []
        for cx, cy in centroids:
            assigned = None
            for zone in seat_zones:
                if point_in_polygon((cx, cy), zone.polygon):
                    assigned = zone.zone_id
                    break
            seq.append(assigned)
        zone_seq[tid] = seq

    # Find first and last zone for each track (ignoring None)
    zone_starts: Dict[int, str] = {}
    zone_ends:   Dict[int, str] = {}
    for tid, seq in zone_seq.items():
        non_none = [z for z in seq if z is not None]
        if non_none:
            zone_starts[tid] = non_none[0]
            zone_ends[tid]   = non_none[-1]

    # Look for a swap: track A started in Z1 ended in Z2, track B started in Z2 ended in Z1
    tids = list(zone_starts.keys())
    for i in range(len(tids)):
        for j in range(i + 1, len(tids)):
            a, b = tids[i], tids[j]
            if (zone_starts.get(a) and zone_ends.get(a) and
                zone_starts.get(b) and zone_ends.get(b)):
                if (zone_starts[a] == zone_ends[b] and
                    zone_ends[a]   == zone_starts[b] and
                    zone_starts[a] != zone_ends[a]):
                    detail = (f"Track {a}: zone {zone_starts[a]}→{zone_ends[a]}, "
                              f"Track {b}: zone {zone_starts[b]}→{zone_ends[b]}")
                    return True, detail

    return False, None


# ------------------------------------------------------------------
# Main Layer 2 class
# ------------------------------------------------------------------

EXAM_PROMPTS = [
    "mobile phone", "cell phone", "smartphone",
    "piece of paper", "chit", "folded note", "handwritten paper",
    "person",
]

PHONE_CLASSES  = {"cell phone", "mobile phone", "smartphone", "phone"}
CHIT_CLASSES   = {"chit", "piece of paper", "paper", "folded note", "handwritten paper", "note"}
PERSON_CLASSES = {"person"}

# ── Phone bbox geometry sanity check ────────────────────────────────────────
# A real hand-held phone seen from CCTV height is always small on-screen and
# roughly rectangular (~1.4-2.6 long-side/short-side ratio). A "phone" bbox
# that covers a big chunk of the frame, or is a long thin sliver, is almost
# always a misclassified laptop/monitor/tablet/arm rather than a real phone —
# this is the #1 cause of visibly wrong-looking phone boxes.
PHONE_MAX_AREA_FRAC   = 0.06   # phone bbox area vs full-frame area
PHONE_MAX_ASPECT      = 4.0    # long-side / short-side


def _is_plausible_phone_bbox(bbox: list, frame_w: int, frame_h: int) -> bool:
    x1, y1, x2, y2 = bbox
    w, h = x2 - x1, y2 - y1
    if w <= 0 or h <= 0:
        return False
    frame_area = max(frame_w * frame_h, 1)
    if (w * h) / frame_area > PHONE_MAX_AREA_FRAC:
        return False
    aspect = max(w, h) / max(min(w, h), 1e-6)
    if aspect > PHONE_MAX_ASPECT:
        return False
    return True


def _iou(a: list, b: list) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


NMS_IOU_THRESHOLD = 0.45


def _dedup_group_key(d: "Detection") -> tuple:
    """
    Group phone/paper detections by TAXONOMY KIND rather than exact class
    name — the open-vocab detector often labels the same physical phone
    "cell phone" in one pass and "smartphone" in another (or "folded note"
    vs "handwritten paper" for chits); those are still the same object and
    must collapse together. Person/other stay grouped by exact class name
    so we never accidentally merge two genuinely different co-located objects.
    """
    kind = class_kind(d.class_name)
    if kind in ("phone", "paper"):
        return (d.frame_idx, kind)
    return (d.frame_idx, d.class_name)


def _dedup_detections(detections: List["Detection"]) -> List["Detection"]:
    """
    Cross-pass NMS. A single frame can be scanned by up to three separate
    model calls (main pass, phone-specific low-threshold pass, per-person
    ROI-crop pass) — Ultralytics does NMS *within* each call, but nothing
    dedupes the same physical object detected by multiple calls, sometimes
    even under different (synonymous) class labels. Group by (frame_idx,
    taxonomy kind) and greedily suppress lower-confidence boxes that overlap
    a higher-confidence one above NMS_IOU_THRESHOLD.
    """
    if not detections:
        return detections

    groups: Dict[tuple, List["Detection"]] = {}
    for d in detections:
        groups.setdefault(_dedup_group_key(d), []).append(d)

    kept: List["Detection"] = []
    for group in groups.values():
        group_sorted = sorted(group, key=lambda d: d.confidence, reverse=True)
        suppressed = [False] * len(group_sorted)
        for i, di in enumerate(group_sorted):
            if suppressed[i]:
                continue
            kept.append(di)
            for j in range(i + 1, len(group_sorted)):
                if suppressed[j]:
                    continue
                if _iou(di.bbox, group_sorted[j].bbox) > NMS_IOU_THRESHOLD:
                    suppressed[j] = True
    return kept


class Layer2Detection:
    """
    L2 object detection + tracking on candidate event frames.
    """

    DEFAULT_CONFIG = dict(
        backend="yolov8s",          # yolov8s-seg: segmentation for precise phone/chit masks
        tracker="bytetrack",
        conf_threshold=0.20,        # CCTV: lower general threshold (phones appear small)
        phone_conf_threshold=0.15,  # CCTV: aggressive low-threshold phone pass (small, dark objects)
        iou_threshold=0.45,
        imgsz=960,                  # 960 is 44% fewer pixels than 1280, ~1.5x faster
        device="cuda",
        frame_sample_rate=6,
        seat_zones=[],
        models_dir="models",
        use_segmentation=True,      # Extract pixel masks for precise phone/chit outlines
    )

    def __init__(self, config: Optional[dict] = None):
        self.cfg = {**self.DEFAULT_CONFIG, **(config or {})}
        self._model = None
        self._is_open_vocab = False
        self._vocab_bound = False   # True only if set_classes() actually succeeded
        self._device = self._resolve_device(self.cfg["device"])

    def _resolve_device(self, preferred: str) -> str:
        try:
            import torch
            if preferred == "cuda" and torch.cuda.is_available():
                return "cuda"
        except ImportError:
            pass
        return "cpu"

    def load_model(self):
        if self._model is None:
            self._model, self._is_open_vocab = _load_yolo_model(
                self.cfg["backend"], self.cfg["models_dir"]
            )
            if self._is_open_vocab:
                # Bind the model to ONLY our 8 exam-relevant classes.
                # This requires the standard (non-pf) yoloe-26s-seg.pt checkpoint.
                # get_text_pe() computes text prompt embeddings for our vocabulary
                # then set_classes() binds them — after this, the model only detects
                # classes in EXAM_PROMPTS, not all 4585 internal classes.
                try:
                    text_pe = self._model.get_text_pe(EXAM_PROMPTS)
                    self._model.set_classes(EXAM_PROMPTS, text_pe)
                    self._vocab_bound = True
                    logger.info(f"[L2] YOLOE vocabulary bound to: {EXAM_PROMPTS}")
                except Exception as e:
                    # IMPORTANT: if binding fails, the model silently reverts to its full
                    # ~4585-class internal vocabulary (payphone, poker card, flower girl,
                    # paper cutter, keycard, ...). That is the #1 cause of "wrong phone
                    # detection" — those garbage classes get treated as real evidence
                    # downstream. We can't undo the failed bind, so we log LOUDLY and rely
                    # on the unconditional suspicious-class filter below to strip the noise.
                    self._vocab_bound = False
                    logger.error(
                        f"[L2] YOLOE vocabulary binding FAILED: {e}. Model will emit its full "
                        f"open vocabulary (thousands of irrelevant classes) — relying on the "
                        f"taxonomy safety filter to remove noise. If using yoloe-26s-seg-pf.pt, "
                        f"it cannot accept set_classes — switch to yoloe-26s-seg.pt (no -pf suffix)."
                    )
        return self._model

    def _select_keyframes_motion_aware(
        self,
        event,
        all_detections: List[Detection],
        n: int = 5,
    ) -> list:
        """
        P3 — Motion-aware keyframe selection.
        Always includes: event start, peak-motion frame, first-detection frame, midpoint, end.
        This catches short suspicious actions that sit between uniform-spaced samples.
        """
        start_f = event.start_frame
        end_f   = event.end_frame
        mid_f   = (start_f + end_f) // 2

        candidates = {start_f, mid_f, end_f}

        # Peak-motion frame from the motion_curve stored in L1
        motion_curve = getattr(event, 'motion_curve', [])
        if motion_curve:
            peak_idx = int(np.argmax(motion_curve))
            # motion_curve is sampled every frame_skip frames starting at start_frame
            # Use L1's frame_skip approximation: assume curve[i] ≈ frame start_f + i*(end_f-start_f)//len(curve)
            step = max(1, (end_f - start_f) // max(len(motion_curve), 1))
            peak_frame = start_f + peak_idx * step
            candidates.add(min(peak_frame, end_f))

        # First frame where a detection was found (most likely phone appearance)
        if all_detections:
            first_det_frame = min(d.frame_idx for d in all_detections)
            candidates.add(first_det_frame)
            # Also add frame of highest-conf detection
            best_det = max(all_detections, key=lambda d: d.confidence)
            candidates.add(best_det.frame_idx)

        # Sort and cap to n
        selected = sorted(candidates)[:n]
        if len(selected) < n:
            # Pad with evenly spaced frames if we have fewer than n
            step = max(1, (end_f - start_f) // (n - len(selected) + 1))
            extra = list(range(start_f, end_f + 1, step))
            combined = sorted(set(selected + extra))[:n]
            return combined
        return selected

    def _crop_roi(self, frame: np.ndarray, bbox: list, expand: float = 1.5) -> np.ndarray:
        """
        P4 — Safely expand a bounding box by `expand` factor and crop the frame.
        Used to give L3 VLM a tight crop of the suspicious person rather than the full frame.
        """
        h, w = frame.shape[:2]
        x1, y1, x2, y2 = [float(v) for v in bbox]
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        bw, bh = (x2 - x1) * expand / 2, (y2 - y1) * expand / 2
        nx1 = max(0, int(cx - bw))
        ny1 = max(0, int(cy - bh))
        nx2 = min(w, int(cx + bw))
        ny2 = min(h, int(cy + bh))
        if nx2 <= nx1 or ny2 <= ny1:
            return frame  # degenerate bbox — return full frame
        return frame[ny1:ny2, nx1:nx2]

    def _run_detection_with_roi_crop(
        self,
        model,
        frame: np.ndarray,
        frame_idx: int,
        person_bboxes: list,
    ) -> List[Detection]:
        """
        P4 — ROI crop secondary pass.
        For each detected person, crop their region (1.5x expanded) and re-run
        detection at a lower threshold to find small objects (phones, chits).
        Merges new detections back into the frame coordinate system.
        """
        new_dets: List[Detection] = []
        for pbbox in person_bboxes:
            crop = self._crop_roi(frame, pbbox, expand=1.5)
            if crop is frame:   # degenerate
                continue
            # Offset: top-left of the crop in the original frame
            x1, y1 = max(0, int(pbbox[0])), max(0, int(pbbox[1]))
            try:
                results = model.predict(
                    crop,
                    conf=self.cfg.get("phone_conf_threshold", 0.10),
                    iou=self.cfg["iou_threshold"],
                    imgsz=640,   # smaller crop — use 640 for speed
                    device=self._device,
                    verbose=False,
                )
                if results and results[0].boxes is not None:
                    for box in results[0].boxes:
                        cls_id   = int(box.cls[0])
                        cls_name = results[0].names.get(cls_id, str(cls_id)) if results[0].names else str(cls_id)
                        # Only add phone/chit classes — person already found
                        if not (is_phone_class(cls_name) or is_paper_class(cls_name)):
                            continue
                        conf = float(box.conf[0])
                        # Re-project crop coordinates back to full-frame
                        cx1, cy1, cx2, cy2 = box.xyxy[0].cpu().numpy().tolist()
                        new_dets.append(Detection(
                            frame_idx=frame_idx,
                            track_id=None,
                            class_name=cls_name,
                            confidence=round(conf, 4),
                            bbox=[round(cx1 + x1, 1), round(cy1 + y1, 1),
                                  round(cx2 + x1, 1), round(cy2 + y1, 1)],
                        ))
            except Exception as e:
                logger.debug(f"[L2] ROI crop pass failed on frame {frame_idx}: {e}")
        return new_dets

    def process_events(
        self,
        video_path: str,
        events,  # List[CandidateEvent] from L1
        seat_zones: Optional[List[SeatZone]] = None,
        progress_cb: Optional[Callable] = None,
    ) -> List[EnrichedEvent]:
        """
        For each L1 candidate event, extract frames and run:
          1. Detection + tracking on sampled frames
          2. ROI crop secondary pass around each detected person (P4)
          3. Motion-aware keyframe selection for L3 (P3)
        Returns list of EnrichedEvent.
        """
        model = self.load_model()
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise IOError(f"Cannot open video: {video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        frame_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        frame_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        enriched: List[EnrichedEvent] = []

        for ev_idx, event in enumerate(events):
            if progress_cb:
                base = 42
                pct = base + (ev_idx / max(len(events), 1)) * 35
                progress_cb(pct, f"L2: processing event {ev_idx+1}/{len(events)} "
                                  f"({event.start_ts:.1f}s-{event.end_ts:.1f}s)")

            # Collect frames sampled from the event window (cap to 12 for high speed)
            frame_indices = list(range(
                event.start_frame,
                event.end_frame + 1,
                max(self.cfg["frame_sample_rate"], 8),
            ))
            if len(frame_indices) > 12:
                step = len(frame_indices) // 12
                frame_indices = frame_indices[::step][:12]

            if not frame_indices:
                frame_indices = [event.start_frame]

            frames = []
            for fidx in frame_indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, fidx)
                ret, frame = cap.read()
                if ret:
                    frames.append((fidx, frame))


            # ── Main detection pass ─────────────────────────────────────────
            all_detections: List[Detection] = []
            track_history: Dict[int, List[Tuple[float, float]]] = {}
            person_bboxes_by_frame: Dict[int, list] = {}   # frame_idx → person bboxes

            for fidx, frame in frames:
                dets = self._run_detection(model, frame, fidx)
                all_detections.extend(dets)
                for d in dets:
                    if d.track_id is not None:
                        track_history.setdefault(d.track_id, [])
                        cx = (d.bbox[0] + d.bbox[2]) / 2
                        cy = (d.bbox[1] + d.bbox[3]) / 2
                        track_history[d.track_id].append((cx, cy))
                    # Collect person bboxes for ROI crop pass
                    if is_person_class(d.class_name):
                        person_bboxes_by_frame.setdefault(fidx, []).append(d.bbox)

            # ── P4: ROI crop secondary pass ───────────────────────────────
            # Re-run at lower threshold on person bounding boxes — finds phones
            # that are too small to detect in the full-frame pass.
            for fidx, frame in frames:
                person_bboxes = person_bboxes_by_frame.get(fidx, [])
                if not person_bboxes:
                    continue
                crop_dets = self._run_detection_with_roi_crop(
                    model, frame, fidx, person_bboxes
                )
                if crop_dets:
                    logger.debug(f"[L2] ROI crop pass found {len(crop_dets)} extra dets on frame {fidx}")
                    all_detections.extend(crop_dets)

            # ── Cross-pass deduplication (NMS) ──────────────────────────────
            # Each frame can go through UP TO THREE separate detection passes:
            # the main pass, a phone-specific low-threshold pass (inside
            # _run_detection), and a per-person ROI-crop pass above. Ultralytics
            # runs NMS *within* each individual call, but nothing dedupes
            # *across* those three calls — the same physical phone could get
            # logged 3-4 times at slightly different confidences/box positions.
            # That is what produced events with 500+ stored "detections" and
            # frames showing a dozen overlapping "cell phone 13%/14%/62%" boxes
            # on what was really one phone. Dedupe per-frame, per-class, by IoU.
            n_before_nms = len(all_detections)
            all_detections = _dedup_detections(all_detections)
            if len(all_detections) != n_before_nms:
                logger.info(f"[L2] Cross-pass NMS: {n_before_nms} → {len(all_detections)} detections "
                            f"(merged duplicate boxes from main/phone/ROI-crop passes)")

            # ── Seat exchange check ────────────────────────────────────
            swap_detected, swap_detail = False, None
            if seat_zones:
                swap_detected, swap_detail = detect_seat_exchange(
                    track_history, seat_zones
                )

            # ── Aggregate detections ────────────────────────────────────
            max_conf = max((d.confidence for d in all_detections), default=0.0)
            # classes_seen from ACTUAL box detections only (not results[0].names)
            classes_seen = list(dict.fromkeys(d.class_name for d in all_detections))
            tracks_seen  = list(set(d.track_id for d in all_detections if d.track_id))

            # ── Taxonomy safety filter (ALWAYS applied, not just for open-vocab) ────
            # Whatever backend ran (bound YOLOE, unbound/failed-bind YOLOE, YOLO-World,
            # or closed-vocab COCO), only phone/paper-chit/person classes are ever
            # relevant to this pipeline. This is what prevents garbage open-vocab
            # classes ("payphone", "poker card", "flower girl", "paper cutter",
            # "keycard", "microphone") from being treated as detector evidence by L3/L4.
            n_before = len(all_detections)
            classes_seen = [c for c in classes_seen if is_suspicious_class(c)]
            cheating_dets = [d for d in all_detections if is_suspicious_class(d.class_name)]
            if len(cheating_dets) != n_before:
                logger.info(f"[L2] Taxonomy filter: {n_before} → {len(cheating_dets)} detections "
                            f"(dropped non phone/paper/person classes)")

            # ── Phone bbox geometry sanity filter ───────────────────────────
            # Drop "phone" detections whose box is too big / too oddly shaped to
            # plausibly be a hand-held phone (usually a misclassified laptop,
            # monitor, or forearm). Paper/person boxes are left alone.
            n_geom_before = len(cheating_dets)
            cheating_dets = [
                d for d in cheating_dets
                if not is_phone_class(d.class_name)
                or _is_plausible_phone_bbox(d.bbox, frame_w, frame_h)
            ]
            if len(cheating_dets) != n_geom_before:
                logger.info(f"[L2] Phone geometry filter dropped {n_geom_before - len(cheating_dets)} "
                            f"implausibly large/odd-shaped 'phone' box(es)")
                classes_seen = list(dict.fromkeys(d.class_name for d in cheating_dets))

            all_detections = cheating_dets
            # max_detection_confidence should reflect how confident the detector is about a
            # SUSPICIOUS object (phone/paper), not merely how confident it is that a person
            # is sitting there. Person-only confidence used to leak into this field and, via
            # L4's `w_detection * det_conf` term, inflate the activity score of ordinary
            # "candidate sitting/talking" events into false phone_use HIGH risk.
            phone_paper_dets = [d for d in all_detections
                                 if is_phone_class(d.class_name) or is_paper_class(d.class_name)]
            max_conf = max((d.confidence for d in phone_paper_dets), default=0.0)

            # ── Stationary object filter ─────────────────────────────────
            # Remove detections whose bounding box appears at the SAME position in
            # >60% of processed frames — these are wall-mounted background fixtures
            # (AC units, fire alarms, call boxes), NOT hand-held objects.
            # The payphone at [1112,16,1194,117] is the canonical example: 87% conf
            # every frame of a static background object in the top-right corner.
            if len(frames) >= 3 and all_detections:
                # Group bboxes by rounded position (within 15px tolerance)
                from collections import Counter
                pos_counter = Counter()
                for d in all_detections:
                    rounded = tuple(round(v / 15) * 15 for v in d.bbox)
                    pos_counter[rounded] += 1
                n_frames_seen = max(len(frames), 1)
                stationary_positions = {
                    pos for pos, cnt in pos_counter.items()
                    if cnt / n_frames_seen > 0.60  # appears in >60% of frames
                }
                if stationary_positions:
                    filtered = [
                        d for d in all_detections
                        if tuple(round(v / 15) * 15 for v in d.bbox) not in stationary_positions
                        or is_person_class(d.class_name)  # never filter persons
                    ]
                    n_removed = len(all_detections) - len(filtered)
                    if n_removed > 0:
                        logger.info(f"[L2] Stationary filter removed {n_removed} background dets "
                                    f"(e.g. wall fixtures at fixed positions)")
                        all_detections = filtered
                        # Recalc (keep the phone/paper-only semantics for max_conf)
                        classes_seen = list(dict.fromkeys(d.class_name for d in all_detections))
                        phone_paper_dets = [d for d in all_detections
                                             if is_phone_class(d.class_name) or is_paper_class(d.class_name)]
                        max_conf = max((d.confidence for d in phone_paper_dets), default=0.0)

            # ── P3: Motion-aware keyframe selection ────────────────────────
            # Replaces L1's naive uniform-spaced keyframes with detection-anchored frames.
            smart_keyframes = self._select_keyframes_motion_aware(event, all_detections)

            # ── Primary person bbox for L3 ROI crop ──────────────────────
            # Largest person detection across all frames of this event.
            person_dets = [d for d in all_detections if is_person_class(d.class_name)]
            primary_person_bbox = None
            if person_dets:
                def bbox_area(d):
                    return (d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1])
                largest = max(person_dets, key=bbox_area)
                primary_person_bbox = largest.bbox

            enriched.append(EnrichedEvent(
                camera_id=event.camera_id,
                start_frame=event.start_frame,
                end_frame=event.end_frame,
                start_ts=event.start_ts,
                end_ts=event.end_ts,
                roi_bbox=event.roi_bbox,
                motion_score=event.motion_score,
                peak_motion_score=event.peak_motion_score,
                frame_count=event.frame_count,
                keyframes=smart_keyframes,         # P3: motion-aware selection
                detections=[d.to_dict() for d in all_detections],
                max_detection_confidence=round(max_conf, 4),
                detected_classes=classes_seen,
                track_ids_seen=tracks_seen,
                seat_exchange_detected=swap_detected,
                seat_exchange_detail=swap_detail,
                detector_used=self.cfg["backend"],
                primary_person_bbox=primary_person_bbox,  # P4: for L3 crop
            ))

        cap.release()

        if progress_cb:
            progress_cb(78, f"L2 complete: {len(enriched)} events enriched")

        return enriched

    def _run_detection(self, model, frame: np.ndarray, frame_idx: int) -> List[Detection]:
        """
        Run detection + tracking on a single frame.
        Tracker backend is configurable:
          bytetrack — fast, appearance-free (default)
          botsort   — adds appearance-based re-ID, better for seat-swap detection
        Both are built into ultralytics >= 8.0 (no extra install needed).
        """
        dets: List[Detection] = []
        # Map config name → ultralytics tracker yaml
        tracker_cfg = {
            "bytetrack": "bytetrack.yaml",
            "botsort":   "botsort.yaml",
        }.get(self.cfg.get("tracker", "bytetrack"), "bytetrack.yaml")

        try:
            results = model.track(
                frame,
                conf=self.cfg["conf_threshold"],
                iou=self.cfg["iou_threshold"],
                imgsz=self.cfg["imgsz"],
                device=self._device,
                tracker=tracker_cfg,
                persist=True,
                verbose=False,
            )
            if results and results[0].boxes is not None:
                boxes = results[0].boxes
                # segmentation masks if yolov8-seg is running
                masks_data = results[0].masks  # None for bbox-only models
                seen_bboxes = set()
                for i, box in enumerate(boxes):
                    xyxy = box.xyxy[0].cpu().numpy().tolist()
                    conf = float(box.conf[0])
                    cls_id = int(box.cls[0])
                    cls_name = (results[0].names.get(cls_id, str(cls_id))
                                if results[0].names else str(cls_id))
                    track_id = None
                    if box.id is not None:
                        track_id = int(box.id[0])

                    bbox_key = tuple(round(v) for v in xyxy)
                    seen_bboxes.add(bbox_key)

                    # Extract segmentation mask contour if available (yolov8s-seg)
                    seg_area_frac = None
                    if masks_data is not None and i < len(masks_data.data):
                        try:
                            mask = masks_data.data[i].cpu().numpy()
                            seg_area = float(mask.sum())
                            frame_area = float(frame.shape[0] * frame.shape[1])
                            seg_area_frac = round(seg_area / max(frame_area, 1), 5)
                        except Exception:
                            pass

                    det = Detection(
                        frame_idx=frame_idx,
                        track_id=track_id,
                        class_name=cls_name,
                        confidence=round(conf, 4),
                        bbox=[round(v, 1) for v in xyxy],
                    )
                    # Attach seg area fraction for downstream scoring (phone on desk = tiny area)
                    if seg_area_frac is not None:
                        det.__dict__["seg_area_frac"] = seg_area_frac
                    dets.append(det)


                # ── Second phone-specific pass at lower threshold ──────────
                # CCTV phones are small/dark/occluded — run a dedicated low-conf pass
                phone_conf = self.cfg.get("phone_conf_threshold", 0.10)
                if phone_conf < self.cfg["conf_threshold"]:
                    try:
                        ph_results = model.predict(
                            frame,
                            conf=phone_conf,
                            iou=self.cfg["iou_threshold"],
                            imgsz=self.cfg["imgsz"],
                            device=self._device,
                            verbose=False,
                        )
                        if ph_results and ph_results[0].boxes is not None:
                            for box in ph_results[0].boxes:
                                cls_id = int(box.cls[0])
                                cls_name = (ph_results[0].names.get(cls_id, str(cls_id))
                                            if ph_results[0].names else str(cls_id))
                                # Only add phone-class detections not already found
                                if not is_phone_class(cls_name):
                                    continue
                                xyxy = box.xyxy[0].cpu().numpy().tolist()
                                bbox_key = tuple(round(v) for v in xyxy)
                                if bbox_key in seen_bboxes:
                                    continue
                                seen_bboxes.add(bbox_key)
                                conf = float(box.conf[0])
                                dets.append(Detection(
                                    frame_idx=frame_idx,
                                    track_id=None,
                                    class_name=cls_name,
                                    confidence=round(conf, 4),
                                    bbox=[round(v, 1) for v in xyxy],
                                ))
                    except Exception as _pe:
                        logger.debug(f"[L2] Phone second pass failed: {_pe}")

        except Exception as e:
            logger.warning(f"[L2] Detection failed on frame {frame_idx}: {e}")
        return dets


    def draw_annotations(
        self,
        frame: np.ndarray,
        detections: List[dict],
        seat_zones: Optional[List[SeatZone]] = None,
    ) -> np.ndarray:
        """Draw bounding boxes, class labels, track IDs onto frame."""
        vis = frame.copy()

        COLOR_MAP = {
            "phone": (0, 80, 255),   # red-ish
            "chit":  (0, 200, 255),  # yellow
            "paper": (0, 200, 255),
            "person": (80, 255, 80), # green
        }

        for det in detections:
            x1, y1, x2, y2 = [int(v) for v in det["bbox"]]
            cls = det["class_name"].lower()
            color = (200, 200, 200)
            for key, col in COLOR_MAP.items():
                if key in cls:
                    color = col
                    break
            cv2.rectangle(vis, (x1, y1), (x2, y2), color, 2)
            label = f"{det['class_name']} {det['confidence']:.2f}"
            if det.get("track_id"):
                label = f"#{det['track_id']} {label}"
            cv2.putText(vis, label, (x1, y1 - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1)

        # Draw seat zones
        if seat_zones:
            for zone in seat_zones:
                pts = np.array(zone.polygon, dtype=np.int32)
                cv2.polylines(vis, [pts], True, (255, 255, 0), 1)
                cx = int(np.mean([p[0] for p in zone.polygon]))
                cy = int(np.mean([p[1] for p in zone.polygon]))
                cv2.putText(vis, zone.zone_id, (cx, cy), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 0), 1)

        return vis


# ------------------------------------------------------------------
# CLI self-test
# ------------------------------------------------------------------
if __name__ == "__main__":
    import sys
    from layer1_motion import Layer1Motion

    video = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    backend = sys.argv[2] if len(sys.argv) > 2 else "yolo11"

    print(f"[L2 self-test] Video: {video}, Backend: {backend}")

    def progress(pct, msg):
        print(f"  [{pct:5.1f}%] {msg}")

    # Run L1 first
    layer1 = Layer1Motion()
    events = layer1.process_video(video, progress_cb=progress)
    print(f"L1 found {len(events)} events")

    # Run L2
    layer2 = Layer2Detection({"backend": backend, "device": "cuda"})
    enriched = layer2.process_events(video, events, progress_cb=progress)

    print(f"\n=== L2 Enriched {len(enriched)} events ===")
    for i, ev in enumerate(enriched):
        print(f"  Event {i+1}: t={ev.start_ts:.1f}s-{ev.end_ts:.1f}s  "
              f"classes={ev.detected_classes}  max_conf={ev.max_detection_confidence:.3f}  "
              f"swap={ev.seat_exchange_detected}")

    os.makedirs("outputs", exist_ok=True)
    with open("outputs/l2_test_events.json", "w") as f:
        json.dump([e.to_dict() for e in enriched], f, indent=2)
    print("Saved to outputs/l2_test_events.json")
