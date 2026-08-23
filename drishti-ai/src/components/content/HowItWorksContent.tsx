"use client";

import {
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";
import { Smartphone, FileText, Move, Users } from "lucide-react";
import { useRef, useState } from "react";
import RadialOrbitalTimeline, { type TimelineItem } from "@/components/ui/radial-orbital-timeline";

const STAGES = [
  { name: "Reading video", body: "Compressed-domain fast pass over H.264 motion vectors finds candidate time windows without a full decode, which is what makes multi-hour footage tractable." },
  { name: "Stabilizing", body: "ORB-feature homography stabilization against a fixed anchor frame removes camera shake, which would otherwise register as motion at every seat." },
  { name: "Filtering noise", body: "Periodic motion (fans, flickering tubes), illumination shifts, and shadows are masked out before anything is scored." },
  { name: "Detecting seats", body: "Motion accumulated across the whole video is clustered into a seat grid, then a Voronoi map assigns every pixel to its nearest seat so overlapping bounding boxes never double-count." },
  { name: "Measuring motion", body: "Dense optical flow, per seat, per second, cached to disk since this is the expensive step." },
  { name: "Scoring activity", body: "Peer-relative z-scores using a median/MAD floor, robust to one erratic seat skewing the room. When the whole room moves together, every score stays near zero." },
  { name: "Segmenting events", body: "Hysteresis thresholds turn continuous scores into discrete events, merging brief gaps and discarding anything too short to matter." },
  { name: "Detecting objects", body: "A YOLO pass runs only inside flagged events, cropped to the seat, with a quality gate that flags low-resolution detections rather than upscaling them." },
  { name: "Extracting clips", body: "Each event becomes a short clip with padding on both sides, plus keyframe stills." },
  { name: "Building analytics", body: "Per-room timelines, interaction graphs between adjacent seats, and the session summary are assembled and validated against the schema." },
];

const DETECTS: TimelineItem[] = [
  { id: 1, title: "Unauthorized devices", date: "OBJECT", content: "Mobile phones and other electronic devices detected inside a flagged window and cropped to the seat that triggered it.", category: "Object signal", icon: Smartphone, relatedIds: [3], status: "completed", energy: 92 },
  { id: 2, title: "Notes and paper chits", date: "OBJECT", content: "Handheld paper objects passed, retrieved, or referenced outside expected writing motion.", category: "Object signal", icon: FileText, relatedIds: [4], status: "completed", energy: 76 },
  { id: 3, title: "Unusual movement", date: "MOTION", content: "Head or hand motion that deviates from the rest of the room at that same instant, not from a fixed absolute threshold.", category: "Motion signal", icon: Move, relatedIds: [1, 4], status: "in-progress", energy: 84 },
  { id: 4, title: "Student communication", date: "RELATION", content: "Coordinated activity across adjacent seats, surfaced as a co-occurrence rather than a claim about what was said or passed.", category: "Relation signal", icon: Users, relatedIds: [2, 3], status: "pending", energy: 68 },
];

export default function HowItWorksContent({ fullBleed = false }: { fullBleed?: boolean }) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const reduceMotion = useReducedMotion();
  const [activeStep, setActiveStep] = useState(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end end"],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 130,
    damping: 26,
    mass: 0.5,
  });

  useMotionValueEvent(smoothProgress, "change", (value) => {
    if (reduceMotion) return;
    const nextIndex = Math.min(STAGES.length - 1, Math.max(0, Math.round(value * STAGES.length)));
    setActiveStep((current) => (current === nextIndex ? current : nextIndex));
  });

  const strokeProgress = useTransform(smoothProgress, [0, 1], [0.04, 1]);

  return (
    <>
      <section className={`${fullBleed ? "mx-auto max-w-4xl px-4 sm:px-6" : "px-0"} pb-8 pt-0`}>
        <p className="font-mono text-xs uppercase tracking-widest text-accent">How it works</p>
        <h1 className="mt-3 text-4xl font-bold tracking-[-0.05em] text-text sm:text-6xl lg:text-7xl">
          Camera, detect, measure, review.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-dim">
          The system arranges motion, structure and risk into a readable trail — from the incoming
          camera frame to the final flagged review window.
        </p>
      </section>

      <section className={`${fullBleed ? "mx-auto max-w-4xl px-4 sm:px-6" : ""} pb-6`}>
        <div className="mb-2">
          <h2 className="text-3xl font-extrabold tracking-[-0.045em] text-text sm:text-5xl">What is detected?</h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-dim">Select a signal to inspect what Drishti can surface from an exam-hall recording.</p>
        </div>
        <RadialOrbitalTimeline timelineData={DETECTS} />
      </section>

      <section ref={sectionRef} className="relative pb-16">
        <div className={`mb-10 ${fullBleed ? "max-w-4xl px-6 sm:px-12 lg:px-20" : "max-w-2xl"}`}>
          <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-accent">The ten-step trail</p>
          <h2 className="mt-3 text-4xl font-extrabold tracking-[-0.055em] text-text sm:text-5xl lg:text-6xl">Follow the evidence from frame to finding.</h2>
          <p className="mt-3 text-sm leading-relaxed text-dim">One continuous pass turns a long camera recording into a short, reviewable story. Scroll to follow every link in the chain.</p>
        </div>
        <div className={`relative overflow-hidden ${fullBleed ? "" : "-mx-4 sm:-mx-6"}`}>
          <svg className="pointer-events-none absolute inset-0 z-0 h-full w-full" viewBox="0 0 100 1000" preserveAspectRatio="none" aria-hidden="true">
            <path d="M50 0 C18 45 82 75 50 112 S18 190 50 225 S82 300 50 337 S18 415 50 450 S82 525 50 562 S18 640 50 675 S82 750 50 787 S18 865 50 900 S82 965 50 1000" fill="none" stroke="var(--color-line)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
            <motion.path d="M50 0 C18 45 82 75 50 112 S18 190 50 225 S82 300 50 337 S18 415 50 450 S82 525 50 562 S18 640 50 675 S82 750 50 787 S18 865 50 900 S82 965 50 1000" fill="none" stroke="var(--color-accent)" strokeWidth="2" pathLength="1" style={{ pathLength: strokeProgress }} vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="relative z-10">
            {STAGES.map((stage, index) => {
              const isActive = index === activeStep;
              const isPassed = index < activeStep;
              return (
                <div
                  key={stage.name}
                  className={`flex items-center ${fullBleed ? "min-h-[calc(100svh-3.5rem)] px-6 sm:px-12 lg:px-20" : "min-h-[78vh] px-4 sm:px-10"}`}
                >
                  <motion.article
                    initial={false}
                    animate={{ opacity: isActive ? 1 : isPassed ? 0.72 : 0.3, y: isActive ? 0 : 10, scale: isActive ? 1 : 0.97 }}
                    transition={{ duration: reduceMotion ? 0 : 0.45, ease: "easeOut" }}
                    className={`w-full ${fullBleed ? "max-w-2xl border-l-2 bg-transparent py-8 pl-6 sm:pl-10" : "panel-card max-w-md border bg-panel/95 p-6 backdrop-blur-sm sm:p-8"} ${index % 2 === 0 ? "mr-auto" : "ml-auto"} ${isActive ? "border-accent" : "border-line"}`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <span className="font-mono text-xs tracking-[0.28em] text-accent">{String(index + 1).padStart(2, "0")}</span>
                      <span className="rounded-full border border-line px-2 py-1 font-mono text-[9px] uppercase tracking-[0.2em] text-dim">{index < 4 ? "Prepare" : index < 7 ? "Measure" : "Review"}</span>
                    </div>
                    <h3 className={`mt-7 font-extrabold tracking-[-0.055em] text-text ${fullBleed ? "text-5xl sm:text-7xl" : "text-3xl sm:text-4xl"}`}>{stage.name}</h3>
                    <p className={`mt-4 leading-relaxed text-dim ${fullBleed ? "max-w-xl text-base sm:text-lg" : "text-sm"}`}>{stage.body}</p>
                    <div className="mt-8 h-1 w-16 bg-accent" />
                  </motion.article>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Legacy camera viewport retained below for reference while the story sequence above owns this page. */}
      {/* <section className="relative hidden pb-16">
        <div className="h-[260vh]">
          <div className="sticky top-16 flex h-[calc(100vh-8rem)] items-center">
            <div className="grid w-full gap-8 lg:grid-cols-[1.3fr_0.7fr] lg:items-center">
              <div className="relative flex items-center justify-center">
                <motion.div
                  className="relative h-[500px] w-full max-w-[720px] overflow-hidden rounded-[2rem] border border-line bg-[radial-gradient(circle_at_50%_20%,rgba(255,255,255,0.96),rgba(247,240,227,0.9)_28%,rgba(247,240,227,0.75)_62%,rgba(247,240,227,0.26)_100%)] p-4"
                  animate={{
                    scale: phase >= 3 ? 0.96 : phase >= 2 ? 1 : 1.04,
                    borderRadius: phase >= 3 ? "9999px" : "2rem",
                  }}
                  transition={{ duration: 0.7, ease: "easeInOut" }}
                >
                  <div className="absolute inset-4 rounded-[1.6rem] border border-[rgba(181,115,15,0.16)]" />
                  <div className="absolute inset-0 opacity-70">
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(181,115,15,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(181,115,15,0.03)_1px,transparent_1px)] bg-[size:24px_24px]" />
                  </div>

                  <motion.div
                    className="absolute inset-[9%] rounded-[1.8rem] border border-[rgba(181,115,15,0.12)]"
                    animate={{
                      opacity: phase >= 1 ? 1 : 0.5,
                      scale: phase >= 2 ? 1.08 : 1,
                    }}
                    transition={{ duration: 0.75, ease: "easeOut" }}
                  />

                  <svg viewBox="0 0 720 500" className="relative z-10 h-full w-full" aria-label="Camera viewport animation">
                    <defs>
                      <linearGradient id="viewFrame" x1="0" x2="1">
                        <stop offset="0%" stopColor="rgba(255,255,255,0.94)" />
                        <stop offset="52%" stopColor="rgba(246,234,210,0.82)" />
                        <stop offset="100%" stopColor="rgba(233,219,192,0.63)" />
                      </linearGradient>
                    </defs>

                    <motion.g
                      animate={{ opacity: phase >= 0 ? 1 : 0.3, scale: phase >= 1 ? 1 : 0.94 }}
                      transition={{ duration: 0.56, ease: "easeOut" }}
                      style={{ transformOrigin: "360px 250px" }}
                    >
                      <rect x="130" y="88" width="460" height="324" rx={phase >= 3 ? 180 : 30} fill="url(#viewFrame)" stroke="rgba(36,31,24,0.7)" strokeWidth="2" />
                      <rect x="156" y="114" width="408" height="272" rx={phase >= 3 ? 170 : 26} fill="rgba(255,255,255,0.22)" stroke="rgba(181,115,15,0.18)" strokeWidth="1.2" />
                    </motion.g>

                    <motion.g
                      animate={{ opacity: phase >= 2 ? 1 : 0, scale: phase >= 2 ? 1 : 0.92 }}
                      transition={{ duration: 0.5 }}
                      style={{ transformOrigin: "360px 250px" }}
                    >
                      <rect x="196" y="142" width="328" height="216" rx="20" fill="rgba(255,255,255,0.12)" stroke="rgba(181,115,15,0.7)" strokeWidth="2.4" strokeDasharray="10 10" />
                      <circle cx="232" cy="180" r="5" fill="rgba(181,115,15,0.92)" />
                      <circle cx="488" cy="332" r="5" fill="rgba(181,115,15,0.82)" />
                      <circle cx="488" cy="180" r="5" fill="rgba(181,115,15,0.82)" />
                      <circle cx="232" cy="332" r="5" fill="rgba(181,115,15,0.82)" />
                    </motion.g>

                    <motion.g
                      animate={{ opacity: phase >= 2 ? 1 : 0 }}
                      transition={{ duration: 0.5 }}
                    >
                      <path d="M 160 250 C 248 170, 298 170, 360 250 S 488 330, 584 250" fill="none" stroke="rgba(181,115,15,0.72)" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="7 12" />
                      <path d="M 185 150 L 270 150" stroke="rgba(181,115,15,0.2)" strokeWidth="1.1" />
                      <path d="M 185 350 L 270 350" stroke="rgba(181,115,15,0.2)" strokeWidth="1.1" />
                      <path d="M 186 150 L 186 350" stroke="rgba(181,115,15,0.2)" strokeWidth="1.1" />
                      <path d="M 534 150 L 534 350" stroke="rgba(181,115,15,0.2)" strokeWidth="1.1" />
                      <circle cx="230" cy="180" r="4" fill="rgba(181,115,15,0.9)" />
                      <circle cx="468" cy="218" r="4" fill="rgba(181,115,15,0.9)" />
                      <circle cx="318" cy="288" r="4" fill="rgba(181,115,15,0.9)" />
                    </motion.g>

                    <motion.g
                      animate={{ opacity: phase >= 3 ? 1 : 0, scale: phase >= 3 ? 1 : 0.92 }}
                      transition={{ duration: 0.6, ease: "easeOut" }}
                      style={{ transformOrigin: "360px 250px" }}
                    >
                      <circle cx="360" cy="250" r="110" fill="rgba(255,255,255,0.12)" stroke="rgba(181,115,15,0.3)" strokeWidth="1.4" />
                      <circle cx="360" cy="250" r="77" fill="rgba(255,255,255,0.07)" stroke="rgba(181,115,15,0.26)" strokeWidth="1.1" />
                      <circle cx="360" cy="250" r="38" fill="rgba(181,115,15,0.08)" stroke="rgba(181,115,15,0.4)" strokeWidth="1.2" />
                      {Array.from({ length: 12 }).map((_, index) => {
                        const angle = (index / 12) * Math.PI * 2;
                        const x1 = 360 + Math.cos(angle) * 110;
                        const y1 = 250 + Math.sin(angle) * 110;
                        const x2 = 360 + Math.cos(angle) * 140;
                        const y2 = 250 + Math.sin(angle) * 140;
                        return (
                          <line key={index} x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(181,115,15,0.26)" strokeWidth="1" />
                        );
                      })}
                      <path d="M 360 250 L 420 190 M 360 250 L 286 312 M 360 250 L 456 302" stroke="rgba(181,115,15,0.42)" strokeWidth="1.6" strokeLinecap="round" />
                      <circle cx="420" cy="190" r="5" fill="rgba(181,115,15,0.82)" />
                      <circle cx="286" cy="312" r="5" fill="rgba(181,115,15,0.82)" />
                      <circle cx="456" cy="302" r="5" fill="rgba(181,115,15,0.82)" />
                      <circle cx="360" cy="250" r="8" fill="rgba(36,31,24,0.82)" />
                    </motion.g>

                    <motion.g animate={{ opacity: phase >= 1 ? 1 : 0.2 }} transition={{ duration: 0.5 }}>
                      <path d="M 130 250 L 590 250" stroke="rgba(181,115,15,0.12)" strokeWidth="1.1" />
                      <path d="M 360 88 L 360 412" stroke="rgba(181,115,15,0.12)" strokeWidth="1.1" />
                    </motion.g>
                  </svg>

                  <motion.div
                    className="absolute left-8 top-8 z-20 flex items-center gap-3 rounded-full border border-[rgba(181,115,15,0.16)] bg-[rgba(255,255,255,0.72)] px-3 py-1.5 backdrop-blur-sm"
                    animate={{ opacity: phase >= 0 ? 1 : 0.35 }}
                    transition={{ duration: 0.35 }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-calm" />
                    <span className="font-mono text-[10px] uppercase tracking-[0.28em] text-dim">Camera</span>
                  </motion.div>

                  <motion.div
                    className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[rgba(181,115,15,0.18)] bg-white/60 px-4 py-2 backdrop-blur-sm"
                    animate={{
                      opacity: phase >= 0 ? 1 : 0,
                      scale: phase >= 0 ? 1 : 0.9,
                      y: phase === 1 ? 0 : phase === 2 ? -10 : phase === 3 ? -18 : -24,
                    }}
                    transition={{ duration: 0.6, ease: "easeOut" }}
                  >
                    <span className="font-mono text-[10px] uppercase tracking-[0.24em] text-accent">
                      {phase === 0 ? "Capture" : phase === 1 ? "Detect" : phase === 2 ? "Measure" : "Analyze"}
                    </span>
                  </motion.div>

                  {phase >= 2 && (
                    <div className="absolute inset-0 z-20 pointer-events-none">
                      {[
                        { x: 20, y: 18, label: "Seat" },
                        { x: 84, y: 78, label: "Motion" },
                        { x: 76, y: 68, label: "Scan" },
                        { x: 76, y: 54, label: "Frame" },
                      ].map((d, index) => (
                        <motion.div
                          key={d.label}
                          className="absolute rounded-full border border-[rgba(181,115,15,0.2)] bg-white/70 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.2em] text-dim"
                          style={{ left: `${d.x}%`, top: `${d.y}%` }}
                          initial={{ opacity: 0, y: 12 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.3, delay: index * 0.08 }}
                        >
                          {d.label}
                        </motion.div>
                      ))}
                    </div>
                  )}

                  <ProcessRing activeStep={activeStep} />
                </motion.div>
              </div>

              <div className="space-y-5">
                <div className="border-b border-line pb-5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-accent">
                    {phase === 0 ? "Capture" : phase === 1 ? "Detect" : phase === 2 ? "Measure" : "Analyze"}
                  </p>
                  <h2 className="mt-2 text-2xl font-medium tracking-[-0.04em] text-text">{stageTitle}</h2>
                  <p className="mt-3 text-sm leading-relaxed text-dim">{activeStage.body}</p>
                </div>

                <div className="space-y-2">
                  {STAGES.map((stage, index) => {
                    const active = index === activeStep;
                    const complete = index < activeStep;

                    return (
                      <motion.div
                        key={stage.name}
                        initial={false}
                        animate={{ opacity: active || complete ? 1 : 0.34, x: active ? -2 : 0 }}
                        transition={{ duration: 0.28, ease: "easeOut" }}
                        className={`flex items-start gap-3 rounded-full border px-3 py-2 ${
                          active ? "border-accent/40 bg-panel" : complete ? "border-line bg-panel/80" : "border-line bg-panel/50"
                        }`}
                      >
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[10px] ${
                          active ? "bg-accent-soft text-accent" : complete ? "bg-line text-text" : "bg-lane text-dim"
                        }`}>
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className={`pt-1 text-sm ${active ? "text-text" : "text-dim"}`}>
                          {stage.name}
                        </span>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section> */}
    </>
  );
}
