"""
Shared class-name taxonomy for exam-cheating detection
=========================================================
Every layer (L2 detection, L3 VLM, L4 fusion, the /api/frame box-drawing
in backend/app.py) used to run its OWN copy of "does this class name mean
phone?" using naive substring checks like `"phone" in cls.lower()`.

That is what caused the "wrong phone detection" bug: YOLOE's open-vocab
class list contains "microphone", "payphone", "telephone booth", etc,
all of which contain the substring "phone" and were being counted as a
detected mobile phone. On the "CCTV Candidate Talking" video this alone
was enough to push a plain conversation to a HIGH phone_use verdict.

This module is the single source of truth — import it everywhere instead
of re-deriving keyword sets.
"""

from typing import Iterable, List

# ── Phone ────────────────────────────────────────────────────────────────
_PHONE_SUBSTR = ("cell phone", "mobile phone", "smartphone", "cellphone", "phone")
# Class names that CONTAIN "phone" but are NOT a hand-held mobile phone.
_PHONE_EXCLUDE = {
    "microphone", "payphone", "pay phone", "public phone", "telephone",
    "telephone booth", "landline", "earphone", "earphones",
    "headphone", "headphones", "phone booth", "phone box",
}

# ── Paper / chit ─────────────────────────────────────────────────────────
# YOLOv8s COCO classes useful for chit detection:
#   book=73  (detects notebooks/thick chits)
#   For thin paper chits, open-vocab or a custom model is more reliable.
_PAPER_SUBSTR = (
    "piece of paper", "chit", "folded note", "handwritten paper",
    "paper note", "cheat sheet", "paper",
    "book",        # COCO class 73 — catches notebooks, thick chit pads
    "notebook",    # open-vocab fallback
    "notepad",
    "note",
    "document",
    "card",        # small card / identity card style chit
)
_PAPER_EXCLUDE = {
    "paper cutter", "paper towel", "paper cup", "paper bag",
    "newspaper", "wallpaper", "wrapping paper", "sandpaper",
    "credit card", "business card", "gift card",   # not chits
    "book shelf", "bookshelf", "bookcase",          # furniture
    "notebook computer", "notebook laptop",         # laptops
}

# ── Person ───────────────────────────────────────────────────────────────
_PERSON_SUBSTR = ("person", "human", "man", "woman", "boy", "girl")
_PERSON_EXCLUDE = {"manhole", "mannequin", "woman's", "flower girl"}


def _norm(name: str) -> str:
    return (name or "").strip().lower()


def is_phone_class(name: str) -> bool:
    n = _norm(name)
    if not n:
        return False
    if n in _PHONE_EXCLUDE:
        return False
    return any(k in n for k in _PHONE_SUBSTR)


def is_paper_class(name: str) -> bool:
    n = _norm(name)
    if not n:
        return False
    if n in _PAPER_EXCLUDE:
        return False
    # Exact match for COCO "book" so "bookshelf" / "notebook computer" don't match
    if n == "book":
        return True
    return any(k in n for k in _PAPER_SUBSTR)


def is_chit_class(name: str) -> bool:
    """Stricter subset of is_paper_class — paper chits/notes only (no books).
    Used in UI display to show orange chit boxes vs yellow book boxes."""
    n = _norm(name)
    if not n or n in _PAPER_EXCLUDE:
        return False
    CHIT_KW = ("chit", "paper", "note", "folded", "handwritten", "card", "document")
    return any(k in n for k in CHIT_KW)


def is_person_class(name: str) -> bool:
    n = _norm(name)
    if not n:
        return False
    if n in _PERSON_EXCLUDE:
        return False
    return any(k in n for k in _PERSON_SUBSTR)


def is_suspicious_class(name: str) -> bool:
    """Anything worth drawing/keeping for this pipeline: phone, paper/chit, or person."""
    return is_phone_class(name) or is_paper_class(name) or is_person_class(name)


def filter_suspicious(names: Iterable[str]) -> List[str]:
    return [n for n in names if is_suspicious_class(n)]


# Below this confidence, a phone/paper detection is too weak to count as
# "confirmed" evidence for verdict/gating decisions (still kept in the raw
# `detections` list for transparency — just not trusted to drive a verdict).
# Lowered to 0.25 for CCTV footage: phones on CCTV appear small, dim, often
# partially occluded under desks and regularly score 20-35% with YOLOv8s.
# The segmentation pass (yolov8s-seg) provides additional mask evidence to
# validate ambiguous low-confidence phone hits.
CONFIRMED_MIN_CONF = 0.25   # was 0.45 — too strict for CCTV, causes false negatives


def class_kind(name: str) -> str:
    """Return 'phone' | 'paper' | 'person' | 'other' for a class name."""
    if is_phone_class(name):
        return "phone"
    if is_paper_class(name):
        return "paper"
    if is_person_class(name):
        return "person"
    return "other"
