import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getJobStatus, getSession } from '../lib/api';
import { useSessionContext } from '../state/SessionContext';

// Shown immediately after Start analysis. Polls getJobStatus every 500ms.
// The speed multiplier gets the most visual weight on screen, watching
// it climb is the moment that sells the product.
export default function ProcessingView() {
  const { jobId } = useParams();
  const navigate = useNavigate();
  const { setSession } = useSessionContext();
  const [status, setStatus] = useState(null);
  const doneRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const s = await getJobStatus(jobId);
      if (!alive) return;
      setStatus(s);
      if (s.status === 'complete' && !doneRef.current) {
        doneRef.current = true;
        const session = await getSession(jobId);
        setSession(session);
        navigate('/', { replace: true });
      }
    };
    tick();
    const id = setInterval(tick, 500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [jobId, navigate, setSession]);

  if (!status) {
    return (
      <div className="min-h-full flex items-center justify-center text-dim text-sm">
        Starting analysis...
      </div>
    );
  }

  return (
    <div className="min-h-full flex flex-col items-center justify-center gap-8 px-6 py-10">
      <div className="text-center space-y-1">
        <p className="text-xs font-mono text-dim uppercase tracking-wide">{status.stage}</p>
        <p className="text-7xl font-mono font-medium text-accent tabular-nums leading-none">
          {status.speedMultiplier.toFixed(0)}x
        </p>
        <p className="text-xs text-dim">realtime</p>
      </div>

      <div className="w-full max-w-md space-y-1">
        <div className="h-2 bg-lane rounded overflow-hidden">
          <div className="h-full bg-accent transition-all" style={{ width: `${status.progress * 100}%` }} />
        </div>
        <div className="flex justify-between text-xs font-mono text-dim">
          <span>{Math.round(status.elapsedS)}s elapsed</span>
          <span>
            {status.stageIndex + 1} / {status.stageCount}
          </span>
        </div>
      </div>

      {status.rooms.length > 0 && (
        <div className="w-full max-w-md space-y-2">
          {status.rooms.map((r) => (
            <div key={r.room} className="flex items-center gap-3">
              <span className="w-28 shrink-0 text-xs font-mono text-dim truncate">{r.room}</span>
              <div className="flex-1 h-1.5 bg-lane rounded overflow-hidden">
                <div className="h-full bg-calm transition-all" style={{ width: `${r.progress * 100}%` }} />
              </div>
              <span className="w-10 text-right text-xs font-mono text-dim">
                {Math.round(r.progress * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
