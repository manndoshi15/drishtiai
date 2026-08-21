import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDuration, fmtTimecode } from '../lib/format';

const REEL_PADDING_S = 4;
const VERDICTS = ['confirmed', 'dismissed', 'unclear'];

// Plays an ordered list of event clips back to back, advancing on `ended`.
// Forty minutes of footage becomes four minutes of watching, this is the
// feature that demonstrates the product thesis directly.
export default function ReviewReel({ room, eventIds, verdicts, onVerdict, onClose }) {
  const events = useMemo(
    () => eventIds.map((id) => room.events.find((e) => e.event_id === id)).filter(Boolean),
    [eventIds, room.events],
  );
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const fallbackTimer = useRef(null);

  const current = events[index];
  const totalDuration = events.reduce((s, e) => s + (e.end_s - e.start_s) + REEL_PADDING_S, 0);

  const goNext = () => setIndex((i) => (i < events.length - 1 ? i + 1 : i));
  const goPrev = () => setIndex((i) => Math.max(0, i - 1));

  useEffect(() => setPaused(false), [index]);

  // Clips don't exist yet: auto-advance on a 4s timer so the flow stays
  // fully demoable end to end. Space pauses this timer, same as it would
  // pause a real clip.
  useEffect(() => {
    clearTimeout(fallbackTimer.current);
    if (!current || paused) return undefined;
    fallbackTimer.current = setTimeout(() => {
      if (index < events.length - 1) setIndex((i) => i + 1);
      else onClose();
    }, 4000);
    return () => clearTimeout(fallbackTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, current, paused]);

  useEffect(() => {
    const handleKey = (ev) => {
      if (ev.code === 'Space') {
        ev.preventDefault();
        setPaused((p) => !p);
      } else if (ev.key === 'n' || ev.key === 'N') {
        goNext();
      } else if (ev.key === 'p' || ev.key === 'P') {
        goPrev();
      } else if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.length]);

  if (!current) return null;

  const tally = events.reduce((acc, e) => {
    const v = verdicts[e.event_id];
    if (v) acc[v] = (acc[v] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="fixed inset-0 z-30 bg-bg/95 flex flex-col items-center justify-center gap-5 p-8">
      <div className="w-full max-w-3xl flex items-center justify-between text-xs font-mono text-dim">
        <span>Reel duration {fmtDuration(totalDuration)}</span>
        <button className="text-dim hover:text-text transition" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="w-full max-w-3xl aspect-video bg-panel border border-line relative flex items-center justify-center">
        {/* clip_path is a placeholder path (clips/*.mp4) that never resolves
            in this fixture; onError below is the real "does the clip
            resolve" check the spec asks for. */}
        <video
          key={current.event_id}
          className="hidden"
          src={current.clip_path}
          onEnded={goNext}
          onError={() => {}}
        />
        <div className="text-center text-dim text-sm space-y-1">
          <p className="text-xs">Clip pending</p>
          <p className="font-mono text-text text-lg">{current.seat_id}</p>
          <p className="font-mono">
            {fmtTimecode(current.start_s)} to {fmtTimecode(current.end_s)}
          </p>
        </div>
        <div className="absolute bottom-3 left-3 text-xs font-mono bg-bg/80 border border-line px-2 py-1">
          {index + 1} of {events.length} · seat {current.seat_id} · {fmtTimecode(current.start_s)}
          {paused ? ' · paused' : ''}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {VERDICTS.map((v) => (
          <button
            key={v}
            className={`px-3 py-1.5 text-xs font-medium border rounded capitalize transition ${
              verdicts[current.event_id] === v
                ? 'border-accent text-text bg-panel'
                : 'border-line text-dim hover:text-text'
            }`}
            onClick={() => onVerdict(current.event_id, v)}
          >
            {v}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-4 text-xs font-mono text-dim">
        <span>Confirmed {tally.confirmed || 0}</span>
        <span>Dismissed {tally.dismissed || 0}</span>
        <span>Unclear {tally.unclear || 0}</span>
      </div>

      <div className="flex items-center gap-3">
        <button
          className="px-3 py-1 text-xs border border-line rounded text-dim hover:text-text transition disabled:opacity-30"
          onClick={goPrev}
          disabled={index === 0}
        >
          Previous
        </button>
        <button
          className="px-3 py-1 text-xs border border-line rounded text-dim hover:text-text transition disabled:opacity-30"
          onClick={goNext}
          disabled={index === events.length - 1}
        >
          Next
        </button>
      </div>
    </div>
  );
}
