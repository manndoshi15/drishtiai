"""F14 -- template-based, deterministic event summaries. No external API.

Describes only observed physical motion, never intent, never the word
"cheating" (matches SPEC.md's copy rule end to end -- this text ends up
on an investigator's screen).
"""

from __future__ import annotations


def summarize_event(
    seat_id: str,
    peak_z: float,
    duration_s: float,
    direction_note: str | None,
    partner_seat: str | None,
    object_label: str | None,
) -> str:
    parts = [f"Seat {seat_id} showed motion {peak_z:.1f}x the room baseline for {duration_s:.1f}s"]
    if direction_note:
        parts.append(f", {direction_note}")
    if partner_seat:
        parts.append(f", partnered with seat {partner_seat}")
    if object_label:
        parts.append(f", {object_label} detected")
    parts.append(".")
    return "".join(parts)


def direction_note_for(from_seat: str, to_seat: str | None) -> str | None:
    if to_seat is None:
        return None
    return f"turned toward seat {to_seat}"
