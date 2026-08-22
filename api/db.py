"""SQLite persistence for jobs + an FTS5 virtual table over event
summaries, powering /api/search."""

from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path

from pipeline.assemble import json_default

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "retroscope.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    stage TEXT,
    progress REAL DEFAULT 0,
    elapsed_s REAL DEFAULT 0,
    speed_multiplier REAL DEFAULT 0,
    rooms_json TEXT,          -- [{room_id, progress}]
    error TEXT,
    created_at REAL,
    updated_at REAL,
    label TEXT,
    total_footage_s REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS results (
    job_id TEXT PRIMARY KEY,
    session_json TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS event_search USING fts5(
    event_id, job_id, room_id, seat_id, severity, summary
);
"""


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    _migrate(conn)
    return conn


def _migrate(conn: sqlite3.Connection) -> None:
    """owner_email was added after jobs already existed in the wild (see
    drishti-ai's per-user Dashboard/Upload) -- ALTER TABLE rather than
    changing SCHEMA so existing databases pick it up instead of erroring.
    Rows created before this migration keep owner_email NULL, i.e. they
    belong to no one and won't show up on any signed-in user's Dashboard.
    """
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(jobs)")}
    if "owner_email" not in cols:
        conn.execute("ALTER TABLE jobs ADD COLUMN owner_email TEXT")
        conn.commit()


_conn: sqlite3.Connection | None = None


def conn() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        _conn = get_conn()
    return _conn


def create_job(
    job_id: str,
    label: str,
    rooms: list[str],
    total_footage_s: float,
    owner_email: str | None = None,
) -> None:
    now = time.time()
    conn().execute(
        "INSERT INTO jobs (job_id, status, stage, progress, elapsed_s, speed_multiplier, rooms_json, created_at, updated_at, label, total_footage_s, owner_email) "
        "VALUES (?, 'processing', 'Reading video', 0, 0, 0, ?, ?, ?, ?, ?, ?)",
        (job_id, json.dumps([{"room": r, "progress": 0.0} for r in rooms]), now, now, label, total_footage_s, owner_email),
    )
    conn().commit()


def update_job_stage(job_id: str, stage: str, room_id: str | None, room_progress: float, overall_progress: float) -> None:
    row = conn().execute("SELECT rooms_json, created_at, total_footage_s FROM jobs WHERE job_id=?", (job_id,)).fetchone()
    if row is None:
        return
    rooms = json.loads(row["rooms_json"])
    if room_id is not None:
        found = False
        for r in rooms:
            if r["room"] == room_id:
                r["progress"] = room_progress
                found = True
        if not found:
            rooms.append({"room": room_id, "progress": room_progress})

    elapsed = time.time() - row["created_at"]
    speed = (row["total_footage_s"] / elapsed) if elapsed > 0 else 0.0

    conn().execute(
        "UPDATE jobs SET stage=?, progress=?, elapsed_s=?, speed_multiplier=?, rooms_json=?, updated_at=? WHERE job_id=?",
        (stage, overall_progress, elapsed, speed, json.dumps(rooms), time.time(), job_id),
    )
    conn().commit()


def complete_job(job_id: str, session: dict) -> None:
    conn().execute(
        "UPDATE jobs SET status='complete', progress=1.0, stage='Building analytics', updated_at=? WHERE job_id=?",
        (time.time(), job_id),
    )
    conn().execute(
        "INSERT OR REPLACE INTO results (job_id, session_json) VALUES (?, ?)",
        (job_id, json.dumps(session, default=json_default)),
    )
    for room in session.get("rooms", []):
        for event in room.get("events", []):
            conn().execute(
                "INSERT INTO event_search (event_id, job_id, room_id, seat_id, severity, summary) VALUES (?, ?, ?, ?, ?, ?)",
                (event["event_id"], job_id, room["room_id"], event["seat_id"], event["severity"], event["summary"]),
            )
    conn().commit()


def fail_job(job_id: str, error: str) -> None:
    conn().execute(
        "UPDATE jobs SET status='error', error=?, updated_at=? WHERE job_id=?",
        (error, time.time(), job_id),
    )
    conn().commit()


def get_job(job_id: str) -> dict | None:
    row = conn().execute("SELECT * FROM jobs WHERE job_id=?", (job_id,)).fetchone()
    if row is None:
        return None
    return dict(row)


def list_jobs(limit: int = 50, owner_email: str | None = None) -> list[dict]:
    """Recent sessions, newest first -- powers the "recent sessions" list
    on UploadView so a completed session isn't a dead end you can only
    reach by re-uploading. Pass owner_email to scope to one signed-in
    user (drishti-ai's Dashboard/Upload); omit it for the unscoped list
    the Vite frontend (web/) still relies on."""
    if owner_email:
        rows = conn().execute(
            "SELECT job_id, status, label, created_at, updated_at, owner_email FROM jobs "
            "WHERE owner_email = ? ORDER BY created_at DESC LIMIT ?",
            (owner_email, limit),
        ).fetchall()
    else:
        rows = conn().execute(
            "SELECT job_id, status, label, created_at, updated_at, owner_email FROM jobs ORDER BY created_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_result(job_id: str) -> dict | None:
    row = conn().execute("SELECT session_json FROM results WHERE job_id=?", (job_id,)).fetchone()
    if row is None:
        return None
    return json.loads(row["session_json"])


def search_events(job_id: str | None, q: str | None, seat: str | None, severity: str | None) -> list[dict]:
    clauses = []
    params: list = []
    base = "SELECT event_id, job_id, room_id, seat_id, severity, summary FROM event_search"
    if q:
        base = "SELECT event_id, job_id, room_id, seat_id, severity, summary FROM event_search WHERE event_search MATCH ?"
        params.append(q)
        joiner = "AND"
    else:
        joiner = "WHERE"
    if job_id:
        clauses.append(f"{joiner} job_id = ?")
        params.append(job_id)
        joiner = "AND"
    if seat:
        clauses.append(f"{joiner} seat_id = ?")
        params.append(seat)
        joiner = "AND"
    if severity:
        clauses.append(f"{joiner} severity = ?")
        params.append(severity)
        joiner = "AND"
    sql = base + " " + " ".join(clauses)
    rows = conn().execute(sql, params).fetchall()
    return [dict(r) for r in rows]
