// Single data-access point for the Drishti AI frontend.
// Base URL is configurable so this points at whatever host the FastAPI
// backend is actually running on (defaults to port 8000).
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://10.120.133.188:8000";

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
// Machine Learning Pipeline Interfaces (MotionScope / Drishti AI ML)
// ---------------------------------------------------------------------

export interface VideoItem {
  name: string;
  path: string;
  size_mb: number;
}

export interface DetectorOption {
  id: string;
  label: string;
}

export interface VlmOption {
  id: string;
  label: string;
}

export interface MLModelsResponse {
  detectors: DetectorOption[];
  vlm_models: VlmOption[];
}

export interface VlmStatus {
  available: boolean;
  active_model: string | null;
}

export interface PipelineRunPayload {
  video_path: string;
  detector?: string;
  vlm_model?: string;
  frame_skip?: number;
  event_open_th?: number;
  event_close_th?: number;
  conf_threshold?: number;
  phone_conf_threshold?: number;
  frame_sample_rate?: number;
  lm_studio_url?: string;
  w_motion?: number;
  w_detection?: number;
  w_vlm?: number;
  w_pose?: number;
  device?: string;
  tracker?: string;
  flow_backend?: string;
  lavad_mode?: boolean;
  enable_pose?: boolean;
  max_l1_dim?: number;
}

export interface ScoredDetection {
  frame_idx: number;
  track_id?: number | null;
  class_name: string;
  confidence: number;
  bbox: [number, number, number, number];
}

export interface PipelineScoredEvent {
  camera_id: string;
  event_index: number;
  start_ts: number;
  end_ts: number;
  start_frame?: number;
  end_frame?: number;
  duration: number;
  motion_score: number;
  detection_confidence: number;
  vlm_confidence: number;
  vlm_verdict: "phone_use" | "chit_use" | "seat_exchange" | "talking" | "false_positive" | "unclear" | string;
  vlm_explanation?: string;
  vlm_model?: string;
  vlm_scene_summary?: string;
  vlm_frame_captions?: string[];
  pose_talking_signal?: number;
  f_formation_signal?: number;
  precursor_gesture_signal?: number;
  agreement_boost?: number;
  talking_corroboration?: boolean;
  confidence_gate?: string;
  activity_score: number;
  risk_level: "HIGH" | "MEDIUM" | "LOW" | "NONE" | string;
  detected_classes: string[];
  detections: ScoredDetection[];
  keyframes?: number[];
  seat_exchange_detected?: boolean;
  detector_used?: string;
}

export interface PipelineRunResult {
  job_id: string;
  status: string;
  video_path?: string;
  video?: string;
  elapsed_s?: number;
  error?: string;
  config?: Record<string, any>;
  summary?: {
    total_events: number;
    by_risk_level: { HIGH?: number; MEDIUM?: number; LOW?: number; NONE?: number };
    by_verdict?: Record<string, number>;
    ambiguous_for_recheck?: number;
    video_duration_s?: number;
    layer_timings_s?: Record<string, number>;
  };
  scored_events: PipelineScoredEvent[];
  person_profiles?: unknown[];
}

export interface SavedRunItem {
  filename: string;
  job_id: string;
  video: string;
  detector: string;
  vlm_model: string;
  total_events: number;
  high_risk: number;
  medium_risk: number;
  by_verdict: Record<string, number>;
  top_score: number;
  size_kb: number;
  path: string;
}

export interface DiagTestItem {
  icon: string;
  name: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  extra?: string;
}

export interface DiagResponse {
  tests: DiagTestItem[];
  total: number;
  passed: number;
  failed: number;
}

export interface DetectionTestItem {
  class: string;
  kind: "phone" | "chit" | "paper" | "person" | "other";
  conf: number;
  bbox: [number, number, number, number];
}

export interface DetectionTestResponse {
  image_b64: string;
  detections: DetectionTestItem[];
  total: number;
  model: string;
  phones: DetectionTestItem[];
  chits: DetectionTestItem[];
  persons: DetectionTestItem[];
}

export interface PosePersonItem {
  person_id: number;
  yaw_deg: number | null;
  pitch_deg: number | null;
  head_down: boolean;
  looking_away: boolean;
}

export interface PoseTestResponse {
  image_b64: string;
  persons: PosePersonItem[];
  total_persons: number;
  model: string;
}

// ---------------------------------------------------------------------
// Legacy / General Session Schemas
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
  video_path: string;
  fps: number;
  duration_s: number;
  reference_frame: string;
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
  heatmap: string;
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

export interface SessionNarrative {
  session_id: string;
  label: string;
  profile?: string;
  rooms: Record<string, {
    overview: string;
    events: { event_id: string; narrative: string }[];
    generated_by: "gemma3" | "template-fallback";
  }>;
}

export interface UploadAssignment {
  fileName: string;
  room: string;
  camera: string;
}

// ---------------------------------------------------------------------
// ML Pipeline API Methods
// ---------------------------------------------------------------------

export async function fetchVideos(): Promise<VideoItem[]> {
  try {
    const res = await fetch(`${API_BASE}/api/videos`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.videos || [];
  } catch (err) {
    console.warn("fetchVideos fallback to mock/defaults", err);
    return [
      { name: "01.Candidate was found using a mobile phone in the examination hall..mkv", path: "01.Candidate was found using a mobile phone in the examination hall..mkv", size_mb: 30.5 },
      { name: "02.Candidate was found using a mobile phone in the examination hall..mkv", path: "02.Candidate was found using a mobile phone in the examination hall..mkv", size_mb: 49.2 },
      { name: "03.CCTV Mobile Usage.mkv", path: "03.CCTV Mobile Usage.mkv", size_mb: 62.9 },
      { name: "04.CCTV Candidate Talking.mkv", path: "04.CCTV Candidate Talking.mkv", size_mb: 4.1 },
    ];
  }
}

export async function fetchMLModels(): Promise<MLModelsResponse> {
  try {
    const res = await fetch(`${API_BASE}/api/models`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return {
      detectors: [
        { id: "yolov8s", label: "YOLOv8s ✓ (mature, COCO phone recall)" },
        { id: "yoloe26", label: "YOLOE-26s (open-vocab, recommended)" },
        { id: "yolov8n", label: "YOLOv8n (faster, nano)" },
        { id: "yolo11", label: "YOLO11n (stable fallback)" },
      ],
      vlm_models: [
        { id: "qwen3-vl-8b-instruct", label: "Qwen3-VL-8B-Instruct (~6 GB)" },
        { id: "qwen3-vl-4b-instruct", label: "Qwen3-VL-4B-Instruct (~3 GB)" },
        { id: "qwen2.5-vl-7b-instruct", label: "Qwen2.5-VL-7B-Instruct (~5 GB)" },
        { id: "moondream", label: "Moondream 2/3 (<2 GB, fast)" },
        { id: "none", label: "Skip L3 VLM (L1+L2 only)" },
      ],
    };
  }
}

export async function checkVLMStatus(url = "http://localhost:1235/v1"): Promise<VlmStatus> {
  try {
    const res = await fetch(`${API_BASE}/api/vlm_status?url=${encodeURIComponent(url)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return { available: false, active_model: null };
  }
}

export async function startPipelineRun(payload: PipelineRunPayload): Promise<{ job_id: string; status: string }> {
  const res = await fetch(`${API_BASE}/api/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Run failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function uploadVideo(file: File): Promise<{ filename: string; video_path: string; size_mb: number; status: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/upload`, { method: "POST", body: form });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Upload failed HTTP ${res.status}`);
  }
  return res.json();
}

export interface PipelineProgressEvent {
  pct: number;
  msg: string;
  data: PipelineRunResult | null;
}

export function streamPipelineProgress(
  jobId: string,
  onProgress: (event: PipelineProgressEvent) => void,
  onError: () => void,
): EventSource {
  const stream = new EventSource(`${API_BASE}/api/stream/${encodeURIComponent(jobId)}`);
  stream.onmessage = (message) => {
    if (message.data === "[DONE]") {
      stream.close();
      return;
    }
    try {
      onProgress(JSON.parse(message.data) as PipelineProgressEvent);
    } catch {
      // Ignore malformed keep-alive messages without breaking the stream.
    }
  };
  stream.onerror = () => onError();
  return stream;
}

export async function fetchPipelineResults(jobId: string): Promise<PipelineRunResult> {
  const res = await fetch(`${API_BASE}/api/results/${jobId}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Results failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function fetchAnnotatedFrame(
  jobId: string,
  eventIdx: number,
  frameIdx: number
): Promise<{ frame_b64: string; frame_idx: number; event_idx: number; actual_fps: number; timestamp_s: number }> {
  const res = await fetch(`${API_BASE}/api/frame/${jobId}/${eventIdx}/${frameIdx}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Frame failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function fetchHeatmap(videoName: string): Promise<{ heatmap_b64: string; width: number; height: number }> {
  const res = await fetch(`${API_BASE}/api/heatmap/${encodeURIComponent(videoName)}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Heatmap failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function fetchPastRuns(): Promise<SavedRunItem[]> {
  try {
    const res = await fetch(`${API_BASE}/api/saved-runs`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.results || [];
  } catch (err) {
    console.warn("fetchPastRuns error:", err);
    return [];
  }
}

export async function loadPastRun(jobId: string): Promise<{ loaded: boolean; job_id: string }> {
  const res = await fetch(`${API_BASE}/api/results/load/${jobId}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Load failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function runSystemDiagnostics(): Promise<DiagResponse> {
  const res = await fetch(`${API_BASE}/api/system_test`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Diagnostics failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function testDetection(formData: FormData): Promise<DetectionTestResponse> {
  const res = await fetch(`${API_BASE}/api/test-detection`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Detection test failed HTTP ${res.status}`);
  }
  return await res.json();
}

export async function testPose(formData: FormData): Promise<PoseTestResponse> {
  const res = await fetch(`${API_BASE}/api/test-pose`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Pose test failed HTTP ${res.status}`);
  }
  return await res.json();
}

// ---------------------------------------------------------------------
// Legacy Session API Methods (Preserved for backwards compatibility)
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

export async function getSession(jobId: string): Promise<Session> {
  const res = await fetch(`${API_BASE}/api/results/${jobId}`, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || body.error || `results ${res.status}`);
  }
  const result = await res.json();
  if (Array.isArray(result.rooms)) return result as Session;
  return pipelineResultToSession(result as PipelineRunResult);
}

function pipelineResultToSession(result: PipelineRunResult): Session {
  const events = (result.scored_events || []).map((event, index): SessionEvent => ({
    event_id: `${result.job_id}-${event.event_index ?? index}`,
    room_id: result.job_id,
    seat_id: `Candidate ${index + 1}`,
    start_s: event.start_ts,
    end_s: event.end_ts,
    severity: event.risk_level === "HIGH" ? "red" : "yellow",
    peak_z: event.activity_score,
    objects: (event.detections || []).map((d) => ({
      label: d.class_name,
      conf: d.confidence,
      bbox: d.bbox,
      quality_flag: "ok",
    })),
    partner_seats: [],
    visible_in: [event.camera_id],
    best_camera: event.camera_id,
    clip_path: "",
    keyframes: (event.keyframes || []).map(
      (frame) => `${API_BASE}/api/frame/${encodeURIComponent(result.job_id)}/${event.event_index ?? index}/${frame}`,
    ),
    summary: event.vlm_explanation || event.vlm_scene_summary || event.vlm_verdict || "Flagged activity requires review.",
    reviewed: false,
  }));
  const duration = result.summary?.video_duration_s ?? Math.max(0, ...events.map((event) => event.end_s));
  const red = events.filter((event) => event.severity === "red").length;
  const room: Room = {
    room_id: result.job_id,
    label: result.video_path?.split(/[\\/]/).pop() || result.video?.split(/[\\/]/).pop() || "Analysis recording",
    cameras: [],
    seats: [],
    events,
    interactions: [],
    seat_scores: [],
    timeline: { bin_s: 1, scores: [] },
    heatmap: "",
    stats: {
      duration_s: duration,
      events_total: events.length,
      events_red: red,
      events_yellow: events.length - red,
      seats_flagged: events.length,
      seats_total: events.length,
      processed_s: result.elapsed_s ?? 0,
    },
  };
  return {
    session_id: result.job_id,
    label: room.label,
    date: new Date().toISOString().slice(0, 10),
    status: result.status,
    rooms: [room],
    stats: {
      rooms_total: 1,
      events_total: events.length,
      events_red: red,
      events_yellow: events.length - red,
      duration_s: duration,
      footage_s: duration,
    },
  };
}

export async function getJobStatus(jobId: string): Promise<JobStatus> {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`job status ${res.status}`);
  const s = await res.json();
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
    rooms: (s.rooms || []).map((r: any) => ({ room: r.room_id, progress: r.progress })),
    error: s.error ?? null,
  };
}

export async function startJob(
  file: File,
  options: Omit<PipelineRunPayload, "video_path"> = {},
): Promise<{ jobId: string }> {
  const uploaded = await uploadVideo(file);
  const job = await startPipelineRun({ video_path: uploaded.video_path, ...options });
  return { jobId: job.job_id };
}

export async function getNarrative(jobId: string): Promise<SessionNarrative> {
  const res = await fetch(`${API_BASE}/api/narrative/${jobId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`narrative ${res.status}`);
  return res.json();
}

export function clipUrl(eventId: string): string {
  return `${API_BASE}/api/clips/${eventId}`;
}

export function frameUrl(path: string): string {
  return path.startsWith("http://") || path.startsWith("https://") ? path : `${API_BASE}/api/frames/${path}`;
}

export function streamVideoUrl(filename: string): string {
  return `${API_BASE}/api/stream-video/${encodeURIComponent(filename)}`;
}

export interface SearchResult {
  event_id: string;
  job_id: string;
  room_id: string;
  seat_id: string;
  severity: string;
  summary: string;
}

export async function searchEvents(params: {
  jobId?: string;
  q?: string;
  seat?: string;
  severity?: string;
}): Promise<SearchResult[]> {
  const qp = new URLSearchParams();
  if (params.jobId) qp.set("job_id", params.jobId);
  if (params.q) qp.set("q", params.q);
  if (params.seat) qp.set("seat", params.seat);
  if (params.severity) qp.set("severity", params.severity);
  const res = await fetch(`${API_BASE}/api/search?${qp.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`search ${res.status}`);
  return res.json();
}

export async function getReportModelStatus(): Promise<{ available: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/report_status`, { cache: "no-store" });
    if (!res.ok) return { available: false };
    return await res.json();
  } catch {
    return { available: false };
  }
}

export async function exportReport(
  jobId: string,
  options?: boolean | { narrative?: boolean }
): Promise<Blob> {
  const isNarrated = typeof options === "boolean" ? options : !!options?.narrative;
  const url = `${API_BASE}/api/report/${jobId}${isNarrated ? "?narrated=1" : ""}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`export ${res.status}`);
  return res.blob();
}
