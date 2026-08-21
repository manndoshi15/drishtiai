import { useEffect, useRef, useState } from 'react';

// Small canvas sparkline for SessionOverview room cards, drawn from
// room.timeline.scores (max z across seats per bin).
export default function Sparkline({ scores, color = '#6E8FA8', height = 32 }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    // Seed synchronously (see LaneTimeline) so the card isn't left with an
    // unsized canvas until the first ResizeObserver callback lands.
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0 || !scores.length) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Downsample to a compact number of buckets for a card-sized sparkline.
    const bucketCount = Math.min(120, scores.length);
    const bucketSize = Math.ceil(scores.length / bucketCount);
    const buckets = [];
    for (let i = 0; i < scores.length; i += bucketSize) {
      buckets.push(Math.max(...scores.slice(i, i + bucketSize)));
    }
    const max = Math.max(...buckets, 0.01);
    const stepX = width / (buckets.length - 1 || 1);

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    buckets.forEach((v, i) => {
      const x = i * stepX;
      const y = height - (v / max) * (height - 2) - 1;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [scores, color, height, width]);

  return (
    <div ref={wrapRef} className="w-full">
      <canvas ref={canvasRef} style={{ height }} />
    </div>
  );
}
