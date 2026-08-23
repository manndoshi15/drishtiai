"use client";

import {
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import { useRef, useState } from "react";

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

const DESKTOP_PATH = "M 170 170 C 260 108, 330 112, 392 170 S 540 250, 640 170 S 790 110, 845 170";
const MOBILE_PATH = "M 170 135 C 205 88, 245 80, 280 120 S 338 170, 380 150 S 430 88, 465 120";

function StepOrb({
  index,
  activeStep,
}: {
  index: number;
  activeStep: number;
}) {
  const isActive = index === activeStep;
  const isComplete = index < activeStep;

  const solidArc = "M 125 28 A 86 86 0 0 1 205 95";
  const dottedArc = "M 88 195 A 86 86 0 0 1 36 126";

  return (
    <motion.div
      initial={false}
      animate={{
        opacity: isActive || isComplete ? 1 : 0.4,
        scale: isActive ? 1 : isComplete ? 0.98 : 0.94,
        y: isActive ? -4 : 0,
      }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className="relative z-10 flex w-full flex-col items-center justify-center"
    >
      <div className="relative flex h-[190px] w-[190px] items-center justify-center sm:h-[220px] sm:w-[220px] lg:h-[250px] lg:w-[250px]">
        <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_40%_35%,rgba(255,255,255,0.75),rgba(255,255,255,0.18)_42%,rgba(255,255,255,0)_68%)]" />

        <motion.div
          animate={{
            boxShadow: isActive
              ? "0 18px 36px -20px rgba(36,31,24,0.2)"
              : "0 12px 26px -20px rgba(36,31,24,0.12)",
          }}
          className="absolute inset-[10%] rounded-full bg-[radial-gradient(circle_at_50%_35%,#f8f3ec_0%,#f5efea_34%,#efe5d0_100%)]"
        />

        <svg
          viewBox="0 0 220 220"
          className="absolute inset-0 h-full w-full"
          aria-hidden="true"
        >
          <path
            d={solidArc}
            fill="none"
            stroke="rgba(36,31,24,0.9)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              opacity: isActive || isComplete ? 1 : 0.4,
            }}
          />

          <motion.path
            d={solidArc}
            fill="none"
            stroke="rgba(36,31,24,0.9)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{
              pathLength: isActive || isComplete ? 1 : 0.18,
              opacity: isActive || isComplete ? 1 : 0.25,
            }}
            transition={{ duration: 0.8, ease: "easeInOut" }}
          />

          <motion.path
            d={dottedArc}
            fill="none"
            stroke="rgba(36,31,24,0.38)"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="1.8 8"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{
              pathLength: isActive || isComplete ? 1 : 0.2,
              opacity: isActive || isComplete ? 1 : 0.2,
            }}
            transition={{ duration: 0.9, ease: "easeInOut", delay: 0.1 }}
          />
        </svg>

        <motion.div
          animate={{
            opacity: isActive || isComplete ? 1 : 0.5,
            scale: isActive ? 1.03 : 0.98,
          }}
          className="absolute inset-[42%] rounded-full bg-[radial-gradient(circle,rgba(181,115,15,0.95),rgba(181,115,15,0.72))] shadow-[0_0_14px_rgba(181,115,15,0.16)]"
        />

        <motion.div
          animate={{ opacity: isActive || isComplete ? 1 : 0.55 }}
          className="absolute left-[-14px] top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(36,31,24,0.18)] bg-[rgba(255,255,255,0.72)] font-mono text-[10px] font-bold tracking-[0.18em] text-text backdrop-blur-sm"
          style={{
            background: isActive ? "rgba(181,115,15,0.96)" : "rgba(255,255,255,0.72)",
            color: isActive ? "#fffaf2" : "#241f18",
          }}
        >
          {STEP_META[index].n}
        </motion.div>
      </div>

      <div className="mt-7 text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.32em] text-dim">
          {STEP_META[index].label}
        </p>
        <h3
          className={`mt-3 text-xl font-medium ${
            isActive || isComplete ? "text-text" : "text-dim"
          }`}
        >
          {STEP_COPY[index].title}
        </h3>
        <p className="mt-2 max-w-[16rem] text-sm leading-relaxed text-dim">
          {STEP_COPY[index].body}
        </p>
      </div>
    </motion.div>
  );
}

export default function ThreeStepsScroll() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const reduce = useReducedMotion();
  const [activeStep, setActiveStep] = useState(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end end"],
  });

  const pathReveal = useTransform(scrollYProgress, [0, 1], [1, 0]);

  useMotionValueEvent(scrollYProgress, "change", (value) => {
    if (reduce) return;

    const nextStep = value < 0.33 ? 0 : value < 0.66 ? 1 : 2;
    setActiveStep((current) => (current === nextStep ? current : nextStep));
  });

  return (
    <section ref={sectionRef} className="relative border-t border-line bg-lane/60">
      <div className="h-[220vh]">
        <div className="sticky top-0 flex h-screen items-center justify-center overflow-hidden">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mb-10 text-center sm:mb-14">
              <p className="font-mono text-[11px] uppercase tracking-[0.32em] text-accent">
                Three steps
              </p>
              <h2 className="mt-3 text-3xl font-medium tracking-[-0.04em] text-text sm:text-4xl">
                From footage to a 5-minute review
              </h2>
            </div>

            <div className="hidden md:block">
              <div className="relative mx-auto max-w-5xl">
                <svg
                  viewBox="0 0 1000 260"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <path
                    d={DESKTOP_PATH}
                    fill="none"
                    stroke="rgba(181, 115, 15, 0.22)"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <motion.path
                    d={DESKTOP_PATH}
                    fill="none"
                    stroke="rgba(181, 115, 15, 0.96)"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      strokeDasharray: "1 1",
                      strokeDashoffset: pathReveal,
                      opacity: 1,
                    }}
                  />
                </svg>

                <div className="relative grid grid-cols-3 gap-8 pb-2 pt-8">
                  {STEP_META.map((step, index) => (
                    <StepOrb key={step.n} index={index} activeStep={activeStep} />
                  ))}
                </div>
              </div>
            </div>

            <div className="md:hidden">
              <div className="relative mx-auto max-w-md px-5">
                <svg
                  viewBox="0 0 520 360"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <path
                    d={MOBILE_PATH}
                    fill="none"
                    stroke="rgba(181, 115, 15, 0.22)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform="translate(0, 10)"
                  />
                  <motion.path
                    d={MOBILE_PATH}
                    fill="none"
                    stroke="rgba(181, 115, 15, 0.96)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform="translate(0, 10)"
                    style={{
                      strokeDasharray: "1 1",
                      strokeDashoffset: pathReveal,
                      opacity: 1,
                    }}
                  />
                </svg>

                <div className="relative flex flex-col items-center gap-10 pt-5">
                  {STEP_META.map((step, index) => (
                    <StepOrb key={step.n} index={index} activeStep={activeStep} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
