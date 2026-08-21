"""CLI entry point + the stage orchestrator every module above plugs
into. `run_pipeline` is also what api/jobs.py calls from a BackgroundTask,
via `progress_cb(stage_name, room_progress)` on every stage boundary so
ProcessingView shows real, named progress instead of a spinner.

    python -m pipeline.run --videos vedioes/ --out data/results/session1.json \
           --assignments assignments.json [--no-cache] [--fast]
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from . import (
    artifacts,
    assemble,
    background,
    config as cfgmod,
    ingest,
    interactions,
    motion as motionmod,
    objects as objectsmod,
    score as scoremod,
    screens,
    seats as seatsmod,
    segment as segmentmod,
    stabilize,
    suppress,
    sync,
)

STAGES = [
    "Reading video",
    "Stabilizing",
    "Filtering noise",
    "Detecting seats",
    "Measuring motion",
    "Scoring activity",
    "Segmenting events",
    "Detecting objects",
    "Extracting clips",
    "Building analytics",
]

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"


def _noop_progress(stage: str, room_id: str | None, room_progress: float) -> None:
    pass


def _bin_scores_to_seconds(z: np.ndarray, bin_s: float) -> list[float]:
    return [round(float(v), 3) for v in z]


def process_camera(
    room_id: str,
    camera: dict,
    cfg: dict,
    fast: bool,
    use_cache: bool,
    stage_cb,
    seat_hint: int | None,
) -> dict:
    """Runs F1-F6 (+screens) for one camera. Returns a dict with the
    camera's motion result, seat detection, reference frame, and timing so
    the room-level step can fuse multi-camera data before scoring."""
    video_path = camera["video_path"]
    camera_id = camera["camera_id"]
    timings = {}

    t0 = time.time()
    stage_cb("Reading video", room_id, 0.05)
    fast_pass = ingest.run(video_path, cfg)
    timings["ingest"] = time.time() - t0
    windows = fast_pass.windows
    if fast:
        # smoke-test mode: cap total decoded span so a multi-GB file still
        # finishes in seconds rather than hours
        capped = []
        total = 0.0
        for s, e in windows:
            if total > 60.0:
                break
            capped.append((s, min(e, s + 20.0)))
            total += min(e, s + 20.0) - s
        windows = capped or [(0.0, min(20.0, fast_pass.duration_s))]

    t0 = time.time()
    stage_cb("Stabilizing", room_id, 0.15)
    stabilizer = stabilize.Stabilizer(cfg) if cfg.get("stabilize", {}).get("enabled", True) else None
    ref_frame = background.sample_reference_frame(
        video_path, n_samples=40 if fast else 300, stabilizer=stabilizer
    )
    timings["background"] = time.time() - t0

    screen_result = None
    if cfg.get("screens", {}).get("mask_enabled", False):
        screen_result = screens.detect_and_validate(video_path, ref_frame, cfg.get("screens", {}), stabilizer)

    t0 = time.time()
    stage_cb("Filtering noise", room_id, 0.30)
    periodic = suppress.periodic_mask(video_path, cfg.get("periodic", {}), stabilizer) if not fast else np.zeros((180, 320), np.uint8)
    timings["periodic"] = time.time() - t0

    t0 = time.time()
    stage_cb("Detecting seats", room_id, 0.40)
    # accumulate coarse motion for motion-based detection / fallback, even
    # in monitor mode, so the fallback path always has something to use
    accum = _accumulate_motion(video_path, windows, stabilizer, fast)
    seat_result = seatsmod.detect_seats(accum, screen_result.regions if screen_result else None, cfg, seat_hint)
    override_path = DATA_DIR / "results" / f"{room_id}_{camera_id}_seats.json"
    seat_result = seatsmod.apply_manual_override(seat_result, override_path, accum.shape)
    timings["seats"] = time.time() - t0

    n_seats = len(seat_result.seats)
    seat_map_head = None
    if seat_result.method_used == "monitor":
        seat_map_head = seat_result.seat_map  # ROI band already is the Voronoi source in monitor mode

    t0 = time.time()
    stage_cb("Measuring motion", room_id, 0.55)
    cache_path = DATA_DIR / "cache" / f"{room_id}_{camera_id}_motion.npz"
    cfg_hash = cfgmod.config_hash(cfg)
    cache_key_path = DATA_DIR / "cache" / f"{room_id}_{camera_id}_motion.hash"
    cached = None
    if use_cache and cache_path.exists() and cache_key_path.exists():
        if cache_key_path.read_text().strip() == cfg_hash:
            cached = motionmod.load_cache(cache_path)
    if cached is not None and n_seats:
        motion_result = cached
    elif n_seats:
        periodic_small = periodic if periodic.size else None
        screen_mask_small = None
        if screen_result is not None:
            screen_mask_small = screens.dilate_mask(screen_result.mask, cfg.get("screens", {}).get("mask_dilate", 7))
        motion_result = motionmod.compute(
            video_path, windows, stabilizer, periodic_small, screen_mask_small,
            seat_result.seat_map, seat_map_head, n_seats, cfg,
        )
        if use_cache:
            motionmod.save_cache(motion_result, cache_path)
            cache_key_path.parent.mkdir(parents=True, exist_ok=True)
            cache_key_path.write_text(cfg_hash)
    else:
        motion_result = motionmod.MotionResult(
            seat_energy=np.zeros((0, 1)), seat_energy_head=np.zeros((0, 1)),
            mean_direction=np.zeros((0, 1, 2)), bin_s=1.0, fps=fast_pass.fps,
        )
    timings["motion"] = time.time() - t0

    return {
        "camera": camera,
        "fast_pass": fast_pass,
        "stabilizer": stabilizer,
        "ref_frame": ref_frame,
        "seat_result": seat_result,
        "motion_result": motion_result,
        "accum": accum,
        "timings": timings,
        "used_motion_vectors": fast_pass.used_motion_vectors,
        "fell_back_seats": seat_result.fell_back,
    }


def _accumulate_motion(video_path: str, windows: list[tuple[float, float]], stabilizer, fast: bool) -> np.ndarray:
    import cv2

    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    accum = None
    prev = None
    stride = 4 if fast else 2
    for start_s, end_s in windows:
        start_f = int(start_s * fps)
        end_f = int(end_s * fps)
        cap.set(cv2.CAP_PROP_POS_FRAMES, start_f)
        prev = None
        for f_idx in range(start_f, end_f, stride):
            cap.set(cv2.CAP_PROP_POS_FRAMES, f_idx)
            ok, frame = cap.read()
            if not ok:
                break
            if stabilizer is not None:
                frame, _ = stabilizer.warp(frame)
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            if accum is None:
                accum = np.zeros(gray.shape, dtype=np.float64)
            if prev is not None:
                diff = cv2.absdiff(gray, prev).astype(np.float64)
                accum += diff
            prev = gray
    cap.release()
    if accum is None:
        accum = np.zeros((360, 640), dtype=np.float64)
    return accum


def process_room(room: dict, cfg_raw: dict, fast: bool, use_cache: bool, stage_cb, profile_override: str | None) -> tuple[dict, dict]:
    room_id = room["room_id"]
    cameras = room["cameras"]

    # Resolve profile (possibly "auto") on the primary camera before doing
    # anything else, since seats/screens/scoring all depend on it.
    primary = next((c for c in cameras if c.get("is_primary")), cameras[0])
    profile = profile_override or cfg_raw.get("profile", "screen")
    evidence = None
    if profile == "auto":
        base_cfg_for_probe = cfgmod.resolve_profile_config(cfg_raw, "paper")
        stabilizer_probe = stabilize.Stabilizer(base_cfg_for_probe) if base_cfg_for_probe.get("stabilize", {}).get("enabled") else None
        ref_probe = background.sample_reference_frame(primary["video_path"], n_samples=20, stabilizer=stabilizer_probe)
        accum_probe = _accumulate_motion(primary["video_path"], [(0.0, 20.0)], stabilizer_probe, True)
        probe_seats = seatsmod.detect_motion_based(accum_probe, base_cfg_for_probe.get("seats", {}))
        expected = max(1, len(probe_seats.seats))
        profile, evidence = screens.detect_profile(primary["video_path"], ref_probe, base_cfg_for_probe.get("screens", {}), expected)

    cfg = cfgmod.resolve_profile_config(cfg_raw, profile)

    # BACKEND_SPEC.md section 0: under 480p or 15fps, widen the scoring
    # window -- sparse low-quality frames need more temporal support per
    # bin or the MAD estimate itself gets noisy.
    probe_fps, _, probe_w, probe_h = ingest._probe_basic(primary["video_path"])
    if probe_fps < 15 or probe_h < 480:
        cfg = cfgmod.deep_merge(cfg, {"scoring": {"window_s": 5.0}})

    per_camera = []
    seat_hint = None
    for camera in cameras:
        result = process_camera(room_id, camera, cfg, fast, use_cache, stage_cb, seat_hint)
        if seat_hint is None:
            seat_hint = len(result["seat_result"].seats)
        per_camera.append(result)

    primary_result = per_camera[0]
    seat_result = primary_result["seat_result"]
    n_seats = len(seat_result.seats)
    bin_s = 1.0

    # --- multi-camera sync + fusion (F11) ---------------------------------
    offsets = {per_camera[0]["camera"]["camera_id"]: 0.0}
    confidences = {per_camera[0]["camera"]["camera_id"]: 1.0}
    if len(per_camera) > 1 and n_seats:
        ref_timeline = primary_result["motion_result"].seat_energy.sum(axis=0)
        for other in per_camera[1:]:
            if not len(other["motion_result"].seat_energy):
                continue
            other_timeline = other["motion_result"].seat_energy.sum(axis=0)
            n = min(len(ref_timeline), len(other_timeline))
            if n < 2:
                continue
            offset, confidence = sync.sync_offset(ref_timeline[:n], other_timeline[:n], bin_s)
            offsets[other["camera"]["camera_id"]] = offset
            confidences[other["camera"]["camera_id"]] = confidence

    stage_cb("Scoring activity", room_id, 0.65)
    if n_seats:
        score_result = scoremod.score(primary_result["motion_result"].seat_energy, cfg, bin_s)
    else:
        score_result = scoremod.ScoreResult(
            seat_scores=np.zeros((0, 1)), peer_z=np.zeros((0, 1)), self_z=np.zeros((0, 1)), timeline=np.zeros(1)
        )

    stage_cb("Segmenting events", room_id, 0.75)
    raw_events = segmentmod.segment_all(score_result.seat_scores, cfg.get("segment", {}), bin_s) if n_seats else []

    ref_dir = DATA_DIR / "frames"
    ref_dir.mkdir(parents=True, exist_ok=True)
    cameras_json = []
    for i, result in enumerate(per_camera):
        cam = result["camera"]
        ref_path = background.save_reference_frame(result["ref_frame"], room_id, cam["camera_id"], ref_dir)
        cameras_json.append(
            assemble.build_camera_json(
                camera_id=cam["camera_id"],
                label=cam.get("label", f"Camera {i + 1}"),
                video_path=str(Path(cam["video_path"]).as_posix()),
                fps=result["fast_pass"].fps,
                duration_s=result["fast_pass"].duration_s,
                reference_frame=str(ref_path.relative_to(DATA_DIR).as_posix()),
                time_offset_s=offsets.get(cam["camera_id"], 0.0),
                is_primary=(i == 0),
                sync_confidence=confidences.get(cam["camera_id"], 1.0),
            )
        )

    stage_cb("Detecting objects", room_id, 0.85)
    interactions_out = []
    events_json = []
    events_by_seat: dict[str, list[tuple[float, float]]] = {}
    seat_by_index = {i: s.id for i, s in enumerate(seat_result.seats)}

    duration_s = primary_result["fast_pass"].duration_s
    cfg_objects = cfg.get("objects", {})
    do_objects = cfg_objects.get("enabled", True) and not fast

    tmp_events = []
    for i, re in enumerate(raw_events):
        seat_id = seat_by_index.get(re.seat_index)
        if seat_id is None:
            continue
        seat = seat_result.seats[re.seat_index]
        objects_json = []
        if do_objects:
            region = seat.roi_bbox if (cfg.get("seats", {}).get("roi") == "head_shoulders" and seat.roi_bbox) else seat.bbox
            dets = objectsmod.detect_for_event(
                primary_result["camera"]["video_path"], (re.start_s + re.end_s) / 2, tuple(region), cfg_objects, primary_result["stabilizer"]
            )
            objects_json = [{"label": d.label, "conf": d.conf, "bbox": [round(v, 1) for v in d.bbox], "quality_flag": d.quality_flag} for d in dets]

        tmp_events.append((re, seat_id, objects_json))
        events_by_seat.setdefault(seat_id, []).append((re.start_s, re.end_s))

    if n_seats and events_by_seat:
        mean_dir_by_seat = None
        if cfg.get("interactions", {}).get("require_direction") and len(primary_result["motion_result"].mean_direction):
            mean_dir_by_seat = {
                seat_by_index[i]: primary_result["motion_result"].mean_direction[i] for i in seat_by_index
            }
        interactions_out = interactions.compute_interactions(
            seat_result.seats, events_by_seat, duration_s, cfg.get("interactions", {}), mean_dir_by_seat, bin_s
        )

    partner_map: dict[str, list[str]] = {}
    for pair_info in interactions_out:
        a, b = pair_info["pair"]
        partner_map.setdefault(a, []).append(b)
        partner_map.setdefault(b, []).append(a)

    stage_cb("Extracting clips", room_id, 0.92)
    clips_dir = DATA_DIR / "clips"
    do_clips = not fast
    for idx, (re, seat_id, objects_json) in enumerate(tmp_events, 1):
        event_id = f"evt-{room_id}-{idx:02d}"
        partners = partner_map.get(seat_id, [])
        severity = segmentmod.classify_severity(re, cfg.get("segment", {}), bool(objects_json), bool(partners))
        clip_path = f"clips/{event_id}.mp4"
        if do_clips:
            artifacts.extract_clip(primary_result["camera"]["video_path"], re.start_s, re.end_s, clips_dir / f"{event_id}.mp4")
        direction_note = summarize_direction(partners[0]) if partners else None
        events_json.append(
            assemble.build_event_json(
                event_id=event_id,
                room_id=room_id,
                seat_id=seat_id,
                start_s=re.start_s,
                end_s=re.end_s,
                severity=severity,
                peak_z=re.peak_z,
                objects=objects_json,
                partner_seats=partners,
                visible_in=[c["camera_id"] for c in cameras_json],
                best_camera=cameras_json[0]["camera_id"],
                clip_path=clip_path,
                keyframes=[f"keyframes/{event_id}_0.jpg", f"keyframes/{event_id}_1.jpg"],
                direction_note=direction_note,
            )
        )

    stage_cb("Building analytics", room_id, 0.97)
    heatmap_path = DATA_DIR / "heatmaps" / f"{room_id}.png"
    if n_seats:
        artifacts.build_heatmap(primary_result["ref_frame"], primary_result["accum"], heatmap_path)

    room_json = assemble.build_room_json(
        room_id=room_id,
        label=room.get("label", room_id),
        cameras=cameras_json,
        seats=[assemble.build_seat_json(s) for s in seat_result.seats],
        events=events_json,
        interactions=interactions_out,
        seat_scores=[_bin_scores_to_seconds(row, bin_s) for row in score_result.seat_scores] if n_seats else [],
        timeline_scores=_bin_scores_to_seconds(score_result.timeline, bin_s) if n_seats else [],
        bin_s=bin_s,
        heatmap_path=str(heatmap_path.relative_to(DATA_DIR).as_posix()) if heatmap_path.exists() else f"heatmaps/{room_id}.png",
        duration_s=duration_s,
        processed_s=sum(r["timings"].get("ingest", 0) + r["timings"].get("motion", 0) for r in per_camera),
    )

    meta = {
        "profile": profile,
        "profile_evidence": evidence,
        "seat_method": seat_result.method_used,
        "fell_back": seat_result.fell_back,
        "used_motion_vectors": primary_result["used_motion_vectors"],
        "timings": {c["camera"]["camera_id"]: c["timings"] for c in per_camera},
    }
    return room_json, meta


def summarize_direction(partner_seat: str) -> str:
    from . import summarize as summarize_mod

    return summarize_mod.direction_note_for("", partner_seat)


def run_pipeline(
    assignments: dict,
    cfg_path: Path,
    out_path: Path,
    fast: bool = False,
    use_cache: bool = True,
    progress_cb=None,
    profile_override: str | None = None,
) -> dict:
    progress_cb = progress_cb or _noop_progress
    cfg_raw = cfgmod.load_raw_config(cfg_path)

    def stage_cb(stage: str, room_id: str | None, room_progress: float) -> None:
        progress_cb(stage, room_id, room_progress)

    rooms_json = []
    meta_by_room = {}
    t_start = time.time()
    for room in assignments["rooms"]:
        room_json, meta = process_room(room, cfg_raw, fast, use_cache, stage_cb, profile_override)
        rooms_json.append(room_json)
        meta_by_room[room["room_id"]] = meta

    session = assemble.build_session_json(
        session_id=assignments.get("session_id", f"sess-{int(time.time())}"),
        label=assignments.get("label", "Untitled session"),
        date=assignments.get("date", time.strftime("%Y-%m-%d")),
        rooms=rooms_json,
        profile=meta_by_room[rooms_json[0]["room_id"]]["profile"] if rooms_json else cfg_raw.get("profile", "screen"),
    )

    problems = assemble.write_session(session, out_path)
    wall_s = time.time() - t_start

    return {"session": session, "meta": meta_by_room, "problems": problems, "wall_s": wall_s}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--videos", default="vedioes")
    parser.add_argument("--out", default="data/results/session1.json")
    parser.add_argument("--assignments", default=None)
    parser.add_argument("--config", default=str(Path(__file__).parent / "config.yaml"))
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--fast", action="store_true")
    parser.add_argument("--profile", default=None, choices=[None, "screen", "paper", "auto"])
    args = parser.parse_args()

    if args.assignments:
        assignments = json.loads(Path(args.assignments).read_text(encoding="utf-8"))
    else:
        assignments = auto_assignments_from_dir(Path(args.videos))

    result = run_pipeline(
        assignments,
        Path(args.config),
        Path(args.out),
        fast=args.fast,
        use_cache=not args.no_cache,
        progress_cb=lambda stage, room, prog: print(f"[{stage}] {room or ''} {prog:.0%}"),
        profile_override=args.profile,
    )

    print(f"\nWall clock: {result['wall_s']:.1f}s")
    if result["problems"]:
        print("SCHEMA PROBLEMS:")
        for p in result["problems"]:
            print(" -", p)
    else:
        print("Schema OK.")

    print("\nroom            events  red  yellow  seats_flagged  seats_total  profile")
    for room in result["session"]["rooms"]:
        meta = result["meta"][room["room_id"]]
        s = room["stats"]
        print(
            f"{room['room_id']:<15} {s['events_total']:<7} {s['events_red']:<4} {s['events_yellow']:<7} "
            f"{s['seats_flagged']:<14} {s['seats_total']:<12} {meta['profile']}"
        )


def auto_assignments_from_dir(videos_dir: Path) -> dict:
    """Fallback used by the CLI when no --assignments file is given: one
    room per video file (see PIPELINE_NOTES.md for why -- these are
    unrelated found clips, not synced multi-angle footage of one hall)."""
    exts = {".mp4", ".mkv", ".mov", ".avi"}
    files = sorted(p for p in videos_dir.iterdir() if p.suffix.lower() in exts)
    rooms = []
    for i, f in enumerate(files, 1):
        room_id = f"room-{i:02d}"
        rooms.append(
            {
                "room_id": room_id,
                "label": f.stem[:60],
                "cameras": [
                    {
                        "camera_id": f"{room_id}-cam-a",
                        "label": "Camera 1",
                        "video_path": str(f.as_posix()),
                        "is_primary": True,
                    }
                ],
            }
        )
    return {"session_id": "sess-auto", "label": "Auto-assigned session", "rooms": rooms}


if __name__ == "__main__":
    main()
