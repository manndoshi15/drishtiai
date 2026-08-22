"use client";

import { useEffect, useState } from "react";
import { getSession, type Session } from "@/lib/api";

// Shared by both Review pages (Flagged Incidents, Reports & Analytics) so
// the session fetch and its loading/error state are not duplicated.
export function useSession(jobId: string) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setSession(null);
    setError(null);
    getSession(jobId)
      .then((s) => alive && setSession(s))
      .catch((err) => alive && setError(err instanceof Error ? err.message : "Could not load session"));
    return () => {
      alive = false;
    };
  }, [jobId]);

  return { session, error };
}
