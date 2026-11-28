import type { VideoSourceKind } from '../../extension/src/shared/types.ts';

export interface ParsedVideoSource {
  valid: boolean;
  sourceKind?: VideoSourceKind;
  videoUrl: string;
  videoId: string;
  title: string;
  thumbnailUrl?: string;
  durationSec: number;
  error?: string;
}

export const UNSUPPORTED_SOURCE_ERROR =
  "This source isn't supported — try a direct MP4 or YouTube link";

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{6,15}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v');
        return v && /^[A-Za-z0-9_-]{6,15}$/.test(v) ? v : null;
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return /^[A-Za-z0-9_-]{6,15}$/.test(parts[1]) ? parts[1] : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isDirectVideoFileUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const path = parsed.pathname.toLowerCase();
    return (
      path.endsWith('.mp4') ||
      path.endsWith('.webm') ||
      path.endsWith('.ogg') ||
      path.endsWith('.ogv') ||
      path.endsWith('.mov') ||
      path.endsWith('.m4v') ||
      parsed.searchParams.get('mime')?.startsWith('video/') === true
    );
  } catch {
    return false;
  }
}

export function validateVideoSourceUrl(rawInput: string): ParsedVideoSource {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      videoUrl: '',
      videoId: '',
      title: '',
      durationSec: 0,
      error: UNSUPPORTED_SOURCE_ERROR,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      videoUrl: '',
      videoId: '',
      title: '',
      durationSec: 0,
      error: UNSUPPORTED_SOURCE_ERROR,
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      videoUrl: '',
      videoId: '',
      title: '',
      durationSec: 0,
      error: UNSUPPORTED_SOURCE_ERROR,
    };
  }

  const ytId = extractYouTubeVideoId(trimmed);
  if (ytId) {
    return {
      valid: true,
      sourceKind: 'youtube',
      videoUrl: `https://www.youtube.com/watch?v=${ytId}`,
      videoId: ytId,
      title: `YouTube · ${ytId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      durationSec: 600,
    };
  }

  if (isDirectVideoFileUrl(trimmed)) {
    const filename = parsed.pathname.split('/').filter(Boolean).pop() || 'Direct Video Stream';
    const cleanTitle = decodeURIComponent(filename).replace(/\.(mp4|webm|ogg|ogv|mov|m4v)$/i, '');
    return {
      valid: true,
      sourceKind: 'mp4',
      videoUrl: trimmed,
      videoId: trimmed,
      title: cleanTitle || 'Direct MP4 Stream',
      durationSec: 596,
    };
  }

  return {
    valid: false,
    videoUrl: '',
    videoId: '',
    title: '',
    durationSec: 0,
    error: UNSUPPORTED_SOURCE_ERROR,
  };
}

export function extractInviteFromInput(raw: string): { roomCode: string; inviteToken?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[A-Za-z0-9]{6}$/.test(trimmed)) {
    return { roomCode: trimmed.toUpperCase() };
  }
  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get('room');
    if (param && /^[A-Za-z0-9]{6}$/.test(param.trim())) {
      const invite = parsed.searchParams.get('invite')?.trim() || undefined;
      return { roomCode: param.trim().toUpperCase(), inviteToken: invite };
    }
  } catch {
    // ignore URL parse error
  }
  return null;
}

export function extractRoomCodeFromInput(raw: string): string | null {
  return extractInviteFromInput(raw)?.roomCode ?? null;
}
