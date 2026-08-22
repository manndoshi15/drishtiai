"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Session } from "@/lib/api";
import { fmtDuration } from "@/lib/format";

export default function ReviewHeader({ jobId, session }: { jobId: string; session: Session }) {
  const pathname = usePathname();
  const onReports = pathname.endsWith("/reports");

  return (
    <div className="border-b border-line">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-medium text-text">{session.label}</h1>
            <p className="mt-1 font-mono text-xs text-dim">
              {session.date} · {session.rooms.length} rooms · {fmtDuration(session.stats.footage_s)} footage
              {session.profile ? ` · ${session.profile} profile` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="rounded bg-alert/20 px-2 py-0.5 text-alert">{session.stats.events_red} red</span>
            <span className="rounded bg-warn/20 px-2 py-0.5 text-warn">{session.stats.events_yellow} yellow</span>
          </div>
        </div>
      </div>
      <div className="mx-auto flex max-w-6xl gap-1 px-4 sm:px-6">
        <TabLink href={`/review/${jobId}`} active={!onReports}>
          Flagged incidents
        </TabLink>
        <TabLink href={`/review/${jobId}/reports`} active={onReports}>
          Reports &amp; analytics
        </TabLink>
      </div>
    </div>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`border-b-2 px-3 py-2 text-sm transition ${
        active ? "border-accent text-text" : "border-transparent text-dim hover:text-text"
      }`}
    >
      {children}
    </Link>
  );
}
