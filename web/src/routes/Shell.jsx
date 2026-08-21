import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useSessionContext } from '../state/SessionContext';
import { fmtDuration } from '../lib/format';

// Icon rail glyphs are a two-letter placeholder, not a real icon set. The
// project ships no icon library, and this keeps the rail legible without
// pulling one in for three glyphs.
//
// Upload and Review are deliberately separate, always-reachable tabs: Upload
// takes you out of the Shell entirely (it's the standalone pre-session
// screen, see App.jsx), Review is everything inside it. Once a session
// exists you can freely move between them instead of Upload being a
// one-way door you can only reach by starting over.
const NAV = [
  { key: 'upload', label: 'Upload', to: '/upload', isActive: () => false },
  { key: 'review', label: 'Review', to: '/', isActive: (p) => p === '/' || p.startsWith('/room/') },
  { key: 'analytics', label: 'Analytics', to: null, isActive: () => false },
];

// Persistent left icon rail + top bar. Wraps only post-session routes.
// Upload and Processing are full-bleed screens with no session context to
// show here, so Shell redirects to /upload if no session exists yet.
export default function Shell() {
  const { session } = useSessionContext();
  const location = useLocation();

  if (!session) return <Navigate to="/upload" replace />;

  return (
    <div className="flex h-full">
      <nav className="w-14 shrink-0 border-r border-line flex flex-col items-center py-4 gap-3">
        {NAV.map((item) => {
          const active = item.isActive(location.pathname);
          const base =
            'w-9 h-9 flex items-center justify-center rounded text-[11px] font-mono uppercase transition';
          if (!item.to) {
            return (
              <span
                key={item.key}
                className={`${base} text-dim/30 cursor-not-allowed`}
                title={`${item.label} - coming soon`}
              >
                {item.label.slice(0, 2)}
              </span>
            );
          }
          return (
            <Link
              key={item.key}
              to={item.to}
              className={`${base} ${active ? 'bg-panel text-accent' : 'text-dim hover:text-text'}`}
              title={item.label}
            >
              {item.label.slice(0, 2)}
            </Link>
          );
        })}
      </nav>
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-12 shrink-0 border-b border-line flex items-center justify-between px-4">
          <div className="flex items-baseline gap-3 min-w-0">
            <h1 className="text-sm font-medium text-text truncate">{session.label}</h1>
            <span className="text-xs font-mono text-dim shrink-0">{session.date}</span>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono text-dim shrink-0">
            <span>{session.rooms.length} rooms</span>
            <span>{fmtDuration(session.stats.footage_s)} footage</span>
          </div>
        </header>
        <main className="flex-1 min-h-0 overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
