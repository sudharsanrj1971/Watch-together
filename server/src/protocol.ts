import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeString(value: string, maxLen: number): string {
  return value.replace(CONTROL_CHARS, '').trim().slice(0, maxLen);
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const SafeUrlSchema = z
  .string()
  .max(2048)
  .refine((v) => v === '' || isValidHttpUrl(v), {
    message: 'Only http:// and https:// URLs are permitted',
  });

const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'Room code must be 6 alphanumeric characters');

const ReactionEmojiSchema = z.enum(['👍', '💡', '❓', '🔥']);

export const JoinMessageSchema = z.object({
  type: z.literal('join'),
  roomCode: RoomCodeSchema.optional(),
  name: z.string().min(1).max(40),
  sessionToken: z.string().max(128).optional(),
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
});

export const ChatReactMessageSchema = z.object({
  type: z.literal('chat_react'),
  messageId: z.string().min(1).max(64),
  emoji: ReactionEmojiSchema,
});

export const TypingStatusMessageSchema = z.object({
  type: z.literal('typing_status'),
  isTyping: z.boolean(),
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

export const UpdateSettingsMessageSchema = z.object({
  type: z.literal('update_settings'),
  controlMode: z.enum(['host-only', 'everyone']).optional(),
  waitForEveryone: z.boolean().optional(),
});

export const UpdateVideoMessageSchema = z.object({
  type: z.literal('update_video'),
  videoUrl: SafeUrlSchema,
  videoId: z.string().max(256),
  videoTitle: z.string().max(200),
  durationSec: z.number().min(0).max(86400),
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
  BufferingMessageSchema,
  PingMessageSchema,
  ChatMessageSchema,
  ChatReactMessageSchema,
  TypingStatusMessageSchema,
  NoteMessageSchema,
  FlagMessageSchema,
  FlagUpvoteMessageSchema,
  HostTransferMessageSchema,
  UpdateSettingsMessageSchema,
  UpdateVideoMessageSchema,
  RequestSummaryMessageSchema,
]);

export type ValidatedClientMessage = z.infer<typeof ClientMessageSchema>;

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function isTrustedPreviewHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase();
  return clean.endsWith('.run.app') || clean.endsWith('.aistudio.google.com');
}

function getHostnameFromHostHeader(hostValue: string): string {
  try {
    return new URL(`http://${hostValue}`).hostname;
  } catch {
    return hostValue.split(':')[0] ?? '';
  }
}

export function createOriginChecker(allowSameHostOrigin = true) {
  const extraAllowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let configuredAppOrigin: string | null = null;
  if (process.env.APP_URL) {
    try {
      configuredAppOrigin = new URL(process.env.APP_URL).origin;
    } catch {
      configuredAppOrigin = null;
    }
  }

  return function isOriginAllowed(
    origin: string | undefined,
    hostOrHeaders?: string | IncomingHttpHeaders
  ): boolean {
    if (!origin) return true;
    if (origin.startsWith('chrome-extension://')) return true;
    if (extraAllowedOrigins.includes(origin)) return true;

    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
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
      if (isLoopbackHostname(parsed.hostname) && isLoopbackHostname(getHostnameFromHostHeader(host))) {
        return true;
      }
    }

    if (parsed.protocol === 'https:' && isTrustedPreviewHostname(parsed.hostname)) {
      return true;
    }

    return false;
  };
}
