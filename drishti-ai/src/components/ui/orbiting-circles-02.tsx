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
// 4. This is now the Home page's whole hero, not a decorative extra
//    below it: the visual comes first, and the actual <h1>/tagline/CTA
//    text lives here, underneath the rings, not in app/page.tsx (which
//    just renders <OrbitingCirclesGlobeDemo /> then an About Us
//    section). Because there's real page content in here now, this
//    can't be wrapped in aria-hidden the way a purely decorative visual
//    could.
// 5. <h1> "The unblinking invigilator." now lives INSIDE the visual
//    itself: top-center, above the eyes, faded (opacity, not a color
//    change, so it still tracks the light/dark toggle) so it reads as
//    sitting behind the rings/globe/eyes rather than competing with
//    them for attention. It's rendered with scale-letter.tsx's
//    per-letter hover effect (z-0, first child, so default DOM-order
//    stacking already puts it behind the globe/rings without needing
//    an explicit z-index war). The supporting subhead/description/CTA
//    block below keeps its own copy short since the tagline no longer
//    needs to repeat there.
import React from "react";
import Link from "next/link";
import { Camera, ScanEye, ShieldCheck, Smartphone, Users, FileText, Video, Lock, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";
import { EyeTracking } from "@/components/ui/eye-tracking";
import ParticleSphereAnimation from "@/components/ui/orbiting-circles-02-utils/particalsphear";
import LetterHoverEffect from "@/components/ui/scale-letter";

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
    size: "w-[240px] h-[240px] sm:w-[320px] sm:h-[320px] md:w-[360px] md:h-[360px]",
    duration: 18,
    icons: [
      { Icon: ScanEye, label: "Motion detection", angle: -60 },
      { Icon: Camera, label: "Camera feed", angle: 0 },
      { Icon: ShieldCheck, label: "Integrity check", angle: 60 },
    ],
  },
  {
    size: "w-[300px] h-[300px] sm:w-[400px] sm:h-[400px] md:w-[440px] md:h-[440px]",
    duration: 24,
    icons: [
      { Icon: Smartphone, label: "Unauthorized device", angle: 0 },
      { Icon: Users, label: "Behavior analysis", angle: -90 },
    ],
  },
  {
    size: "w-[360px] h-[360px] sm:w-[480px] sm:h-[480px] md:w-[530px] md:h-[530px]",
    duration: 30,
    icons: [
      { Icon: FileText, label: "Evidence report", angle: -60 },
      { Icon: Video, label: "Flagged clip", angle: 0 },
      { Icon: Lock, label: "Encrypted storage", angle: 60 },
    ],
  },
];

export default function OrbitingCirclesGlobeDemo() {
  const heroRef = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const heroY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [0, 80]);

  return (
    <>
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

      {/* Redesigned Hero Section */}
      <section ref={heroRef} className="relative w-full min-h-[auto] lg:min-h-[calc(100vh-3.5rem)] flex items-center justify-center bg-bg py-16 md:py-20 lg:py-24 overflow-hidden border-b border-line">
        {/* Soft radial glow anchored behind the tagline, reinforcing it as the focal point without adding a competing shape */}
        <div
          className="pointer-events-none absolute -left-24 top-1/4 h-[420px] w-[420px] rounded-full bg-accent-soft/60 blur-[110px]"
          aria-hidden="true"
        />

        <motion.div style={{ y: heroY }} className="relative mx-auto max-w-6xl w-full px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-y-14 gap-x-16 items-center">

          {/* Left Column: Text & CTAs */}
          <div className="lg:col-span-7 flex flex-col justify-center items-start text-left z-20">
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: "easeOut" }}
              className="mb-5"
            >
              <LetterHoverEffect
                text="THE UNBLINKING INVIGILATOR"
                className="text-accent font-mono text-[11px] sm:text-xs uppercase tracking-[0.25em] font-semibold"
                letterClassName="inline-block"
              />
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.1, ease: "easeOut" }}
              className="text-[2.75rem] sm:text-6xl md:text-7xl font-extrabold text-text leading-[1.03] tracking-tight mb-7 max-w-2xl"
            >
              <span className="font-semibold">Watch 5 minutes</span>
              <br />
              <motion.span
                initial={{ backgroundPosition: "200% 0" }}
                animate={{ backgroundPosition: "0% 0" }}
                transition={{ duration: 1.1, delay: 0.5, ease: "easeOut" }}
                className="inline-block font-black bg-[length:200%_auto] bg-gradient-to-r from-accent via-accent-bright to-accent bg-clip-text text-transparent"
              >
                instead of 40.
              </motion.span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.25, ease: "easeOut" }}
              className="text-base md:text-lg text-dim leading-relaxed mb-10 max-w-md"
            >
              Drishti AI reviews recorded exam-hall CCTV offline and surfaces the short segments worth a human's attention. Seat-level peer scoring, behavior analysis, and automated reports, all in one local pass.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.35, ease: "easeOut" }}
              className="flex flex-wrap items-center gap-4 w-full sm:w-auto"
            >
              <Link
                href="/upload"
                className="w-full sm:w-auto text-center rounded-xl bg-accent px-7 py-4 text-sm font-semibold text-bg transition hover:opacity-90 hover:scale-[1.02] hover:shadow-lg hover:shadow-accent/20 active:scale-[0.98] shadow-md shadow-accent/10"
              >
                Upload footage
              </Link>
              <Link
                href="/how-it-works"
                className="w-full sm:w-auto text-center rounded-xl border border-line bg-panel px-7 py-4 text-sm font-medium text-text transition hover:border-accent hover:bg-lane/50 hover:scale-[1.02] active:scale-[0.98]"
              >
                How it works
              </Link>
            </motion.div>
          </div>

          {/* Right Column: Visual Component */}
          <div className="lg:col-span-5 flex items-center justify-center z-10 w-full">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.5, ease: "easeOut" }}
              className="relative w-full aspect-square max-w-[240px] sm:max-w-[320px] md:max-w-[380px] lg:max-w-[400px] mx-auto overflow-visible flex items-center justify-center"
            >
              {/* Center particle globe, with eyes riding on top of it */}
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 aspect-square pointer-events-none w-52 md:w-96 z-10">
                <ParticleSphereAnimation />

                {/* Positioned at the center of the visible dome */}
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 scale-50 sm:scale-75 md:scale-90">
                  <EyeTracking
                    eyeSize={70}
                    gap={22}
                    irisColor="#b5730f"
                    irisColorSecondary="#f0a020"
                    pupilColor="#17130f"
                    scleraColor="#f7efe0"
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
                    className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border ${orbit.size}`}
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
                          className="p-2 sm:p-3 border border-border rounded-full bg-background -mt-6 relative z-10"
                          style={
                            {
                              "--counter-offset": `${-iconData.angle}deg`,
                              animation: `${counterAnim} ${orbit.duration}s linear infinite`,
                            } as React.CSSProperties
                          }
                        >
                          <iconData.Icon aria-hidden="true" className="w-4 h-4 sm:w-6 sm:h-6 text-text" />
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </motion.div>
          </div>

        </motion.div>
      </section>
    </>
  );
}
