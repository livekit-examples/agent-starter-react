import { App } from '@/components/app/app';
import { AppHeader } from '@/components/app/app-header';

// The shared Vision room needs the server-issued viewer grants from /api/token.
const sharedVision =
  (process.env.AGENT_NAME ?? 'vision-agent') === 'vision-agent' &&
  !!(process.env.LIVEKIT_URL || process.env.LIVEKIT_TOKEN_SERVER_ID || process.env.AGENT_NAME);
const tokenServerId = sharedVision ? undefined : process.env.LIVEKIT_TOKEN_SERVER_ID;
const isHomepageAgent = !sharedVision && !tokenServerId && !process.env.LIVEKIT_URL;
const tokenEndpoint = isHomepageAgent
  ? 'https://livekit.com/api/homepage-agent/token'
  : '/api/token';

export default function Page() {
  return (
    <>
      <AppHeader visionEnabled={sharedVision} />
      <App
        tokenServerId={tokenServerId}
        tokenEndpoint={tokenEndpoint}
        agentName={process.env.AGENT_NAME ?? (isHomepageAgent ? undefined : 'vision-agent')}
        deployment={process.env.AGENT_DEPLOYMENT}
        isVideoInputSupported={!isHomepageAgent}
      />
    </>
  );
}
