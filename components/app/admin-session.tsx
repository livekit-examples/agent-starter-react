'use client';

import { useEffect, useState } from 'react';
import { App } from './app';

export function AdminSession({ deployment }: { deployment?: string }) {
  const [key, setKey] = useState('');
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (!fragment) return;
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search
    );
    setKey(fragment);
  }, []);

  if (!key) {
    return (
      <main className="grid h-svh place-content-center px-4 text-center">
        Open your private admin link to join.
      </main>
    );
  }
  return (
    <App
      adminKey={key}
      tokenEndpoint="/api/token?admin=1"
      agentName="vision-agent"
      deployment={deployment}
      isVideoInputSupported
    />
  );
}
