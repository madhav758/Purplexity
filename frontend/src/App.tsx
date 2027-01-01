import React, { useSyncExternalStore } from 'react'
import { BrowserRouter, Routes, Route, useParams } from "react-router-dom";
import Auth from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Conversations from './pages/Conversations';
import { isWaiting, onWaitingChange } from './lib/backend';
function ConversationWrapper() {
  const { conversationId } = useParams();
  return <Conversations key={conversationId} />
}

function WakingNotice() {
  const waiting = useSyncExternalStore(onWaitingChange, isWaiting);
  return waiting && (
    <p role="status" className="fixed top-4 left-1/2 -translate-x-1/2 z-50 m-0 px-4 py-2 rounded-full text-sm"
      style={{ color: "hsl(0 0% 92%)", background: "hsl(260 30% 18%)", border: "1px solid rgba(139,92,246,0.45)" }}>
      Waking up the server. This can take a minute.
    </p>
  );
}

function App() {
  return (
    <div className="dark w-full min-h-screen">
      <WakingNotice />
      <BrowserRouter>
        <Routes>
          <Route path="/auth" element={<Auth />} />
          <Route path="/" element={<Dashboard />} />
          <Route path="/conversation/:conversationId" element={<ConversationWrapper />} />
        </Routes>
      </BrowserRouter>
    </div>
  )
}

export default App