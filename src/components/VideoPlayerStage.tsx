import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AudioLines,
  Captions,
  Coffee,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  Repeat,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { formatTimestamp } from '../../extension/src/shared/sanitize.ts';
import { PLAYER_SPEED_OPTIONS } from '../../extension/src/shared/syncEngine.ts';
import type {
  ConnectionPhase,
  PartyCategory,
  ReactionEmoji,
  RoomMember,
  RoomSnapshot,
  SyncMetrics,
} from '../../extension/src/shared/types.ts';
import type {
  CelebrationBurst,
  ExternalPlayerBridge,
  FloatingReaction,
} from '../hooks/useStudySyncClient.ts';
import {
  PARTY_REACTIONS,
  playReactionPopSound,
  type CuratedStreamItem,
} from '../utils/entertainmentCatalog.ts';
import { extractYouTubeVideoId } from '../utils/videoSource.ts';
import {
  clampNumber,
  computeProgressPct,
  formatPlayerClock,
  isValidDuration,
  pointerClientXToTimeSec,
  type BufferedSegmentPct,
} from '../utils/timeline.ts';
import { PartyStageCanvas } from './PartyStageCanvas.tsx';

interface VideoPlayerStageProps {
  snapshot: RoomSnapshot | null;
  phase: ConnectionPhase;
  metrics: SyncMetrics;
  currentTimeSec: number;
  bufferedSec: number;
  bufferedRanges: BufferedSegmentPct[];
  durationSec: number;
  durationValid: boolean;
  mediaEnded: boolean;
  mediaError: string | null;
  autoplayMuted?: boolean;
  autoplayBlocked?: boolean;
  canControl: boolean;
  localFileUrl: string | null;
  theaterMode: boolean;
  defaultVolume: number;
  speakerDeviceId?: string;
  shortcutsEnabled?: boolean;
  reactionSfxEnabled: boolean;
  loopPlayback: boolean;
  floatingReactions: FloatingReaction[];
  activeCelebration: CelebrationBurst | null;
  playerToast: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  youtubeBridgeRef: React.MutableRefObject<ExternalPlayerBridge | null>;
  serverNow: () => number;
  onTogglePlayPause: () => void;
  onResumeBlockedPlayback?: (unmute?: boolean) => void;
  onClearAutoplayMuted?: () => void;
  onSeek: (targetSec: number) => void;
  onDragSeekStart: (targetSec: number) => void;
  onDragSeekMove: (targetSec: number) => void;
  onDragSeekEnd: (targetSec: number) => void;
  onMediaLoadedMetadata: (video: HTMLVideoElement) => void;
  onMediaCanPlay?: (video: HTMLVideoElement) => void;
  onMediaDurationChange: (video: HTMLVideoElement) => void;
  onMediaTimeUpdate: (video: HTMLVideoElement) => void;
  onMediaProgress: (video: HTMLVideoElement) => void;
  onMediaPlay: (video: HTMLVideoElement) => void;
  onMediaPause: (video: HTMLVideoElement) => void;
  onMediaSeeking: (video: HTMLVideoElement) => void;
  onMediaSeeked: (video: HTMLVideoElement) => void;
  onMediaEnded: (video: HTMLVideoElement) => void;
  onMediaError: (message?: string) => void;
  onChangeRate: (rate: number) => void;
  onToggleLoop: () => void;
  onToggleTheater: () => void;
  onToggleReactionSfx: () => void;
  onSendFloatingReaction: (emoji: ReactionEmoji) => void;
  onLoadFeatured: (item: CuratedStreamItem) => void;
  onVideoDurationLoaded: (dur: number) => void;
  onSendWsPlay: (pos: number) => void;
  onSendWsPause: (pos: number) => void;
  onSendWsBuffering: (buffering: boolean, pos: number) => void;
  onRateChangeExternal: (rate: number) => void;
  isApplyingRemote: () => boolean;
  onToast: (msg: string) => void;
  onEnded?: () => void;
}

const QUALITY_OPTIONS = ['Auto (1080p)', '1080p HD', '720p', '480p'] as const;

const PARTY_CAPTIONS = [
  { start: 0, end: 120, text: 'Watch Together · Synchronized Cinema & Lounge Mode' },
  { start: 120, end: 280, text: 'Live reactions, voice hangout, and party games stay in frame sync.' },
  { start: 280, end: 700, text: 'Use Theater Mode (T) or Fullscreen (F) for an immersive screening.' },
];

export function VideoPlayerStage({
  snapshot,
  phase,
  metrics,
  currentTimeSec,
  bufferedSec,
  bufferedRanges,
  durationSec,
  durationValid,
  mediaEnded,
  mediaError,
  autoplayMuted = false,
  autoplayBlocked = false,
  canControl,
  localFileUrl,
  theaterMode,
  defaultVolume,
  speakerDeviceId,
  shortcutsEnabled = true,
  reactionSfxEnabled,
  loopPlayback,
  floatingReactions,
  activeCelebration,
  playerToast,
  videoRef,
  youtubeBridgeRef,
  serverNow,
  onTogglePlayPause,
  onResumeBlockedPlayback,
  onClearAutoplayMuted,
  onSeek,
  onDragSeekStart,
  onDragSeekMove,
  onDragSeekEnd,
  onMediaLoadedMetadata,
  onMediaCanPlay,
  onMediaDurationChange,
  onMediaTimeUpdate,
  onMediaProgress,
  onMediaPlay,
  onMediaPause,
  onMediaSeeking,
  onMediaSeeked,
  onMediaEnded,
  onMediaError,
  onChangeRate,
  onToggleLoop,
  onToggleTheater,
  onToggleReactionSfx,
  onSendFloatingReaction,
  onLoadFeatured,
  onVideoDurationLoaded,
  onSendWsPlay,
  onSendWsPause,
  onSendWsBuffering,
  onRateChangeExternal,
  isApplyingRemote,
  onToast,
  onEnded,
}: VideoPlayerStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytCurrentTimeRef = useRef(0);
  const ytPausedRef = useRef(true);
  const lastReactionIdRef = useRef<string | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const [volume, setVolume] = useState(defaultVolume);
  const [muted, setMuted] = useState(false);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(false);
  const [quality, setQuality] = useState<(typeof QUALITY_OPTIONS)[number]>('Auto (1080p)');
  const [audioTrackLabel, setAudioTrackLabel] = useState('Original Stereo');
  const [availableAudioTracks, setAvailableAudioTracks] = useState<string[]>(['Original Stereo']);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoverTimeSec, setHoverTimeSec] = useState<number | null>(null);
  const [hoverXPercent, setHoverXPercent] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTimeSec, setScrubTimeSec] = useState<number | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [countdownLeftSec, setCountdownLeftSec] = useState<number | null>(null);

  const rawVideoUrl = localFileUrl || snapshot?.state.videoUrl || '';
  const youtubeId = rawVideoUrl ? extractYouTubeVideoId(rawVideoUrl) : null;
  const isHtml5Video = Boolean(rawVideoUrl && !youtubeId);
  const activeSpeed = snapshot?.state.playbackRate ?? 1;
  const isPaused = snapshot ? snapshot.state.paused : true;
  const canSeek = Boolean(snapshot || localFileUrl);
  const category: PartyCategory = snapshot?.party?.category ?? snapshot?.settings.category ?? 'movie';
  const countdownEndAt = snapshot?.party?.countdownEndAt ?? null;
  const intermission = Boolean(snapshot?.party?.intermission);

  const bufferingMembers: RoomMember[] = snapshot
    ? snapshot.members.filter((m) => m.buffering)
    : [];

  useEffect(() => {
    setVolume(defaultVolume);
  }, [defaultVolume]);

  useEffect(() => {
    setVideoLoading(false);
    onMediaError('');
  }, [onMediaError, rawVideoUrl]);

  useEffect(() => {
    if (autoplayMuted) {
      setMuted(true);
    }
  }, [autoplayMuted]);

  // Play optional subtle chime on incoming floating reaction
  useEffect(() => {
    const latest = floatingReactions[floatingReactions.length - 1];
    if (!latest || latest.id === lastReactionIdRef.current) return;
    lastReactionIdRef.current = latest.id;
    if (reactionSfxEnabled) {
      playReactionPopSound(latest.emoji);
    }
  }, [floatingReactions, reactionSfxEnabled]);

  // Movie Night synchronized countdown timer
  useEffect(() => {
    if (!countdownEndAt) {
      setCountdownLeftSec(null);
      return;
    }
    const tick = () => {
      const remaining = Math.ceil((countdownEndAt - serverNow()) / 1000);
      if (remaining <= 0) {
        setCountdownLeftSec(null);
      } else {
        setCountdownLeftSec(remaining);
      }
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [countdownEndAt, serverNow]);

  useEffect(() => {
    const v = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (v) {
      v.volume = muted ? 0 : volume;
      v.muted = muted;
      v.loop = loopPlayback || snapshot?.settings.repeatMode === 'one';
      if (speakerDeviceId && typeof v.setSinkId === 'function') {
        const sinkId = speakerDeviceId === 'default' ? '' : speakerDeviceId;
        v.setSinkId(sinkId).catch(() => {});
      }
    }
    if (youtubeId && youtubeBridgeRef.current) {
      youtubeBridgeRef.current.setVolume?.(volume);
      youtubeBridgeRef.current.setMuted?.(muted);
    }
  }, [isHtml5Video, loopPlayback, muted, rawVideoUrl, snapshot?.settings.repeatMode, speakerDeviceId, videoRef, volume, youtubeBridgeRef, youtubeId]);

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'm') {
        e.preventDefault();
        setMuted((m) => {
          const next = !m;
          if (!next) onClearAutoplayMuted?.();
          return next;
        });
      } else if (key === 'f') {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (key === 'c') {
        e.preventDefault();
        setSubtitlesEnabled((s) => !s);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsEnabled]);

  useEffect(() => {
    if (!youtubeId) {
      youtubeBridgeRef.current = null;
      return;
    }

    const postYt = (func: string, args: unknown[] = []) => {
      ytIframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    };

    youtubeBridgeRef.current = {
      play: () => {
        ytPausedRef.current = false;
        postYt('playVideo');
      },
      pause: () => {
        ytPausedRef.current = true;
        postYt('pauseVideo');
      },
      seekTo: (sec: number) => {
        ytCurrentTimeRef.current = sec;
        postYt('seekTo', [sec, true]);
      },
      setRate: (rate: number) => {
        postYt('setPlaybackRate', [rate]);
      },
      setVolume: (vol: number) => {
        postYt('setVolume', [Math.round(clampNumber(vol, 0, 1) * 100)]);
      },
      setMuted: (isMuted: boolean) => {
        postYt(isMuted ? 'mute' : 'unMute');
      },
      getCurrentTime: () => ytCurrentTimeRef.current,
      isPaused: () => ytPausedRef.current,
    };

    const handleYtMessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      if (!event.origin.includes('youtube.com')) return;
      try {
        const data = JSON.parse(event.data) as {
          event?: string;
          info?: { currentTime?: number; playerState?: number; duration?: number };
        };
        if (data.event === 'infoDelivery' && data.info) {
          if (typeof data.info.currentTime === 'number') {
            ytCurrentTimeRef.current = data.info.currentTime;
          }
          if (typeof data.info.duration === 'number' && data.info.duration > 0) {
            onVideoDurationLoaded(data.info.duration);
          }
          if (data.info.playerState === 1) ytPausedRef.current = false;
          if (data.info.playerState === 2) ytPausedRef.current = true;
        }
      } catch {
        // ignore non-JSON messages
      }
    };

    window.addEventListener('message', handleYtMessage);
    return () => {
      window.removeEventListener('message', handleYtMessage);
      youtubeBridgeRef.current = null;
    };
  }, [onVideoDurationLoaded, youtubeBridgeRef, youtubeId]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const close = () => {
      setShowSpeedMenu(false);
      setShowQualityMenu(false);
      setShowAudioMenu(false);
    };
    if (showSpeedMenu || showQualityMenu || showAudioMenu) {
      window.addEventListener('click', close);
      return () => window.removeEventListener('click', close);
    }
  }, [showAudioMenu, showQualityMenu, showSpeedMenu]);

  async function handleToggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      onToast('Fullscreen blocked by browser');
    }
  }

  async function handlePictureInPicture() {
    const v = videoRef.current;
    if (!isHtml5Video || !v || typeof v.requestPictureInPicture !== 'function') {
      onToast('Picture-in-Picture requires a direct MP4 or local video');
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      onToast('Picture-in-Picture is unavailable for this video');
    }
  }

  const syncBadge = (() => {
    if (phase === 'disconnected') {
      return {
        text: 'Disconnected',
        color: '#EF4444',
        bg: 'rgba(239, 68, 68, 0.16)',
      };
    }
    if (phase === 'reconnecting') {
      return {
        text: 'Reconnecting…',
        color: '#F59E0B',
        bg: 'rgba(245, 158, 11, 0.16)',
      };
    }
    if (phase === 'connecting' || phase === 'calibrating') {
      return {
        text: 'Synchronizing…',
        color: '#3B82F6',
        bg: 'rgba(59, 130, 246, 0.18)',
      };
    }
    const latency = metrics.rttMs !== null ? Math.round(metrics.rttMs) : Math.abs(metrics.driftMs);
    if (Math.abs(metrics.driftMs) > 180) {
      return {
        text: `Resyncing · ${Math.abs(metrics.driftMs)} ms`,
        color: '#F59E0B',
        bg: 'rgba(245, 158, 11, 0.16)',
      };
    }
    return {
      text: `In sync · ${latency} ms`,
      color: '#10B981',
      bg: 'rgba(16, 185, 129, 0.16)',
    };
  })();

  const activeCaption = subtitlesEnabled
    ? PARTY_CAPTIONS.find((c) => currentTimeSec >= c.start && currentTimeSec < c.end)?.text
    : null;

  const validDuration = isValidDuration(durationSec) && (durationValid || !isHtml5Video);
  const displayedTimeSec =
    isScrubbing && scrubTimeSec !== null
      ? scrubTimeSec
      : mediaEnded && validDuration
        ? durationSec
        : clampNumber(currentTimeSec, 0, validDuration ? durationSec : currentTimeSec);

  const progressPct = computeProgressPct(
    displayedTimeSec,
    validDuration ? durationSec : 0,
    !isScrubbing && mediaEnded
  );
  const bufferedPct = validDuration ? clampNumber((bufferedSec / durationSec) * 100, 0, 100) : 0;
  const pipSupported = isHtml5Video && typeof document !== 'undefined' && 'pictureInPictureEnabled' in document;

  return (
    <section
      ref={stageRef}
      aria-label="Synchronized video player"
      className={`relative w-full aspect-video rounded-[12px] overflow-hidden border select-none group ${
        theaterMode ? 'max-h-[78vh]' : ''
      }`}
      style={{
        backgroundColor: '#070910',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--shadow-soft)',
      }}
    >
      {/* Active Video Surface */}
      {youtubeId ? (
        <iframe
          ref={ytIframeRef}
          src={`https://www.youtube.com/embed/${youtubeId}?enablejsapi=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&rel=0&modestbranding=1&playsinline=1`}
          title={snapshot?.state.videoTitle || 'Synchronized YouTube Video'}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          onLoad={() => {
            setVideoLoading(false);
            ytIframeRef.current?.contentWindow?.postMessage(
              JSON.stringify({ event: 'listening', id: 1 }),
              '*'
            );
            youtubeBridgeRef.current?.setVolume?.(volume);
            youtubeBridgeRef.current?.setMuted?.(muted);
            if (snapshot && !snapshot.state.paused) {
              youtubeBridgeRef.current?.seekTo(currentTimeSec);
              youtubeBridgeRef.current?.play();
            }
          }}
          className="absolute inset-0 w-full h-full border-0"
        />
      ) : isHtml5Video ? (
        <video
          ref={videoRef}
          src={rawVideoUrl}
          preload="auto"
          playsInline
          loop={loopPlayback || snapshot?.settings.repeatMode === 'one'}
          className="absolute inset-0 w-full h-full object-contain bg-black cursor-pointer"
          onClick={() => {
            if (autoplayBlocked) {
              onResumeBlockedPlayback?.(true);
              return;
            }
            if (autoplayMuted) {
              setMuted(false);
              onClearAutoplayMuted?.();
              return;
            }
            if (canControl) {
              onTogglePlayPause();
            }
          }}
          onLoadStart={() => {
            if (videoRef.current && videoRef.current.readyState < 3) {
              setVideoLoading(true);
            }
          }}
          onLoadedData={() => setVideoLoading(false)}
          onCanPlay={(e) => {
            setVideoLoading(false);
            onMediaCanPlay?.(e.currentTarget);
            if (!localFileUrl) {
              onSendWsBuffering(false, e.currentTarget.currentTime ?? 0);
            }
          }}
          onLoadedMetadata={(e) => {
            setVideoLoading(false);
            const v = e.currentTarget;
            const dur = v.duration;
            if (isValidDuration(dur)) onVideoDurationLoaded(dur);
            onMediaLoadedMetadata(v);
            const tracks = (v as HTMLVideoElement & { audioTracks?: ArrayLike<{ label?: string; language?: string }> }).audioTracks;
            if (tracks && tracks.length > 0) {
              const names = Array.from(tracks).map(
                (t, idx) => t.label || t.language || `Audio Track ${idx + 1}`
              );
              setAvailableAudioTracks(names);
              setAudioTrackLabel(names[0]);
            } else {
              setAvailableAudioTracks(['Original Stereo']);
              setAudioTrackLabel('Original Stereo');
            }
          }}
          onDurationChange={(e) => {
            const dur = e.currentTarget.duration;
            if (isValidDuration(dur)) onVideoDurationLoaded(dur);
            onMediaDurationChange(e.currentTarget);
          }}
          onTimeUpdate={(e) => onMediaTimeUpdate(e.currentTarget)}
          onProgress={(e) => onMediaProgress(e.currentTarget)}
          onPlay={(e) => {
            onMediaPlay(e.currentTarget);
            if (isApplyingRemote() || !canControl || localFileUrl) return;
            if (snapshot && !snapshot.state.paused) return;
            onSendWsPlay(e.currentTarget.currentTime ?? 0);
          }}
          onPause={(e) => {
            setVideoLoading(false);
            onMediaPause(e.currentTarget);
            if (isApplyingRemote() || !canControl || localFileUrl || e.currentTarget.ended) return;
            if (snapshot && snapshot.state.paused) return;
            onSendWsPause(e.currentTarget.currentTime ?? 0);
          }}
          onSeeking={(e) => onMediaSeeking(e.currentTarget)}
          onSeeked={(e) => {
            if (e.currentTarget.readyState >= 2) setVideoLoading(false);
            onMediaSeeked(e.currentTarget);
          }}
          onWaiting={() => {
            setVideoLoading(true);
            if (!localFileUrl) onSendWsBuffering(true, videoRef.current?.currentTime ?? 0);
          }}
          onPlaying={(e) => {
            setVideoLoading(false);
            onMediaPlay(e.currentTarget);
            if (!localFileUrl) onSendWsBuffering(false, e.currentTarget.currentTime ?? 0);
          }}
          onAbort={() => setVideoLoading(false)}
          onRateChange={(e) => {
            if (isApplyingRemote() || !canControl || localFileUrl) return;
            const nextRate = e.currentTarget.playbackRate;
            if (snapshot && Math.abs(nextRate - snapshot.state.playbackRate) < 0.01) return;
            onRateChangeExternal(nextRate);
          }}
          onEnded={(e) => {
            onMediaEnded(e.currentTarget);
            onEnded?.();
          }}
          onError={() => {
            setVideoLoading(false);
            onMediaError('Unable to load video stream. Verify the stream URL or network.');
          }}
        />
      ) : (
        <PartyStageCanvas
          currentTimeSec={displayedTimeSec}
          durationSec={durationSec}
          paused={isPaused}
          title={snapshot?.state.videoTitle || 'Movie Night · Big Buck Bunny'}
          category={category}
          canControl={canControl}
          onLoadFeatured={onLoadFeatured}
        />
      )}

      {/* Loading Skeleton Overlay */}
      {((!snapshot && phase === 'connecting') || videoLoading) && !mediaError ? (
        <div className="absolute inset-0 z-10 bg-[#0B0E17]/75 backdrop-blur-sm flex flex-col items-center justify-center gap-3 pointer-events-none">
          <div className="w-12 h-12 rounded-full border-2 border-[#3B82F6]/30 border-t-[#3B82F6] flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-[#3B82F6] animate-spin" aria-hidden="true" />
          </div>
          <span className="text-[13px] font-medium text-white/90">
            {videoLoading ? 'Buffering stream…' : 'Connecting to watch party…'}
          </span>
        </div>
      ) : null}

      {/* Non-Disruptive Media Error Overlay */}
      {mediaError ? (
        <div
          role="alert"
          className="absolute inset-0 z-20 bg-[#0B0E17]/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <p className="text-[14px] font-medium text-rose-200 max-w-md">{mediaError}</p>
          <button
            type="button"
            onClick={() => {
              onMediaError('');
              videoRef.current?.load();
            }}
            className="rounded-[10px] px-4 py-1.5 text-[12px] font-semibold bg-[#3B82F6] hover:bg-[#2563EB] text-white cursor-pointer"
          >
            Retry stream
          </button>
        </div>
      ) : null}

      {/* Movie Night Countdown Overlay */}
      <AnimatePresence>
        {countdownLeftSec !== null && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.08 }}
            className="absolute inset-0 z-25 bg-black/70 backdrop-blur-sm flex flex-col items-center justify-center gap-2 pointer-events-none"
          >
            <span className="text-[12px] uppercase tracking-[0.2em] font-semibold text-[#60A5FA]">
              Movie starting in sync
            </span>
            <span className="text-6xl font-bold tabular-nums text-white drop-shadow-lg">
              {countdownLeftSec}
            </span>
            <span className="text-[12px] text-[#9AA3B5]">Grab your popcorn 🍿</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Movie Night Intermission Banner */}
      <AnimatePresence>
        {intermission && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="absolute top-14 left-1/2 -translate-x-1/2 z-25 rounded-[12px] border border-[#8B5CF6]/45 bg-[#141826]/95 px-4 py-2 backdrop-blur-md flex items-center gap-2.5 shadow-xl"
          >
            <Coffee className="w-4 h-4 text-[#C4B5FD]" aria-hidden="true" />
            <span className="text-[13px] font-semibold text-white">
              Intermission Break · Grab snacks!
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sports / Party Celebration Burst */}
      <AnimatePresence>
        {activeCelebration && (
          <motion.div
            key={activeCelebration.id}
            initial={{ opacity: 0, scale: 0.75, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: -16 }}
            className="absolute top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none"
          >
            <div className="rounded-full border border-[#10B981]/50 bg-[#0B0E17]/90 px-5 py-2 backdrop-blur-md shadow-2xl flex items-center gap-2.5">
              <span className="text-2xl">{activeCelebration.emoji}</span>
              <div>
                <div className="text-[14px] font-bold text-[#10B981] uppercase tracking-wider">
                  {activeCelebration.label}
                </div>
                <div className="text-[11px] text-[#9AA3B5]">
                  Triggered by {activeCelebration.memberName}
                </div>
              </div>
              <Sparkles className="w-4 h-4 text-amber-400" aria-hidden="true" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Overlays: Sync Badge + Host Toast + Quick Reactions */}
      <div className="absolute top-3 left-3 right-3 z-20 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex flex-col gap-1.5 pointer-events-auto">
          <div
            className="inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[12px] font-medium backdrop-blur-md border border-white/10 tabular-nums"
            style={{ backgroundColor: syncBadge.bg, color: '#FFFFFF' }}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: syncBadge.color }}
              aria-hidden="true"
            />
            <span>{syncBadge.text}</span>
          </div>

          {bufferingMembers.length > 0 && (
            <div className="inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[12px] font-medium bg-amber-500/20 border border-amber-400/30 text-amber-200 backdrop-blur-md">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>Waiting for {bufferingMembers.map((m) => m.name).join(', ')}…</span>
            </div>
          )}

          {autoplayMuted && isHtml5Video && !isPaused && (
            <button
              type="button"
              onClick={() => {
                setMuted(false);
                onClearAutoplayMuted?.();
              }}
              className="inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[12px] font-medium bg-[#3B82F6]/25 border border-[#3B82F6]/45 text-white hover:bg-[#3B82F6]/40 backdrop-blur-md cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
              <span>Muted by autoplay · Click to unmute</span>
            </button>
          )}

          {phase === 'reconnecting' && (
            <div className="inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[12px] font-medium bg-rose-500/20 border border-rose-400/35 text-rose-100 backdrop-blur-md">
              <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Connection interrupted · Retrying sync</span>
            </div>
          )}
        </div>

        {/* Action Toast Overlay */}
        {playerToast && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-[10px] px-3 py-1.5 text-[12px] font-medium text-white bg-[#141826]/90 border border-[#232A3D] backdrop-blur-md shadow-lg max-w-xs truncate"
          >
            {playerToast}
          </div>
        )}

        {/* Compact Floating Reaction Bar + Sound Toggle */}
        <div className="pointer-events-auto hidden sm:flex items-center gap-0.5 rounded-[10px] px-1.5 py-1 bg-[#141826]/85 border border-[#232A3D] backdrop-blur-md opacity-90 group-hover:opacity-100 transition-opacity">
          {PARTY_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onSendFloatingReaction(emoji)}
              title={`React ${emoji} on screen`}
              aria-label={`Send ${emoji} reaction`}
              className="w-7 h-7 rounded-[8px] hover:bg-white/10 flex items-center justify-center text-sm transition-transform active:scale-125 cursor-pointer"
            >
              {emoji}
            </button>
          ))}
          <span className="w-px h-4 bg-[#232A3D] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={onToggleReactionSfx}
            title={reactionSfxEnabled ? 'Mute reaction sounds' : 'Enable reaction sounds'}
            aria-label={reactionSfxEnabled ? 'Mute reaction sounds' : 'Enable reaction sounds'}
            className={`w-7 h-7 rounded-[8px] flex items-center justify-center text-[11px] cursor-pointer ${
              reactionSfxEnabled ? 'text-[#10B981] bg-[#10B981]/15' : 'text-[#9AA3B5] hover:bg-white/10'
            }`}
          >
            {reactionSfxEnabled ? (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Floating Emoji Reactions Layer */}
      <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden" aria-hidden="true">
        {floatingReactions.map((item) => (
          <div
            key={item.id}
            className="absolute bottom-20 flex flex-col items-center animate-player-reaction"
            style={{ left: `${item.xPercent}%` }}
          >
            <span className="text-3xl drop-shadow-md">{item.emoji}</span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-black/65 text-white/90 mt-0.5">
              {item.memberName}
            </span>
          </div>
        ))}
      </div>

      {/* Subtitles / CC Overlay */}
      {subtitlesEnabled && !youtubeId && activeCaption && (
        <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-20 max-w-[80%] pointer-events-none">
          <div className="rounded-[8px] bg-black/75 px-3 py-1.5 text-center text-[13px] font-medium text-white shadow">
            {activeCaption}
          </div>
        </div>
      )}

      {/* Center Play Overlay Button (when paused or browser blocked autoplay) */}
      {isHtml5Video && (isPaused || autoplayBlocked) && !mediaError && (
        <button
          type="button"
          disabled={!autoplayBlocked && !canControl}
          onClick={() => {
            if (autoplayBlocked) {
              onResumeBlockedPlayback?.(true);
            } else {
              onTogglePlayPause();
            }
          }}
          aria-label={
            autoplayBlocked
              ? 'Click to start synchronized playback'
              : canControl
                ? 'Play video for everyone'
                : 'Only the host can play'
          }
          title={
            autoplayBlocked
              ? 'Click to start playback'
              : canControl
                ? 'Play (Space)'
                : 'Host-only playback'
          }
          className="absolute inset-0 z-10 m-auto w-16 h-16 rounded-full bg-[#3B82F6]/90 hover:bg-[#3B82F6] text-white flex items-center justify-center shadow-xl transition-transform hover:scale-105 cursor-pointer disabled:opacity-45"
        >
          <Play className="w-7 h-7 fill-current ml-0.5" aria-hidden="true" />
        </button>
      )}

      {/* Bottom Precision Control Bar */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-3 pb-2.5 pt-8 bg-gradient-to-t from-black/90 via-black/60 to-transparent">
        {/* Timeline Scrubber with Multi-Range Buffering & Pointer-Capture Click/Drag */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Seek timeline"
          aria-valuemin={0}
          aria-valuemax={validDuration ? Math.round(durationSec) : 0}
          aria-valuenow={Math.round(displayedTimeSec)}
          aria-valuetext={`${formatPlayerClock(displayedTimeSec, true)} of ${formatPlayerClock(durationSec, validDuration)}`}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (!canSeek || !validDuration) return;
            e.preventDefault();
            activePointerIdRef.current = e.pointerId;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore if synthetic pointer
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const { targetSec, ratio } = pointerClientXToTimeSec(e.clientX, rect, durationSec);
            setIsScrubbing(true);
            setScrubTimeSec(targetSec);
            setHoverXPercent(ratio * 100);
            setHoverTimeSec(targetSec);
            onDragSeekStart(targetSec);
          }}
          onPointerMove={(e) => {
            if (!validDuration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const { targetSec, ratio } = pointerClientXToTimeSec(e.clientX, rect, durationSec);
            setHoverXPercent(ratio * 100);
            setHoverTimeSec(targetSec);
            if (isScrubbing && activePointerIdRef.current === e.pointerId) {
              setScrubTimeSec(targetSec);
              onDragSeekMove(targetSec);
            }
          }}
          onPointerUp={(e) => {
            if (!isScrubbing || activePointerIdRef.current !== e.pointerId) return;
            activePointerIdRef.current = null;
            try {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            } catch {
              // ignore
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const { targetSec } = pointerClientXToTimeSec(e.clientX, rect, durationSec);
            setIsScrubbing(false);
            setScrubTimeSec(null);
            onDragSeekEnd(targetSec);
          }}
          onPointerCancel={(e) => {
            if (!isScrubbing || activePointerIdRef.current !== e.pointerId) return;
            activePointerIdRef.current = null;
            const fallbackSec = scrubTimeSec ?? displayedTimeSec;
            setIsScrubbing(false);
            setScrubTimeSec(null);
            onDragSeekEnd(fallbackSec);
          }}
          onLostPointerCapture={() => {
            if (!isScrubbing) return;
            activePointerIdRef.current = null;
            const fallbackSec = scrubTimeSec ?? displayedTimeSec;
            setIsScrubbing(false);
            setScrubTimeSec(null);
            onDragSeekEnd(fallbackSec);
          }}
          onMouseLeave={() => {
            if (!isScrubbing) setHoverTimeSec(null);
          }}
          onKeyDown={(e) => {
            if (!canSeek || !validDuration) return;
            const step = e.shiftKey ? 10 : 5;
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              onSeek(clampNumber(displayedTimeSec + step, 0, durationSec));
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onSeek(clampNumber(displayedTimeSec - step, 0, durationSec));
            } else if (e.key === 'Home') {
              e.preventDefault();
              onSeek(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              onSeek(durationSec);
            }
          }}
          className="relative h-5 flex items-center cursor-pointer group/scrub mb-1.5 touch-none select-none"
        >
          {hoverTimeSec !== null && (
            <div
              className="absolute -top-7 -translate-x-1/2 rounded-[6px] px-1.5 py-0.5 bg-[#141826] border border-[#232A3D] text-[11px] font-mono text-white tabular-nums pointer-events-none"
              style={{ left: `${hoverXPercent}%` }}
            >
              {formatPlayerClock(hoverTimeSec, validDuration)}
            </div>
          )}
          <div className="w-full h-1.5 group-hover/scrub:h-2 transition-all rounded-full bg-white/20 relative overflow-hidden">
            {bufferedRanges.length > 0 ? (
              bufferedRanges.map((seg, idx) => (
                <div
                  key={idx}
                  className="absolute inset-y-0 bg-white/30 rounded-full"
                  style={{ left: `${seg.startPct}%`, width: `${seg.widthPct}%` }}
                />
              ))
            ) : (
              <div
                className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                style={{ width: `${bufferedPct}%` }}
              />
            )}
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#3B82F6] to-[#8B5CF6]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div
            className={`absolute w-3.5 h-3.5 rounded-full bg-white shadow border-2 border-[#3B82F6] -translate-x-1/2 transition-opacity pointer-events-none ${
              isScrubbing
                ? 'opacity-100 scale-110'
                : 'opacity-0 group-hover/scrub:opacity-100'
            }`}
            style={{ left: `${progressPct}%` }}
          />
        </div>

        {/* Control Buttons Row */}
        <div className="flex items-center justify-between gap-2 text-white">
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <button
              type="button"
              disabled={!canControl}
              onClick={onTogglePlayPause}
              aria-label={isPaused ? 'Play' : 'Pause'}
              title={canControl ? (isPaused ? 'Play (Space)' : 'Pause (Space)') : 'Host-only playback'}
              className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
            >
              {isPaused ? (
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              ) : (
                <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              disabled={!canSeek || !validDuration}
              onClick={() => onSeek(clampNumber(displayedTimeSec - 10, 0, durationSec))}
              aria-label="Skip back 10 seconds"
              title="Rewind 10s (J / Left)"
              className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              disabled={!canSeek || !validDuration}
              onClick={() => onSeek(clampNumber(displayedTimeSec + 10, 0, durationSec))}
              aria-label="Skip forward 10 seconds"
              title="Forward 10s (L / Right)"
              className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Volume */}
            <div className="flex items-center gap-1 group/vol">
              <button
                type="button"
                onClick={() => {
                  setMuted((m) => {
                    const next = !m;
                    if (!next) onClearAutoplayMuted?.();
                    return next;
                  });
                }}
                aria-label={muted || volume === 0 ? 'Unmute audio' : 'Mute audio'}
                title={muted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'}
                className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-400" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setVolume(v);
                  if (v > 0 && muted) {
                    setMuted(false);
                    onClearAutoplayMuted?.();
                  }
                }}
                className="w-16 hidden sm:block accent-[#3B82F6] cursor-pointer h-1"
              />
            </div>

            {/* Timestamp / Duration */}
            <span className="text-[12px] font-mono tabular-nums text-white/90 ml-1 whitespace-nowrap">
              {formatPlayerClock(displayedTimeSec, true)}{' '}
              <span className="text-white/50">/ {formatPlayerClock(durationSec, validDuration)}</span>
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Speed Menu (0.25x - 2x) */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setShowQualityMenu(false);
                  setShowAudioMenu(false);
                  setShowSpeedMenu((v) => !v);
                }}
                aria-label={`Playback speed ${activeSpeed}x`}
                title="Playback speed (0.25x–2x)"
                className="h-9 px-2 rounded-[10px] hover:bg-white/15 text-[12px] font-semibold tabular-nums flex items-center cursor-pointer"
              >
                {activeSpeed}x
              </button>

              {showSpeedMenu && (
                <div
                  role="menu"
                  aria-label="Playback speed"
                  className="absolute bottom-11 right-0 w-28 wp-surface p-1 z-30 space-y-0.5"
                >
                  {PLAYER_SPEED_OPTIONS.map((rate) => {
                    const selected = Math.abs(activeSpeed - rate) < 0.01;
                    return (
                      <button
                        key={rate}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        disabled={!canControl}
                        onClick={() => {
                          onChangeRate(rate);
                          setShowSpeedMenu(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium tabular-nums text-left flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                          selected
                            ? 'bg-[#3B82F6] text-white'
                            : 'text-[#9AA3B5] hover:bg-[#1B2133] hover:text-white'
                        }`}
                      >
                        <span>{rate}x</span>
                        {rate === 1 && <span className="text-[10px] opacity-75">Normal</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Audio Track Menu */}
            <div className="relative hidden md:block" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setShowSpeedMenu(false);
                  setShowQualityMenu(false);
                  setShowAudioMenu((v) => !v);
                }}
                aria-label="Audio track selection"
                title={`Audio: ${audioTrackLabel}`}
                className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
              >
                <AudioLines className="w-4 h-4" aria-hidden="true" />
              </button>

              {showAudioMenu && (
                <div
                  role="menu"
                  aria-label="Audio track"
                  className="absolute bottom-11 right-0 w-44 wp-surface p-1 z-30 space-y-0.5"
                >
                  {availableAudioTracks.map((track, idx) => (
                    <button
                      key={track}
                      type="button"
                      role="menuitemradio"
                      aria-checked={audioTrackLabel === track}
                      onClick={() => {
                        const v = videoRef.current as (HTMLVideoElement & {
                          audioTracks?: ArrayLike<{ enabled: boolean }>;
                        }) | null;
                        if (v?.audioTracks && v.audioTracks.length > 0) {
                          for (let i = 0; i < v.audioTracks.length; i += 1) {
                            v.audioTracks[i].enabled = i === idx;
                          }
                        }
                        setAudioTrackLabel(track);
                        setShowAudioMenu(false);
                        onToast(`Audio track: ${track}`);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium text-left truncate cursor-pointer ${
                        audioTrackLabel === track
                          ? 'bg-[#3B82F6] text-white'
                          : 'text-[#9AA3B5] hover:bg-[#1B2133] hover:text-white'
                      }`}
                    >
                      {track}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Subtitles / CC */}
            <button
              type="button"
              onClick={() => setSubtitlesEnabled((s) => !s)}
              aria-pressed={subtitlesEnabled}
              aria-label="Toggle subtitles"
              title="Subtitles / Closed Captions (C)"
              className={`w-9 h-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                subtitlesEnabled ? 'bg-[#3B82F6]/25 text-[#60A5FA]' : 'hover:bg-white/15 text-white/80'
              }`}
            >
              <Captions className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Quality Menu */}
            <div className="relative hidden sm:block" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setShowSpeedMenu(false);
                  setShowAudioMenu(false);
                  setShowQualityMenu((v) => !v);
                }}
                aria-label="Video quality"
                title={`Quality: ${quality}`}
                className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>

              {showQualityMenu && (
                <div
                  role="menu"
                  aria-label="Stream quality"
                  className="absolute bottom-11 right-0 w-36 wp-surface p-1 z-30 space-y-0.5"
                >
                  {QUALITY_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="menuitemradio"
                      aria-checked={quality === opt}
                      onClick={() => {
                        setQuality(opt);
                        setShowQualityMenu(false);
                        onToast(`Stream quality set to ${opt}`);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium text-left cursor-pointer ${
                        quality === opt
                          ? 'bg-[#3B82F6] text-white'
                          : 'text-[#9AA3B5] hover:bg-[#1B2133] hover:text-white'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Loop */}
            <button
              type="button"
              onClick={onToggleLoop}
              aria-pressed={loopPlayback}
              aria-label="Toggle loop"
              title={loopPlayback ? 'Loop enabled' : 'Loop video'}
              className={`w-9 h-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                loopPlayback ? 'bg-[#8B5CF6]/30 text-[#C4B5FD]' : 'hover:bg-white/15 text-white/80'
              }`}
            >
              <Repeat className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Theater Mode */}
            <button
              type="button"
              onClick={onToggleTheater}
              aria-pressed={theaterMode}
              aria-label="Toggle theater mode"
              title="Theater mode (T)"
              className={`hidden md:flex w-9 h-9 rounded-[10px] items-center justify-center transition-colors cursor-pointer ${
                theaterMode ? 'bg-[#3B82F6]/25 text-[#60A5FA]' : 'hover:bg-white/15 text-white/80'
              }`}
            >
              <RectangleHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Picture-in-Picture */}
            <button
              type="button"
              disabled={!pipSupported}
              onClick={handlePictureInPicture}
              aria-label="Picture-in-Picture"
              title={
                pipSupported
                  ? 'Picture-in-Picture'
                  : 'Picture-in-Picture is only available for direct MP4 or local videos'
              }
              className="hidden sm:flex w-9 h-9 rounded-[10px] hover:bg-white/15 items-center justify-center transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <PictureInPicture2 className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Fullscreen */}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
              className="w-9 h-9 rounded-[10px] hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
