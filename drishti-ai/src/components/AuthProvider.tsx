"use client";

// Thin wrapper so RootLayout (a server component) can still hand every
// page access to useSession()/signIn()/signOut() from "next-auth/react".
import { SessionProvider } from "next-auth/react";

export default function AuthProvider({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
