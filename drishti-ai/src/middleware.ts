// Gates /dashboard, /upload, and /settings behind a signed-in Google
// session -- see src/auth.ts's `authorized` callback for the actual
// allow/deny logic and PROTECTED_PREFIXES for which routes that covers.
export { auth as middleware } from "@/auth";

export const config = {
  matcher: ["/dashboard/:path*", "/upload/:path*", "/settings/:path*"],
};
