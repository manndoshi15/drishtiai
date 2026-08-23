import Link from "next/link";
import { GlobePulse } from "@/components/ui/cobe-globe-pulse";
import OrbitingCirclesGlobeDemo from "@/components/ui/orbiting-circles-02";
import ParallaxSection from "@/components/ui/parallax-section";
import SentinelCore from "@/components/ui/sentinel-core";
import ThreeStepsScroll from "@/components/ui/three-steps-scroll";

const PRINCIPLES = [
  {
    title: "Peer-relative, not absolute",
    body: "Everyone in an exam hall is writing. What matters is deviation from the room at that instant, scored with a MAD floor so one erratic seat cannot skew the rest.",
  },
  {
    title: "Observations, not verdicts",
    body: "The system never asserts guilt. It reports seat, time window, motion intensity, and detected objects. A human reviewer decides what happened next.",
  },
  {
    title: "Runs on your hardware",
    body: "Detection and narration both run locally. Recordings never leave the machine they are reviewed on.",
  },
];

const ABOUT = {
  title: "About Drishti AI",
  body: "Drishti AI is built for exam halls and examination bodies who need to review hours of CCTV without watching hours of CCTV. The pipeline runs entirely offline, scores every seat against its own room's baseline rather than a fixed threshold, and hands a reviewer a short, ranked set of clips instead of raw footage. Nothing here replaces that reviewer's judgment, it just gets them to the part of the recording worth their attention.",
};

export default function Home() {
  return (
    <main className="flex-1">
      <OrbitingCirclesGlobeDemo />

      <ParallaxSection className="relative min-h-[calc(100vh-3.5rem)] overflow-hidden border-t border-line bg-lane/40">
        <div className="mx-auto grid min-h-[calc(100vh-3.5rem)] max-w-6xl items-center gap-12 px-6 py-20 sm:px-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-24 lg:px-16">
          <div className="relative flex min-h-[360px] items-center justify-center lg:min-h-[560px]">
            <div className="absolute h-[min(70vw,520px)] w-[min(70vw,520px)] rounded-full border border-accent/20" />
            <div className="absolute h-[min(55vw,410px)] w-[min(55vw,410px)] rounded-full border border-dashed border-accent/30" />
            <GlobePulse className="relative w-[min(78vw,500px)]" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2">
              <SentinelCore />
            </div>
            <span className="absolute bottom-4 left-1/2 -translate-x-1/2 font-mono text-[10px] uppercase tracking-[0.3em] text-dim">Local vision system / 01</span>
          </div>
          <div className="max-w-xl">
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-accent">About us</p>
            <h2 className="mt-5 max-w-lg text-4xl font-medium leading-[1.05] tracking-[-0.04em] text-text sm:text-6xl">{ABOUT.title}</h2>
            <p className="mt-7 max-w-lg text-base leading-relaxed text-dim sm:text-lg">{ABOUT.body}</p>
            <div className="mt-10 flex items-center gap-4 font-mono text-[10px] uppercase tracking-[0.22em] text-dim">
              <span className="h-px w-12 bg-accent" />
              Built for accountable review
            </div>
          </div>
        </div>
      </ParallaxSection>

      <ThreeStepsScroll />

      <ParallaxSection className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <h2 className="text-sm font-medium uppercase tracking-wide text-dim">Design principles</h2>
          <div className="mt-8 grid grid-cols-1 gap-10 sm:grid-cols-3 sm:gap-6">
            {PRINCIPLES.map((p, index) => (
              <div key={p.title} className="border-l border-accent/40 pl-5">
                <span className="font-mono text-xs text-accent">0{index + 1}</span>
                <h3 className="mt-5 text-lg font-medium text-text">{p.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-dim">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </ParallaxSection>

      <ParallaxSection className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="panel-card border border-accent/30 bg-accent-soft p-8 text-center">
            <h2 className="text-lg font-medium text-text">Ready to review a session?</h2>
            <p className="mt-2 text-sm text-dim">
              Upload recordings and let the pipeline flag activity worth a closer look.
            </p>
            <Link
              href="/upload"
              className="mt-5 inline-block rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-bg transition hover:opacity-90"
            >
              Start a review
            </Link>
          </div>
        </div>
      </ParallaxSection>
    </main>
  );
}
