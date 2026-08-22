"use client";

// Adapted from a shadcn-registry snippet (orbiting-circles-02). Changes
// from the pasted original:
// 1. The original's orbiting icons were brand logos (Supabase, Slack,
//    Figma, Claude, React, Python...) loaded from an external CDN --
//    that's generic "integrates with everything" SaaS marketing, and
//    doesn't say anything true about this product. Swapped for
//    lucide-react icons (already a project dependency, see
//    components.json's "iconLibrary": "lucide") naming what Drishti AI
//    actually does: see/detect, flag a device or behavior, produce
//    evidence, keep it locked down.
// 2. border-border / bg-background resolve via globals.css's --border
//    alias to --color-line -- no class changes needed there.
// 3. components/ui/eye-tracking.tsx (cursor-tracking eyes -- "Drishti"
//    means sight/vision) sits on top of the original particle-sphere
//    globe rather than replacing it, positioned a quarter of the way
//    down the globe's own box. That box is bottom-anchored and shifted
//    down by half its height (see the wrapper's translate-y-1/2 below),
//    so its own vertical center lands exactly on the section's
//    overflow-hidden crop line -- anything placed at that center (e.g.
//    "items-center" over the whole box) sits right at the visible
//    bottom edge, not in the middle of the visible dome. Quarter-way
//    down from the box's top is the middle of the half that's actually
//    visible. Eye colors are pinned to the project's accent/bg/text
//    palette (not theme-reactive, since EyeTracking takes plain hex
//    props, not CSS vars).
import React from "react";
import { Camera, ScanEye, ShieldCheck, Smartphone, Users, FileText, Video, Lock, type LucideIcon } from "lucide-react";
import { EyeTracking } from "@/components/ui/eye-tracking";
import ParticleSphereAnimation from "@/components/ui/orbiting-circles-02-utils/particalsphear";

interface OrbitIcon {
  Icon: LucideIcon;
  label: string;
  angle: number;
}

interface Orbit {
  size: string;
  duration: number;
  icons: OrbitIcon[];
}

const orbits: Orbit[] = [
  {
    size: "w-110 h-110 md:w-180 md:h-180",
    duration: 18,
    icons: [
      { Icon: ScanEye, label: "Motion detection", angle: -60 },
      { Icon: Camera, label: "Camera feed", angle: 0 },
      { Icon: ShieldCheck, label: "Integrity check", angle: 60 },
    ],
  },
  {
    size: "w-150 h-150 md:w-220 md:h-220",
    duration: 24,
    icons: [
      { Icon: Smartphone, label: "Unauthorized device", angle: 0 },
      { Icon: Users, label: "Behavior analysis", angle: -90 },
    ],
  },
  {
    size: "w-180 h-180 md:w-265 md:h-265",
    duration: 30,
    icons: [
      { Icon: FileText, label: "Evidence report", angle: -60 },
      { Icon: Video, label: "Flagged clip", angle: 0 },
      { Icon: Lock, label: "Encrypted storage", angle: 60 },
    ],
  },
];

export default function OrbitingCirclesGlobeDemo() {
  return (
    <div className="relative w-full h-110 md:h-160 overflow-hidden flex justify-center">
      <style>{`
        @keyframes orbit-cw {
          from { transform: rotate(var(--start-angle)) }
          to   { transform: rotate(calc(var(--start-angle) + 360deg)) }
        }
        @keyframes orbit-ccw {
          from { transform: rotate(var(--start-angle)) }
          to   { transform: rotate(calc(var(--start-angle) - 360deg)) }
        }
        @keyframes counter-cw {
          from { transform: rotate(var(--counter-offset, 0deg)) }
          to   { transform: rotate(calc(var(--counter-offset, 0deg) - 360deg)) }
        }
        @keyframes counter-ccw {
          from { transform: rotate(var(--counter-offset, 0deg)) }
          to   { transform: rotate(calc(var(--counter-offset, 0deg) + 360deg)) }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-orbit], [data-orbit-counter] { animation: none !important; }
        }
      `}</style>

      {/* Center particle globe, with eyes riding on top of it */}
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 aspect-square pointer-events-none w-75 md:w-145 z-10">
        <ParticleSphereAnimation />

        {/* Positioned a quarter of the way down the box -- the middle
            of the visible dome, not the box's own center (which sits
            at the crop line, i.e. the very bottom edge). */}
        <div className="absolute left-1/2 top-1/4 -translate-x-1/2 -translate-y-1/2 scale-75 md:scale-100">
          <EyeTracking
            eyeSize={70}
            gap={22}
            irisColor="#6e8fa8"
            irisColorSecondary="#9db6c9"
            pupilColor="#141210"
            scleraColor="#ede8e1"
            variant="realistic"
          />
        </div>
      </div>

      {/* Orbiting rings */}
      {orbits.map((orbit, index) => {
        const isCW = index % 2 === 0;
        const orbitAnim = isCW ? "orbit-cw" : "orbit-ccw";
        const counterAnim = isCW ? "counter-cw" : "counter-ccw";

        const allIcons = [
          ...orbit.icons,
          ...orbit.icons.map((ic) => ({
            ...ic,
            angle: ic.angle + 180,
            label: `${ic.label} (mirrored)`,
          })),
        ];

        return (
          <div
            key={index}
            className={`absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 rounded-full border border-border ${orbit.size}`}
          >
            {allIcons.map((iconData, iconIndex) => (
              <div
                key={iconIndex}
                data-orbit
                className="absolute top-0 left-1/2 h-1/2 -ml-8 origin-bottom flex flex-col justify-start items-center"
                style={
                  {
                    "--start-angle": `${iconData.angle}deg`,
                    animation: `${orbitAnim} ${orbit.duration}s linear infinite`,
                  } as React.CSSProperties
                }
              >
                <div
                  data-orbit-counter
                  role="img"
                  aria-label={iconData.label}
                  className="p-3 sm:p-4 border border-border rounded-full bg-background -mt-8 relative z-10"
                  style={
                    {
                      "--counter-offset": `${-iconData.angle}deg`,
                      animation: `${counterAnim} ${orbit.duration}s linear infinite`,
                    } as React.CSSProperties
                  }
                >
                  <iconData.Icon aria-hidden="true" className="w-6 h-6 md:w-8 md:h-8 text-text" />
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
