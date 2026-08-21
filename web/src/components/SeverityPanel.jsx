import { useMemo, useState } from 'react';
import { fmtDuration, fmtTimecode, fmtZ } from '../lib/format';

const REEL_PADDING_S = 4; // each clip gets 4s padding when summed into watch time
const YELLOW_CAP = 15;

// Sits right of the lanes. Lanes answer "when and who"; this answers
// "what do I watch first".
export default function SeverityPanel({ room, selectedEventId, onSelectEvent, onSeek, onPlayReel }) {
  return (
    <div className="w-80 shrink-0 border-l border-line flex flex-col overflow-y-auto">
      <Section
        title="Red"
        color="alert"
        events={room.events.filter((e) => e.severity === 'red')}
        selectedEventId={selectedEventId}
        onSelectEvent={onSelectEvent}
        onSeek={onSeek}
        onPlayReel={onPlayReel}
        cap={null}
      />
      <Section
        title="Yellow"
        color="warn"
        events={room.events.filter((e) => e.severity === 'yellow')}
        selectedEventId={selectedEventId}
        onSelectEvent={onSelectEvent}
        onSeek={onSeek}
        onPlayReel={onPlayReel}
        cap={YELLOW_CAP}
      />
    </div>
  );
}

function Section({ title, color, events, selectedEventId, onSelectEvent, onSeek, onPlayReel, cap }) {
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);

  const sorted = useMemo(() => [...events].sort((a, b) => b.peak_z - a.peak_z), [events]);
  const visible = cap && !showAll ? sorted.slice(0, cap) : sorted;
  const totalWatchS = events.reduce((sum, e) => sum + (e.end_s - e.start_s) + REEL_PADDING_S, 0);

  const colorClass = color === 'alert' ? 'text-alert' : 'text-warn';

  return (
    <div className="border-b border-line">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-left transition hover:bg-panel"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className={`text-sm font-medium ${colorClass}`}>{title}</span>
        <span className="text-xs font-mono text-dim">
          {events.length} events{events.length ? ` · ${fmtDuration(totalWatchS)}` : ''}
        </span>
      </button>
      {open && (
        <div className="pb-2">
          {events.length === 0 ? (
            <p className="px-3 pb-3 text-xs text-dim">
              No {title.toLowerCase()} activity in this room.
            </p>
          ) : (
            <>
              <div className="px-3 pb-2">
                <button
                  className="w-full text-xs font-medium border border-line rounded px-2 py-1.5 text-text hover:border-accent transition"
                  onClick={() => onPlayReel(sorted.map((e) => e.event_id))}
                >
                  Play reel
                </button>
              </div>
              <ul>
                {visible.map((e) => (
                  <li key={e.event_id}>
                    <button
                      className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs font-mono transition hover:bg-panel ${
                        e.event_id === selectedEventId ? 'bg-panel outline outline-1 outline-accent' : ''
                      }`}
                      onClick={() => {
                        onSelectEvent(e.event_id);
                        onSeek(e.start_s);
                      }}
                    >
                      <span className="w-8 shrink-0 text-text">{e.seat_id}</span>
                      <span className="text-dim shrink-0">
                        {fmtTimecode(e.start_s)}-{fmtTimecode(e.end_s)}
                      </span>
                      <span className="text-dim shrink-0">{fmtDuration(e.end_s - e.start_s)}</span>
                      <span className={`shrink-0 ${colorClass}`}>z{fmtZ(e.peak_z)}</span>
                      <span className="ml-auto text-dim truncate">{e.objects[0]?.label ?? ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {cap && sorted.length > cap && (
                <button
                  className="w-full text-center text-xs text-accent px-3 py-1.5 hover:underline"
                  onClick={() => setShowAll((s) => !s)}
                >
                  {showAll ? 'Show fewer' : `Show all ${sorted.length}`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
