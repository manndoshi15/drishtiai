import Link from "next/link";
import OrbitingCirclesGlobeDemo from "@/components/ui/orbiting-circles-02";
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

      <section className="border-t border-line">
        <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
          <p className="font-mono text-xs uppercase tracking-widest text-accent">About us</p>
          <h2 className="mt-3 text-2xl font-medium text-text">{ABOUT.title}</h2>
          <p className="mt-4 text-base leading-relaxed text-dim">{ABOUT.body}</p>
        </div>
      </section>

      <ThreeStepsScroll />

      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <h2 className="text-sm font-medium uppercase tracking-wide text-dim">Design principles</h2>
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-3">
          {PRINCIPLES.map((p) => (
            <div key={p.title}>
              <h3 className="text-sm font-medium text-text">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-dim">{p.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line">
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
      </section>
    </main>
  );
}
