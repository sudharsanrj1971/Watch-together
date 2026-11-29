import type { RoomSnapshot, TypingUser } from './types.ts';

const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeText(input: string, maxLength = 500): string {
  return input
    .replace(CONTROL_CHAR_REGEX, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeDisplayName(input: string): string {
  const cleaned = sanitizeText(input, 32).replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : 'Student';
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const THUMBNAIL_DATA_URL_REGEX = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;

export function isSafeThumbnailDataUrl(value: string | undefined): value is string {
  return Boolean(value && value.length <= 24576 && THUMBNAIL_DATA_URL_REGEX.test(value));
}

export function sanitizeWsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:') parsed.protocol = 'ws:';
    if (parsed.protocol === 'https:') parsed.protocol = 'wss:';
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return null;
    }
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = '/ws';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function deriveHttpBaseFromWs(wsUrl: string): string {
  const parsed = new URL(wsUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  parsed.pathname = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}

export function formatTimestamp(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatTypingStatus(typingUsers: TypingUser[]): string | null {
  if (typingUsers.length === 0) return null;
  if (typingUsers.length === 1) {
    return `${typingUsers[0].name} is typing`;
  }
  if (typingUsers.length === 2) {
    return `${typingUsers[0].name} and ${typingUsers[1].name} are typing`;
  }
  const others = typingUsers.length - 2;
  return `${typingUsers[0].name}, ${typingUsers[1].name}, and ${others} ${
    others === 1 ? 'other' : 'others'
  } are typing`;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    if (host.includes('youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return parts[1];
      }
    }
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      if (id) return id;
    }
  } catch {
    return null;
  }
  return null;
}

export function escapeMarkdown(input: string): string {
  return sanitizeText(input, 1200)
    .replace(/<[^>]*>/g, '')
    .replace(/([\\`*_{}[\]()#+\-!>|])/g, '\\$1')
    .replace(/\r?\n/g, ' ');
}

export function buildMarkdownExport(snapshot: RoomSnapshot): string {
  const lines: string[] = [];
  const title = escapeMarkdown(snapshot.state.videoTitle || 'Watch Together Session');
  lines.push(`# Watch Together Notes — ${title}`);
  lines.push('');
  lines.push(`- **Room Code**: \`${escapeMarkdown(snapshot.roomCode)}\``);
  if (snapshot.state.videoUrl && isSafeHttpUrl(snapshot.state.videoUrl)) {
    lines.push(`- **Video**: \`${snapshot.state.videoUrl.replace(/[`\s]/g, '')}\``);
  }
  lines.push(
    `- **Participants**: ${snapshot.members.map((m) => escapeMarkdown(m.name)).join(', ') || 'None'}`
  );
  lines.push(`- **Exported**: ${new Date().toISOString()}`);
  lines.push('');

  lines.push('## Shared Timestamped Notes');
  lines.push('');
  if (snapshot.notes.length === 0) {
    lines.push('_No notes recorded in this session._');
  } else {
    const sortedNotes = [...snapshot.notes].sort((a, b) => a.timestampSec - b.timestampSec);
    for (const note of sortedNotes) {
      const thumbTag = isSafeThumbnailDataUrl(note.thumbnailDataUrl) ? ' _(frame attached)_' : '';
      lines.push(
        `- **[${formatTimestamp(note.timestampSec)}]** _(${escapeMarkdown(note.authorName)})_${thumbTag}: ${escapeMarkdown(note.text)}`
      );
    }
  }
  lines.push('');

  lines.push('## Doubt Flags');
  lines.push('');
  if (snapshot.flags.length === 0) {
    lines.push('_No doubt flags recorded._');
  } else {
    const sortedFlags = [...snapshot.flags].sort((a, b) => a.timestampSec - b.timestampSec);
    for (const flag of sortedFlags) {
      const topicSuffix = flag.topic ? ` — ${escapeMarkdown(flag.topic)}` : '';
      lines.push(
        `- **[${formatTimestamp(flag.timestampSec)}]** Flagged by ${escapeMarkdown(flag.authorName)}${topicSuffix}`
      );
    }
  }
  lines.push('');

  if (snapshot.summary) {
    lines.push('## AI Session Summary');
    lines.push('');
    lines.push('### Key Points');
    for (const point of snapshot.summary.keyPoints) {
      lines.push(`- ${escapeMarkdown(point)}`);
    }
    lines.push('');

    if (snapshot.summary.struggleTopics.length > 0) {
      lines.push('### Topics People Struggled With');
      for (const item of snapshot.summary.struggleTopics) {
        lines.push(
          `- **[${formatTimestamp(item.timestampSec)}]** **${escapeMarkdown(item.topic)}** (${item.flagCount} flags): ${escapeMarkdown(item.reason)}`
        );
      }
      lines.push('');
    }

    lines.push('### Revision Checklist');
    for (const item of snapshot.summary.revisionChecklist) {
      lines.push(`- [ ] ${escapeMarkdown(item)}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
