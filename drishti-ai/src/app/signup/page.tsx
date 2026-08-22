"use client";

// Google sign-in is real: wired to Auth.js (src/auth.ts) with the Google
// provider. It needs AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET / AUTH_SECRET in
// .env.local (see .env.local.example) -- until those are set, signIn()
// below fails with an Auth.js config error, which is expected.
//
// Institution name and role below are NOT captured by the Google flow --
// Google only hands back name/email/avatar, and there's no backend user
// table yet (see src/auth.ts) to attach that to even if a form collected
// it here. A real launch needs a post-sign-in onboarding step for that;
// deliberately not built here since it doesn't have anywhere to persist
// to. Email/password stays UI-only for the same reason as login/page.tsx:
// no /api/signup endpoint exists in api/main.py. Dashboard and Upload
// are gated behind a real Google session via middleware.ts.
import { useState } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";

export default function Signup() {
  const [submitted, setSubmitted] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16 sm:px-6">
      <div className="panel-card w-full max-w-sm border border-line bg-panel p-8">
        <h1 className="text-xl font-medium text-text">Create an account</h1>
        <p className="mt-1 text-sm text-dim">Set up review access for your institution.</p>

        <div className="mt-4 rounded-xl border border-line bg-lane p-3 text-xs leading-relaxed text-dim">
          The backend does not yet expose an authentication endpoint, so the form below is
          UI-only. Google sign-in is real, though it can't yet attach your institution/role since
          there's no account system to save them to. Dashboard and Upload only show sessions
          you've uploaded yourself, so both require signing in.
        </div>

        <button
          type="button"
          onClick={() => {
            setGoogleError(null);
            signIn("google", { callbackUrl: "/dashboard" }).catch(() =>
              setGoogleError("Google sign-in is not configured yet (missing AUTH_GOOGLE_ID/SECRET)."),
            );
          }}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-panel px-4 py-2 text-sm font-medium text-text transition hover:border-accent"
        >
          <GoogleIcon />
          Continue with Google
        </button>
        {googleError && <p className="mt-2 text-xs text-warn">{googleError}</p>}

        <div className="mt-6 flex items-center gap-3 text-xs text-dim">
          <span className="h-px flex-1 bg-line" />
          or continue with email
          <span className="h-px flex-1 bg-line" />
        </div>

        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
          }}
        >
          <Field label="Institution name" type="text" placeholder="Example University" required />
          <label className="block space-y-1">
            <span className="text-xs text-dim">Role</span>
            <select
              required
              defaultValue=""
              className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="" disabled>
                Select a role
              </option>
              <option value="admin">Admin</option>
              <option value="teacher">Teacher</option>
              <option value="invigilator">Invigilator</option>
            </select>
          </label>
          <Field label="Email" type="email" placeholder="you@institution.edu" required />
          <Field label="Password" type="password" placeholder="••••••••" required />
          <button
            type="submit"
            className="w-full rounded-xl bg-accent px-4 py-2 text-sm font-medium text-bg transition hover:opacity-90"
          >
            Create account
          </button>
          {submitted && (
            <p className="text-xs text-warn">
              No account system is connected yet. This did not create an account.
            </p>
          )}
        </form>

        <p className="mt-6 text-center text-sm text-dim">
          Already have an account?{" "}
          <Link href="/login" className="text-accent hover:underline">
            Log in
          </Link>
        </p>
      </div>
    </main>
  );
}

function Field({
  label,
  type,
  placeholder,
  required,
}: {
  label: string;
  type: string;
  placeholder: string;
  required?: boolean;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-dim">{label}</span>
      <input
        type={type}
        placeholder={placeholder}
        required={required}
        className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
      />
    </label>
  );
}

// Standard four-colour "G" mark used on Google sign-in buttons.
function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.95v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.95A9 9 0 0 0 0 9c0 1.45.35 2.83.95 4.05l3.02-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .95 4.95l3.02 2.33C4.68 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  );
}
