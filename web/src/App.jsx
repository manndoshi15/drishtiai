import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionContext } from './state/SessionContext';
import UploadView from './routes/UploadView';
import ProcessingView from './routes/ProcessingView';
import Shell from './routes/Shell';
import SessionOverview from './routes/SessionOverview';
import RoomView from './routes/RoomView';

// App owns session + routing. Upload and Processing are full-bleed
// standalone screens (no Shell chrome, there is no session context yet
// to show). Shell wraps the post-session routes and itself redirects to
// /upload when no session exists.
export default function App() {
  const [session, setSession] = useState(null);

  return (
    <SessionContext.Provider value={{ session, setSession }}>
      <BrowserRouter>
        <Routes>
          <Route path="/upload" element={<UploadView />} />
          <Route path="/processing/:jobId" element={<ProcessingView />} />
          <Route element={<Shell />}>
            <Route path="/" element={<SessionOverview />} />
            <Route path="/room/:roomId" element={<RoomView />} />
          </Route>
          <Route path="*" element={<Navigate to="/upload" replace />} />
        </Routes>
      </BrowserRouter>
    </SessionContext.Provider>
  );
}
