export type ActivePlayerMode = 'html5' | 'youtube' | 'virtual';

export interface Html5PlayVideoLike {
  paused: boolean;
  ended: boolean;
  muted: boolean;
  readyState: number;
  currentTime: number;
  playbackRate: number;
  duration: number;
  seeking?: boolean;
  play(): Promise<void> | undefined;
  pause(): void;
}

export function resolvePlayerMode(opts: {
  isYouTube: boolean;
  hasExternalVideo: boolean;
}): ActivePlayerMode {
  if (opts.isYouTube) return 'youtube';
  if (opts.hasExternalVideo) return 'html5';
  return 'virtual';
}

export function canSeekHtml5Video(video: Pick<Html5PlayVideoLike, 'readyState'>): boolean {
  return video.readyState >= 1;
}

export function shouldSeekVideo(
  currentTimeSec: number,
  targetSec: number,
  thresholdSec = 0.25
): boolean {
  if (!Number.isFinite(targetSec) || targetSec < 0) return false;
  if (!Number.isFinite(currentTimeSec)) return true;
  return Math.abs(currentTimeSec - targetSec) > thresholdSec;
}

export async function playHtml5WithAutoplayFallback(
  video: Html5PlayVideoLike,
  callbacks?: {
    onUnmutedPlayStarted?: () => void;
    onMutedFallbackStarted?: () => void;
    onAutoplayBlocked?: () => void;
  }
): Promise<'playing' | 'muted_fallback' | 'blocked'> {
  const wasMuted = video.muted;
  try {
    await Promise.resolve(video.play());
    callbacks?.onUnmutedPlayStarted?.();
    return 'playing';
  } catch {
    if (!wasMuted) {
      try {
        video.muted = true;
        await Promise.resolve(video.play());
        callbacks?.onMutedFallbackStarted?.();
        return 'muted_fallback';
      } catch {
        video.muted = false;
      }
    }
    callbacks?.onAutoplayBlocked?.();
    return 'blocked';
  }
}
