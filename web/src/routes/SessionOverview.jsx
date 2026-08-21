import { useNavigate } from 'react-router-dom';
import Sparkline from '../components/Sparkline';
import { useSessionContext } from '../state/SessionContext';
import { fmtDuration } from '../lib/format';

const PILL_CLASS = {
  alert: 'bg-alert/20 text-alert',
  warn: 'bg-warn/20 text-warn',
  dim: 'bg-line text-dim',
};

export default function SessionOverview() {
  const { session } = useSessionContext();
  const navigate = useNavigate();

  const rooms = [...session.rooms].sort((a, b) => b.stats.events_red - a.stats.events_red);
  const maxEvents = Math.max(1, ...session.rooms.map((r) => r.stats.events_total));

  return (
    <div className="p-6 space-y-8">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {rooms.map((room) => (
          <button
            key={room.room_id}
            className="text-left bg-panel border border-line rounded p-4 space-y-3 hover:border-accent transition"
            onClick={() => navigate(`/room/${room.room_id}`)}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium text-text truncate">{room.label}</h3>
              <span className="text-xs font-mono text-dim shrink-0">
                {room.cameras.length} cam · {fmtDuration(room.stats.duration_s)}
              </span>
            </div>
            <Sparkline scores={room.timeline.scores} />
            <div className="flex items-center gap-2 text-xs font-mono flex-wrap">
              <span className={`px-2 py-0.5 rounded ${PILL_CLASS.alert}`}>{room.stats.events_red} red</span>
              <span className={`px-2 py-0.5 rounded ${PILL_CLASS.warn}`}>{room.stats.events_yellow} yellow</span>
              <span className={`px-2 py-0.5 rounded ${PILL_CLASS.dim}`}>
                {room.stats.seats_flagged}/{room.stats.seats_total} seats
              </span>
            </div>
          </button>
        ))}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-medium text-dim">Events per room</h3>
        <div className="space-y-2">
          {rooms.map((room) => (
            <div key={room.room_id} className="flex items-center gap-3">
              <span className="w-28 shrink-0 text-xs font-mono text-dim truncate">{room.label}</span>
              <div className="flex-1 h-4 bg-lane rounded overflow-hidden">
                <div
                  className="h-full bg-accent transition-all"
                  style={{ width: `${(room.stats.events_total / maxEvents) * 100}%` }}
                />
              </div>
              <span className="w-8 text-right text-xs font-mono text-text">{room.stats.events_total}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
