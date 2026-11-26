import { AccessToken } from 'livekit-server-sdk';

export const MAX_P2P_MESH_PARTICIPANTS = 6;
export const MAX_VISIBLE_SFU_TILES = 12;

export interface VoiceRoutingPolicy {
  mode: 'sfu' | 'p2p-capped';
  sfuEnabled: boolean;
  livekitUrl: string | null;
  maxP2pParticipants: number;
  maxVisibleVideoTiles: number;
}

export function isSfuConfigured(): boolean {
  return Boolean(
    process.env.LIVEKIT_URL?.trim() &&
      process.env.LIVEKIT_API_KEY?.trim() &&
      process.env.LIVEKIT_API_SECRET?.trim()
  );
}

export function getVoiceRoutingPolicy(): VoiceRoutingPolicy {
  const sfuEnabled = isSfuConfigured();
  return {
    mode: sfuEnabled ? 'sfu' : 'p2p-capped',
    sfuEnabled,
    livekitUrl: sfuEnabled ? process.env.LIVEKIT_URL!.trim() : null,
    maxP2pParticipants: MAX_P2P_MESH_PARTICIPANTS,
    maxVisibleVideoTiles: MAX_VISIBLE_SFU_TILES,
  };
}

export async function createLiveKitVoiceToken(params: {
  roomCode: string;
  participantId: string;
  participantName: string;
  canPublish: boolean;
}): Promise<{
  mode: 'sfu' | 'p2p-capped';
  url?: string;
  token?: string;
  roomName: string;
  maxP2pParticipants: number;
  maxVisibleVideoTiles: number;
}> {
  const policy = getVoiceRoutingPolicy();
  const roomName = `wt-${params.roomCode.toUpperCase()}`;

  if (!policy.sfuEnabled) {
    return {
      mode: 'p2p-capped',
      roomName,
      maxP2pParticipants: policy.maxP2pParticipants,
      maxVisibleVideoTiles: policy.maxVisibleVideoTiles,
    };
  }

  const at = new AccessToken(
    process.env.LIVEKIT_API_KEY!.trim(),
    process.env.LIVEKIT_API_SECRET!.trim(),
    {
      identity: params.participantId,
      name: params.participantName,
      ttl: '4h',
    }
  );

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: params.canPublish,
    canSubscribe: true,
    canPublishData: true,
  });

  const token = await at.toJwt();
  return {
    mode: 'sfu',
    url: policy.livekitUrl!,
    token,
    roomName,
    maxP2pParticipants: policy.maxP2pParticipants,
    maxVisibleVideoTiles: policy.maxVisibleVideoTiles,
  };
}
