// Shared between the public /pricing page and the "Pricing" tab on
// /settings -- see HowItWorksContent.tsx's header comment for why.
import Link from "next/link";

const TIERS = [
  {
    name: "Single Classroom",
    price: "Custom pricing",
    body: "For one exam hall or a small pilot deployment.",
    specs: [
      { label: "Classrooms / cameras", value: "1 classroom, up to 4 cameras" },
      { label: "Footage retention", value: "30 days" },
      { label: "Users", value: "Up to 5 reviewer accounts" },
      { label: "Support", value: "Email, next business day" },
    ],
    features: ["Seat detection and peer scoring", "PDF export, plain and narrated"],
    cta: { label: "Sign up", href: "/signup" },
  },
  {
    name: "Multi-Campus",
    price: "Custom pricing",
    highlighted: true,
    body: "For an examination authority running multiple halls per sitting.",
    specs: [
      { label: "Classrooms / cameras", value: "Up to 25 classrooms, unlimited cameras" },
      { label: "Footage retention", value: "90 days" },
      { label: "Users", value: "Up to 50 reviewer accounts, role-based access" },
      { label: "Support", value: "Priority, same-day response" },
    ],
    features: ["Multi-camera sync per room", "Search across every session"],
    cta: { label: "Sign up", href: "/signup" },
  },
  {
    name: "Enterprise",
    price: "Custom pricing",
    body: "Fully offline deployment on hardware you control, across sites.",
    specs: [
      { label: "Classrooms / cameras", value: "Unlimited, multi-site" },
      { label: "Footage retention", value: "Custom, up to 1 year" },
      { label: "Users", value: "Unlimited, SSO / role management" },
      { label: "Support", value: "Dedicated account manager, on-call" },
    ],
    features: ["Runs entirely on local infrastructure", "Custom object-detection weights"],
    cta: { label: "Contact sales", href: "mailto:sales@drishti.ai" },
  },
];

export default function PricingContent({ centered = true }: { centered?: boolean }) {
  return (
    <>
      <section className={`mx-auto max-w-4xl pb-8 ${centered ? "text-center" : ""}`}>
        <p className="font-mono text-xs uppercase tracking-widest text-accent">Pricing</p>
        <h1 className="mt-3 text-3xl font-medium text-text sm:text-4xl">Priced per deployment, not per seat</h1>
        <p className={`mt-4 max-w-xl text-base leading-relaxed text-dim ${centered ? "mx-auto" : ""}`}>
          Every deployment runs offline, on hardware you control. Reach out for a quote sized to
          your number of halls and footage volume.
        </p>
      </section>

      <section className="mx-auto max-w-6xl pb-20">
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          {TIERS.map((tier) => (
            <div
              key={tier.name}
              className={`panel-card relative border p-6 ${
                tier.highlighted ? "border-accent bg-panel" : "border-line bg-panel"
              }`}
            >
              {tier.highlighted && (
                <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 font-mono text-[10px] uppercase tracking-wide text-bg">
                  Most common
                </span>
              )}
              <h3 className="mt-1 text-lg font-medium text-text">{tier.name}</h3>
              <p className="mt-1 text-sm text-dim">{tier.body}</p>
              <p className="mt-4 font-mono text-xl text-text">{tier.price}</p>

              <dl className="mt-5 space-y-2 border-t border-line pt-4">
                {tier.specs.map((s) => (
                  <div key={s.label} className="flex justify-between gap-3 text-xs">
                    <dt className="text-dim">{s.label}</dt>
                    <dd className="text-right text-text">{s.value}</dd>
                  </div>
                ))}
              </dl>

              <ul className="mt-5 space-y-2 border-t border-line pt-4">
                {tier.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-dim">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-accent" />
                    {f}
                  </li>
                ))}
              </ul>
              <Link
                href={tier.cta.href}
                className={`mt-6 block rounded-xl px-4 py-2 text-center text-sm font-medium transition ${
                  tier.highlighted
                    ? "bg-accent text-bg hover:opacity-90"
                    : "border border-line text-text hover:border-accent"
                }`}
              >
                {tier.cta.label}
              </Link>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
