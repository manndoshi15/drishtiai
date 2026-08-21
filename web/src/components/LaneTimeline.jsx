import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtTimecode, fmtZ } from '../lib/format';

const LABEL_W = 56;
const ROW_H = 20;
const ROW_GAP = 2;
const HEADER_H = 20;

const LANE_BG = '#262220';
const LABEL_COLOR = '#8B8179';
const LINE_COLOR = '#312C27';
const SELECT_OUTLINE = '#EDE8E1';
const PLAYHEAD_COLOR = '#6E8FA8';
const SEVERITY_COLOR = { red: '#B4534A', yellow: '#C9A227' };

// The signature view. One horizontal lane per seat, canvas-rendered (a
// 40-minute timeline across 30 lanes is thousands of rectangles, DOM
// would stutter while scrubbing). Two stacked canvases: a base layer that
// redraws on data/sort/selection/resize, and a transparent overlay that
// redraws only the playhead on every currentTime tick.
export default function LaneTimeline({ room, currentTime, selectedEventId, onSeek, onSelectEvent }) {
  const [order, setOrder] = useState('activity'); // 'activity' | 'seating'
  const [hover, setHover] = useState(null);
  const wrapRef = useRef(null);
  const baseCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const [width, setWidth] = useState(0);

  const duration = room.timeline.scores.length * room.timeline.bin_s;

  const seatsSorted = useMemo(() => {
    const counts = new Map();
    for (const e of room.events) counts.set(e.seat_id, (counts.get(e.seat_id) || 0) + 1);
    const seats = [...room.seats];
    if (order === 'activity') {
      seats.sort(
        (a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || a.id.localeCompare(b.id),
      );
    } else {
      seats.sort((a, b) => a.row - b.row || a.col - b.col);
    }
    return seats;
  }, [room.seats, room.events, order]);

  const eventsBySeat = useMemo(() => {
    const m = new Map();
    for (const e of room.events) {
      if (!m.has(e.seat_id)) m.set(e.seat_id, []);
      m.get(e.seat_id).push(e);
    }
    return m;
  }, [room.events]);

  const plotW = Math.max(0, width - LABEL_W);
  const height = HEADER_H + seatsSorted.length * (ROW_H + ROW_GAP);

  // 2. ONE coordinate mapping used by both draw and hit-test.
  const xOf = useCallback((t) => LABEL_W + (t / duration) * plotW, [duration, plotW]);
  const tOf = useCallback((px) => ((px - LABEL_W) / plotW) * duration, [duration, plotW]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    // Seed synchronously so the canvas is sized before the first
    // ResizeObserver callback lands, instead of sitting at the default
    // 300x150 until then.
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const setupCanvas = useCallback((canvas, cssW, cssH) => {
    // 1. devicePixelRatio, or it renders blurry on every retina screen.
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }, []);

  // Base layer: lane backgrounds, event blocks, time ticks. Never redraws
  // on currentTime, the playhead lives on the overlay canvas.
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || width === 0 || height === 0) return;
    const ctx = setupCanvas(canvas, width, height);
    ctx.clearRect(0, 0, width, height);

    // 1. lane backgrounds (empty lanes still render as visible grey tracks)
    seatsSorted.forEach((seat, i) => {
      const y = HEADER_H + i * (ROW_H + ROW_GAP);
      ctx.fillStyle = LANE_BG;
      ctx.fillRect(LABEL_W, y, plotW, ROW_H);
      ctx.fillStyle = LABEL_COLOR;
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(seat.id, 6, y + ROW_H / 2);
    });

    // 2. event blocks
    seatsSorted.forEach((seat, i) => {
      const y = HEADER_H + i * (ROW_H + ROW_GAP);
      const evs = eventsBySeat.get(seat.id) || [];
      for (const e of evs) {
        const x0 = xOf(e.start_s);
        // 3. minimum block width, or short events vanish on a long timeline.
        const w = Math.max(3, xOf(e.end_s) - x0);
        ctx.fillStyle = SEVERITY_COLOR[e.severity] ?? SEVERITY_COLOR.yellow;
        ctx.fillRect(x0, y + 2, w, ROW_H - 4);
        if (e.event_id === selectedEventId) {
          ctx.strokeStyle = SELECT_OUTLINE;
          ctx.lineWidth = 1;
          ctx.strokeRect(x0 - 0.5, y + 1.5, w + 1, ROW_H - 3);
        }
      }
    });

    // 3. time ticks
    ctx.strokeStyle = LINE_COLOR;
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    const tickEvery = niceTickInterval(duration, plotW);
    for (let t = 0; t <= duration; t += tickEvery) {
      const x = xOf(t);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      ctx.fillText(fmtTimecode(t), x + 2, 2);
    }
  }, [seatsSorted, eventsBySeat, selectedEventId, width, height, plotW, xOf, duration, setupCanvas]);

  // Overlay: playhead last, on top of everything else. Redraws on every
  // currentTime tick without touching the base layer.
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || width === 0 || height === 0) return;
    const ctx = setupCanvas(canvas, width, height);
    ctx.clearRect(0, 0, width, height);
    const x = xOf(currentTime);
    ctx.strokeStyle = PLAYHEAD_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }, [currentTime, width, height, xOf, setupCanvas]);

  const hitTest = useCallback(
    (clientX, clientY) => {
      const rect = wrapRef.current.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const t = tOf(px);
      if (px < LABEL_W || py < HEADER_H) return { seat: null, event: null, t };
      const rowIdx = Math.floor((py - HEADER_H) / (ROW_H + ROW_GAP));
      const seat = seatsSorted[rowIdx];
      if (!seat) return { seat: null, event: null, t };
      const evs = eventsBySeat.get(seat.id) || [];
      const hitEvent = evs.find((e) => {
        const x0 = xOf(e.start_s);
        const x1 = Math.max(x0 + 3, xOf(e.end_s));
        return px >= x0 && px <= x1;
      });
      return { seat, event: hitEvent || null, t };
    },
    [seatsSorted, eventsBySeat, xOf, tOf],
  );

  const handleClick = (ev) => {
    const { event, t } = hitTest(ev.clientX, ev.clientY);
    if (event) {
      onSelectEvent(event.event_id);
      onSeek(event.start_s);
    } else if (t >= 0 && t <= duration) {
      onSeek(t);
    }
  };

  const handleMouseMove = (ev) => {
    const { seat, event } = hitTest(ev.clientX, ev.clientY);
    setHover(seat && event ? { x: ev.clientX, y: ev.clientY, seat, event } : null);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs text-dim">{seatsSorted.length} seats</span>
        <div className="flex text-xs font-mono border border-line rounded overflow-hidden">
          <button
            className={`px-2 py-1 transition ${order === 'activity' ? 'bg-line text-text' : 'text-dim'}`}
            onClick={() => setOrder('activity')}
          >
            Activity order
          </button>
          <button
            className={`px-2 py-1 transition ${order === 'seating' ? 'bg-line text-text' : 'text-dim'}`}
            onClick={() => setOrder('seating')}
          >
            Seating order
          </button>
        </div>
      </div>
      <div ref={wrapRef} className="relative w-full" style={{ height }}>
        <canvas
          ref={baseCanvasRef}
          className="absolute inset-0 cursor-pointer"
          onClick={handleClick}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHover(null)}
        />
        <canvas ref={overlayCanvasRef} className="absolute inset-0 pointer-events-none" />
        {hover && (
          <div
            className="fixed z-20 bg-panel border border-line px-2 py-1 text-xs font-mono shadow-lg pointer-events-none"
            style={{ left: hover.x + 12, top: hover.y + 12 }}
          >
            <div className="text-text">
              {hover.seat.id} · {fmtTimecode(hover.event.start_s)}-{fmtTimecode(hover.event.end_s)}
            </div>
            <div className="text-dim">
              z{fmtZ(hover.event.peak_z)} · {hover.event.objects[0]?.label ?? 'no label'}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function niceTickInterval(duration, plotW) {
  const targetPx = 80;
  const targetCount = Math.max(1, plotW / targetPx);
  const raw = duration / targetCount;
  const steps = [5, 10, 15, 30, 60, 120, 300, 600];
  return steps.find((s) => s >= raw) || steps[steps.length - 1];
}
