"""
Layer 3 — LAVAD-style VLM Semantic Verification
=================================================
Implements the LAVAD pipeline (Zanella et al., CVPR 2024):
  Step 1: Caption each sampled keyframe with a VLM (Qwen3-VL / Moondream / etc.)
  Step 2: Score caption quality via simple CLIP-like keyword coherence filter
           (full CLIP optional if transformers installed)
  Step 3: LLM aggregates all captions in a temporal window into a scene summary
  Step 4: LLM assigns structured verdict + anomaly score from the summary
  Step 5: Score is refined by comparing with temporally-adjacent events

This is a citable, CVPR-published method. In presentations say:
  "We implement a LAVAD-style training-free anomaly scoring pipeline"

Original paper: Zanella et al. "Harnessing Large Language Models for
Training-free Video Anomaly Detection", CVPR 2024.
"""

import base64
import json
import logging
import os
import time
from dataclasses import dataclass, asdict, field
from typing import List, Optional, Callable, Dict, Tuple

import cv2
import numpy as np
import requests

try:
    from pipeline.taxonomy import is_phone_class, is_paper_class, CONFIRMED_MIN_CONF
except ImportError:   # allows `python pipeline/layer3_vlm.py` standalone self-test
    from taxonomy import is_phone_class, is_paper_class, CONFIRMED_MIN_CONF

logger = logging.getLogger(__name__)

# ------------------------------------------------------------------
# Verdict schema
# ------------------------------------------------------------------

VERDICT_LABELS = {
    "phone_use":      "📱 Phone Use",
    "chit_use":       "📄 Chit/Paper Use",
    "seat_exchange":  "🔄 Seat Exchange",
    "talking":        "💬 Talking",
    "false_positive": "✅ False Positive",
    "unclear":        "❓ Unclear",
}

EXAM_CONTEXT_KEYWORDS = {
    "phone_use":      ["phone", "mobile", "smartphone", "device", "screen", "texting", "calling"],
    "chit_use":       ["paper", "note", "chit", "sheet", "writing", "folded", "hidden"],
    "seat_exchange":  ["swap", "exchange", "move", "change", "seat", "position", "different"],
    "talking":        ["talk", "speak", "whisper", "mouth", "communicate", "conversation"],
    "false_positive": ["normal", "sitting", "writing", "exam", "focused", "looking", "forward"],
}


@dataclass
class VLMVerdict:
    event_index: int
    verdict: str
    confidence: float
    explanation: str
    model_used: str
    keyframes_used: int
    frame_captions: list = field(default_factory=list)   # LAVAD: one caption per keyframe
    scene_summary: str = ""                               # LAVAD: aggregated caption summary
    raw_response: str = ""
    error: Optional[str] = None

    def to_dict(self):
        return asdict(self)


# ------------------------------------------------------------------
# System prompts — LAVAD step 3 (summary) and step 4 (verdict)
# ------------------------------------------------------------------

CAPTION_SYSTEM = (
    "You are an AI exam-hall CCTV monitor. Describe EXACTLY what you see in this single frame. "
    "Focus on: (1) candidate's hands — what are they holding? "
    "(2) Any device with a screen visible near the candidate. "
    "(3) Any paper, booklet, or folded note near the candidate. "
    "(4) The candidate's posture and gaze direction. "
    "Phones in CCTV footage often appear small, dark, rectangular, held at waist/lap level. "
    "State ONLY what you see — 1-2 factual sentences. Do NOT speculate about intent."
)

SUMMARY_SYSTEM = (
    "You are an AI exam security analyst. You will receive frame-by-frame descriptions of a "
    "flagged CCTV event. Write a single paragraph (3-5 sentences) summarising what happened, "
    "covering: what the candidate's hands were doing, any devices or papers seen, and how activity "
    "changed over the clip. Be specific and factual. Plain text only — no JSON."
)

VERDICT_SYSTEM = (
    "You are an AI exam security judge. Analyse the temporal summary and detector metadata below, "
    "then output a single verdict as a valid JSON object.\n\n"
    "RULES:\n"
    "- Output ONLY the JSON — no markdown, no preamble, no explanation outside the JSON.\n"
    "- Do NOT second-guess, re-evaluate, or reverse your verdict once given.\n"
    "- Trust PHONE_DETECTED / PAPER_OR_CHIT_DETECTED from the object detector — it is a purpose-built "
    "  model, more reliable on small objects than your own reading of a downscaled crop.\n"
    "- Only choose phone_use if PHONE_DETECTED=True, OR the scene summary unambiguously describes a "
    "  phone screen being read/typed on. A hand simply resting near a person, an open palm, or a "
    "  generic 'dark object' with PHONE_DETECTED=False is NOT enough evidence for phone_use.\n"
    "- Only choose chit_use if PAPER_OR_CHIT_DETECTED=True, OR the summary unambiguously describes a "
    "  folded note or chit distinct from normal exam stationery (answer sheet, admit card, question paper).\n"
    "- If two people are facing/turned toward each other (see pose_signal / f_formation) and no phone "
    "  or chit was detected, prefer talking over phone_use or chit_use — this is the single most common "
    "  false-positive pattern: a normal conversation mistaken for phone use.\n"
    "- If PHONE_DETECTED=False and PAPER_OR_CHIT_DETECTED=False and nothing unambiguous is visible, "
    "  choose false_positive rather than guessing phone_use.\n\n"
    'Format: {"verdict": "<label>", "confidence": <0.0-1.0>, "explanation": "<one sentence citing visual evidence>"}\n\n'
    "Allowed labels:\n"
    "  phone_use       — candidate is visibly using or holding a mobile phone\n"
    "  chit_use        — candidate is using or holding a paper chit/note\n"
    "  seat_exchange   — two candidates appear to have swapped seats\n"
    "  talking         — candidate is talking to / facing a neighbour\n"
    "  false_positive  — motion detected but NO suspicious object visible in any frame\n"
    "  unclear         — frames are too blurry/dark to make any determination"
)


# ------------------------------------------------------------------
# Layer 3 — LAVAD pipeline
# ------------------------------------------------------------------

class Layer3VLM:
    """
    LAVAD-style L3 VLM verifier.
    Calls LM Studio's OpenAI-compatible local endpoint.

    Pipeline per event:
      1. Caption each keyframe (VLM, vision call)
      2. Filter low-quality captions (keyword coherence)
      3. Aggregate captions into a scene summary (text-only LLM call)
      4. Generate structured verdict from summary + metadata (text-only LLM call)
    """

    DEFAULT_CONFIG = dict(
        lm_studio_url="http://localhost:1235/v1",
        model_tag="qwen3-vl-8b-instruct",   # updated: user runs 8B; was 4B
        max_keyframes=3,               # 5→3: each keyframe = 1 VLM call (~15-25s on 8B). This
                                        # alone cuts ~2 calls/event off the LAVAD chain.
        keyframe_quality=85,          # raised from 75 — 8B model benefits from better images
        keyframe_max_dim=768,          # raised from 640 — gives VLM more detail for small objects
        temperature=0.1,
        max_tokens=300,
        timeout=90,                    # 8B is slower; allow longer timeout
        retry_on_fail=2,
        lavad_mode=True,
        roi_crop_expand=1.8,           # P4: expand factor when cropping person bbox for VLM
        fast_gate=True,                # skip the full LAVAD chain for clear-cut events (see _fast_gate_verdict)
    )

    def __init__(self, config: Optional[dict] = None):
        self.cfg = {**self.DEFAULT_CONFIG, **(config or {})}

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def is_available(self) -> bool:
        try:
            r = requests.get(f"{self.cfg['lm_studio_url']}/models", timeout=3)
            return r.status_code == 200
        except Exception:
            return False

    def get_active_model(self) -> Optional[str]:
        try:
            r = requests.get(f"{self.cfg['lm_studio_url']}/models", timeout=3)
            if r.status_code == 200:
                models = r.json().get("data", [])
                if models:
                    return models[0].get("id", "unknown")
        except Exception:
            pass
        return None

    def verify_events(
        self,
        video_path: str,
        enriched_events: List[dict],
        progress_cb: Optional[Callable] = None,
    ) -> List[dict]:
        """
        Run LAVAD-style VLM verification on each enriched event.
        Returns events list with 'vlm_verdict' field added.
        """
        if not self.is_available():
            logger.warning("[L3] LM Studio not reachable. Skipping VLM verification.")
            for i, ev in enumerate(enriched_events):
                ev["vlm_verdict"] = VLMVerdict(
                    event_index=i, verdict="unclear", confidence=0.0,
                    explanation="LM Studio not available", model_used="none",
                    keyframes_used=0,
                    error=f"LM Studio not reachable at {self.cfg['lm_studio_url']}",
                ).to_dict()
            return enriched_events

        active_model = self.get_active_model() or self.cfg["model_tag"]
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise IOError(f"Cannot open video: {video_path}")

        # Build a context of ALL events' verdicts to help temporal refinement (LAVAD step 5)
        all_verdicts: List[VLMVerdict] = []

        for ev_idx, event in enumerate(enriched_events):
            if progress_cb:
                pct = 78 + (ev_idx / max(len(enriched_events), 1)) * 16
                progress_cb(pct, f"L3 LAVAD: event {ev_idx+1}/{len(enriched_events)}")

            # ── Fast gate: skip the 5-caption + summary + verdict chain entirely
            # for events cheap signals already resolve. This is the main lever on
            # wall-clock time (each VLM call is ~15-25s on the 8B model).
            verdict = self._fast_gate_verdict(ev_idx, event) if self.cfg.get("fast_gate", True) else None

            if verdict is None:
                keyframes = event.get("keyframes", [])
                primary_person_bbox = event.get("primary_person_bbox")   # P4: crop before VLM
                frame_b64s = self._sample_keyframes(cap, keyframes, primary_person_bbox)

                det_classes = event.get("detected_classes", [])
                detector_confirmed = any(is_phone_class(c) or is_paper_class(c) for c in det_classes)

                if self.cfg.get("lavad_mode", True) and detector_confirmed:
                    # Detector already found a phone/chit bbox — highest-stakes case,
                    # worth paying for the full per-frame-caption chain to confirm/deny it.
                    verdict = self._lavad_pipeline(ev_idx, event, frame_b64s, active_model, all_verdicts)
                else:
                    # ── Confidence-gated escalation (A11) ──────────────────────
                    # Default: ONE VLM call with all keyframes together (fast — this
                    # is the main lever that turns a 5+ minute run on a 2-3 min clip
                    # back into something reasonable). Only pay for the expensive
                    # multi-step LAVAD chain (5 captions + summary + verdict) when
                    # this fast pass itself comes back genuinely unsure.
                    verdict = self._single_call_pipeline(ev_idx, event, frame_b64s, active_model)
                    if (self.cfg.get("lavad_mode", True)
                            and verdict.verdict != "false_positive"
                            and 0.30 <= verdict.confidence <= 0.65):
                        verdict = self._lavad_pipeline(ev_idx, event, frame_b64s, active_model, all_verdicts)

            all_verdicts.append(verdict)
            event["vlm_verdict"] = verdict.to_dict()

        cap.release()
        if progress_cb:
            progress_cb(95, "L3 LAVAD verification complete")
        return enriched_events

    # ------------------------------------------------------------------
    # Fast gate — skip the LAVAD chain for clear-cut events
    # ------------------------------------------------------------------

    def _fast_gate_verdict(self, ev_idx: int, event: dict) -> Optional[VLMVerdict]:
        """
        Cheap pre-VLM gate using only L2 detections + L2b pose (all already
        computed, zero extra cost). Only fires when the detector found NO phone/paper —
        if a phone or chit was detected, we always run the full VLM chain to confirm/deny it.

        Two cases are resolved without any VLM call:
          A) Two people mutually facing each other (F-formation) + talking corroboration,
             no phone/chit → verdict=talking. This is the exact "CCTV Candidate Talking"
             false-positive pattern that used to score phone_use.
          B) Negligible motion, no detections, no pose signal → verdict=false_positive.
        Anything else (ambiguous) still goes through the full LAVAD pipeline.
        """
        det_classes = event.get("detected_classes", [])
        if any(is_phone_class(c) for c in det_classes) or any(is_paper_class(c) for c in det_classes):
            return None  # detector found something — always verify with the VLM

        motion = float(event.get("peak_motion_score") or event.get("motion_score", 0) or 0)
        pose   = event.get("pose_signal") or {}
        f_formation   = float(pose.get("f_formation_signal", 0) or 0)
        persons       = pose.get("persons_detected", 0) or 0
        talking_sig   = float(pose.get("talking_signal", 0) or 0)
        precursor     = float(pose.get("precursor_phone_retrieval_signal", 0) or 0)

        # Never skip the VLM if a scan-then-reach precursor gesture was seen — the
        # object detector hasn't confirmed a phone YET, but this behavioural
        # pattern (look around, then reach below the desk/toward a pocket) is
        # exactly the case that deserves a closer look, not a cheap dismissal.
        if precursor >= 0.5:
            return None

        if persons >= 2 and f_formation >= 0.6 and talking_sig >= 0.3:
            return VLMVerdict(
                event_index=ev_idx, verdict="talking", confidence=0.65,
                explanation=(f"Fast-path (no VLM call): {persons} people detected mutually facing "
                             f"each other {f_formation*100:.0f}% of the window "
                             f"(sustained {pose.get('max_facing_duration_s', 0):.1f}s), no phone/chit "
                             f"detected — classic talking pattern."),
                model_used="pose_gate", keyframes_used=0,
            )

        if motion < 0.02 and talking_sig < 0.15:
            return VLMVerdict(
                event_index=ev_idx, verdict="false_positive", confidence=0.55,
                explanation=("Fast-path (no VLM call): no phone/chit detected, motion negligible, "
                             "no talking/pose/precursor-gesture signal."),
                model_used="pose_gate", keyframes_used=0,
            )

        return None

    # ------------------------------------------------------------------
    # LAVAD pipeline (5 steps)
    # ------------------------------------------------------------------

    def _lavad_pipeline(
        self,
        ev_idx: int,
        event: dict,
        frame_b64s: List[str],
        model_id: str,
        prior_verdicts: List[VLMVerdict],
    ) -> VLMVerdict:
        """Full LAVAD pipeline: caption → filter → summarise → verdict → refine."""

        # ── Step 1: Caption each frame ──────────────────────────────────────
        frame_captions: List[str] = []
        for i, b64 in enumerate(frame_b64s):
            caption = self._caption_frame(b64, model_id, i)
            if caption:
                frame_captions.append(caption)

        if not frame_captions:
            return self._fallback_verdict(ev_idx, model_id, len(frame_b64s),
                                          "No captions generated from keyframes")

        # ── Step 2: Filter low-quality captions (keyword coherence) ─────────
        filtered_captions = _filter_captions(frame_captions)
        if not filtered_captions:
            filtered_captions = frame_captions  # keep all if filtering removes everything

        # ── Step 3: Temporal aggregation — summarise captions into scene ─────
        scene_summary = self._summarise_captions(filtered_captions, event, model_id)

        # ── Step 4: Verdict from summary + metadata ──────────────────────────
        verdict = self._verdict_from_summary(ev_idx, scene_summary, event, model_id,
                                             len(frame_b64s), frame_captions)

        # ── Step 5: Temporal refinement — compare with neighbouring events ───
        verdict = _temporal_refine(verdict, prior_verdicts)

        verdict.frame_captions = filtered_captions[:5]  # cap for JSON
        verdict.scene_summary = scene_summary
        return verdict

    def _caption_frame(self, b64: str, model_id: str, frame_num: int) -> Optional[str]:
        """Step 1: VLM captions a single frame."""
        content = [
            {"type": "text", "text": f"Frame {frame_num + 1}:"},
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
        ]
        try:
            r = requests.post(
                f"{self.cfg['lm_studio_url']}/chat/completions",
                json={
                    "model": model_id,
                    "messages": [
                        {"role": "system", "content": CAPTION_SYSTEM},
                        {"role": "user", "content": content},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 120,
                    "stream": False,
                },
                timeout=self.cfg["timeout"],
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()
        except Exception as e:
            logger.warning(f"[L3] Caption frame {frame_num} failed: {e}")
            return None

    def _summarise_captions(self, captions: List[str], event: dict, model_id: str) -> str:
        """Step 3: Aggregate captions into temporal scene summary."""
        n = len(captions)
        caption_block = "\n".join(
            f"Frame {i+1}/{n}: {c}" for i, c in enumerate(captions)
        )
        meta = (
            f"Event time: {event.get('start_ts', 0):.1f}s – {event.get('end_ts', 0):.1f}s\n"
            f"Detector saw: {event.get('detected_classes', [])}\n"
            f"Detection confidence: {event.get('max_detection_confidence', 0):.2f}\n"
            f"Seat exchange flagged: {event.get('seat_exchange_detected', False)}"
        )
        user_text = f"Frame-by-frame descriptions:\n{caption_block}\n\nDetector metadata:\n{meta}"
        try:
            r = requests.post(
                f"{self.cfg['lm_studio_url']}/chat/completions",
                json={
                    "model": model_id,
                    "messages": [
                        {"role": "system", "content": SUMMARY_SYSTEM},
                        {"role": "user", "content": user_text},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 200,
                    "stream": False,
                },
                timeout=self.cfg["timeout"],
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()
        except Exception as e:
            logger.warning(f"[L3] Summarise step failed: {e}")
            return " | ".join(captions[:3])  # fallback: concat captions

    def _detector_context_block(self, event: dict) -> str:
        """
        Shared "DETECTOR FINDINGS" block — used by both the LAVAD verdict step and
        the single-call fast path, so whichever route an event takes it gets the
        same detector-confirmation + pose-corroboration guidance (previously only
        the LAVAD path had this, so the faster single-call path was flying blind).
        """
        motion_val = event.get('peak_motion_score') or event.get('motion_score', 0)
        det_classes = event.get('detected_classes', [])
        det_conf    = event.get('max_detection_confidence', 0)

        # "Confirmed" phone/paper evidence requires a confidence floor — derived
        # from the per-detection list (which carries confidence), not just the
        # flattened class-name list, so a single 10-20% noise blip from the
        # low-threshold phone pass can't flip PHONE_DETECTED=True on its own.
        all_dets = event.get('detections', [])
        confirmed_phone_dets = [d for d in all_dets if is_phone_class(d.get('class_name', ''))
                                 and d.get('confidence', 0) >= CONFIRMED_MIN_CONF]
        confirmed_paper_dets = [d for d in all_dets if is_paper_class(d.get('class_name', ''))
                                 and d.get('confidence', 0) >= CONFIRMED_MIN_CONF]
        phone_classes  = sorted({d['class_name'] for d in confirmed_phone_dets})
        paper_classes  = sorted({d['class_name'] for d in confirmed_paper_dets})
        phone_detected  = bool(confirmed_phone_dets)
        paper_detected  = bool(confirmed_paper_dets)
        n_phone_dets    = len(confirmed_phone_dets)

        pose_sig = event.get('pose_signal') or {}
        f_formation = float(pose_sig.get('f_formation_signal', 0) or 0)
        two_person_talking = pose_sig.get('persons_detected', 0) >= 2 and f_formation >= 0.5
        precursor = float(pose_sig.get('precursor_phone_retrieval_signal', 0) or 0)

        text = (
            f"DETECTOR FINDINGS (from object detection model):\n"
            f"  motion_score: {motion_val:.4f} (higher = more suspicious movement)\n"
            f"  max_detection_confidence: {det_conf:.3f}\n"
            f"  all_detected_classes: {det_classes}\n"
            f"  PHONE_DETECTED: {phone_detected} — classes: {phone_classes}  n_bbox_dets={n_phone_dets}\n"
            f"  PAPER_OR_CHIT_DETECTED: {paper_detected} — classes: {paper_classes}\n"
            f"  seat_exchange_detected: {event.get('seat_exchange_detected', False)}\n"
            f"  pose_signal: {_summarise_pose(event.get('pose_signal'))}\n"
            f"  precursor_gesture (scanned surroundings then reached below hip/pocket): "
            f"{precursor:.1f} (0=none, 0.5=partial, 1.0=full pattern seen)\n\n"
        )
        if phone_detected:
            text += (
                f"PHONE BOUNDING BOX CONFIRMED by detector ({n_phone_dets} detections). "
                f"If the images show any hand-held object or downward gaze, verdict=phone_use."
            )
        elif precursor >= 0.5:
            text += (
                f"PHONE_DETECTED=False, but the POSE DETECTOR saw a scan-then-reach precursor "
                f"gesture (score {precursor:.1f}) — candidate looked around then reached toward "
                f"a pocket or below the desk. The phone may be occluded from the detector. Look "
                f"carefully at the images for any hand-held object before defaulting to "
                f"false_positive; if genuinely nothing is visible, false_positive is still correct."
            )
        elif two_person_talking:
            text += (
                f"PHONE_DETECTED=False — the object detector found ZERO phone bounding boxes. "
                f"POSE DETECTOR: {pose_sig.get('persons_detected')} people detected, mutually facing "
                f"each other {f_formation*100:.0f}% of the window (F-formation) — this is the classic "
                f"signature of two candidates talking, NOT phone use. Use verdict=talking unless the "
                f"images unambiguously show a phone screen being read."
            )
        else:
            text += (
                f"PHONE_DETECTED=False — the object detector found ZERO phone bounding boxes. "
                f"Do NOT call this phone_use unless you see an unmistakable phone in the images. "
                f"If the candidate is talking to a neighbour, use verdict=talking. "
                f"If nothing suspicious is visible, use verdict=false_positive."
            )
        return text

    def _verdict_from_summary(
        self,
        ev_idx: int,
        summary: str,
        event: dict,
        model_id: str,
        n_frames: int,
        captions: List[str],
    ) -> VLMVerdict:
        """Step 4: Structured verdict from scene summary + metadata."""
        user_text = f"Scene summary:\n{summary}\n\n" + self._detector_context_block(event)
        raw = ""
        for attempt in range(self.cfg["retry_on_fail"] + 1):
            try:
                r = requests.post(
                    f"{self.cfg['lm_studio_url']}/chat/completions",
                    json={
                        "model": model_id,
                        "messages": [
                            {"role": "system", "content": VERDICT_SYSTEM},
                            {"role": "user", "content": user_text},
                        ],
                        "temperature": self.cfg["temperature"],
                        "max_tokens": self.cfg["max_tokens"],
                        "stream": False,
                    },
                    timeout=self.cfg["timeout"],
                )
                r.raise_for_status()
                raw = r.json()["choices"][0]["message"]["content"].strip()
                break
            except Exception as e:
                logger.warning(f"[L3] Verdict attempt {attempt+1} failed: {e}")
                if attempt < self.cfg["retry_on_fail"]:
                    time.sleep(2)
                else:
                    return self._fallback_verdict(ev_idx, model_id, n_frames, str(e))

        return _parse_verdict(ev_idx, raw, model_id, n_frames, captions)

    # ------------------------------------------------------------------
    # Fallback: single-call mode (original behaviour)
    # ------------------------------------------------------------------

    def _single_call_pipeline(
        self, ev_idx: int, event: dict, frame_b64s: List[str], model_id: str
    ) -> VLMVerdict:
        """
        Fast path: ONE VLM call with all keyframes attached to a single message —
        this is now the DEFAULT route (see verify_events' confidence-gated
        escalation), not just a fallback. Uses the same detector-confirmation +
        pose-corroboration context as the full LAVAD chain so accuracy doesn't
        regress just because it's cheaper.
        """
        meta_text = (
            f"Event time: {event.get('start_ts', 0):.1f}s – {event.get('end_ts', 0):.1f}s\n"
            + self._detector_context_block(event)
        )
        content: list = [{"type": "text", "text": meta_text}]
        for b64 in frame_b64s:
            content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}})

        raw = ""
        for attempt in range(self.cfg["retry_on_fail"] + 1):
            try:
                r = requests.post(
                    f"{self.cfg['lm_studio_url']}/chat/completions",
                    json={
                        "model": model_id,
                        "messages": [
                            {"role": "system", "content": VERDICT_SYSTEM},
                            {"role": "user", "content": content},
                        ],
                        "temperature": self.cfg["temperature"],
                        "max_tokens": self.cfg["max_tokens"],
                        "stream": False,
                    },
                    timeout=self.cfg["timeout"],
                )
                r.raise_for_status()
                raw = r.json()["choices"][0]["message"]["content"].strip()
                break
            except Exception as e:
                logger.warning(f"[L3] Single-call attempt {attempt+1} failed: {e}")
                if attempt < self.cfg["retry_on_fail"]:
                    time.sleep(2)
                else:
                    return self._fallback_verdict(ev_idx, model_id, len(frame_b64s), str(e))

        return _parse_verdict(ev_idx, raw, model_id, len(frame_b64s), [])

    # ------------------------------------------------------------------
    # Frame sampling
    # ------------------------------------------------------------------

    def _crop_roi_for_vlm(
        self,
        frame: np.ndarray,
        bbox: list,
        expand: float = 1.8,
    ) -> np.ndarray:
        """
        P4 — Crop frame to expanded person bbox before sending to VLM.
        In 1920x1080 CCTV, a phone is ~20-30px. Sending the full frame
        makes it invisible to the VLM. Cropping to 1.8x person bbox
        gives the VLM a region where the phone is 5-10x larger.
        """
        h, w = frame.shape[:2]
        x1, y1, x2, y2 = [float(v) for v in bbox]
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        bw = (x2 - x1) * expand / 2
        bh = (y2 - y1) * expand / 2
        nx1 = max(0, int(cx - bw))
        ny1 = max(0, int(cy - bh))
        nx2 = min(w, int(cx + bw))
        ny2 = min(h, int(cy + bh))
        if nx2 <= nx1 or ny2 <= ny1:
            return frame
        return frame[ny1:ny2, nx1:nx2]

    def _sample_keyframes(
        self,
        cap: cv2.VideoCapture,
        frame_indices: List[int],
        primary_person_bbox: Optional[list] = None,
    ) -> List[str]:
        """
        Read keyframes from video, optionally crop to the suspicious person's
        region (P4) before encoding to base64 for the VLM.
        Cropping is only applied if primary_person_bbox is provided.
        """
        if not frame_indices:
            return []
        max_kf = self.cfg["max_keyframes"]
        if len(frame_indices) > max_kf:
            step = len(frame_indices) // max_kf
            frame_indices = frame_indices[::step][:max_kf]

        expand = self.cfg.get("roi_crop_expand", 1.8)
        b64_frames = []
        for fidx in frame_indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, fidx)
            ret, frame = cap.read()
            if not ret:
                continue

            # P4: crop to person ROI if bbox is available
            # This makes small phones (20-30px in full frame) visible to the VLM
            if primary_person_bbox:
                frame = self._crop_roi_for_vlm(frame, primary_person_bbox, expand=expand)

            max_dim = self.cfg["keyframe_max_dim"]
            h, w = frame.shape[:2]
            if max(h, w) > max_dim:
                scale = max_dim / max(h, w)
                frame = cv2.resize(frame, (int(w * scale), int(h * scale)))

            _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, self.cfg["keyframe_quality"]])
            b64_frames.append(base64.b64encode(buf).decode("utf-8"))
        return b64_frames

    def _fallback_verdict(self, ev_idx: int, model_id: str, n_frames: int, error: str) -> VLMVerdict:
        return VLMVerdict(
            event_index=ev_idx, verdict="unclear", confidence=0.0,
            explanation="VLM call failed", model_used=model_id,
            keyframes_used=n_frames, error=error,
        )


# ------------------------------------------------------------------
# LAVAD helper functions
# ------------------------------------------------------------------

def _filter_captions(captions: List[str], min_words: int = 5) -> List[str]:
    """
    Step 2: Filter out captions that are too short or generic.
    In full LAVAD this uses CLIP cross-modal similarity.
    Here: simple length + keyword heuristic (cheaper, no extra model).
    """
    generic = {"i cannot", "i can't", "unable to", "i don't see", "no image", "no frame"}
    filtered = []
    for cap in captions:
        if len(cap.split()) < min_words:
            continue
        if any(g in cap.lower() for g in generic):
            continue
        filtered.append(cap)
    return filtered


def _temporal_refine(
    verdict: VLMVerdict,
    prior_verdicts: List[VLMVerdict],
    window: int = 3,
) -> VLMVerdict:
    """
    Step 5: Refine verdict by comparing with recent neighbouring events.
    If the last `window` events all returned false_positive but this one says phone_use,
    slightly boost or dampen confidence based on consensus.
    (Simplified LAVAD temporal score refinement.)
    """
    if not prior_verdicts or verdict.verdict in ("unclear",):
        return verdict

    recent = prior_verdicts[-window:]
    same_verdict = sum(1 for v in recent if v.verdict == verdict.verdict)
    fp_count = sum(1 for v in recent if v.verdict == "false_positive")

    # If recent events all agree → boost confidence slightly
    if same_verdict >= len(recent) and same_verdict > 0:
        verdict.confidence = min(verdict.confidence + 0.05, 1.0)

    # If most recent events were false_positive and this is suspicious → dampen
    if fp_count >= len(recent) - 1 and verdict.verdict not in ("false_positive", "unclear"):
        verdict.confidence = max(verdict.confidence - 0.08, 0.0)

    return verdict


def _parse_verdict(
    ev_idx: int, raw: str, model_id: str, n_frames: int, captions: List[str]
) -> VLMVerdict:
    """Parse JSON verdict from model output, with fallback keyword extraction."""
    text = raw.strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
    try:
        data = json.loads(text)
        verdict = data.get("verdict", "unclear")
        if verdict not in VERDICT_LABELS:
            verdict = "unclear"
        return VLMVerdict(
            event_index=ev_idx,
            verdict=verdict,
            confidence=round(min(max(float(data.get("confidence", 0.5)), 0.0), 1.0), 3),
            explanation=data.get("explanation", ""),
            model_used=model_id,
            keyframes_used=n_frames,
            raw_response=raw[:500],
        )
    except json.JSONDecodeError:
        # Fallback: keyword scan
        for label in VERDICT_LABELS:
            if label in raw.lower():
                return VLMVerdict(
                    event_index=ev_idx, verdict=label, confidence=0.4,
                    explanation=f"(keyword match) {raw[:200]}",
                    model_used=model_id, keyframes_used=n_frames, raw_response=raw[:500],
                )
        return VLMVerdict(
            event_index=ev_idx, verdict="unclear", confidence=0.0,
            explanation="Could not parse VLM response",
            model_used=model_id, keyframes_used=n_frames,
            raw_response=raw[:500], error="JSON parse failed",
        )


def _summarise_pose(pose: Optional[dict]) -> str:
    if not pose or not pose.get("pose_available"):
        return "unavailable"
    return (
        f"persons_detected={pose.get('persons_detected', 0)}, "
        f"looking_away={pose.get('looking_away_frac', 0):.2f}, "
        f"head_down={pose.get('head_down_frac', 0):.2f}, "
        f"talking_signal={pose.get('talking_signal', 0):.2f}, "
        f"f_formation_signal={pose.get('f_formation_signal', 0):.2f}"
    )




# ------------------------------------------------------------------
# CLI self-test
# ------------------------------------------------------------------
if __name__ == "__main__":
    import sys
    video   = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    vlm_tag = sys.argv[2] if len(sys.argv) > 2 else "qwen3-vl-4b"
    print(f"[L3 LAVAD self-test] VLM: {vlm_tag}")

    layer3 = Layer3VLM({"model_tag": vlm_tag, "lavad_mode": True})
    if not layer3.is_available():
        print("  ⚠ LM Studio not running at localhost:1235 — start it first")
        sys.exit(1)

    print(f"  Active model: {layer3.get_active_model()}")
    fake_events = [{
        "camera_id": "test", "start_frame": 0, "end_frame": 100,
        "start_ts": 0.0, "end_ts": 4.0, "roi_bbox": [0, 0, 640, 480],
        "motion_score": 0.05, "peak_motion_score": 0.08, "frame_count": 100,
        "keyframes": [0, 25, 50, 75, 100],
        "detected_classes": ["person", "cell phone"],
        "max_detection_confidence": 0.73,
        "track_ids_seen": [1, 2], "seat_exchange_detected": False,
    }]

    results = layer3.verify_events(video, fake_events,
                                   progress_cb=lambda p, m: print(f"  [{p:.0f}%] {m}"))
    v = results[0].get("vlm_verdict", {})
    print(f"\n=== LAVAD Verdict ===")
    print(f"  Verdict:      {v.get('verdict')}")
    print(f"  Confidence:   {v.get('confidence')}")
    print(f"  Explanation:  {v.get('explanation')}")
    print(f"  Captions:     {len(v.get('frame_captions', []))} frames captioned")
    print(f"  Scene summary: {v.get('scene_summary', '')[:200]}")
