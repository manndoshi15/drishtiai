"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  motion,
  useScroll,
  useTransform,
  AnimatePresence,
  useMotionValue,
  useReducedMotion,
  useMotionValueEvent,
} from "framer-motion";
import {
  Video,
  Camera,
  MapPin,
  ScanEye,
  Activity,
  Smartphone,
  PlayCircle,
  Flag,
  Clock,
  CheckCircle2,
  AlertTriangle,
  FileText,
} from "lucide-react";

const STEP_META = [
  { n: "01", label: "UPLOAD" },
  { n: "02", label: "ANALYZE" },
  { n: "03", label: "REVIEW" },
] as const;

const STEP_COPY = [
  {
    title: "Upload footage",
    body: "Drop exam-hall recordings, assign each file to a room and camera.",
  },
  {
    title: "Pipeline runs",
    body: "Seat detection, peer-relative motion scoring, object and screen detection, all offline.",
  },
  {
    title: "Review 5 minutes",
    body: "Flagged segments, ranked by severity, with clips instead of raw footage.",
  },
] as const;

// PIPELINE NODES
const PIPELINE_NODES = [
  { icon: ScanEye, label: "Seat detection" },
  { icon: Activity, label: "Motion scoring" },
  { icon: Smartphone, label: "Object detection" },
  { icon: FileText, label: "Screen detection" },
];

// FLAGGED CLIPS FOR REVIEW
const FLAGGED_CLIPS = [
  { label: "Unusual movement", time: "10:42", severity: "warn" },
  { label: "Object detected", time: "18:27", severity: "alert" },
  { label: "Screen activity", time: "32:14", severity: "warn" },
];

/* ---------------------------------------------------------------------- */
/* Static / Mobile Layout (No complex scroll-jacking)                     */
/* ---------------------------------------------------------------------- */
function StaticSteps() {
  return (
    <div className="flex flex-col gap-12 py-8">
      {STEP_COPY.map((step, i) => (
        <div key={i} className="panel-card border border-line bg-panel p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-soft text-accent text-xs font-mono font-bold">
              {STEP_META[i].n}
            </span>
            <h3 className="text-sm font-bold uppercase tracking-wider text-accent">{STEP_META[i].label}</h3>
          </div>
          <h4 className="text-base font-semibold text-text mt-1">{step.title}</h4>
          <p className="text-sm text-dim leading-relaxed">{step.body}</p>

          {/* Simple Static UI Mockup for Mobile */}
          <div className="mt-4 border border-line rounded-xl bg-lane/40 p-4 flex flex-col gap-3">
            {i === 0 && (
              <>
                <div className="flex items-center justify-between border border-line rounded-lg bg-panel px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Video className="h-4 w-4 text-accent" />
                    <span className="font-medium text-text">exam_hall_04.mp4</span>
                  </div>
                  <span className="font-mono text-dim">01:41</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-dim">
                  <CheckCircle2 className="h-4 w-4 text-accent" /> Upload Complete
                </div>
              </>
            )}

            {i === 1 && (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] font-mono uppercase tracking-widest text-dim">Pipeline running</p>
                {PIPELINE_NODES.map((node, index) => (
                  <div key={index} className="flex items-center gap-2 text-xs text-text">
                    <node.icon className="h-4 w-4 text-dim" />
                    <span>{node.label}</span>
                  </div>
                ))}
              </div>
            )}

            {i === 2 && (
              <div className="flex flex-col gap-2">
                <p className="text-[10px] font-mono uppercase tracking-widest text-dim">Flagged clips</p>
                {FLAGGED_CLIPS.map((clip, index) => (
                  <div key={index} className="flex items-center justify-between text-xs border border-line rounded px-2 py-1 bg-panel">
                    <span className="text-text">{clip.label}</span>
                    <span className="text-dim font-mono text-[10px]">{clip.time}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* Desktop / Scroll-Linked Composition                                    */
/* ---------------------------------------------------------------------- */
export default function ThreeStepsScroll() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeStep, setActiveStep] = useState(0);
  const reduce = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end end"],
  });

  useMotionValueEvent(scrollYProgress, "change", (v) => {
    // Map scroll timeline to steps
    // 0.00 - 0.30 UPLOAD
    // 0.30 - 0.65 ANALYZE
    // 0.65 - 1.00 REVIEW
    const step = v < 0.3 ? 0 : v < 0.65 ? 1 : 2;
    setActiveStep(step);
  });

  // Central Card Animations
  const cardY = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [25, 25, 0, -25]);
  const cardScale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [0.97, 0.97, 1, 1]);
  const cardShadow = useTransform(
    scrollYProgress,
    [0, 0.3, 0.65, 1],
    [
      "0 8px 30px -10px rgba(120, 84, 24, 0.15)",
      "0 8px 30px -10px rgba(120, 84, 24, 0.15)",
      "0 20px 40px -15px rgba(120, 84, 24, 0.25)",
      "0 24px 48px -12px rgba(120, 84, 24, 0.3)",
    ]
  );

  // Inner Content Opacity Transitions
  const uploadOpacity = useTransform(scrollYProgress, [0, 0.25, 0.35], [1, 1, 0]);
  const pipelineOpacity = useTransform(scrollYProgress, [0.25, 0.35, 0.6, 0.7], [0, 1, 1, 0]);
  const reviewOpacity = useTransform(scrollYProgress, [0.6, 0.7, 1], [0, 1, 1]);

  // Upload Progress line progress
  const uploadProgressWidth = useTransform(scrollYProgress, [0.05, 0.25], ["8%", "100%"]);

  // Pipeline Indicator Dot progress
  const dotY = useTransform(scrollYProgress, [0.35, 0.6], ["8%", "88%"]);

  // FLOATING PILLS DEFINITION & ANIMATIONS
  // Pill 1: exam_hall_04.mp4
  const pill1X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-180, -100, -150, 110]);
  const pill1Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-100, -70, 90, 130]);
  const pill1Opacity = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 0.6, 0.4]);
  const pill1Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 0.9, 0.85]);
  const pill1Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-5, 2, -6, 4]);

  // Pill 2: Camera 01
  const pill2X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [160, 90, 140, 170]);
  const pill2Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-80, -40, 30, -90]);
  const pill2Opacity = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 1, 1]);
  const pill2Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 1, 1.1]);
  const pill2Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [3, -3, 5, -2]);

  // Pill 3: Room A
  const pill3X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-140, -90, -160, -110]);
  const pill3Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [130, 70, -70, 70]);
  const pill3Opacity = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 1, 1]);
  const pill3Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [1, 1, 1, 1]);
  const pill3Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-4, 4, -3, 3]);

  // Pill 4: Seat map ready
  const pill4X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [190, 130, 10, -160]);
  const pill4Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [140, 90, -120, -20]);
  const pill4Opacity = useTransform(scrollYProgress, [0.2, 0.3, 0.65, 1], [0, 1, 1, 0.4]);
  const pill4Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [0.9, 0.9, 1, 0.9]);
  const pill4Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [0, 4, 0, -4]);

  // Pill 5: Object flagged
  const pill5X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [210, 210, 160, -140]);
  const pill5Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-40, -40, -30, 30]);
  const pill5Opacity = useTransform(scrollYProgress, [0.25, 0.35, 0.65, 1], [0, 1, 1, 1]);
  const pill5Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [0.9, 0.9, 1, 1.15]);
  const pill5Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [6, 6, -3, 5]);

  // Pill 6: Motion detected
  const pill6X = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-50, -50, -30, -90]);
  const pill6Y = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [160, 160, 130, -100]);
  const pill6Opacity = useTransform(scrollYProgress, [0.25, 0.35, 0.65, 1], [0, 1, 1, 0.6]);
  const pill6Scale = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [0.9, 0.9, 1, 0.9]);
  const pill6Rotate = useTransform(scrollYProgress, [0, 0.3, 0.65, 1], [-5, -5, 2, -3]);

  // Pill 7: High priority
  const pill7X = useTransform(scrollYProgress, [0, 0.6, 0.7, 1], [120, 120, 120, 120]);
  const pill7Y = useTransform(scrollYProgress, [0, 0.6, 0.7, 1], [-30, -30, -30, -30]);
  const pill7Opacity = useTransform(scrollYProgress, [0.6, 0.7, 1], [0, 1, 1]);
  const pill7Scale = useTransform(scrollYProgress, [0, 0.6, 0.7, 1], [0.9, 0.9, 1, 1.1]);
  const pill7Rotate = useTransform(scrollYProgress, [0, 0.6, 0.7, 1], [0, 0, 0, 4]);

  if (reduce) {
    return (
      <section className="border-t border-line bg-lane/60 py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center mb-12">
            <p className="font-mono text-xs uppercase tracking-widest text-accent">Three steps</p>
            <h2 className="mt-2 text-3xl font-medium text-text">From footage to a 5-minute review</h2>
          </div>
          <StaticSteps />
        </div>
      </section>
    );
  }

  return (
    <section className="border-t border-line bg-lane/60">
      {/* Mobile view stacked */}
      <div className="mx-auto max-w-6xl px-4 sm:px-6 md:hidden py-16">
        <div className="text-center mb-8">
          <p className="font-mono text-xs uppercase tracking-widest text-accent">Three steps</p>
          <h2 className="mt-2 text-2xl font-medium text-text">From footage to a 5-minute review</h2>
        </div>
        <StaticSteps />
      </div>

      {/* Desktop view scroll-driven sticky story */}
      <div ref={containerRef} className="relative hidden md:block h-[320vh]">
        <div className="sticky top-0 flex h-screen flex-col items-center justify-center overflow-hidden">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
            
            {/* Heading */}
            <div className="text-center mb-12">
              <p className="font-mono text-xs uppercase tracking-widest text-accent">Three steps</p>
              <h2 className="mt-2 text-3xl font-medium text-text">From footage to a 5-minute review</h2>
            </div>

            {/* Grid Composition */}
            <div className="grid grid-cols-12 items-center gap-12 lg:gap-16">
              
              {/* Left Column: Fixed Navigation & Step Descriptions */}
              <div className="col-span-3 flex flex-col justify-center items-start">
                <div className="flex flex-col gap-6">
                  {STEP_META.map((step, i) => (
                    <div key={step.n} className="flex items-center gap-3">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-mono font-bold transition-all duration-300 ${
                          i === activeStep
                            ? "border-accent bg-accent text-bg"
                            : "border-line text-dim bg-transparent"
                        }`}
                      >
                        {step.n}
                      </span>
                      <span
                        className={`text-sm font-semibold uppercase tracking-wider transition-colors duration-300 ${
                          i === activeStep ? "text-text" : "text-dim"
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Smooth transition container for description */}
                <div className="relative w-full h-28 mt-8 border-t border-line/60 pt-6">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeStep}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.3 }}
                      className="absolute inset-0"
                    >
                      <h4 className="text-sm font-bold text-text">{STEP_COPY[activeStep].title}</h4>
                      <p className="mt-2 text-xs leading-relaxed text-dim">{STEP_COPY[activeStep].body}</p>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              {/* Right Column: Persistent Animated composition box */}
              <div className="col-span-9 relative w-full h-[460px] flex items-center justify-center overflow-visible">
                
                {/* Floating pill elements */}
                {/* Pill 1: exam_hall_04.mp4 */}
                <motion.div
                  style={{ x: pill1X, y: pill1Y, opacity: pill1Opacity, scale: pill1Scale, rotate: pill1Rotate }}
                  className="panel-card absolute z-20 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <Video className="h-4 w-4 text-accent" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">exam_hall_04.mp4</span>
                </motion.div>

                {/* Pill 2: Camera 01 */}
                <motion.div
                  style={{ x: pill2X, y: pill2Y, opacity: pill2Opacity, scale: pill2Scale, rotate: pill2Rotate }}
                  className="panel-card absolute z-30 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <Camera className="h-4 w-4 text-accent" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">Camera 01</span>
                </motion.div>

                {/* Pill 3: Room A */}
                <motion.div
                  style={{ x: pill3X, y: pill3Y, opacity: pill3Opacity, scale: pill3Scale, rotate: pill3Rotate }}
                  className="panel-card absolute z-20 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <MapPin className="h-4 w-4 text-accent" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">Room A</span>
                </motion.div>

                {/* Pill 4: Seat map ready */}
                <motion.div
                  style={{ x: pill4X, y: pill4Y, opacity: pill4Opacity, scale: pill4Scale, rotate: pill4Rotate }}
                  className="panel-card absolute z-20 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <ScanEye className="h-4 w-4 text-accent" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">Seat map ready</span>
                </motion.div>

                {/* Pill 5: Object flagged */}
                <motion.div
                  style={{ x: pill5X, y: pill5Y, opacity: pill5Opacity, scale: pill5Scale, rotate: pill5Rotate }}
                  className="panel-card absolute z-30 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <Smartphone className="h-4 w-4 text-alert" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">Object flagged</span>
                </motion.div>

                {/* Pill 6: Motion detected */}
                <motion.div
                  style={{ x: pill6X, y: pill6Y, opacity: pill6Opacity, scale: pill6Scale, rotate: pill6Rotate }}
                  className="panel-card absolute z-20 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <Activity className="h-4 w-4 text-accent" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap">Motion detected</span>
                </motion.div>

                {/* Pill 7: High priority */}
                <motion.div
                  style={{ x: pill7X, y: pill7Y, opacity: pill7Opacity, scale: pill7Scale, rotate: pill7Rotate }}
                  className="panel-card absolute z-30 flex items-center gap-2 border border-line bg-panel px-3.5 py-2 shadow-sm rounded-full pointer-events-none"
                >
                  <AlertTriangle className="h-4 w-4 text-alert" />
                  <span className="text-xs font-semibold text-text whitespace-nowrap font-mono">High priority</span>
                </motion.div>

                {/* Persistent Central Card morphs content based on active step */}
                <motion.div
                  style={{ y: cardY, scale: cardScale, boxShadow: cardShadow }}
                  className="panel-card relative z-10 w-[300px] sm:w-[330px] border border-line bg-panel p-6 flex flex-col justify-between h-[250px] overflow-hidden"
                >
                  {/* Outer Wrapper for Card's Internal Layout transitions */}
                  <div className="relative w-full h-full">

                    {/* LAYOUT 1: UPLOAD STATE */}
                    <motion.div
                      style={{ opacity: uploadOpacity }}
                      className="absolute inset-0 flex flex-col justify-between pointer-events-none"
                    >
                      <div className="flex items-center justify-between rounded-xl border border-line bg-lane/60 px-3 py-2">
                        <div className="flex items-center gap-2">
                          <Video className="h-3.5 w-3.5 text-dim" />
                          <span className="text-[11px] font-semibold text-text truncate max-w-[130px]">exam_hall_04.mp4</span>
                        </div>
                        <span className="text-[9px] font-mono text-dim">01:41</span>
                      </div>

                      <div className="flex flex-col items-center gap-3 py-1">
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft">
                          <CheckCircle2 className="h-5 w-5 text-accent animate-pulse" />
                        </div>
                        <span className="text-xs font-semibold text-text tracking-wide">Uploading video...</span>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-lane">
                          <motion.div className="h-full rounded-full bg-accent" style={{ width: uploadProgressWidth }} />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="flex items-center gap-1 rounded-lg border border-line bg-lane/50 px-2 py-1 text-[10px] font-medium text-text">
                          <MapPin className="h-3 w-3 text-accent" />
                          Room A
                        </span>
                        <span className="flex items-center gap-1 rounded-lg border border-line bg-lane/50 px-2 py-1 text-[10px] font-medium text-text">
                          <Camera className="h-3 w-3 text-accent" />
                          Camera 01
                        </span>
                      </div>
                    </motion.div>

                    {/* LAYOUT 2: ANALYZE STATE */}
                    <motion.div
                      style={{ opacity: pipelineOpacity }}
                      className="absolute inset-0 flex flex-col justify-between pointer-events-none"
                    >
                      <p className="text-center text-[10px] font-mono uppercase tracking-widest text-dim font-bold">Pipeline running</p>
                      
                      <div className="relative flex flex-col gap-2.5 pl-6 my-2">
                        {/* Connecting timeline line */}
                        <div className="absolute left-[7px] top-1.5 bottom-1.5 w-px bg-line" />
                        {/* Travelling signal orange dot */}
                        <motion.div
                          className="absolute left-[3px] h-2.5 w-2.5 rounded-full bg-accent shadow-[0_0_8px_rgba(181,115,15,0.6)]"
                          style={{ top: dotY }}
                        />
                        {PIPELINE_NODES.map((node, idx) => (
                          <div key={idx} className="flex items-center gap-3">
                            <span className="relative z-10 flex h-3 w-3 shrink-0 items-center justify-center rounded-full border border-accent bg-panel" />
                            <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
                              <node.icon className="h-3.5 w-3.5 text-dim" />
                              {node.label}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="h-1 bg-lane rounded-full overflow-hidden">
                        <div className="h-full bg-accent w-2/3 animate-[pulse_1.5s_infinite]" />
                      </div>
                    </motion.div>

                    {/* LAYOUT 3: REVIEW STATE */}
                    <motion.div
                      style={{ opacity: reviewOpacity }}
                      className="absolute inset-0 flex flex-col justify-between pointer-events-none"
                    >
                      <div className="flex items-center justify-between border-b border-line pb-1.5 mb-1">
                        <div className="flex items-center gap-1.5">
                          <PlayCircle className="h-4 w-4 text-accent" />
                          <span className="text-[11px] font-bold text-text">exam_hall_04.mp4</span>
                        </div>
                        <span className="text-[9px] font-mono text-dim">3 flags found</span>
                      </div>

                      <div className="flex flex-col gap-1.5 flex-1 justify-center">
                        {FLAGGED_CLIPS.map((clip, idx) => (
                          <div key={idx} className="flex items-center justify-between rounded-lg border border-line bg-lane/35 px-2.5 py-1.5">
                            <div className="flex items-center gap-2">
                              <span className={`h-1.5 w-1.5 rounded-full ${clip.severity === "alert" ? "bg-alert" : "bg-warn"}`} />
                              <span className="text-[11px] font-semibold text-text">{clip.label}</span>
                            </div>
                            <span className="flex items-center gap-0.5 text-[9px] font-mono text-dim">
                              <Clock className="h-2.5 w-2.5" />
                              {clip.time}
                            </span>
                          </div>
                        ))}
                      </div>
                    </motion.div>

                  </div>
                </motion.div>

              </div>

            </div>

          </div>
        </div>
      </div>
    </section>
  );
}
