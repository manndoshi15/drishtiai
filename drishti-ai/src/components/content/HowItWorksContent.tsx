// Shared between the public /how-it-works page and the "How it works"
// tab on /settings (see AGENTS/README note on that split: public site
// keeps marketing pages, signed-in nav points at Settings instead).
// Kept as one component so the two surfaces can't drift out of sync.
import { Smartphone, FileText, Move, Users, type LucideIcon } from "lucide-react";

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

const DETECTS: { name: string; body: string; icon: LucideIcon }[] = [
  { name: "Unauthorized devices", body: "Mobile phones and other electronic devices, detected inside a flagged window and cropped to the seat that triggered it.", icon: Smartphone },
  { name: "Notes and paper chits", body: "Handheld paper objects passed, retrieved, or referenced outside expected writing motion.", icon: FileText },
  { name: "Unusual head or hand movement", body: "Motion at a seat that deviates from the rest of the room at that same instant, not from a fixed absolute threshold.", icon: Move },
  { name: "Communication between students", body: "Coordinated activity across adjacent seats, surfaced as a co-occurrence between seats rather than a claim about what was said or passed.", icon: Users },
];

export default function HowItWorksContent() {
  return (
    <>
      <section className="px-0 pb-8 pt-0">
        <p className="font-mono text-xs uppercase tracking-widest text-accent">How it works</p>
        <h1 className="mt-3 text-3xl font-medium text-text sm:text-4xl">Ten stages, one offline pass</h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-dim">
          Every recording moves through the same pipeline stage by stage. Progress for a running
          job is reported using these exact stage names, so what you watch on the processing
          screen is what actually ran, not a generic spinner.
        </p>
      </section>

      <section className="pb-16">
        <h2 className="text-sm font-medium uppercase tracking-wide text-dim">What gets detected</h2>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {DETECTS.map((d) => (
            <div key={d.name} className="panel-card flex gap-4 border border-line bg-panel p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft">
                <d.icon className="h-5 w-5 text-accent" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-sm font-medium text-text">{d.name}</h3>
                <p className="mt-1 text-sm leading-relaxed text-dim">{d.body}</p>
              </div>
            </div>
          ))}
        </div>
        <p className="panel-card mt-4 border border-line bg-panel/60 p-3 text-xs leading-relaxed text-dim">
          Every one of these is reported as a flagged segment for a human to look at, never as a
          finding on its own. The system does not decide who cheated. See{" "}
          <span className="text-text">Human review, always</span> below.
        </p>
      </section>

      <section className="pb-16">
        <ol className="space-y-4">
          {STAGES.map((stage, i) => (
            <li key={stage.name} className="panel-card flex gap-4 border border-line bg-panel p-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-xs text-accent">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div>
                <h3 className="text-sm font-medium text-text">{stage.name}</h3>
                <p className="mt-1 text-sm leading-relaxed text-dim">{stage.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-t border-line py-16">
        <h2 className="text-sm font-medium uppercase tracking-wide text-dim">Human review, always</h2>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-dim">
          The flow is upload → pipeline flags candidate segments → a human reviewer watches the
          clip and decides. No flagged event is ever treated as a finding, a report, or grounds
          for action on its own — the pipeline narrows 40 minutes of footage down to the 5
          minutes worth a person's attention, and the person makes the call. Nothing downstream
          of a flagged event (a report export, a search result, a narrated summary) changes that;
          all of it is framed as an observation for review, never a verdict.
        </p>
      </section>

      <section className="border-t border-line py-16">
        <h2 className="text-sm font-medium uppercase tracking-wide text-dim">What the review screen shows</h2>
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
          <div>
            <h3 className="text-sm font-medium text-text">Flagged incidents</h3>
            <p className="mt-2 text-sm leading-relaxed text-dim">
              Every event carries a seat, a time window, a severity, a peak motion score relative
              to the room baseline, and any objects detected inside that window. Nothing is
              inferred beyond what the pipeline measured.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-medium text-text">Reports and analytics</h3>
            <p className="mt-2 text-sm leading-relaxed text-dim">
              Search across every flagged event, compare rooms, and export a PDF report, optionally
              narrated by a local language model that is restricted to observational language by
              both a system prompt and a hard word filter.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
