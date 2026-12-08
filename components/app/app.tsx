'use client';

import { useMemo, useState } from 'react';
import { TokenSource } from 'livekit-client';
import { useSession } from '@livekit/components-react';
import { WarningIcon } from '@phosphor-icons/react/dist/ssr';
import { AgentSessionProvider } from '@/components/agents-ui/agent-session-provider';
import { StartAudioButton } from '@/components/agents-ui/start-audio-button';
import { ViewController } from '@/components/app/view-controller';
import { Toaster } from '@/components/ui/sonner';
import { useAgentErrors } from '@/hooks/useAgentErrors';
import { useDebugMode } from '@/hooks/useDebug';

const IN_DEVELOPMENT = process.env.NODE_ENV !== 'production';

function AppSetup() {
  useDebugMode({ enabled: IN_DEVELOPMENT });
  useAgentErrors();

  return null;
}

interface AppProps {
  adminKey?: string;
  tokenServerId?: string;
  tokenEndpoint: string;
  agentName?: string;
  deployment?: string;
  isVideoInputSupported: boolean;
}

export function App({
  adminKey,
  tokenServerId,
  tokenEndpoint,
  agentName,
  deployment,
  isVideoInputSupported,
}: AppProps) {
  const tokenSource = useMemo(
    () =>
      tokenServerId
        ? TokenSource.developmentTokenServer(tokenServerId)
        : TokenSource.endpoint(
            tokenEndpoint,
            adminKey ? { headers: { Authorization: `Bearer ${adminKey}` } } : {}
          ),
    [tokenServerId, tokenEndpoint, adminKey]
  );

  const visionEnabled = isVideoInputSupported && agentName === 'vision-agent';
  const [textOnly, setTextOnly] = useState(false);
  const session = useSession(
    tokenSource,
    agentName
      ? {
          agentName,
          ...(deployment && { deployment }),
          ...(textOnly && { agentMetadata: 'text-video' }),
        }
      : undefined
  );

  return (
    <AgentSessionProvider session={session}>
      <AppSetup />
      <main className="grid h-svh grid-cols-1 place-content-center">
        <ViewController
          admin={!!adminKey}
          isVideoInputSupported={isVideoInputSupported}
          visionEnabled={visionEnabled}
          textOnly={textOnly}
          onTextOnlyChange={setTextOnly}
        />
      </main>
      <StartAudioButton label="Start Audio" />
      <Toaster
        icons={{
          warning: <WarningIcon weight="bold" />,
        }}
        position="top-center"
        className="toaster group"
        style={
          {
            '--normal-bg': 'var(--popover)',
            '--normal-text': 'var(--popover-foreground)',
            '--normal-border': 'var(--border)',
          } as React.CSSProperties
        }
      />
    </AgentSessionProvider>
  );
}
