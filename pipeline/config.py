"""Config loading + profile merge (BACKEND_SPEC.md addendum).

One `profile` key selects a parameter set. `profiles[profile]` is deep-
merged over the base config -- profile values win on any key they set,
everything else is inherited unchanged. `profile: auto` is resolved later
(per room, from the reference frame) by screens.detect_profile, since it
needs pixel evidence that only exists once a video is loaded.
"""

from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

import yaml

DEFAULT_CONFIG_PATH = Path(__file__).resolve().parent / "config.yaml"


def deep_merge(base: dict, override: dict) -> dict:
    """Recursively merge `override` onto a copy of `base`. Override wins."""
    out = copy.deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = deep_merge(out[key], value)
        else:
            out[key] = copy.deepcopy(value)
    return out


def load_raw_config(path: Path | str = DEFAULT_CONFIG_PATH) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def resolve_profile_config(raw_cfg: dict, profile: str | None = None) -> dict:
    """Return the effective config for one concrete profile ("screen" or
    "paper" -- never "auto", callers resolve that first). The `profiles`
    key is stripped from the output since every value it could contribute
    has already been merged in.
    """
    profile = profile or raw_cfg.get("profile", "screen")
    if profile == "auto":
        raise ValueError("resolve_profile_config needs a concrete profile; resolve 'auto' first")

    base = {k: v for k, v in raw_cfg.items() if k not in ("profiles", "profile")}
    overrides = raw_cfg.get("profiles", {}).get(profile, {})
    merged = deep_merge(base, overrides)
    merged["profile"] = profile
    return merged


def load_config(path: Path | str = DEFAULT_CONFIG_PATH, profile_override: str | None = None) -> dict:
    """Convenience: load + resolve in one call, for the common case where
    the profile is already known (not "auto"). Returns the raw dict
    unmerged if the effective profile is "auto" -- caller must resolve
    per-room and call resolve_profile_config themselves.
    """
    raw = load_raw_config(path)
    profile = profile_override or raw.get("profile", "screen")
    if profile == "auto":
        raw = dict(raw)
        raw["profile"] = "auto"
        return raw
    return resolve_profile_config(raw, profile)


def config_hash(cfg: dict) -> str:
    """Stable hash of the effective config, used to invalidate the motion
    cache (F6) when tunables change between runs."""
    import hashlib
    import json

    blob = json.dumps(cfg, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha1(blob).hexdigest()[:12]
