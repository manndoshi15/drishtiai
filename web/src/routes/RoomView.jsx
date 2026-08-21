import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSessionContext } from '../state/SessionContext';
import VideoPane from '../components/VideoPane';
import LaneTimeline from '../components/LaneTimeline';
import SeverityPanel from '../components/SeverityPanel';
import ReviewReel from '../components/ReviewReel';

// Owns all playback state. Every child below is controlled: it receives
// currentTime / selectedEventId as props and calls onSeek / onSelectEvent.
// No child keeps its own copy of playback position or selection.
export default function RoomView() {
  const { roomId } = useParams();
  const { session } = useSessionContext();
  const navigate = useNavigate();
  const room = session.rooms.find((r) => r.room_id === roomId);

  const [currentTime, setCurrentTime] = useState(0);
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [activeCameraId, setActiveCameraId] = useState(
    () => room?.cameras.find((c) => c.is_primary)?.camera_id ?? room?.cameras[0]?.camera_id,
  );
  const [reelQueue, setReelQueue] = useState(null);
  const [verdicts, setVerdicts] = useState({});

  if (!room) {
    return (
      <div className="p-6 text-dim text-sm">
        Room not found.{' '}
        <button className="text-accent underline" onClick={() => navigate('/')}>
          Back to overview
        </button>
      </div>
    );
  }

  const onSeek = (t) => setCurrentTime(Math.max(0, Math.min(room.stats.duration_s, t)));
  const onSelectEvent = (id) => setSelectedEventId(id);
  const onVerdict = (id, v) => setVerdicts((prev) => ({ ...prev, [id]: v }));

  return (
    <div className="flex h-full">
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <VideoPane
          room={room}
          currentTime={currentTime}
          selectedEventId={selectedEventId}
          activeCameraId={activeCameraId}
          onSeek={onSeek}
          onSelectEvent={onSelectEvent}
          onSetActiveCamera={setActiveCameraId}
        />
        <div className="p-4">
          <LaneTimeline
            room={room}
            currentTime={currentTime}
            selectedEventId={selectedEventId}
            onSeek={onSeek}
            onSelectEvent={onSelectEvent}
          />
        </div>
      </div>
      <SeverityPanel
        room={room}
        selectedEventId={selectedEventId}
        onSelectEvent={onSelectEvent}
        onSeek={onSeek}
        onPlayReel={setReelQueue}
      />
      {reelQueue && (
        <ReviewReel
          room={room}
          eventIds={reelQueue}
          verdicts={verdicts}
          onVerdict={onVerdict}
          onClose={() => setReelQueue(null)}
        />
      )}
    </div>
  );
}
