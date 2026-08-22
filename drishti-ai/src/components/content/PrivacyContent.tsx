// Shared between the public /privacy page and the "Privacy" tab on
// /settings -- see HowItWorksContent.tsx's header comment for why.
const SECTIONS = [
  {
    title: "What the system never does",
    body: "Drishti AI never asserts guilt. Detected activity is reported as \"flagged activity\" or \"elevated motion\" for a human to review, never as \"cheating\", \"suspect\", or \"culprit\". This applies to the interface, exported reports, and the language model used for narration, which is restricted by both a system prompt and a hard word filter that redacts and flags any banned term the model produces regardless.",
  },
  {
    title: "Where footage lives",
    body: "Uploaded recordings and everything derived from them, including clips, keyframes, and analysis results, stay on the machine running the backend. Nothing is uploaded to a third party. The optional narrated report runs against a locally hosted language model, so event data never leaves the machine during report generation either.",
  },
  {
    title: "What gets measured",
    body: "The pipeline measures motion intensity relative to the room at that instant, not absolute motion, so a whole room shifting together (an invigilator walking past, a bell ringing) does not register as unusual. It also detects objects such as phones inside flagged windows only, and flags low-resolution detections rather than fabricating detail through upscaling.",
  },
  {
    title: "Retention period",
    body: "Default policy is 90 days from the session date for source recordings, extracted clips, keyframes, and analysis results. An institution can set a shorter window; on-premise deployments can configure a longer one under their own retention policy. Nothing here is indefinite by default.",
  },
  {
    title: "Deletion after retention",
    body: "Once a session's retention window closes, its source video, clips, keyframes, and derived data are removed, not just hidden from the interface. In the current build this is an operational step an administrator runs, not yet an automatic scheduled job in the backend, an honest gap rather than a claimed feature; a deploying institution should treat scheduled deletion as part of its own operating procedure until that automation ships. An administrator can delete a session immediately at any time, for example on a parent or student request.",
  },
  {
    title: "Who can access it",
    body: "The access model is role-based: admin, teacher, or invigilator, each scoped to their own institution's sessions, with no public link and no cross-institution visibility. That said, this build does not yet have an authentication backend behind it (see Login/Sign up), so today the review pages are reachable by anyone who can reach the deployed URL, exactly like the rest of this preview. Treat that as unfinished, not as the intended access model: a real rollout to a school or exam body must have the role-based accounts wired up, and shipping it without that would be a real gap, not a design choice.",
  },
  {
    title: "Encryption at rest",
    body: "Recordings and derived data are stored as files on the backend host's own disk, not transmitted to or mirrored on any external service. The application layer does not currently add its own encryption on top of that, so an institution deploying on shared or portable hardware should apply disk-level encryption (e.g. BitLocker, LUKS, FileVault) and restrict OS-level file permissions to the accounts that run the service. Encrypting this storage by default, without relying on the host OS, is on the roadmap before any production rollout involving real exam-hall footage.",
  },
  {
    title: "Recordings of minors",
    body: "Exam-hall footage will often include students under 18. The pipeline does not perform facial recognition or identity matching of any kind: it works from seat position, motion, and object detection, and a flagged event is tied to a seat and a room, not a named person, unless the institution's own separate seating roster is used to look that seat up. Consent and notice obligations for recording students in a given exam hall (e.g. informing guardians, honoring a jurisdiction's rules for recording minors) are the deploying institution's responsibility, not something this system obtains on its behalf. An institution can request deletion of a specific student's footage from an admin at any time, ahead of the normal retention window.",
  },
  {
    title: "Human review is required",
    body: "No output from this system is a finding on its own. Every flagged event exists so a human reviewer can watch a short clip and decide, using confirmed / dismissed / unclear judgments that remain the reviewer's own.",
  },
];

export default function PrivacyContent() {
  return (
    <>
      <section className="pb-8 pt-0">
        <p className="font-mono text-xs uppercase tracking-widest text-accent">Privacy and data security</p>
        <h1 className="mt-3 text-3xl font-medium text-text sm:text-4xl">
          Observations, kept local, reviewed by people
        </h1>
      </section>

      <section className="space-y-8 pb-20">
        {SECTIONS.map((s) => (
          <div key={s.title} className="border-t border-line pt-6 first:border-t-0 first:pt-0">
            <h2 className="text-sm font-medium text-text">{s.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-dim">{s.body}</p>
          </div>
        ))}
      </section>
    </>
  );
}
