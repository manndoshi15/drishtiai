"""F9 -- object detection with quality gating.

No fine-tuned weights exist yet, so this runs COCO-pretrained YOLOv8n and
maps class 67 (cell phone) to our `phone` label via `coco_map`. Works for
phones with zero training. `paper_note` stays empty until fine-tuned
weights land -- swapping `weights:` + `coco_map` in config.yaml is the
only change needed then.

Only runs inside flagged events, never every frame, and crops to the
detection region first since small objects get missed in a full frame.
In screen mode the monitor occludes desk/lap/hands, so `objects.expect`
is restricted to `[phone]` and the crop region is the head-shoulder ROI
band + margin, never the full seat cell -- `lap_region: false` skips lap
detection outright rather than reporting a class that cannot be seen
behind a monitor.

Quality gating: Laplacian variance below blur_thresh, or region under
min_region_px, gets flagged low_res and confidence multiplied by 0.6.
We do not upscale or enhance -- fabricating pixels for a disciplinary
committee is worse than reporting low confidence.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

_model_cache: dict[str, object] = {}


@dataclass
class Detection:
    label: str
    conf: float
    bbox: list[float]  # x, y, w, h in full-frame pixels
    quality_flag: str  # "ok" | "low_res"


def _get_model(weights: str):
    if weights not in _model_cache:
        try:
            from ultralytics import YOLO

            _model_cache[weights] = YOLO(weights)
        except Exception:
            _model_cache[weights] = None
    return _model_cache[weights]


def _quality_gate(roi_bgr: np.ndarray, blur_thresh: float, min_region_px: int) -> str:
    if roi_bgr.size == 0:
        return "low_res"
    h, w = roi_bgr.shape[:2]
    if h * w < min_region_px:
        return "low_res"
    gray = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2GRAY)
    lap_var = cv2.Laplacian(gray, cv2.CV_64F).var()
    return "low_res" if lap_var < blur_thresh else "ok"


def detect_in_region(
    frame_bgr: np.ndarray,
    region_bbox: tuple[float, float, float, float],
    cfg_objects: dict,
) -> list[Detection]:
    """Run the detector on one frame, cropped to `region_bbox` (+
    crop_pad_pct), restricted to `objects.expect`."""
    expect = set(cfg_objects.get("expect", ["phone"]))
    weights = cfg_objects.get("weights", "yolov8n.pt")
    conf_thresh = cfg_objects.get("conf", 0.35)
    pad_pct = cfg_objects.get("crop_pad_pct", 0.30)
    coco_map = {int(k): v for k, v in cfg_objects.get("coco_map", {}).items()}
    blur_thresh = cfg_objects.get("blur_thresh", 100.0)
    min_region_px = cfg_objects.get("min_region_px", 1024)

    model = _get_model(weights)
    if model is None:
        return []

    h_img, w_img = frame_bgr.shape[:2]
    x, y, w, h = region_bbox
    px, py = w * pad_pct, h * pad_pct
    x0 = max(0, int(x - px))
    y0 = max(0, int(y - py))
    x1 = min(w_img, int(x + w + px))
    y1 = min(h_img, int(y + h + py))
    if x1 <= x0 or y1 <= y0:
        return []

    crop = frame_bgr[y0:y1, x0:x1]
    if crop.size == 0:
        return []

    results = model.predict(crop, conf=conf_thresh, verbose=False)
    detections: list[Detection] = []
    for r in results:
        for box in r.boxes:
            cls_id = int(box.cls[0])
            label = coco_map.get(cls_id)
            if label is None or label not in expect:
                continue
            conf = float(box.conf[0])
            bx0, by0, bx1, by1 = [float(v) for v in box.xyxy[0]]
            roi = crop[int(by0) : int(by1), int(bx0) : int(bx1)]
            quality = _quality_gate(roi, blur_thresh, min_region_px)
            if quality == "low_res":
                conf *= 0.6
            detections.append(
                Detection(
                    label=label,
                    conf=round(conf, 3),
                    bbox=[x0 + bx0, y0 + by0, bx1 - bx0, by1 - by0],
                    quality_flag=quality,
                )
            )
    return detections


def read_frame_at(video_path: str, t_s: float, stabilizer=None) -> np.ndarray | None:
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    cap.set(cv2.CAP_PROP_POS_FRAMES, int(t_s * fps))
    ok, frame = cap.read()
    cap.release()
    if not ok:
        return None
    if stabilizer is not None:
        frame, _ = stabilizer.warp(frame)
    return frame


def detect_for_event(
    video_path: str,
    event_mid_s: float,
    region_bbox: tuple[float, float, float, float],
    cfg_objects: dict,
    stabilizer=None,
) -> list[Detection]:
    if not cfg_objects.get("enabled", True):
        return []
    frame = read_frame_at(video_path, event_mid_s, stabilizer)
    if frame is None:
        return []
    return detect_in_region(frame, region_bbox, cfg_objects)
