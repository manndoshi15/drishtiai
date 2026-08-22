// Auth.js (NextAuth v5) config -- Google sign-in only, Next.js-side.
// Session strategy is JWT (the default when there's no database adapter),
// so this does NOT persist users anywhere; it just proves who signed in
// via Google for this browser session. The session's email IS forwarded
// to the FastAPI backend (see lib/api.ts's ownerEmail params) to scope
// "recent sessions" per user, but the backend does not verify it's
// really them -- see api/main.py's comment on /api/upload for that
// caveat. That's the extent of backend awareness; there's still no real
// user table, roles, or per-institution isolation.
//
// Needs AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET / AUTH_SECRET in .env.local
// -- see .env.local.example for where to get them and how to generate
// AUTH_SECRET. Sign-in will fail with a clear Auth.js config error until
// those are set; that's expected, not a bug.
//
// authorized() below gates /dashboard, /upload, and /settings via
// middleware.ts -- signed-out visitors get redirected to /login.
// /review stays open (not asked for, and the backend has no per-session
// ownership check to actually enforce it against anyway -- see
// GET /api/results/{id}).
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";

const PROTECTED_PREFIXES = ["/dashboard", "/upload", "/settings"];

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [Google],
  pages: {
    signIn: "/login",
  },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isProtected = PROTECTED_PREFIXES.some((p) => nextUrl.pathname.startsWith(p));
      return isProtected ? !!auth?.user : true;
    },
  },
});
