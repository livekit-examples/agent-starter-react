'use client';

import { useState } from 'react';
import { useTheme } from 'next-themes';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { useAgent, useSessionContext } from '@livekit/components-react';
import { AgentSessionView_01 } from '@/components/agents-ui/blocks/agent-session-view-01';
import { WelcomeView } from '@/components/app/welcome-view';
import { VisionSession } from './vision/vision-session';

const MotionWelcomeView = motion.create(WelcomeView);
const MotionSessionView = motion.create(AgentSessionView_01);

const VIEW_MOTION_PROPS = {
  variants: {
    visible: {
      opacity: 1,
    },
    hidden: {
      opacity: 0,
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
  transition: {
    duration: 0.5,
    ease: 'linear',
  },
};

interface ViewControllerProps {
  admin?: boolean;
  isVideoInputSupported: boolean;
  visionEnabled: boolean;
  textOnly: boolean;
  onTextOnlyChange: (value: boolean) => void;
}

export function ViewController({
  admin,
  isVideoInputSupported,
  visionEnabled,
  textOnly,
  onTextOnlyChange,
}: ViewControllerProps) {
  const [joining, setJoining] = useState(false);
  const { isConnected, start, end } = useSessionContext();
  const agent = useAgent();
  const { resolvedTheme } = useTheme();

  async function join() {
    setJoining(true);
    try {
      await start(visionEnabled || textOnly ? { tracks: {} } : {});
    } catch (err) {
      await end();
      toast.error(err instanceof Error ? err.message : 'Could not join the session.');
    } finally {
      setJoining(false);
    }
  }

  return (
    <AnimatePresence mode="wait">
      {/* Welcome view */}
      {!isConnected && (
        <MotionWelcomeView
          admin={admin}
          key="welcome"
          {...VIEW_MOTION_PROPS}
          joining={joining}
          startButtonText={joining ? 'Connecting…' : visionEnabled ? 'Join queue' : 'Start call'}
          visionEnabled={visionEnabled}
          textOnly={textOnly}
          onTextOnlyChange={onTextOnlyChange}
          onStartCall={join}
        />
      )}
      {/* Session view */}
      {isConnected && visionEnabled && <VisionSession key="vision" textOnly={textOnly} />}
      {isConnected && !visionEnabled && (
        <MotionSessionView
          key="session-view"
          {...VIEW_MOTION_PROPS}
          preConnectMessage={
            agent.isConnected ? 'Agent is listening, ask it a question' : 'Waiting for agent'
          }
          controls={{
            leave: true,
            microphone: true,
            chat: true,
            camera: isVideoInputSupported,
            screenShare: isVideoInputSupported,
          }}
          isPreConnectBufferEnabled={true}
          themeMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
          className="fixed inset-0"
        />
      )}
    </AnimatePresence>
  );
}
