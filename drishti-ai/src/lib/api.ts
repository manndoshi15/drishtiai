// Single data-access point for the Drishti AI frontend. Every page reads
// through here, never fetches directly. Talks to the real RetroScope
// pipeline API (api/main.py) -- see BACKEND_SPEC.md and SPEC.md for the
// schemas this file types against, and web/src/lib/api.js for the
// reference implementation this mirrors (different stack, same contract).
//
// Base URL is configurable so this points at whatever host the FastAPI
// backend is actually running on; defaults to the local dev backend.
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export const PIPELINE_STAGES = [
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
] as const;

// ---------------------------------------------------------------------
// Types, matching SPEC.md's session schema (+ `profile`, added per
// BACKEND_SPEC.md's addendum -- see pipeline/assemble.py build_session_json)
// ---------------------------------------------------------------------

export interface DetectedObject {
  label: string;
  conf: number;
  bbox: [number, number, number, number];
  quality_flag: "ok" | "low_res" | string;
}

export interface SessionEvent {
  event_id: string;
  room_id: string;
  seat_id: string;
  start_s: number;
  end_s: number;
  severity: "red" | "yellow";
  peak_z: number;
  objects: DetectedObject[];
  partner_seats: string[];
  visible_in: string[];
  best_camera: string;
  clip_path: string;
  keyframes: string[];
  summary: string;
  reviewed: boolean;
}

export interface Seat {
  id: string;
  row: number;
  col: number;
  bbox: [number, number, number, number];
  centroid: [number, number];
}

export interface Camera {
  camera_id: string;
  label: string;
  video_path: string; // rewritten by the backend to /api/videos/... -- usable directly
  fps: number;
  duration_s: number;
  reference_frame: string; // rewritten to /api/frames/... -- usable directly
  time_offset_s: number;
  is_primary: boolean;
  sync_confidence: number;
}

export interface Interaction {
  pair: [string, string];
  count: number;
  p_value: number;
}

export interface RoomStats {
  duration_s: number;
  events_total: number;
  events_red: number;
  events_yellow: number;
  seats_flagged: number;
  seats_total: number;
  processed_s: number;
}

export interface Room {
  room_id: string;
  label: string;
  cameras: Camera[];
  seats: Seat[];
  events: SessionEvent[];
  interactions: Interaction[];
  seat_scores: number[][];
  timeline: { bin_s: number; scores: number[] };
  heatmap: string; // rewritten to /api/frames/... -- usable directly, may be empty
  stats: RoomStats;
}

export interface SessionStats {
  rooms_total: number;
  events_total: number;
  events_red: number;
  events_yellow: number;
  duration_s: number;
  footage_s: number;
}

export interface Session {
  session_id: string;
  label: string;
  date: string;
  status: string;
  profile?: string;
  rooms: Room[];
  stats: SessionStats;
}

export interface SessionListItem {
  job_id: string;
  status: "processing" | "complete" | "error" | string;
  label: string;
  created_at: number;
  updated_at: number;
}

export interface JobRoomStatus {
  room_id: string;
  stage: string;
  progress: number;
}

export interface JobStatus {
  jobId: string;
  status: "processing" | "complete" | "error" | string;
  stage: string;
  stageIndex: number;
  stageCount: number;
  progress: number;
  elapsedS: number;
  speedMultiplier: number;
  rooms: { room: string; progress: number }[];
  error: string | null;
}

export interface SearchResult {
  event_id: string;
  job_id: string;
  room_id: string;
  seat_id: string;
  severity: string;
  summary: string;
}

export interface OllamaStatus {
  available: boolean;
}

export interface RoomNarrative {
  overview: string;
  events: { event_id: string; narrative: string }[];
  generated_by: "gemma3" | "template-fallback";
}

export interface SessionNarrative {
  session_id: string;
  label: string;
  profile?: string;
  rooms: Record<string, RoomNarrative>;
}

export interface UploadAssignment {
  fileName: string;
  room: string;
  camera: string;
}

// ---------------------------------------------------------------------
// Recent sessions (GET /api/sessions) -- powers the "recent sessions"
// list on Upload/Dashboard so a completed review is reachable again
// without re-uploading. Pass the signed-in user's email to scope the
// list to sessions they uploaded -- see api/db.py's owner_email column.
// This is trust-the-client scoping (no server-side identity check),
// same honesty caveat as startJob's ownerEmail param below.
// ---------------------------------------------------------------------
export async function listSessions(ownerEmail?: string): Promise<SessionListItem[]> {
  try {
    const url = ownerEmail
      ? `${API_BASE}/api/sessions?owner=${encodeURIComponent(ownerEmail)}`
      : `${API_BASE}/api/sessions`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`sessions ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn("Drishti API unreachable, no recent sessions:", err);
    return [];
  }
}

// GET /api/results/{id} -- the full session JSON.
export async function getSession(jobId: string): Promise<Session> {
  const res = await fetch(`${API_BASE}/api/results/${jobId}`, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `results ${res.status}`);
  }
  return res.json();
}

// GET /api/jobs/{id} -- normalizes field names to camelCase, same
// translation web/src/lib/api.js does at this exact boundary.
export async function getJobStatus(jobId: string): Promise<JobStatus> {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`job status ${res.status}`);
  const s = await res.json();
  if (s.error && s.status !== "error") {
    // /api/jobs never sets this, but stay defensive.
  }
  const stageIndex = Math.max(0, PIPELINE_STAGES.indexOf(s.stage));
  return {
    jobId: s.job_id,
    status: s.status,
    stage: s.stage,
    stageIndex,
    stageCount: PIPELINE_STAGES.length,
    progress: s.progress,
    elapsedS: s.elapsed,
    speedMultiplier: s.speed_multiplier,
    rooms: (s.rooms || []).map((r: JobRoomStatus) => ({ room: r.room_id, progress: r.progress })),
    error: s.error ?? null,
  };
}

// POST /api/upload -- multipart, files[] + assignments JSON + session label.
// This is the only upload path the backend actually supports: one or more
// video files, each assigned to a room/camera. There is no URL-upload or
// server-side bulk-import endpoint in api/main.py, so those stay UI-only
// (see UploadView.tsx) rather than silently pretending to work.
export async function startJob(
  files: File[],
  assignments: UploadAssignment[],
  label: string,
  fast = false,
  ownerEmail?: string,
): Promise<{ jobId: string }> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  form.append(
    "assignments",
    JSON.stringify(assignments.map((a) => ({ fileName: a.fileName, room: a.room, camera: a.camera }))),
  );
  form.append("label", label || "");
  if (fast) form.append("fast", "true");
  if (ownerEmail) form.append("owner_email", ownerEmail);

  const res = await fetch(`${API_BASE}/api/upload`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`upload ${res.status}`);
  const { job_id: jobId } = await res.json();
  return { jobId };
}

// GET /api/ollama/status -- lets the UI say "using template report"
// instead of failing silently when Gemma isn't reachable.
export async function getReportModelStatus(): Promise<OllamaStatus> {
  try {
    const res = await fetch(`${API_BASE}/api/ollama/status`, { cache: "no-store" });
    if (!res.ok) return { available: false };
    return await res.json();
  } catch {
    return { available: false };
  }
}

// GET /api/narrative/{job_id} -- observational Gemma-generated report,
// falls back to the deterministic F14 template server-side if Ollama is
// unreachable (see pipeline/narrate.py). Cached on disk by the backend.
export async function getNarrative(jobId: string, refresh = false): Promise<SessionNarrative> {
  const res = await fetch(`${API_BASE}/api/narrative/${jobId}${refresh ? "?refresh=1" : ""}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`narrative ${res.status}`);
  return res.json();
}

// GET /api/report/{job_id} -- PDF blob, plain or Gemma-narrated.
export async function exportReport(jobId: string, opts: { narrative?: boolean } = {}): Promise<Blob> {
  const narrative = opts.narrative ?? false;
  const res = await fetch(`${API_BASE}/api/report/${jobId}?narrative=${narrative ? 1 : 0}`);
  if (!res.ok) throw new Error(`report ${res.status}`);
  return res.blob();
}

// GET /api/search -- SQLite FTS5 over event summaries.
export async function searchEvents(params: {
  jobId?: string;
  q?: string;
  seat?: string;
  severity?: string;
}): Promise<SearchResult[]> {
  const usp = new URLSearchParams();
  if (params.jobId) usp.set("job_id", params.jobId);
  if (params.q) usp.set("q", params.q);
  if (params.seat) usp.set("seat", params.seat);
  if (params.severity) usp.set("severity", params.severity);
  const res = await fetch(`${API_BASE}/api/search?${usp.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`search ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------
// URL helpers. camera.video_path / reference_frame and room.heatmap are
// already rewritten to absolute /api/... URLs by the backend
// (api/jobs.py:rewrite_public_urls) -- use them as-is. event.keyframes
// are NOT rewritten (they're relative paths under data/), so route them
// through /api/frames/{path} here. Clips are fetched by event_id, not by
// clip_path, per the actual GET /api/clips/{event_id} route.
// ---------------------------------------------------------------------

export function frameUrl(path: string): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${API_BASE}/api/frames/${path}`;
}

export function clipUrl(eventId: string): string {
  return `${API_BASE}/api/clips/${eventId}`;
}
