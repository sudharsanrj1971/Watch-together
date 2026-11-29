import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeString(value: string, maxLen: number): string {
  return value.replace(CONTROL_CHARS, '').trim().slice(0, maxLen);
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'metadata.google.internal' ||
    clean === 'metadata' ||
    clean === '0.0.0.0' ||
    clean === '::' ||
    clean.startsWith('169.254.')
  ) {
    return true;
  }
  if (process.env.NODE_ENV === 'production') {
    if (
      clean === 'localhost' ||
      clean === '::1' ||
      clean.endsWith('.local') ||
      clean.endsWith('.internal') ||
      clean.startsWith('127.') ||
      clean.startsWith('10.') ||
      clean.startsWith('192.168.') ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80:')
    ) {
      return true;
    }
    const match172 = clean.match(/^172\.(\d{1,3})\./);
    if (match172) {
      const octet = Number(match172[1]);
      if (octet >= 16 && octet <= 31) return true;
    }
  }
  return false;
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (isPrivateOrMetadataHost(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const SafeUrlSchema = z
  .string()
  .max(2048)
  .refine((v) => v === '' || isValidHttpUrl(v), {
    message: 'Only safe public http:// and https:// URLs without credentials are permitted',
  });

const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'Room code must be 6 alphanumeric characters');

const ReactionEmojiSchema = z.enum(['❤️', '😂', '🔥', '😭', '😮', '👏', '💀', '👍', '💡', '❓']);

const PartyCategorySchema = z.enum(['movie', 'sports', 'youtube', 'music', 'gaming']);
const SportKindSchema = z.enum(['cricket', 'football', 'basketball']);
const PartyGameKindSchema = z.enum([
  'truth_dare',
  'would_rather',
  'movie_trivia',
  'guess_movie',
  'quick_poll',
  'guess_song',
  'charades',
]);

export const JoinMessageSchema = z.object({
  type: z.literal('join'),
  roomCode: RoomCodeSchema.optional(),
  name: z.string().min(1).max(40),
  sessionToken: z.string().max(512).optional(),
  inviteToken: z.string().max(512).optional(),
  roomName: z.string().max(120).optional(),
  isPublic: z.boolean().optional(),
  controlMode: z.enum(['host-only', 'everyone']).optional(),
  category: PartyCategorySchema.optional(),
  maxCapacity: z.number().int().min(2).max(1000).optional(),
  waitingRoomEnabled: z.boolean().optional(),
  avatarAccent: z.string().max(32).optional(),
  statusText: z.string().max(80).optional(),
  videoUrl: SafeUrlSchema.optional(),
  videoId: z.string().max(256).optional(),
  videoTitle: z.string().max(200).optional(),
  durationSec: z.number().min(0).max(86400).optional(),
});

export const LeaveMessageSchema = z.object({
  type: z.literal('leave'),
});

export const PlayMessageSchema = z.object({
  type: z.literal('play'),
  position: z.number().min(0).max(86400),
  actionId: z.string().min(1).max(32),
  version: z.number().int().min(0),
});

export const PauseMessageSchema = z.object({
  type: z.literal('pause'),
  position: z.number().min(0).max(86400),
  actionId: z.string().min(1).max(32),
  version: z.number().int().min(0),
});

export const SeekMessageSchema = z.object({
  type: z.literal('seek'),
  position: z.number().min(0).max(86400),
  actionId: z.string().min(1).max(32),
  version: z.number().int().min(0),
});

export const RateMessageSchema = z.object({
  type: z.literal('rate'),
  rate: z.number().min(0.25).max(4),
  position: z.number().min(0).max(86400),
  actionId: z.string().min(1).max(32),
  version: z.number().int().min(0),
});

export const ResyncMessageSchema = z.object({
  type: z.literal('resync'),
  position: z.number().min(0).max(86400).optional(),
  actionId: z.string().min(1).max(32),
});

export const SyncRequestMessageSchema = z.object({
  type: z.literal('sync_request'),
});

export const BufferingMessageSchema = z.object({
  type: z.literal('buffering'),
  buffering: z.boolean(),
  position: z.number().min(0).max(86400),
});

export const PingMessageSchema = z.object({
  type: z.literal('ping'),
  t0: z.number().finite(),
  rtt: z.number().min(0).max(60000).optional(),
});

export const ChatMessageSchema = z.object({
  type: z.literal('chat'),
  text: z.string().min(1).max(1000),
  spoiler: z.boolean().optional(),
  sticker: z.string().max(48).optional(),
  replyTo: z
    .object({
      id: z.string().min(1).max(64),
      authorName: z.string().min(1).max(40),
      text: z.string().min(1).max(240),
    })
    .optional(),
});

export const ChatReactMessageSchema = z.object({
  type: z.literal('chat_react'),
  messageId: z.string().min(1).max(64),
  emoji: ReactionEmojiSchema,
});

export const PlayerReactMessageSchema = z.object({
  type: z.literal('player_react'),
  emoji: ReactionEmojiSchema,
});

export const TypingStatusMessageSchema = z.object({
  type: z.literal('typing_status'),
  isTyping: z.boolean(),
});

export const VoiceStateMessageSchema = z.object({
  type: z.literal('voice_state'),
  voiceJoined: z.boolean(),
  voiceMuted: z.boolean(),
  isSpeaking: z.boolean(),
  camEnabled: z.boolean().optional(),
});

export const ProfileUpdateMessageSchema = z.object({
  type: z.literal('profile_update'),
  name: z.string().min(1).max(40).optional(),
  avatarAccent: z.string().max(32).optional(),
  statusText: z.string().max(80).optional(),
});

export const RtcSignalMessageSchema = z.object({
  type: z.literal('rtc_signal'),
  targetMemberId: z.string().min(1).max(64),
  signal: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('offer'), sdp: z.string().min(1).max(20000) }),
    z.object({ kind: z.literal('answer'), sdp: z.string().min(1).max(20000) }),
    z.object({
      kind: z.literal('ice'),
      candidate: z.string().max(4096),
      sdpMid: z.string().max(64).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(32).nullable().optional(),
    }),
  ]),
});

export const PartyModeUpdateMessageSchema = z.object({
  type: z.literal('party_mode_update'),
  category: PartyCategorySchema.optional(),
  intermission: z.boolean().optional(),
  spoilerFree: z.boolean().optional(),
  countdownSec: z.number().int().min(0).max(30).optional(),
  sportType: SportKindSchema.optional(),
  teamA: z.string().min(1).max(40).optional(),
  teamB: z.string().min(1).max(40).optional(),
});

export const MovieRateMessageSchema = z.object({
  type: z.literal('movie_rate'),
  rating: z.number().int().min(1).max(5),
});

export const TeamVoteMessageSchema = z.object({
  type: z.literal('team_vote'),
  side: z.enum(['A', 'B']),
});

export const CelebrationTriggerMessageSchema = z.object({
  type: z.literal('celebration_trigger'),
  label: z.string().min(1).max(40),
  emoji: ReactionEmojiSchema,
});

export const PollCreateMessageSchema = z.object({
  type: z.literal('poll_create'),
  question: z.string().min(1).max(160),
  options: z.array(z.string().min(1).max(60)).min(2).max(5),
});

export const PollVoteMessageSchema = z.object({
  type: z.literal('poll_vote'),
  pollId: z.string().min(1).max(64),
  optionId: z.string().min(1).max(64),
});

export const PollCloseMessageSchema = z.object({
  type: z.literal('poll_close'),
});

export const GameActionMessageSchema = z.object({
  type: z.literal('game_action'),
  action: z.enum(['start', 'next', 'vote', 'guess', 'reveal', 'end']),
  kind: PartyGameKindSchema.optional(),
  optionIndex: z.number().int().min(0).max(10).optional(),
  guessText: z.string().max(120).optional(),
});

const THUMBNAIL_DATA_URL_REGEX = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;

export const NoteMessageSchema = z.object({
  type: z.literal('note'),
  timestampSec: z.number().min(0).max(86400),
  text: z.string().min(1).max(1200),
  thumbnailDataUrl: z
    .string()
    .max(24576)
    .refine((v) => THUMBNAIL_DATA_URL_REGEX.test(v), {
      message: 'Thumbnail must be a base64 JPEG, PNG, or WebP data URL',
    })
    .optional(),
});

export const FlagMessageSchema = z.object({
  type: z.literal('flag'),
  timestampSec: z.number().min(0).max(86400),
  topic: z.string().max(160).optional(),
  anonymous: z.boolean().optional(),
});

export const FlagUpvoteMessageSchema = z.object({
  type: z.literal('flag_upvote'),
  flagId: z.string().min(1).max(64),
});

export const HostTransferMessageSchema = z.object({
  type: z.literal('host_transfer'),
  targetMemberId: z.string().min(1).max(64),
});

export const MuteMemberMessageSchema = z.object({
  type: z.literal('mute_member'),
  targetMemberId: z.string().min(1).max(64),
  muted: z.boolean(),
});

export const RemoveMemberMessageSchema = z.object({
  type: z.literal('remove_member'),
  targetMemberId: z.string().min(1).max(64),
});

export const EndRoomMessageSchema = z.object({
  type: z.literal('end_room'),
});

export const UpdateSettingsMessageSchema = z.object({
  type: z.literal('update_settings'),
  controlMode: z.enum(['host-only', 'everyone']).optional(),
  waitForEveryone: z.boolean().optional(),
  roomName: z.string().max(120).optional(),
  isPublic: z.boolean().optional(),
  locked: z.boolean().optional(),
  maxCapacity: z.number().int().min(2).max(1000).optional(),
  waitingRoomEnabled: z.boolean().optional(),
  category: PartyCategorySchema.optional(),
});

export const RoleUpdateMessageSchema = z.object({
  type: z.literal('role_update'),
  targetMemberId: z.string().min(1).max(64),
  role: z.enum(['moderator', 'participant']),
});

export const WaitingAdmitMessageSchema = z.object({
  type: z.literal('waiting_admit'),
  targetWaitingId: z.string().min(1).max(64),
});

export const WaitingRejectMessageSchema = z.object({
  type: z.literal('waiting_reject'),
  targetWaitingId: z.string().min(1).max(64),
});

export const SyncTelemetryMessageSchema = z.object({
  type: z.literal('sync_telemetry'),
  driftMs: z.number().min(-120000).max(120000),
  rttMs: z.number().min(0).max(60000).optional(),
});

export const UpdateVideoMessageSchema = z.object({
  type: z.literal('update_video'),
  videoUrl: SafeUrlSchema,
  videoId: z.string().max(256),
  videoTitle: z.string().max(200),
  durationSec: z.number().min(0).max(86400),
});

export const QueueAddMessageSchema = z.object({
  type: z.literal('queue_add'),
  item: z.object({
    title: z.string().min(1).max(200),
    videoUrl: SafeUrlSchema,
    videoId: z.string().max(256),
    durationSec: z.number().min(0).max(86400),
    thumbnailUrl: SafeUrlSchema.optional(),
    sourceKind: z.enum(['youtube', 'mp4', 'local', 'demo']),
  }),
  playNow: z.boolean().optional(),
  playNext: z.boolean().optional(),
});

export const QueueRemoveMessageSchema = z.object({
  type: z.literal('queue_remove'),
  itemId: z.string().min(1).max(64),
});

export const QueueReorderMessageSchema = z.object({
  type: z.literal('queue_reorder'),
  fromIndex: z.number().int().min(0).max(200),
  toIndex: z.number().int().min(0).max(200),
});

export const QueuePlayIndexMessageSchema = z.object({
  type: z.literal('queue_play_index'),
  index: z.number().int().min(0).max(200),
});

export const QueueSettingsMessageSchema = z.object({
  type: z.literal('queue_settings'),
  shuffle: z.boolean().optional(),
  repeatMode: z.enum(['off', 'all', 'one']).optional(),
});

export const RequestSummaryMessageSchema = z.object({
  type: z.literal('request_summary'),
  force: z.boolean().optional(),
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  JoinMessageSchema,
  LeaveMessageSchema,
  PlayMessageSchema,
  PauseMessageSchema,
  SeekMessageSchema,
  RateMessageSchema,
  ResyncMessageSchema,
  SyncRequestMessageSchema,
  BufferingMessageSchema,
  PingMessageSchema,
  ChatMessageSchema,
  ChatReactMessageSchema,
  PlayerReactMessageSchema,
  TypingStatusMessageSchema,
  VoiceStateMessageSchema,
  ProfileUpdateMessageSchema,
  RtcSignalMessageSchema,
  PartyModeUpdateMessageSchema,
  MovieRateMessageSchema,
  TeamVoteMessageSchema,
  CelebrationTriggerMessageSchema,
  PollCreateMessageSchema,
  PollVoteMessageSchema,
  PollCloseMessageSchema,
  GameActionMessageSchema,
  NoteMessageSchema,
  FlagMessageSchema,
  FlagUpvoteMessageSchema,
  HostTransferMessageSchema,
  MuteMemberMessageSchema,
  RemoveMemberMessageSchema,
  EndRoomMessageSchema,
  UpdateSettingsMessageSchema,
  RoleUpdateMessageSchema,
  WaitingAdmitMessageSchema,
  WaitingRejectMessageSchema,
  SyncTelemetryMessageSchema,
  UpdateVideoMessageSchema,
  QueueAddMessageSchema,
  QueueRemoveMessageSchema,
  QueueReorderMessageSchema,
  QueuePlayIndexMessageSchema,
  QueueSettingsMessageSchema,
  RequestSummaryMessageSchema,
]);

export type ValidatedClientMessage = z.infer<typeof ClientMessageSchema>;

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function getHostnameFromHostHeader(hostValue: string): string {
  try {
    return new URL(`http://${hostValue}`).hostname;
  } catch {
    return hostValue.split(':')[0] ?? '';
  }
}

export interface OriginCheckerOptions {
  requireOrigin?: boolean;
  allowedExtensionIds?: string[];
  allowedOrigins?: string[];
  appUrl?: string;
}

export function createOriginChecker(
  allowSameHostOrigin = true,
  options?: OriginCheckerOptions
) {
  const extraAllowedOrigins = new Set(
    [
      ...(process.env.ALLOWED_ORIGINS ?? '').split(','),
      ...(options?.allowedOrigins ?? []),
    ]
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const allowedExtensionIds = new Set(
    [
      ...(process.env.ALLOWED_EXTENSION_IDS ?? '').split(','),
      process.env.CWS_EXTENSION_ID ?? '',
      ...(options?.allowedExtensionIds ?? []),
    ]
      .map((s) => s.trim().toLowerCase())
      .filter((id) => /^[a-p]{32}$/.test(id) || /^[a-z0-9_-]{16,64}$/.test(id))
  );

  let configuredAppOrigin: string | null = null;
  const rawAppUrl = options?.appUrl ?? process.env.APP_URL;
  if (rawAppUrl) {
    try {
      configuredAppOrigin = new URL(rawAppUrl).origin;
    } catch {
      configuredAppOrigin = null;
    }
  }

  return function isOriginAllowed(
    origin: string | undefined,
    hostOrHeaders?: string | IncomingHttpHeaders,
    checkOpts?: { requireOrigin?: boolean }
  ): boolean {
    const mustHaveOrigin =
      checkOpts?.requireOrigin ??
      options?.requireOrigin ??
      (process.env.NODE_ENV === 'production' && process.env.ALLOW_ORIGINLESS_WS !== 'true');

    if (!origin) {
      return !mustHaveOrigin;
    }

    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }

    if (parsed.protocol === 'chrome-extension:') {
      const extId = parsed.hostname.toLowerCase();
      if (!extId) return false;
      if (allowedExtensionIds.has(extId)) return true;
      if (extraAllowedOrigins.has(origin)) return true;
      return false;
    }

    if (extraAllowedOrigins.has(origin) || extraAllowedOrigins.has(parsed.origin)) {
      return true;
    }

    if (configuredAppOrigin && parsed.origin === configuredAppOrigin) {
      return true;
    }

    if (!allowSameHostOrigin) {
      return false;
    }

    const candidateHosts: string[] = [];
    if (typeof hostOrHeaders === 'string') {
      if (hostOrHeaders) candidateHosts.push(hostOrHeaders);
    } else if (hostOrHeaders) {
      if (typeof hostOrHeaders.host === 'string' && hostOrHeaders.host) {
        candidateHosts.push(hostOrHeaders.host);
      }
      const forwarded = hostOrHeaders['x-forwarded-host'];
      if (typeof forwarded === 'string') {
        for (const h of forwarded.split(',')) {
          const trimmed = h.trim();
          if (trimmed) candidateHosts.push(trimmed);
        }
      } else if (Array.isArray(forwarded)) {
        for (const h of forwarded) {
          if (h) candidateHosts.push(h.trim());
        }
      }
    }

    for (const host of candidateHosts) {
      if (parsed.host === host) return true;
      const candidateHostname = getHostnameFromHostHeader(host).toLowerCase();
      if (
        parsed.hostname.toLowerCase() === candidateHostname &&
        ((host === `${candidateHostname}:443` && parsed.protocol === 'https:') ||
          (host === `${candidateHostname}:80` && parsed.protocol === 'http:'))
      ) {
        return true;
      }
      if (isLoopbackHostname(parsed.hostname) && isLoopbackHostname(candidateHostname)) {
        return true;
      }
    }

    return false;
  };
}
