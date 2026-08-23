"use client";

// Flagged Incidents: pulls events straight from GET /api/results/{id}
// (seat/lane, severity, timestamp, peak z, detected objects) and layers
// in the Gemma-narrated observational summary from GET
// /api/narrative/{id} where available, falling back to the deterministic
// F14 template summary the backend always provides on the event itself.
// Copy here stays observational throughout (see pipeline/narrate.py and
// SPEC.md): "flagged activity" / "elevated motion", never guilt language.
import { useEffect, useMemo, useState, useRef } from "react";
import { useParams } from "next/navigation";
import ReviewHeader from "@/components/ReviewHeader";
import { useSession } from "@/lib/useSession";
import {
  clipUrl,
  frameUrl,
  getNarrative,
  type Room,
  type SessionEvent,
  type SessionNarrative,
} from "@/lib/api";
import { fmtTimecode, fmtZ } from "@/lib/format";
import { AlertTriangle, HelpCircle, Play, Volume2, VolumeX } from "lucide-react";

type SeverityFilter = "all" | "red" | "yellow";

export default function FlaggedIncidentsPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const { session, error } = useSession(jobId);
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [roomId, setRoomId] = useState<string>("all");
  const [narrative, setNarrative] = useState<SessionNarrative | null>(null);
  const [narrativeState, setNarrativeState] = useState<"idle" | "loading" | "unavailable">("idle");

  useEffect(() => {
    if (!session) return;
    let alive = true;
    setNarrativeState("loading");
    getNarrative(jobId)
      .then((n) => alive && (setNarrative(n), setNarrativeState("idle")))
      .catch(() => alive && setNarrativeState("unavailable"));
    return () => { alive = false; };
  }, [jobId, session]);

  if (error) {
    return (
      <main className="flex flex-1 items-center justify-center px-6 py-10 text-center text-sm text-alert">
        {error}
      </main>
    );
  }
  if (!session) {
    return <main className="flex flex-1 items-center justify-center text-sm text-dim">Loading session...</main>;
  }

  const rooms = roomId === "all" ? session.rooms : session.rooms.filter((r) => r.room_id === roomId);

  return (
    <div className="flex flex-1 flex-col">
      <ReviewHeader jobId={jobId} session={session} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <FilterGroup value={severity} onChange={setSeverity} />
          {session.rooms.length > 1 && (
            <select
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              className="rounded border border-line bg-panel px-2 py-1.5 text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="all">All rooms</option>
              {session.rooms.map((r) => (
                <option key={r.room_id} value={r.room_id}>{r.label}</option>
              ))}
            </select>
          )}
          {narrativeState === "loading" && (
            <span className="font-mono text-xs text-dim">Generating observational summaries...</span>
          )}
          {narrativeState === "unavailable" && (
            <span className="font-mono text-xs text-dim">Narration unavailable, showing template summaries.</span>
          )}
        </div>

        <div className="mt-6 space-y-10">
          {rooms.map((room) => (
            <RoomSection key={room.room_id} room={room} severity={severity} narrative={narrative} />
          ))}
        </div>
      </main>
    </div>
  );
}

function FilterGroup({ value, onChange }: { value: SeverityFilter; onChange: (v: SeverityFilter) => void }) {
  const options: { key: SeverityFilter; label: string; icon?: React.ReactNode }[] = [
    { key: "all", label: "All" },
    {
      key: "red",
      label: "Red — High Risk",
      icon: <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />,
    },
    {
      key: "yellow",
      label: "Yellow — Uncertain",
      icon: <span className="inline-block h-2.5 w-2.5 rounded-full bg-yellow-400" />,
    },
  ];
  return (
    <div className="flex gap-1 rounded-lg border border-line bg-panel p-1">
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => onChange(o.key)}
          className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition ${
            value === o.key ? "bg-line text-text shadow" : "text-dim hover:text-text"
          }`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function RoomSection({
  room,
  severity,
  narrative,
}: {
  room: Room;
  severity: SeverityFilter;
  narrative: SessionNarrative | null;
}) {
  const events = useMemo(() => {
    const filtered = severity === "all" ? room.events : room.events.filter((e) => e.severity === severity);
    return [...filtered].sort((a, b) => b.peak_z - a.peak_z);
  }, [room.events, severity]);

  const roomReport = narrative?.rooms[room.room_id];

  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-text">{room.label}</h2>
        <span className="font-mono text-xs text-dim">
          {room.stats.events_total} events · {room.stats.seats_flagged}/{room.stats.seats_total} seats flagged
        </span>
      </div>
      {roomReport?.overview && (
        <p className="mt-2 rounded border border-line bg-panel/60 p-3 text-xs leading-relaxed text-dim">
          {roomReport.overview}
        </p>
      )}

      {events.length === 0 ? (
        <p className="mt-4 text-sm text-dim">
          No {severity === "all" ? "" : `${severity} `}activity flagged in this room.
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {events.map((event) => (
            <EventCard
              key={event.event_id}
              event={event}
              narrativeText={roomReport?.events.find((e) => e.event_id === event.event_id)?.narrative}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function EventCard({ event, narrativeText }: { event: SessionEvent; narrativeText?: string }) {
  const [open, setOpen] = useState(false);
  const [clipFailed, setClipFailed] = useState(false);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const keyframe = event.keyframes[0];

  const isRed = event.severity === "red";
  const isYellow = event.severity === "yellow";

  // Severity styles
  const borderClass = isRed
    ? "border-red-500/60 shadow-[0_0_18px_2px_rgba(239,68,68,0.25)]"
    : isYellow
    ? "border-yellow-500/50 shadow-[0_0_14px_2px_rgba(234,179,8,0.18)]"
    : "border-line";

  const bannerClass = isRed
    ? "bg-red-600/90 text-white"
    : isYellow
    ? "bg-yellow-500/90 text-black"
    : "bg-panel text-dim";

  const badgeClass = isRed
    ? "bg-red-500/15 text-red-400 border-red-500/30"
    : isYellow
    ? "bg-yellow-400/15 text-yellow-400 border-yellow-400/30"
    : "";

  const severityLabel = isRed ? "HIGH RISK" : isYellow ? "UNCERTAIN" : event.severity.toUpperCase();
  const SeverityIcon = isRed ? AlertTriangle : isYellow ? HelpCircle : AlertTriangle;

  return (
    <div className={`overflow-hidden rounded-xl border bg-panel transition-all duration-200 ${borderClass}`}>
      {/* Severity banner */}
      <div className={`flex items-center gap-2 px-3 py-2 text-xs font-bold ${bannerClass}`}>
        <SeverityIcon className="h-4 w-4 shrink-0" />
        {isRed
          ? "⚠️ HIGH RISK — Suspected cheating activity"
          : isYellow
          ? "⚡ UNCERTAIN — 50/50 — Manual review needed"
          : `${severityLabel} severity event`}
        <span className="ml-auto font-mono text-[10px] opacity-70">
          {fmtTimecode(event.start_s)}–{fmtTimecode(event.end_s)}
        </span>
      </div>

      <div className="flex gap-3 p-3">
        {keyframe && (
          <img
            src={frameUrl(keyframe)}
            alt={`Keyframe for seat ${event.seat_id}`}
            className={`h-24 w-32 shrink-0 rounded-lg border object-cover ${
              isRed ? "border-red-500/40" : isYellow ? "border-yellow-500/40" : "border-line"
            } bg-lane`}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
            <span className="font-medium text-text">Seat {event.seat_id}</span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeClass}`}>
              {severityLabel}
            </span>
            <span className={`${isRed ? "text-red-400" : isYellow ? "text-yellow-400" : "text-dim"}`}>
              z{fmtZ(event.peak_z)}
            </span>
          </div>

          {event.objects.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {event.objects.map((o, i) => (
                <span
                  key={i}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                    o.label.toLowerCase().includes("phone")
                      ? "bg-red-500/20 text-red-300"
                      : o.label.toLowerCase().includes("paper") || o.label.toLowerCase().includes("chit")
                      ? "bg-yellow-500/20 text-yellow-300"
                      : "bg-lane text-dim"
                  }`}
                >
                  {o.label} {(o.conf * 100).toFixed(0)}%
                  {o.quality_flag !== "ok" ? ` · ${o.quality_flag}` : ""}
                </span>
              ))}
            </div>
          )}

          {event.partner_seats.length > 0 && (
            <p className="mt-1.5 font-mono text-[11px] text-dim">
              Co-occurring: {event.partner_seats.join(", ")}
            </p>
          )}

          <p className="mt-2 text-xs leading-relaxed text-dim">{narrativeText || event.summary}</p>

          <button
            className={`mt-2 flex items-center gap-1 text-xs font-medium transition ${
              isRed ? "text-red-400 hover:text-red-300" : isYellow ? "text-yellow-400 hover:text-yellow-300" : "text-accent hover:underline"
            }`}
            onClick={() => setOpen((o) => !o)}
          >
            <Play className="h-3 w-3" />
            {open ? "Hide clip" : "Play clip"}
          </button>
        </div>
      </div>

      {open && (
        <div className={`border-t ${isRed ? "border-red-500/20" : isYellow ? "border-yellow-500/20" : "border-line"} bg-bg p-3`}>
          {!clipFailed ? (
            <div className="relative">
              {/* Severity ring around video */}
              <div className={`overflow-hidden rounded-lg ${
                isRed
                  ? "ring-2 ring-red-500/60 shadow-[0_0_16px_2px_rgba(239,68,68,0.3)]"
                  : isYellow
                  ? "ring-2 ring-yellow-400/60 shadow-[0_0_16px_2px_rgba(234,179,8,0.25)]"
                  : ""
              }`}>
                <video
                  ref={videoRef}
                  src={clipUrl(event.event_id)}
                  controls
                  autoPlay
                  muted={muted}
                  loop
                  className="w-full rounded-lg"
                  style={{ maxHeight: "280px" }}
                  onError={() => setClipFailed(true)}
                />
              </div>

              {/* Mute toggle */}
              <button
                onClick={() => {
                  setMuted((m) => !m);
                  if (videoRef.current) videoRef.current.muted = !muted;
                }}
                className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white transition hover:bg-black/70"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              {/* Severity overlay label */}
              {(isRed || isYellow) && (
                <div className={`absolute top-2 left-2 flex items-center gap-1 rounded px-2 py-1 text-[10px] font-bold ${
                  isRed ? "bg-red-600/90 text-white" : "bg-yellow-500/90 text-black"
                }`}>
                  <SeverityIcon className="h-3 w-3" />
                  {isRed ? "HIGH RISK" : "UNCERTAIN"}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-dim">
              Clip not available for this event (no file at {clipUrl(event.event_id)}).
            </p>
          )}
        </div>
      )}
    </div>
  );
}
