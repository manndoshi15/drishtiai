"use client";

// Gated by middleware.ts (signed-in Google session required). Consolidates
// account info + the three former public-nav pages (How it works, Pricing,
// Privacy) as reference tabs for signed-in users -- see NavBar.tsx, which
// swaps those links out for this one route once you're authenticated. The
// public pages at /how-it-works, /pricing, /privacy still exist for
// signed-out visitors deciding whether to sign up; both surfaces render
// the same shared content components so they can't drift apart.
import { useEffect, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { useTheme } from "next-themes";
import HowItWorksContent from "@/components/content/HowItWorksContent";
import PricingContent from "@/components/content/PricingContent";
import PrivacyContent from "@/components/content/PrivacyContent";

const TABS = ["Profile", "How it works", "Pricing", "Privacy"] as const;
type Tab = (typeof TABS)[number];

export default function Settings() {
  const [tab, setTab] = useState<Tab>("Profile");

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-lg font-medium text-text">Settings</h1>
      <p className="mt-1 text-sm text-dim">Your account, and reference material for your institution.</p>

      <div className="mt-6 flex gap-1 overflow-x-auto rounded border border-line bg-panel p-1">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`shrink-0 rounded px-3 py-1.5 text-sm font-medium transition ${
              tab === t ? "bg-line text-text" : "text-dim hover:text-text"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="mt-8">
        {tab === "Profile" && <ProfileTab />}
        {tab === "How it works" && <HowItWorksContent />}
        {tab === "Pricing" && <PricingContent centered={false} />}
        {tab === "Privacy" && <PrivacyContent />}
      </div>
    </main>
  );
}

function ProfileTab() {
  const { data: session } = useSession();
  const user = session?.user;
  const [institution, setInstitution] = useState("");
  const [role, setRole] = useState("");
  const [saved, setSaved] = useState(false);

  return (
    <div className="max-w-lg space-y-8">
      <section className="flex items-center gap-4 rounded border border-line bg-panel p-4">
        {user?.image ? (
          // eslint-disable-next-line @next/next/no-img-element -- external
          // Google avatar URL; next/image would need remotePatterns
          // configured in next.config.ts for a single small avatar.
          <img
            src={user.image}
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 shrink-0 rounded-full border border-line object-cover"
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-line bg-lane font-mono text-sm text-dim">
            {(user?.name ?? user?.email ?? "?").slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text">{user?.name ?? "Signed in with Google"}</p>
          <p className="truncate font-mono text-xs text-dim">{user?.email}</p>
        </div>
      </section>

      <section>
        <h2 className="text-xs uppercase tracking-wide text-dim">Institution details</h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">
          UI-only for now, same reason as Sign up's institution/role fields: there's no backend
          user table yet to persist these to (see src/auth.ts). Google only gives us your name,
          email, and avatar.
        </p>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(true);
          }}
        >
          <label className="block space-y-1">
            <span className="text-xs text-dim">Institution name</span>
            <input
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              placeholder="Example University"
              className="w-full rounded border border-line bg-bg px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-dim">Role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full rounded border border-line bg-bg px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">Not set</option>
              <option value="admin">Admin</option>
              <option value="teacher">Teacher</option>
              <option value="invigilator">Invigilator</option>
            </select>
          </label>
          <button
            type="submit"
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-bg transition hover:opacity-90"
          >
            Save changes
          </button>
          {saved && (
            <p className="text-xs text-warn">
              Nothing was actually saved, there's no account system connected yet.
            </p>
          )}
        </form>
      </section>

      <section className="border-t border-line pt-6">
        <h2 className="text-xs uppercase tracking-wide text-dim">Appearance</h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">
          Applies to this browser only -- there's nowhere to persist it per account yet.
        </p>
        <div className="mt-3">
          <ThemeToggle />
        </div>
      </section>

      <section className="border-t border-line pt-6">
        <h2 className="text-xs uppercase tracking-wide text-dim">Session</h2>
        <button
          onClick={() => signOut({ callbackUrl: "/" })}
          className="mt-3 rounded border border-line px-3 py-1.5 text-sm text-text transition hover:border-accent"
        >
          Sign out
        </button>
      </section>
    </div>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // next-themes only knows the real theme after mount (it reads
  // localStorage client-side); rendering the toggle before that would
  // either guess wrong or mismatch the server-rendered markup.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const options: { key: "dark" | "light"; label: string }[] = [
    { key: "dark", label: "Dark" },
    { key: "light", label: "Light" },
  ];

  return (
    <div className="inline-flex gap-1 rounded border border-line bg-panel p-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          disabled={!mounted}
          onClick={() => setTheme(o.key)}
          className={`rounded px-3 py-1.5 text-xs font-medium transition disabled:opacity-0 ${
            mounted && theme === o.key ? "bg-line text-text" : "text-dim hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
