"""Proves the safety net in pipeline/narrate.py actually catches banned
language, independent of whether the model obeys the system prompt. This
is the enforcement, not the prompt -- see the module docstring for why
that distinction matters here specifically (real people, disciplinary
context, LLM hallucination risk)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import narrate


def test_clean_text_passes_through_unchanged():
    text = "Seat C7 showed motion 4.8x the room baseline for 6 seconds, with seat C8 co-occurring."
    assert narrate._enforce_observational_language(text) == text
    print("OK: clean observational text passes through unchanged")


def test_banned_verdict_words_are_redacted():
    cases = [
        "The student at seat C7 was cheating during this window.",
        "This is clear evidence the candidate is guilty of misconduct.",
        "Seat C7 is the suspect in this incident.",
        "The culprit was caught passing a note.",
        "This confirms a violation occurred at seat B2.",
    ]
    for text in cases:
        result = narrate._enforce_observational_language(text)
        assert "[flagged term removed]" in result, f"failed to catch: {text!r}"
        assert "[Note: the generated text used language" in result
        for term in narrate.BANNED_TERMS:
            assert term not in result.lower().replace("flagged term removed", ""), (
                f"banned term {term!r} survived filtering in: {result!r}"
            )
    print(f"OK: all {len(cases)} verdict-asserting phrasings caught and redacted")


def test_case_and_word_boundary_insensitive():
    # Must catch mixed case, and must not false-positive on substrings
    # that merely contain a banned root inside an unrelated word.
    assert "[flagged term removed]" in narrate._enforce_observational_language("The CHEATING was evident.")
    unrelated = "The cheetah ran across the parking lot near the exam hall."
    assert narrate._enforce_observational_language(unrelated) == unrelated, (
        "word-boundary regex should not flag 'cheetah' as containing 'cheat'"
    )
    print("OK: case-insensitive matching, no false positive on unrelated words")


def test_event_facts_never_editorializes():
    event = {
        "event_id": "evt-x-01",
        "seat_id": "C7",
        "start_s": 118.0,
        "end_s": 132.0,
        "severity": "red",
        "peak_z": 4.8,
        "objects": [{"label": "phone", "conf": 0.89, "quality_flag": "ok"}],
        "partner_seats": ["C8"],
    }
    facts = narrate._event_facts(event)
    for term in narrate.BANNED_TERMS:
        assert term not in facts.lower(), f"the raw fact string fed to the model contains {term!r}"
    assert "C7" in facts and "C8" in facts and "phone" in facts
    print("OK: fact string handed to the model is itself clean of verdict language")


if __name__ == "__main__":
    test_clean_text_passes_through_unchanged()
    test_banned_verdict_words_are_redacted()
    test_case_and_word_boundary_insensitive()
    test_event_facts_never_editorializes()
    print("\nAll narrative safety checks passed.")
