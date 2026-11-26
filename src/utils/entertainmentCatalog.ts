import type {
  PartyCategory,
  ReactionEmoji,
  VideoSourceKind,
} from '../../extension/src/shared/types.ts';

export interface CuratedStreamItem {
  id: string;
  title: string;
  subtitle: string;
  category: PartyCategory;
  videoUrl: string;
  videoId: string;
  durationSec: number;
  thumbnailUrl?: string;
  sourceKind: VideoSourceKind;
}

export const PARTY_REACTIONS: ReactionEmoji[] = ['❤️', '😂', '🔥', '😭', '😮', '👏', '💀', '👍'];

export const CATEGORY_META: Record<
  PartyCategory,
  { label: string; tagline: string; accent: string; badge: string }
> = {
  movie: {
    label: 'Movie Night',
    tagline: 'Sync countdown, intermission breaks, star ratings & spoiler-safe chat',
    accent: '#8B5CF6',
    badge: 'Cinema',
  },
  sports: {
    label: 'Live Sports',
    tagline: 'Team supporter badges, live match polls & instant goal/wicket bursts',
    accent: '#10B981',
    badge: 'Matchday',
  },
  youtube: {
    label: 'YouTube & Viral',
    tagline: 'Queue viral drops, funny compilations & reaction marathons',
    accent: '#EF4444',
    badge: 'Trending',
  },
  music: {
    label: 'Music Party',
    tagline: 'Shared DJ queue, live beat visualizer & lyric singalong vibes',
    accent: '#3B82F6',
    badge: 'DJ Lounge',
  },
  gaming: {
    label: 'Gaming Hangout',
    tagline: 'Highlights, speedruns, trivia & co-op voice lounge',
    accent: '#F59E0B',
    badge: 'Arcade',
  },
};

export const CHAT_STICKERS = [
  { id: 'popcorn', label: 'Pass the Popcorn', emoji: '🍿' },
  { id: 'cinema', label: 'Absolute Cinema', emoji: '🎬' },
  { id: 'goat', label: 'GOAT Moment', emoji: '🐐' },
  { id: 'plot-twist', label: 'Plot Twist!', emoji: '🤯' },
  { id: 'goal', label: 'GG / Clutch!', emoji: '🏆' },
  { id: 'vibe', label: 'Peak Vibes', emoji: '🎧' },
] as const;

export const DEFAULT_BIG_BUCK_BUNNY_URL =
  'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';

export const CURATED_STREAMS: CuratedStreamItem[] = [
  {
    id: 'bbb-movie',
    title: 'Big Buck Bunny (Blender Open Movie)',
    subtitle: '4K / HD Creative Commons animated comedy short',
    category: 'movie',
    videoUrl: DEFAULT_BIG_BUCK_BUNNY_URL,
    videoId: 'big-buck-bunny',
    durationSec: 596,
    thumbnailUrl: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
    sourceKind: 'mp4',
  },
  {
    id: 'sintel-movie',
    title: 'Sintel — Fantasy Short Film',
    subtitle: 'Blender Foundation open cinema adventure',
    category: 'movie',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
    videoId: 'sintel-short',
    durationSec: 888,
    sourceKind: 'mp4',
  },
  {
    id: 'tears-steel',
    title: 'Tears of Steel — Sci-Fi Short',
    subtitle: 'Live-action & VFX sci-fi film',
    category: 'movie',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
    videoId: 'tears-of-steel',
    durationSec: 734,
    sourceKind: 'mp4',
  },
  {
    id: 'yt-trailer-bbb',
    title: 'Big Buck Bunny 60fps (YouTube)',
    subtitle: 'Synchronized YouTube player demo',
    category: 'youtube',
    videoUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    videoId: 'aqz-KE-bpKQ',
    durationSec: 634,
    thumbnailUrl: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
    sourceKind: 'youtube',
  },
  {
    id: 'lofi-party',
    title: 'Lofi Synth & Chill Beats (YouTube)',
    subtitle: 'Ambient music lounge radio stream',
    category: 'music',
    videoUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    videoId: 'jfKfPfyJRdk',
    durationSec: 1800,
    thumbnailUrl: 'https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg',
    sourceKind: 'youtube',
  },
  {
    id: 'elephants-dream',
    title: 'Elephants Dream (Surreal Animation)',
    subtitle: 'Classic open-source animated film',
    category: 'gaming',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
    videoId: 'elephants-dream',
    durationSec: 653,
    sourceKind: 'mp4',
  },
];

export interface SavedFriend {
  id: string;
  name: string;
  code: string;
  status: string;
  accent: string;
}

export interface SavedPlaylist {
  id: string;
  name: string;
  createdAt: number;
  items: Array<{
    title: string;
    videoUrl: string;
    videoId: string;
    durationSec: number;
    thumbnailUrl?: string;
    sourceKind: VideoSourceKind;
  }>;
}

export interface RecentRoomEntry {
  roomCode: string;
  roomName: string;
  category: PartyCategory;
  lastVisitedAt: number;
}

let sharedAudioCtx: AudioContext | null = null;

export function playReactionPopSound(emoji: ReactionEmoji): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    const freqMap: Partial<Record<ReactionEmoji, number>> = {
      '❤️': 587,
      '🔥': 659,
      '😂': 740,
      '👏': 523,
      '😮': 494,
      '😭': 392,
      '💀': 349,
      '👍': 622,
    };
    const baseFreq = freqMap[emoji] ?? 540;
    const now = sharedAudioCtx.currentTime;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  } catch {
    // ignore audio autoplay restrictions
  }
}
