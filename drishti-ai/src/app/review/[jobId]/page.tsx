"use client";

// Flagged Incidents: pulls events straight from GET /api/results/{id}
// (seat/lane, severity, timestamp, peak z, detected objects) and layers
// in the Gemma-narrated observational summary from GET
// /api/narrative/{id} where available, falling back to the deterministic
// F14 template summary the backend always provides on the event itself.
// Copy here stays observational throughout (see pipeline/narrate.py and
// SPEC.md): "flagged activity" / "elevated motion", never guilt language.
import { useEffect, useMemo, useState } from "react";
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
    return () => {
      alive = false;
    };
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
                <option key={r.room_id} value={r.room_id}>
                  {r.label}
                </option>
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
  const options: { key: SeverityFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "red", label: "Red" },
    { key: "yellow", label: "Yellow" },
  ];
  return (
    <div className="flex gap-1 rounded border border-line bg-panel p-1">
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => onChange(o.key)}
          className={`rounded px-3 py-1 text-xs font-medium transition ${
            value === o.key ? "bg-line text-text" : "text-dim hover:text-text"
          }`}
        >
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
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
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
  const severityClass = event.severity === "red" ? "text-alert" : "text-warn";
  const keyframe = event.keyframes[0];

  return (
    <div className="overflow-hidden rounded border border-line bg-panel">
      <div className="flex gap-3 p-3">
        {keyframe && (
          <img
            src={frameUrl(keyframe)}
            alt={`Keyframe for seat ${event.seat_id}`}
            className="h-20 w-28 shrink-0 rounded border border-line bg-lane object-cover"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
            <span className="font-medium text-text">Seat {event.seat_id}</span>
            <span className="text-dim">
              {fmtTimecode(event.start_s)}-{fmtTimecode(event.end_s)}
            </span>
            <span className={severityClass}>z{fmtZ(event.peak_z)}</span>
            <span className={`rounded px-1.5 py-0.5 uppercase ${severityClass} ${event.severity === "red" ? "bg-alert/15" : "bg-warn/15"}`}>
              {event.severity}
            </span>
          </div>

          {event.objects.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {event.objects.map((o, i) => (
                <span key={i} className="rounded bg-lane px-1.5 py-0.5 font-mono text-[10px] text-dim">
                  {o.label} {(o.conf * 100).toFixed(0)}%{o.quality_flag !== "ok" ? ` · ${o.quality_flag}` : ""}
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
            className="mt-2 text-xs text-accent hover:underline"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide clip" : "Play clip"}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-line bg-bg p-3">
          {!clipFailed ? (
            <video
              src={clipUrl(event.event_id)}
              controls
              className="w-full rounded"
              onError={() => setClipFailed(true)}
            />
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
