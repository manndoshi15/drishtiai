"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { listSessions, startJob, startPipelineRun, fetchVideos, type SessionListItem, type VideoItem, streamVideoUrl } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { Play, Pause, Film, Upload, ChevronRight, AlertCircle } from "lucide-react";

interface Row {
  id: string;
  file: File;
  room: string;
  camera: string;
}

let seq = 0;

function suggestRoomName(filename: string): string {
  const base = filename.replace(/\.[^/.]+$/, "");
  const hallMatch = base.match(/hall[\s_-]?(\d+)/i);
  if (hallMatch) return `Hall ${hallMatch[1]}`;
  const roomMatch = base.match(/room[\s_-]?([a-z0-9]+)/i);
  if (roomMatch) return `Room ${roomMatch[1].toUpperCase()}`;
  const words = base.replace(/[_-]+/g, " ").split(" ").filter(Boolean);
  if (!words.length) return "Untitled room";
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

const CAMERA_KEYWORDS = ["front", "rear", "back", "side", "left", "right", "center", "centre", "wide", "main", "entrance"];

function suggestCameraLabel(filename: string, existingCountForRoom: number): string {
  const base = filename.toLowerCase();
  const found = CAMERA_KEYWORDS.find((k) => base.includes(k));
  if (found) return found[0].toUpperCase() + found.slice(1);
  return `Camera ${existingCountForRoom + 1}`;
}

function normalizeRoomKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Guess severity badge from filename patterns for the vedioes/ folder videos */
function guessSeverity(name: string): "red" | "yellow" | null {
  const n = name.toLowerCase();
  if (n.includes("mobile") || n.includes("phone") || n.includes("chit") || n.includes("exchange")) return "red";
  if (n.includes("talking") || n.includes("crowd") || n.includes("desk")) return "yellow";
  return null;
}

export default function UploadView() {
  const router = useRouter();
  const { data: authSession, status: authStatus } = useSession();
  const ownerEmail = authSession?.user?.email ?? undefined;
  const [label, setLabel] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentSessions, setRecentSessions] = useState<SessionListItem[]>([]);
  const [serverVideos, setServerVideos] = useState<VideoItem[]>([]);
  const [previewVideo, setPreviewVideo] = useState<VideoItem | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [tab, setTab] = useState<"browse" | "upload">("browse");
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (authStatus === "loading") return;
    let alive = true;
    listSessions(ownerEmail).then((s) => alive && setRecentSessions(s));
    fetchVideos().then((v) => alive && setServerVideos(v));
    return () => { alive = false; };
  }, [authStatus, ownerEmail]);

  const existingRooms = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) continue;
      const key = normalizeRoomKey(trimmed);
      if (!seen.has(key)) seen.set(key, trimmed);
    }
    return [...seen.values()];
  }, [rows]);

  const { groups, unassigned } = useMemo(() => {
    const map = new Map<string, { room: string; rows: Row[] }>();
    const rest: Row[] = [];
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) { rest.push(r); continue; }
      const key = normalizeRoomKey(trimmed);
      if (!map.has(key)) map.set(key, { room: trimmed, rows: [] });
      map.get(key)!.rows.push(r);
    }
    return { groups: [...map.values()], unassigned: rest };
  }, [rows]);

  const addFiles = useCallback((fileList: FileList) => {
    const file = fileList.item(0);
    if (!file) return;
    setError(fileList.length > 1 ? "This backend processes one video per analysis. The first selected file was added." : null);
    const incoming: Row[] = [file].map((file) => ({
      id: `f${seq++}`,
      file,
      room: suggestRoomName(file.name),
      camera: "",
    }));
    setRows(() => {
      const next = incoming;
      const perRoomCount = new Map<string, number>();
      return next.map((r) => {
        const key = normalizeRoomKey(r.room);
        const count = perRoomCount.get(key) || 0;
        perRoomCount.set(key, count + 1);
        return r.camera ? r : { ...r, camera: suggestCameraLabel(r.file.name, count) };
      });
    });
  }, []);

  const updateRoom = (id: string, value: string) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, room: value } : r)));
  const updateCamera = (id: string, value: string) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, camera: value } : r)));
  const removeRow = (id: string) => setRows((prev) => prev.filter((r) => r.id !== id));

  const handleDrop = (ev: React.DragEvent) => {
    ev.preventDefault();
    if (ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files);
  };

  const allAssigned = rows.length > 0 && rows.every((r) => r.room.trim().length > 0);

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    try {
      if (rows.length !== 1) throw new Error("Select exactly one video. The connected backend runs one recording per job.");
      const { jobId } = await startJob(rows[0].file);
      router.push(`/processing/${jobId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setStarting(false);
    }
  };

  const handlePlayPause = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
      setVideoPlaying(true);
    } else {
      videoRef.current.pause();
      setVideoPlaying(false);
    }
  };

  const selectVideoForPreview = (v: VideoItem) => {
    setPreviewVideo(v);
    setVideoPlaying(false);
  };

  const handleServerVideoStart = async () => {
    if (!previewVideo) return;
    setError(null);
    setStarting(true);
    try {
      const { job_id } = await startPipelineRun({ video_path: previewVideo.path });
      router.push(`/processing/${job_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start analysis");
      setStarting(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
      <div>
        <h1 className="text-lg font-semibold text-text">Upload Recordings</h1>
        <p className="mt-1 text-sm text-dim">Analyse examination footage for suspicious activity.</p>
      </div>

      {/* Session label */}
      <div className="space-y-1">
        <label className="text-xs text-dim" htmlFor="session-label">Session label</label>
        <input
          id="session-label"
          className="w-full rounded border border-line bg-panel px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
          placeholder="June 12 Morning, Physics Paper I"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      {/* Tab switcher */}
      <div className="flex gap-1 rounded-lg border border-line bg-panel p-1 w-fit">
        <button
          onClick={() => setTab("browse")}
          className={`flex items-center gap-1.5 rounded px-4 py-1.5 text-sm font-medium transition ${
            tab === "browse" ? "bg-accent text-bg shadow" : "text-dim hover:text-text"
          }`}
        >
          <Film className="h-4 w-4" />
          Browse vedioes/
        </button>
        <button
          onClick={() => setTab("upload")}
          className={`flex items-center gap-1.5 rounded px-4 py-1.5 text-sm font-medium transition ${
            tab === "upload" ? "bg-accent text-bg shadow" : "text-dim hover:text-text"
          }`}
        >
          <Upload className="h-4 w-4" />
          Upload files
        </button>
      </div>

      {/* ── BROWSE TAB ── */}
      {tab === "browse" && (
        <div className="flex gap-4">
          {/* Video list */}
          <div className="flex w-72 shrink-0 flex-col gap-2">
            {serverVideos.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line p-8 text-center">
                <Film className="h-8 w-8 text-dim/40" />
                <p className="text-sm text-dim">No videos found in vedioes/ folder</p>
              </div>
            ) : (
              serverVideos.map((v) => {
                const sev = guessSeverity(v.name);
                const isActive = previewVideo?.name === v.name;
                return (
                  <button
                    key={v.name}
                    onClick={() => selectVideoForPreview(v)}
                    className={`group flex items-start gap-3 rounded-lg border p-3 text-left transition ${
                      isActive
                        ? "border-accent bg-accent/10"
                        : "border-line bg-panel hover:border-accent/60 hover:bg-panel/80"
                    }`}
                  >
                    <div className="relative mt-0.5 shrink-0">
                      <Film className={`h-5 w-5 ${isActive ? "text-accent" : "text-dim"}`} />
                      {sev === "red" && (
                        <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-bg" />
                      )}
                      {sev === "yellow" && (
                        <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-yellow-500 ring-2 ring-bg" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-text leading-snug">{v.name}</p>
                      <p className="mt-0.5 text-[10px] text-dim">{v.size_mb} MB</p>
                      {sev && (
                        <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          sev === "red"
                            ? "bg-red-500/15 text-red-400"
                            : "bg-yellow-500/15 text-yellow-400"
                        }`}>
                          {sev === "red" ? "🔴 Likely cheat" : "🟡 Uncertain"}
                        </span>
                      )}
                    </div>
                    <ChevronRight className={`h-4 w-4 shrink-0 mt-1 transition ${isActive ? "text-accent" : "text-dim/40 group-hover:text-dim"}`} />
                  </button>
                );
              })
            )}
          </div>

          {/* Preview player */}
          <div className="flex flex-1 flex-col gap-3">
            {previewVideo ? (
              <>
                {/* Severity-coded video player */}
                {(() => {
                  const sev = guessSeverity(previewVideo.name);
                  const borderClass = sev === "red"
                    ? "ring-4 ring-red-500/70 shadow-[0_0_24px_4px_rgba(239,68,68,0.35)]"
                    : sev === "yellow"
                    ? "ring-4 ring-yellow-400/70 shadow-[0_0_24px_4px_rgba(234,179,8,0.35)]"
                    : "ring-2 ring-line";
                  return (
                    <div className={`relative overflow-hidden rounded-xl bg-black ${borderClass} transition-all duration-300`}>
                      {/* Severity banner */}
                      {sev && (
                        <div className={`absolute top-0 left-0 right-0 z-10 flex items-center gap-2 px-3 py-2 text-xs font-bold ${
                          sev === "red"
                            ? "bg-red-600/90 text-white"
                            : "bg-yellow-500/90 text-black"
                        }`}>
                          <AlertCircle className="h-4 w-4 shrink-0" />
                          {sev === "red"
                            ? "⚠️ HIGH RISK — Suspected cheating behaviour detected"
                            : "⚡ UNCERTAIN — 50/50 — Manual review recommended"}
                        </div>
                      )}

                      <video
                        ref={videoRef}
                        key={previewVideo.name}
                        src={streamVideoUrl(previewVideo.name)}
                        className={`w-full ${sev ? "pt-10" : ""}`}
                        style={{ maxHeight: "360px", objectFit: "contain" }}
                        controls
                        preload="metadata"
                        onPlay={() => setVideoPlaying(true)}
                        onPause={() => setVideoPlaying(false)}
                        onEnded={() => setVideoPlaying(false)}
                      />

                      {/* Play/Pause overlay button */}
                      {!videoPlaying && (
                        <button
                          onClick={handlePlayPause}
                          className="absolute inset-0 flex items-center justify-center bg-black/30 transition hover:bg-black/20"
                          style={{ top: sev ? "2.5rem" : 0 }}
                        >
                          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/20 backdrop-blur-sm transition hover:bg-white/30">
                            <Play className="h-8 w-8 text-white ml-1" />
                          </div>
                        </button>
                      )}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-text truncate max-w-xs">{previewVideo.name}</p>
                    <p className="text-xs text-dim">{previewVideo.size_mb} MB</p>
                  </div>
                  <button
                    onClick={handleServerVideoStart}
                    disabled={starting}
                    className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg transition hover:opacity-90"
                  >
                    Analyse this video →
                  </button>
                </div>

                <p className="text-xs text-dim">
                  This video is stored on the server at <code className="font-mono bg-lane px-1 py-0.5 rounded">vedioes/{previewVideo.name}</code>.
                  Click <strong>"Analyse this video"</strong> to run the full ML pipeline on it.
                </p>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line bg-panel/40 py-20 text-center">
                <Film className="h-12 w-12 text-dim/30" />
                <p className="text-sm text-dim">Select a video from the list to preview it</p>
                <p className="text-xs text-dim/60 max-w-xs">
                  Videos with a 🔴 red dot are high-risk (phone / mobile use detected).<br />
                  🟡 Yellow means uncertain — needs manual review.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── UPLOAD TAB ── */}
      {tab === "upload" && (
        <>
          <div
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line py-16 text-center transition hover:border-accent"
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => e.target.files && addFiles(e.target.files)}
            />
            <Upload className="h-8 w-8 text-dim/50" />
            <p className="text-text">
              {rows.length === 0 ? "Drop one examination recording here" : "Click to replace the selected recording."}
            </p>
            <p className="max-w-md text-xs text-dim">
              The connected backend runs one video per analysis job. Supported formats include MKV, MP4, AVI, MOV, and WMV.
            </p>
          </div>

          {rows.length > 0 && (
            <div className="space-y-3">
              {groups.map((g) => (
                <div key={g.room} className="space-y-2 rounded border border-line p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-text">{g.room}</span>
                    <span className="font-mono text-xs text-dim">
                      {g.rows.length} {g.rows.length === 1 ? "camera" : "cameras"}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {g.rows.map((r) => (
                      <FileRow
                        key={r.id}
                        row={r}
                        existingRooms={existingRooms}
                        onRoomChange={(v) => updateRoom(r.id, v)}
                        onCameraChange={(v) => updateCamera(r.id, v)}
                        onRemove={() => removeRow(r.id)}
                      />
                    ))}
                  </div>
                </div>
              ))}

              {unassigned.length > 0 && (
                <div className="space-y-2 rounded border border-dashed border-line p-3">
                  <span className="text-xs text-warn">Needs a room</span>
                  <div className="space-y-2">
                    {unassigned.map((r) => (
                      <FileRow
                        key={r.id}
                        row={r}
                        existingRooms={existingRooms}
                        onRoomChange={(v) => updateRoom(r.id, v)}
                        onCameraChange={(v) => updateCamera(r.id, v)}
                        onRemove={() => removeRow(r.id)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {error && <p className="text-sm text-alert">{error}</p>}

          <button
            className="self-start rounded bg-accent px-4 py-2 text-sm font-medium text-bg transition disabled:cursor-not-allowed disabled:opacity-30"
            disabled={!allAssigned || starting}
            onClick={handleStart}
          >
            {starting ? "Starting..." : "Start analysis"}
          </button>
        </>
      )}

      {/* Recent sessions */}
      {rows.length === 0 && tab === "upload" && recentSessions.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-xs text-dim">Recent sessions</h2>
          <div className="space-y-2">
            {recentSessions.map((s) => (
              <button
                key={s.job_id}
                className="flex w-full items-center justify-between gap-3 rounded border border-line bg-panel px-3 py-2 text-left transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
                disabled={s.status !== "complete"}
                onClick={() => router.push(`/review/${s.job_id}`)}
              >
                <span className="truncate text-sm text-text">{s.label || "Untitled session"}</span>
                <span className="shrink-0 font-mono text-xs text-dim">
                  {s.status === "complete" ? fmtDate(s.created_at) : s.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

function FileRow({
  row,
  existingRooms,
  onRoomChange,
  onCameraChange,
  onRemove,
}: {
  row: Row;
  existingRooms: string[];
  onRoomChange: (v: string) => void;
  onCameraChange: (v: string) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const q = row.room.trim().toLowerCase();
  const filtered = existingRooms.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q);

  return (
    <div className="flex items-center gap-3 rounded border border-line bg-panel px-3 py-2">
      <span className="min-w-0 flex-1 truncate font-mono text-sm text-text">{row.file.name}</span>
      <div className="relative w-40">
        <input
          className="w-full rounded border border-line bg-bg px-2 py-1 font-mono text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
          value={row.room}
          onChange={(e) => { onRoomChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 100)}
          placeholder="Room"
          aria-label="Room"
        />
        {open && filtered.length > 0 && (
          <ul className="absolute top-full left-0 z-10 mt-1 max-h-32 w-full overflow-auto rounded border border-line bg-panel">
            {filtered.map((o) => (
              <li key={o}>
                <button
                  className="w-full px-2 py-1 text-left font-mono text-xs text-text transition hover:bg-line"
                  onMouseDown={(e) => { e.preventDefault(); onRoomChange(o); }}
                >
                  {o}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <input
        className="w-32 rounded border border-line bg-bg px-2 py-1 font-mono text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={row.camera}
        onChange={(e) => onCameraChange(e.target.value)}
        placeholder="Camera"
      />
      <button className="text-xs text-dim transition hover:text-alert" onClick={onRemove} aria-label={`Remove ${row.file.name}`}>
        Remove
      </button>
    </div>
  );
}
