import { NextResponse } from 'next/server';
import {
  AccessToken,
  type AccessTokenOptions,
  RoomConfiguration,
  type VideoGrant,
} from 'livekit-server-sdk';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

type ConnectionDetails = {
  serverUrl: string;
  roomName: string;
  participantName: string;
  participantToken: string;
};

// NOTE: you are expected to define the following environment variables in `.env.local`:
const API_KEY = process.env.LIVEKIT_API_KEY;
const API_SECRET = process.env.LIVEKIT_API_SECRET;
const LIVEKIT_URL = process.env.LIVEKIT_URL;

// don't cache the results
export const revalidate = 0;

export async function POST(req: Request) {
  const production = process.env.VERCEL_ENV === 'production';
  const mode = process.env.LIVEKIT_TOKEN_AUTH;
  const enabled = production
    ? mode === 'public' || mode === 'vercel'
    : process.env.NODE_ENV === 'development' || process.env.IS_VERCEL_PREVIEW === 'true';
  if (!enabled) {
    return new NextResponse('Room token issuance is disabled.', { status: 403 });
  }

  try {
    if (LIVEKIT_URL === undefined) {
      throw new Error('LIVEKIT_URL is not defined');
    }
    if (API_KEY === undefined) {
      throw new Error('LIVEKIT_API_KEY is not defined');
    }
    if (API_SECRET === undefined) {
      throw new Error('LIVEKIT_API_SECRET is not defined');
    }

    // Parse room config from request body.
    const body = await req.json();
    let roomConfig: RoomConfiguration;
    const agentName = process.env.AGENT_NAME ?? 'vision-agent';
    const shared = agentName === 'vision-agent';
    const admin = new URL(req.url).searchParams.get('admin') === '1';
    if (admin) {
      const expected = process.env.VISION_ADMIN_LINK_SHA256 ?? '';
      const bearer = req.headers
        .get('authorization')
        ?.match(/^Bearer ([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})$/i);
      if (
        !shared ||
        !/^[a-f0-9]{64}$/i.test(expected) ||
        !bearer ||
        !timingSafeEqual(
          createHash('sha256').update(bearer[1].toLowerCase()).digest(),
          Buffer.from(expected, 'hex')
        )
      ) {
        return new NextResponse('Invalid admin link.', { status: 401 });
      }
    }
    const textOnly = body?.room_config?.agents?.[0]?.metadata === 'text-video';
    if (shared) {
      roomConfig = new RoomConfiguration({
        agents: [{ agentName, deployment: process.env.AGENT_DEPLOYMENT, metadata: 'vision-queue' }],
      });
    } else if (production) {
      roomConfig = new RoomConfiguration({
        agents: [
          {
            agentName: process.env.AGENT_NAME || 'vision-agent',
            metadata: textOnly ? 'text-video' : '',
          },
        ],
      });
    } else {
      roomConfig = RoomConfiguration.fromJson(body?.room_config ?? {}, {
        ignoreUnknownFields: true,
      });
    }

    // Generate participant token
    const participantName = 'user';
    // Only this issuer assigns the reserved prefix used by the Vision Agent.
    const participantIdentity = `${admin ? 'vision_admin_' : 'voice_assistant_user_'}${randomUUID()}`;
    const roomName = shared
      ? process.env.VISION_ROOM_NAME ||
        `vision-public-${process.env.VERCEL_ENV || process.env.NODE_ENV}-${process.env.AGENT_DEPLOYMENT || 'default'}`
      : `voice_assistant_room_${randomUUID()}`;

    const participantToken = await createParticipantToken(
      {
        identity: participantIdentity,
        name: participantName,
        ...(shared && { attributes: { 'vision.input': textOnly ? 'text' : 'voice' } }),
      },
      roomName,
      roomConfig,
      shared
    );

    // Return connection details
    const data: ConnectionDetails = {
      serverUrl: LIVEKIT_URL,
      roomName,
      participantName,
      participantToken,
    };
    const headers = new Headers({
      'Cache-Control': 'no-store',
    });
    return NextResponse.json(data, { headers });
  } catch (error) {
    if (error instanceof Error) {
      console.error(error);
      return new NextResponse(error.message, { status: 500 });
    }
  }
}

function createParticipantToken(
  userInfo: AccessTokenOptions,
  roomName: string,
  roomConfig: RoomConfiguration | undefined,
  shared: boolean
): Promise<string> {
  const at = new AccessToken(API_KEY, API_SECRET, {
    ...userInfo,
    ttl: '15m',
  });
  const grant: VideoGrant = {
    room: roomName,
    roomJoin: true,
    canPublish: !shared,
    canPublishData: !shared,
    ...(shared && { canUpdateOwnMetadata: true, canManageAgentSession: false }),
    canSubscribe: true,
  };
  at.addGrant(grant);

  if (roomConfig) {
    at.roomConfig = roomConfig;
  }

  return at.toJwt();
}
