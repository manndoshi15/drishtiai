"use client";

// Pulls the real session list from GET /api/sessions, scoped to the
// signed-in user via ?owner=<email> (this page is behind middleware.ts,
// so there's always a session by the time it renders). There is no
// aggregate-stats endpoint on the backend, so totals here (events,
// flagged rooms) are computed client-side from each completed session's
// full result (GET /api/results/{id}) rather than invented.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { ListVideo, Flag, AlertTriangle, Clock, type LucideIcon } from "lucide-react";
import { getSession, listSessions, type Session, type SessionListItem } from "@/lib/api";
import { fmtDate, fmtDuration } from "@/lib/format";

interface EnrichedSession {
  item: SessionListItem;
  session: Session | null;
}

export default function Dashboard() {
  const { data: authSession, status: authStatus } = useSession();
  const [rows, setRows] = useState<EnrichedSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authStatus === "loading") return;
    let alive = true;
    (async () => {
      try {
        const items = await listSessions(authSession?.user?.email ?? undefined);
        const enriched = await Promise.all(
          items.map(async (item) => {
            if (item.status !== "complete") return { item, session: null };
            try {
              const session = await getSession(item.job_id);
              return { item, session };
            } catch {
              return { item, session: null };
            }
          }),
        );
        if (alive) setRows(enriched);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Could not reach the backend");
      }
    })();
    return () => {
      alive = false;
    };
  }, [authStatus, authSession?.user?.email]);

  const completed = rows?.filter((r) => r.session) ?? [];
  const totalSessions = rows?.length ?? 0;
  const totalEvents = completed.reduce((sum, r) => sum + (r.session?.stats.events_total ?? 0), 0);
  const totalRed = completed.reduce((sum, r) => sum + (r.session?.stats.events_red ?? 0), 0);
  const totalFootage = completed.reduce((sum, r) => sum + (r.session?.stats.footage_s ?? 0), 0);

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-medium text-text">Dashboard</h1>
          <p className="mt-1 text-sm text-dim">
            {authSession?.user?.email
              ? `Sessions uploaded by ${authSession.user.email}.`
              : "Sessions reviewed and awaiting review."}
          </p>
        </div>
        <Link
          href="/upload"
          className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-bg transition hover:opacity-90"
        >
          New session
        </Link>
      </div>

      {error && <p className="mt-6 text-sm text-alert">{error}</p>}

      {rows === null && !error ? (
        <p className="mt-10 text-sm text-dim">Loading sessions...</p>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat icon={ListVideo} label="Sessions" value={String(totalSessions)} />
            <Stat icon={Flag} label="Events flagged" value={String(totalEvents)} />
            <Stat icon={AlertTriangle} label="Red severity" value={String(totalRed)} tone="alert" />
            <Stat icon={Clock} label="Footage reviewed" value={fmtDuration(totalFootage)} />
          </div>

          <div className="mt-10">
            <h2 className="text-xs uppercase tracking-wide text-dim">Recent sessions</h2>
            {rows && rows.length === 0 ? (
              <p className="mt-3 text-sm text-dim">
                No sessions yet. Upload footage to start a review.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {rows?.map(({ item, session }) => (
                  <SessionRow key={item.job_id} item={item} session={session} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </main>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone?: "alert";
}) {
  return (
    <div className="panel-card border border-line bg-panel p-4">
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-full ${
          tone === "alert" ? "bg-alert/15" : "bg-accent-soft"
        }`}
      >
        <Icon className={`h-4 w-4 ${tone === "alert" ? "text-alert" : "text-accent"}`} aria-hidden="true" />
      </div>
      <p className="mt-3 text-xs text-dim">{label}</p>
      <p className={`mt-1 font-mono text-2xl ${tone === "alert" ? "text-alert" : "text-text"}`}>{value}</p>
    </div>
  );
}

function SessionRow({ item, session }: { item: SessionListItem; session: Session | null }) {
  const ready = item.status === "complete";
  const body = (
    <div className="panel-card flex flex-wrap items-center justify-between gap-3 border border-line bg-panel px-4 py-3 transition hover:border-accent">
      <div className="min-w-0">
        <p className="truncate text-sm text-text">{item.label || "Untitled session"}</p>
        <p className="mt-0.5 font-mono text-xs text-dim">
          {fmtDate(item.created_at)} · {item.status}
        </p>
      </div>
      {session && (
        <div className="flex items-center gap-2 font-mono text-xs">
          <Pill tone="alert">{session.stats.events_red} red</Pill>
          <Pill tone="warn">{session.stats.events_yellow} yellow</Pill>
          <span className="text-dim">{session.stats.rooms_total} rooms</span>
        </div>
      )}
    </div>
  );
  return ready ? (
    <Link href={`/review/${item.job_id}`} className="block">
      {body}
    </Link>
  ) : (
    <div className="opacity-60">{body}</div>
  );
}

function Pill({ children, tone }: { children: React.ReactNode; tone: "alert" | "warn" }) {
  const cls = tone === "alert" ? "bg-alert/20 text-alert" : "bg-warn/20 text-warn";
  return <span className={`rounded-full px-2 py-0.5 ${cls}`}>{children}</span>;
}
