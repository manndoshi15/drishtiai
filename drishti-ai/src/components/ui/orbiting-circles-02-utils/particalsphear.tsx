"use client";

// Companion to ../orbiting-circles-02.tsx -- the pasted registry snippet
// imports this path but doesn't include its implementation (a common gap
// in shadcn-registry copy/paste: the "-utils" component isn't always
// bundled with the main one). Rebuilt here as a plain <canvas> particle
// sphere: no 3D/animation library added just for one hero visual, points
// are placed on a sphere surface (Fibonacci lattice, for even spacing),
// rotated around Y each frame, and projected with a simple perspective
// divide. Reads --color-accent from computed CSS at draw time, so it
// re-tints automatically across the light/dark toggle (ThemeProvider.tsx)
// with no props or theme hook needed.
import { useEffect, useRef } from "react";

const POINT_COUNT = 420;
const RADIUS = 1;
const ROTATION_SPEED = 0.0035; // radians/frame at 60fps

function fibonacciSpherePoints(count: number): [number, number, number][] {
  const points: [number, number, number][] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2; // 1 -> -1
    const radiusAtY = Math.sqrt(1 - y * y);
    const theta = goldenAngle * i;
    points.push([Math.cos(theta) * radiusAtY, y, Math.sin(theta) * radiusAtY]);
  }
  return points;
}

export default function ParticleSphereAnimation() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const points = fibonacciSpherePoints(POINT_COUNT);
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let angle = 0;
    let frameId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = () => {
      const accent = getComputedStyle(canvas).getPropertyValue("--color-accent").trim() || "#6e8fa8";
      const cx = width / 2;
      const cy = height / 2;
      const scale = Math.min(width, height) / 2.4;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      ctx.clearRect(0, 0, width, height);

      // rotate around Y, project with perspective, paint back-to-front
      const projected = points
        .map(([x, y, z]) => {
          const rx = x * cosA + z * sinA;
          const rz = -x * sinA + z * cosA;
          const perspective = 2.6 / (2.6 + rz * RADIUS);
          return {
            x: cx + rx * scale * perspective,
            y: cy + y * scale * perspective,
            z: rz,
            size: Math.max(0.6, 1.9 * perspective),
            depth: (rz + 1) / 2, // 0 (back) -> 1 (front)
          };
        })
        .sort((a, b) => a.z - b.z);

      for (const p of projected) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.15 + p.depth * 0.7;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (!prefersReducedMotion) angle += ROTATION_SPEED;
      frameId = requestAnimationFrame(draw);
    };
    frameId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frameId);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />;
}
