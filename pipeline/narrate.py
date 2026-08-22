"""LLM-generated narrative reports via a local Gemma 3 model (Ollama).

This is explicitly an *observational* narrator, not a verdict engine --
matches the house rule already enforced by summarize.py (F14) and stated
in SPEC.md: never assert guilt, never use "cheating" / "suspect" /
"guilty" / "culprit". The reasons are the same ones that drove F14's
design and are worth restating here because an LLM is a new failure mode
those rules didn't originally have to guard against:

  1. This output can reach a disciplinary committee. An LLM asserting a
     verdict about a real, named student is a different kind of claim
     than "seat C7 moved 4.8x baseline for 6s" -- it's not something the
     pipeline actually measured.
  2. The pipeline has known, documented false-positive sources (MAD
     z-score noise, motion-based seat misdetection, YOLO missing small
     objects). An LLM fluently narrating over those errors would make
     them *more* persuasive, not less wrong.
  3. LLMs don't reliably follow system-prompt instructions under all
     inputs. The prompt asks for observational-only language; a
     post-generation word filter (`_enforce_observational_language`)
     is the actual enforcement, not just the ask.

Runs against a local Ollama server (http://localhost:11434) with Gemma 3,
so event data never leaves the machine. Falls back to the deterministic
F14 template (summarize.py) if Ollama isn't reachable or the model isn't
pulled -- report generation should degrade, not break the pipeline.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import requests

from . import summarize

OLLAMA_URL = "http://localhost:11434/api/generate"
MODEL = "gemma3"
REQUEST_TIMEOUT_S = 120

BANNED_TERMS = [
    "cheat", "cheated", "cheating", "cheater",
    "guilty", "guilt",
    "suspect", "suspected", "suspicious",
    "culprit", "perpetrator", "offender",
    "caught", "misconduct", "violation", "violated",
]
_BANNED_RE = re.compile(r"\b(" + "|".join(re.escape(t) for t in BANNED_TERMS) + r")\b", re.IGNORECASE)

SYSTEM_PROMPT = """You write factual incident reports for exam-hall video review software.

Hard rules, no exceptions:
- Describe only what the detection pipeline measured: seat, time window, \
motion intensity relative to the room baseline, detected objects, and \
whether a neighbouring seat co-occurred.
- Never state or imply that a person cheated, is guilty, is a suspect, or \
did anything wrong. Do not use those words or synonyms for them.
- Never invent details not present in the data you were given (no assumed \
objects, no assumed intent, no dialogue, no appearance).
- A human reviewer decides what happened next. Your job is to summarize \
observations clearly enough for them to review quickly, not to conclude \
anything for them.
- If the evidence is weak (borderline z-score, no object, no partner \
seat), say so plainly -- e.g. "a brief motion increase with no further \
corroborating evidence."
- Write in plain, direct prose. No bullet points inside a single event \
description. No dramatic language."""


def _call_ollama(prompt: str, model: str = MODEL) -> str | None:
    try:
        resp = requests.post(
            OLLAMA_URL,
            json={
                "model": model,
                "system": SYSTEM_PROMPT,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.3},
            },
            timeout=REQUEST_TIMEOUT_S,
        )
        resp.raise_for_status()
        return resp.json().get("response", "").strip()
    except Exception:
        return None


def _enforce_observational_language(text: str) -> str:
    """Safety net, not the primary control (see module docstring). If the
    model used a banned word anyway, flag it rather than silently ship
    text that violates the house rule."""
    if _BANNED_RE.search(text):
        text = _BANNED_RE.sub(lambda m: "[flagged term removed]", text)
        text += (
            "\n\n[Note: the generated text used language implying a conclusion "
            "the pipeline cannot support and was automatically redacted. Review "
            "the underlying event data directly.]"
        )
    return text


def _event_facts(event: dict) -> str:
    obj_str = ", ".join(f"{o['label']} (confidence {o['conf']:.2f}, {o['quality_flag']})" for o in event.get("objects", [])) or "none detected"
    partners = ", ".join(event.get("partner_seats", [])) or "none"
    return (
        f"- event {event['event_id']}: seat {event['seat_id']}, "
        f"{event['start_s']:.0f}s to {event['end_s']:.0f}s ({event['end_s'] - event['start_s']:.0f}s), "
        f"severity {event['severity']}, peak motion {event['peak_z']:.1f}x room baseline, "
        f"objects detected: {obj_str}, co-occurring seats: {partners}"
    )


def generate_event_narrative(event: dict, room_label: str, model: str = MODEL) -> str:
    """One event, one paragraph. Falls back to the F14 template summary
    (already observational by construction) if Ollama is unreachable."""
    prompt = (
        f"Room: {room_label}\n"
        f"Write one short paragraph (2-3 sentences) describing this single flagged event:\n"
        f"{_event_facts(event)}\n"
    )
    text = _call_ollama(prompt, model)
    if text is None:
        return event.get("summary") or summarize.summarize_event(
            event["seat_id"], event["peak_z"], event["end_s"] - event["start_s"], None,
            event["partner_seats"][0] if event["partner_seats"] else None,
            event["objects"][0]["label"] if event["objects"] else None,
        )
    return _enforce_observational_language(text)


def generate_room_report(room: dict, session_label: str, model: str = MODEL) -> dict:
    """Full narrative report for one room: an overview paragraph plus a
    chronological, observational walkthrough of every flagged event.
    Returns {"overview": str, "events": [{"event_id", "narrative"}],
    "generated_by": "gemma3" | "template-fallback"}."""
    events = sorted(room.get("events", []), key=lambda e: e["start_s"])
    stats = room["stats"]

    overview_prompt = (
        f"Session: {session_label}\n"
        f"Room: {room['label']}\n"
        f"Duration reviewed: {stats['duration_s']:.0f}s. "
        f"{stats['events_total']} events flagged ({stats['events_red']} higher motion, "
        f"{stats['events_yellow']} lower motion), across {stats['seats_flagged']} of "
        f"{stats['seats_total']} seats.\n\n"
        f"Write a short (3-4 sentence) neutral overview paragraph introducing this room's "
        f"review, suitable as the opening of a report a human reviewer will read before "
        f"looking at each event themselves. State the counts plainly. Do not characterise "
        f"the room or any student."
    )
    overview = _call_ollama(overview_prompt, model)
    used_model = overview is not None
    if overview is None:
        overview = (
            f"{room['label']}: {stats['events_total']} events flagged over "
            f"{stats['duration_s']:.0f}s ({stats['events_red']} higher motion, "
            f"{stats['events_yellow']} lower motion), across {stats['seats_flagged']} of "
            f"{stats['seats_total']} seats. Review each event below."
        )
    else:
        overview = _enforce_observational_language(overview)

    event_narratives = []
    for event in events:
        narrative = generate_event_narrative(event, room["label"], model)
        event_narratives.append({"event_id": event["event_id"], "narrative": narrative})
        if narrative == event.get("summary"):
            pass  # fell back to template for this one event; still valid output
        else:
            used_model = True

    return {
        "overview": overview,
        "events": event_narratives,
        "generated_by": "gemma3" if used_model else "template-fallback",
    }


def generate_session_report(session: dict, cache_path: Path | None = None, model: str = MODEL) -> dict:
    """Report for every room in a session. Cached to disk since Gemma
    generation takes real wall-clock time and shouldn't rerun on every
    page view."""
    if cache_path and cache_path.exists():
        return json.loads(cache_path.read_text(encoding="utf-8"))

    report = {
        "session_id": session["session_id"],
        "label": session["label"],
        "profile": session.get("profile"),
        "rooms": {},
    }
    for room in session.get("rooms", []):
        report["rooms"][room["room_id"]] = generate_room_report(room, session["label"], model)

    if cache_path:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def is_ollama_available(model: str = MODEL) -> bool:
    try:
        resp = requests.get("http://localhost:11434/api/tags", timeout=3)
        resp.raise_for_status()
        names = [m["name"] for m in resp.json().get("models", [])]
        return any(n.startswith(model) for n in names)
    except Exception:
        return False
