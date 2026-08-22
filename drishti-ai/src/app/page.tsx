import Link from "next/link";
import OrbitingCirclesGlobeDemo from "@/components/ui/orbiting-circles-02";

const STEPS = [
  { n: "01", title: "Upload footage", body: "Drop exam-hall recordings, assign each file to a room and camera." },
  { n: "02", title: "Pipeline runs", body: "Seat detection, peer-relative motion scoring, object and screen detection, all offline." },
  { n: "03", title: "Review 5 minutes", body: "Flagged segments, ranked by severity, with clips instead of raw footage." },
];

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

export default function Home() {
  return (
    <main className="flex-1">
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-20 sm:px-6 sm:pt-28">
        <p className="font-mono text-xs uppercase tracking-widest text-accent">Exam-hall video review</p>
        <h1 className="mt-4 max-w-2xl text-4xl font-medium leading-tight text-text sm:text-5xl">
          Watch 5 minutes instead of 40.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-dim">
          Drishti AI reviews recorded exam-hall CCTV offline and surfaces the short segments worth a
          human&apos;s attention. Seat-level peer scoring, object detection, and observational
          summaries, all in one review pass.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Link
            href="/upload"
            className="rounded bg-accent px-5 py-2.5 text-sm font-medium text-bg transition hover:opacity-90"
          >
            Upload footage
          </Link>
          <Link
            href="/how-it-works"
            className="rounded border border-line px-5 py-2.5 text-sm text-text transition hover:border-accent"
          >
            How it works
          </Link>
        </div>
      </section>

      <section aria-hidden="true">
        <OrbitingCirclesGlobeDemo />
      </section>

      <section className="border-t border-line bg-panel/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
            {STEPS.map((step) => (
              <div key={step.n} className="rounded border border-line bg-panel p-5">
                <span className="font-mono text-xs text-accent">{step.n}</span>
                <h3 className="mt-2 text-sm font-medium text-text">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-dim">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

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
          <div className="rounded border border-line bg-panel p-8 text-center">
            <h2 className="text-lg font-medium text-text">Ready to review a session?</h2>
            <p className="mt-2 text-sm text-dim">
              Upload recordings and let the pipeline flag activity worth a closer look.
            </p>
            <Link
              href="/upload"
              className="mt-5 inline-block rounded bg-accent px-5 py-2.5 text-sm font-medium text-bg transition hover:opacity-90"
            >
              Start a review
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
