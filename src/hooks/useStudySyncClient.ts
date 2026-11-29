import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { ClockSyncManager } from '../../extension/src/shared/clock.ts';
import {
  formatTimestamp,
  sanitizeDisplayName,
} from '../../extension/src/shared/sanitize.ts';
import {
  computeExpectedPositionSec,
  createActionId,
  decideDriftCorrection,
  EchoGuard,
  getSyncHealthStatus,
  normalizePlaybackRate,
  scheduleAtServerTime,
} from '../../extension/src/shared/syncEngine.ts';
import type {
  ChatMessage,
  ChatReplyRef,
  ClientWireMessage,
  ConnectionPhase,
  ControlMode,
  DoubtFlag,
  EntertainmentState,
  PartyCategory,
  PartyGameKind,
  PlaybackState,
  PublicRoomListing,
  QueueItem,
  ReactionEmoji,
  RepeatMode,
  RoomMember,
  RoomRole,
  RoomSettings,
  RoomSnapshot,
  RtcSignalPayload,
  SharedNote,
  SportKind,
  StudySummary,
  SyncMetrics,
  TypingUser,
  VideoSourceKind,
  WaitingMember,
} from '../../extension/src/shared/types.ts';

import type {
  BufferedSegmentPct,
} from '../utils/timeline.ts';
import {
  clampNumber,
  computeBufferedAheadSec,
  computeBufferedRanges,
  isValidDuration,
} from '../utils/timeline.ts';
import {
  canSeekHtml5Video,
  playHtml5WithAutoplayFallback,
  resolvePlayerMode,
  shouldSeekVideo,
} from '../utils/playbackController.ts';

const SEEK_DRAG_THROTTLE_MS = 120;

export interface FloatingReaction {
  id: string;
  emoji: ReactionEmoji;
  memberName: string;
  xPercent: number;
}

export interface CelebrationBurst {
  id: string;
  label: string;
  emoji: ReactionEmoji;
  memberName: string;
}

export interface RoomNotification {
  id: string;
  text: string;
  createdAt: number;
  read: boolean;
}

export interface WaitingRoomState {
  roomCode: string;
  roomName: string;
  waitingId: string;
  position: number;
  reason: 'waiting_room' | 'room_full';
}

export interface ExternalPlayerBridge {
  play: () => void;
  pause: () => void;
  seekTo: (sec: number) => void;
  setRate: (rate: number) => void;
  setVolume?: (volume: number) => void;
  setMuted?: (muted: boolean) => void;
  getCurrentTime: () => number;
  isPaused: () => boolean;
}

export interface StudySyncClientOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  youtubeBridgeRef?: React.RefObject<ExternalPlayerBridge | null>;
  isYouTube?: boolean;
  hasExternalVideo: boolean;
  defaultDurationSec?: number;
}

const DEFAULT_METRICS: SyncMetrics = {
  rttMs: null,
  offsetMs: 0,
  driftMs: 0,
  health: 'red',
  healthLabel: 'Disconnected',
  calibrated: false,
  lastSyncAt: null,
  adjustingRate: false,
};

export function getDefaultWsUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  return window.location.origin;
}

function normalizeSocketIoOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
    if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    return parsed.origin;
  } catch {
    return typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  }
}

export function useStudySyncClient({
  videoRef,
  youtubeBridgeRef,
  isYouTube = false,
  hasExternalVideo,
  defaultDurationSec = 596,
}: StudySyncClientOptions) {
  const [phase, setPhase] = useState<ConnectionPhase>('disconnected');
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [metrics, setMetrics] = useState<SyncMetrics>(DEFAULT_METRICS);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [roomFullNotice, setRoomFullNotice] = useState<string | null>(null);
  const [waitingRoomState, setWaitingRoomState] = useState<WaitingRoomState | null>(null);
  const [loadingOlderChat, setLoadingOlderChat] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [durationValid, setDurationValid] = useState(false);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [bufferedRanges, setBufferedRanges] = useState<BufferedSegmentPct[]>([]);
  const [mediaEnded, setMediaEnded] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [activeCelebration, setActiveCelebration] = useState<CelebrationBurst | null>(null);
  const [notifications, setNotifications] = useState<RoomNotification[]>([]);

  const hasExternalVideoRef = useRef(hasExternalVideo);
  hasExternalVideoRef.current = hasExternalVideo;
  const isYouTubeRef = useRef(isYouTube);
  isYouTubeRef.current = isYouTube;
  const defaultDurationSecRef = useRef(defaultDurationSec);
  defaultDurationSecRef.current = defaultDurationSec;
  const autoplayBlockedRef = useRef(false);

  const socketRef = useRef<Socket | null>(null);
  const clockRef = useRef(new ClockSyncManager({ initialRounds: 8, keepBestCount: 5, emaAlpha: 0.25 }));
  const echoGuardRef = useRef(new EchoGuard());
  const isApplyingRemoteActionRef = useRef(false);
  const remoteClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLocalDraggingRef = useRef(false);
  const suppressNativeSeekUntilRef = useRef(0);
  const dragThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDragBroadcastAtRef = useRef(0);
  const pendingDragTargetRef = useRef<number | null>(null);
  const progressRafRef = useRef<number | null>(null);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const phaseRef = useRef<ConnectionPhase>('disconnected');
  const isAdjustingRateRef = useRef(false);
  const lastDriftMsRef = useRef(0);
  const lastTelemetryAtRef = useRef(0);
  const cancelScheduledRef = useRef<(() => void) | null>(null);
  const rtcSignalListenerRef = useRef<((fromMemberId: string, signal: RtcSignalPayload) => void) | null>(
    null
  );
  const roomCreatedFlagRef = useRef(false);
  const playAttemptInFlightRef = useRef(false);

  const virtualTimeRef = useRef(0);
  const virtualLastTickRef = useRef(performance.now());
  const virtualRateRef = useRef(1);

  const resyncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userDisconnectedRef = useRef(false);
  const typingMapRef = useRef<Map<string, { name: string; expiresAt: number }>>(new Map());
  const typingSweepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionCredsRef = useRef<{
    serverUrl: string;
    name: string;
    roomCode?: string;
    sessionToken?: string;
    inviteToken?: string;
    roomName?: string;
    isPublic?: boolean;
    controlMode?: ControlMode;
    category?: PartyCategory;
    maxCapacity?: number;
    waitingRoomEnabled?: boolean;
    avatarAccent?: string;
    statusText?: string;
    videoTitle?: string;
    videoUrl?: string;
    defaultSpeed?: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const setAutoplayBlockedState = useCallback((blocked: boolean) => {
    autoplayBlockedRef.current = blocked;
    setAutoplayBlocked(blocked);
  }, []);

  const clearAutoplayMuted = useCallback(() => {
    setAutoplayMuted(false);
  }, []);

  const pushNotification = useCallback((text: string) => {
    setNotifications((prev) => [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, createdAt: Date.now(), read: false },
      ...prev.slice(0, 24),
    ]);
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const spawnFloatingReaction = useCallback(
    (id: string, emoji: ReactionEmoji, memberName: string) => {
      const xPercent = 18 + Math.floor(Math.random() * 64);
      setFloatingReactions((prev) => [...prev.slice(-14), { id, emoji, memberName, xPercent }]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
      }, 2200);
    },
    []
  );

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2800);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const refreshMetrics = useCallback(() => {
    const connected = phaseRef.current === 'connected' && Boolean(socketRef.current?.connected);
    const { health, label } = getSyncHealthStatus(lastDriftMsRef.current, connected);
    const phaseLabel =
      phaseRef.current === 'calibrating'
        ? 'Synchronizing'
        : phaseRef.current === 'reconnecting'
          ? 'Reconnecting'
          : phaseRef.current === 'waiting'
            ? 'Waiting Room'
            : phaseRef.current === 'connecting'
              ? 'Synchronizing'
              : connected
                ? 'Connected'
                : label === 'Offline'
                  ? 'Disconnected'
                  : label;

    setMetrics({
      rttMs: clockRef.current.getRttMs(),
      offsetMs: Math.round(clockRef.current.getOffsetMs()),
      driftMs: Math.round(lastDriftMsRef.current),
      health,
      healthLabel: phaseLabel,
      calibrated: clockRef.current.isCalibrated(),
      lastSyncAt: clockRef.current.getLastSyncAt(),
      adjustingRate: isAdjustingRateRef.current,
    });
  }, []);

  const updatePhase = useCallback(
    (next: ConnectionPhase) => {
      phaseRef.current = next;
      setPhase(next);
      refreshMetrics();
    },
    [refreshMetrics]
  );

  const sendWs = useCallback((msg: ClientWireMessage) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('message', msg);
    }
  }, []);

  const stopTimers = useCallback(() => {
    if (resyncIntervalRef.current) {
      clearInterval(resyncIntervalRef.current);
      resyncIntervalRef.current = null;
    }
    if (burstTimerRef.current) {
      clearTimeout(burstTimerRef.current);
      burstTimerRef.current = null;
    }
    if (typingSweepTimerRef.current) {
      clearTimeout(typingSweepTimerRef.current);
      typingSweepTimerRef.current = null;
    }
  }, []);

  const closeSocketSafely = useCallback((socket: Socket | null) => {
    if (!socket) return;
    socket.removeAllListeners();
    try {
      socket.disconnect();
    } catch {
      // ignore
    }
  }, []);

  const syncTypingList = useCallback(() => {
    if (typingSweepTimerRef.current) {
      clearTimeout(typingSweepTimerRef.current);
      typingSweepTimerRef.current = null;
    }
    const now = Date.now();
    const list: TypingUser[] = [];
    let nextExpiry = Infinity;
    for (const [id, entry] of typingMapRef.current.entries()) {
      if (entry.expiresAt <= now) {
        typingMapRef.current.delete(id);
      } else {
        list.push({ id, name: entry.name });
        if (entry.expiresAt < nextExpiry) nextExpiry = entry.expiresAt;
      }
    }
    setTypingUsers(list);
    if (typingMapRef.current.size > 0 && Number.isFinite(nextExpiry)) {
      const waitMs = Math.max(100, nextExpiry - now + 25);
      typingSweepTimerRef.current = setTimeout(() => {
        typingSweepTimerRef.current = null;
        syncTypingList();
      }, waitMs);
    }
  }, []);

  const runClockBurst = useCallback(
    (rounds: number, spacingMs = 45) => {
      if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
      let left = rounds;
      const tick = () => {
        if (!socketRef.current?.connected || left <= 0) return;
        left -= 1;
        sendWs({
          type: 'ping',
          t0: Date.now(),
          rtt: clockRef.current.getRttMs() ?? undefined,
        });
        if (left > 0) {
          burstTimerRef.current = setTimeout(tick, spacingMs);
        }
      };
      tick();
    },
    [sendWs]
  );

  const beginRemoteSuppression = useCallback((actionId?: string, windowMs = 450) => {
    isApplyingRemoteActionRef.current = true;
    echoGuardRef.current.markRemoteAction(actionId, windowMs);
    if (remoteClearTimerRef.current) clearTimeout(remoteClearTimerRef.current);
    remoteClearTimerRef.current = setTimeout(() => {
      remoteClearTimerRef.current = null;
      isApplyingRemoteActionRef.current = false;
    }, windowMs);
  }, []);

  const stopProgressRaf = useCallback(() => {
    if (progressRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = null;
    }
  }, []);

  const syncBuffersFromElement = useCallback((video: HTMLVideoElement, knownDuration?: number) => {
    const dur = isValidDuration(video.duration)
      ? video.duration
      : isValidDuration(knownDuration)
        ? knownDuration
        : 0;
    if (isValidDuration(dur)) {
      setDurationSec(dur);
      setDurationValid(true);
      setBufferedRanges(computeBufferedRanges(video.buffered, dur));
      setBufferedSec(computeBufferedAheadSec(video.buffered, video.currentTime, dur));
    } else {
      setBufferedRanges([]);
      setBufferedSec(0);
    }
  }, []);

  const startProgressRaf = useCallback(() => {
    stopProgressRaf();
    if (typeof requestAnimationFrame !== 'function') return;

    const tick = (now: number) => {
      const snap = snapshotRef.current;
      const mode = resolvePlayerMode({
        isYouTube: isYouTubeRef.current,
        hasExternalVideo: hasExternalVideoRef.current,
      });

      if (mode === 'html5') {
        const v = videoRef.current;
        if (!v || v.paused || v.ended) {
          progressRafRef.current = null;
          if (v && !isLocalDraggingRef.current) {
            const dur = isValidDuration(v.duration) ? v.duration : snap?.state.durationSec || 0;
            if (v.ended && isValidDuration(dur)) {
              setCurrentTimeSec(dur);
              setMediaEnded(true);
            } else if (Number.isFinite(v.currentTime)) {
              setCurrentTimeSec(Math.max(0, v.currentTime));
            }
          }
          return;
        }
        if (!isLocalDraggingRef.current && Number.isFinite(v.currentTime)) {
          setCurrentTimeSec(Math.max(0, v.currentTime));
        }
        progressRafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (mode === 'youtube') {
        const yt = youtubeBridgeRef?.current;
        if (!yt || snap?.state.paused || yt.isPaused()) {
          progressRafRef.current = null;
          return;
        }
        if (!isLocalDraggingRef.current) {
          setCurrentTimeSec(Math.max(0, yt.getCurrentTime() || 0));
        }
        progressRafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (!snap || snap.state.paused) {
        progressRafRef.current = null;
        return;
      }

      const dtSec = Math.max(0, (now - virtualLastTickRef.current) / 1000);
      virtualLastTickRef.current = now;
      const dur = snap.state.durationSec || defaultDurationSecRef.current;
      virtualTimeRef.current = Math.min(dur, virtualTimeRef.current + dtSec * virtualRateRef.current);
      if (!isLocalDraggingRef.current) {
        setCurrentTimeSec(virtualTimeRef.current);
      }
      setBufferedSec(Math.min(dur, virtualTimeRef.current + 45));
      progressRafRef.current = requestAnimationFrame(tick);
    };

    virtualLastTickRef.current = performance.now();
    progressRafRef.current = requestAnimationFrame(tick);
  }, [stopProgressRaf, videoRef, youtubeBridgeRef]);

  const attemptHtml5Play = useCallback(
    async (video: HTMLVideoElement, targetPositionSec?: number) => {
      if (playAttemptInFlightRef.current) return;
      playAttemptInFlightRef.current = true;
      try {
        const snap = snapshotRef.current;
        const rate = snap?.state.playbackRate ?? virtualRateRef.current;
        if (Number.isFinite(rate) && rate > 0 && Math.abs(video.playbackRate - rate) > 0.01) {
          video.playbackRate = rate;
        }
        if (
          typeof targetPositionSec === 'number' &&
          !isLocalDraggingRef.current &&
          canSeekHtml5Video(video) &&
          shouldSeekVideo(video.currentTime, targetPositionSec, 0.25)
        ) {
          const maxDur = isValidDuration(video.duration) ? video.duration : targetPositionSec;
          beginRemoteSuppression(createActionId(), 400);
          video.currentTime = clampNumber(targetPositionSec, 0, maxDur);
        }

        beginRemoteSuppression(createActionId(), 450);
        await playHtml5WithAutoplayFallback(video, {
          onUnmutedPlayStarted: () => {
            setAutoplayBlockedState(false);
            setAutoplayMuted(false);
            startProgressRaf();
          },
          onMutedFallbackStarted: () => {
            setAutoplayBlockedState(false);
            setAutoplayMuted(true);
            showToast('Audio muted by browser autoplay — click player to unmute');
            startProgressRaf();
          },
          onAutoplayBlocked: () => {
            setAutoplayBlockedState(true);
            stopProgressRaf();
            showToast('Click video once to allow browser playback');
          },
        });
      } finally {
        playAttemptInFlightRef.current = false;
      }
    },
    [beginRemoteSuppression, setAutoplayBlockedState, showToast, startProgressRaf, stopProgressRaf]
  );

  const applyPlaybackCommand = useCallback(
    (
      command: 'play' | 'pause' | 'seek' | 'rate',
      opts: { position?: number; executeAt?: number; rate?: number; actionId: string }
    ) => {
      const video = videoRef.current;
      const mode = resolvePlayerMode({
        isYouTube: isYouTubeRef.current,
        hasExternalVideo: hasExternalVideoRef.current,
      });
      const yt = mode === 'youtube' ? youtubeBridgeRef?.current : null;
      const getServerNow = () => clockRef.current.serverNow();

      if (command === 'rate' && typeof opts.rate === 'number') {
        virtualRateRef.current = opts.rate;
        if (yt) {
          beginRemoteSuppression(opts.actionId);
          yt.setRate(opts.rate);
        } else if (mode === 'html5' && video) {
          beginRemoteSuppression(opts.actionId);
          video.playbackRate = opts.rate;
        }
        return;
      }

      if (command === 'pause') {
        cancelScheduledRef.current?.();
        cancelScheduledRef.current = null;
        setAutoplayBlockedState(false);
        stopProgressRaf();
        setMediaEnded(false);
        if (typeof opts.position === 'number') {
          virtualTimeRef.current = opts.position;
          if (!isLocalDraggingRef.current) {
            setCurrentTimeSec(opts.position);
          }
        }
        if (yt) {
          beginRemoteSuppression(opts.actionId);
          yt.pause();
          if (typeof opts.position === 'number') yt.seekTo(opts.position);
        } else if (mode === 'html5' && video) {
          beginRemoteSuppression(opts.actionId);
          if (!video.paused) video.pause();
          if (
            typeof opts.position === 'number' &&
            !isLocalDraggingRef.current &&
            canSeekHtml5Video(video) &&
            shouldSeekVideo(video.currentTime, opts.position, 0.05)
          ) {
            const maxDur = isValidDuration(video.duration) ? video.duration : opts.position;
            video.currentTime = clampNumber(opts.position, 0, maxDur);
          }
        }
        return;
      }

      if (command === 'play' || command === 'seek') {
        cancelScheduledRef.current?.();
        const targetPos = opts.position ?? virtualTimeRef.current;
        const executeAt = opts.executeAt ?? getServerNow() + 60;
        setMediaEnded(false);

        if (yt) {
          beginRemoteSuppression(opts.actionId);
          yt.seekTo(targetPos);
        } else if (
          mode === 'html5' &&
          video &&
          !isLocalDraggingRef.current &&
          canSeekHtml5Video(video) &&
          shouldSeekVideo(video.currentTime, targetPos, 0.12)
        ) {
          beginRemoteSuppression(opts.actionId);
          const maxDur = isValidDuration(video.duration) ? video.duration : targetPos;
          video.currentTime = clampNumber(targetPos, 0, maxDur);
        }

        if (command === 'seek' && !isLocalDraggingRef.current) {
          virtualTimeRef.current = targetPos;
          setCurrentTimeSec(targetPos);
        }

        cancelScheduledRef.current = scheduleAtServerTime(executeAt, getServerNow, () => {
          const curSnap = snapshotRef.current;
          const lateSec = curSnap?.state.paused ? 0 : Math.max(0, (getServerNow() - executeAt) / 1000);
          const rate = curSnap?.state.playbackRate ?? 1;
          const compensated = targetPos + lateSec * rate;
          const activeMode = resolvePlayerMode({
            isYouTube: isYouTubeRef.current,
            hasExternalVideo: hasExternalVideoRef.current,
          });
          const activeVideo = videoRef.current;
          const activeYt = activeMode === 'youtube' ? youtubeBridgeRef?.current : null;

          virtualTimeRef.current = compensated;
          virtualLastTickRef.current = performance.now();
          if (!isLocalDraggingRef.current) {
            setCurrentTimeSec(compensated);
          }

          if (activeYt) {
            beginRemoteSuppression(opts.actionId);
            if (Math.abs(activeYt.getCurrentTime() - compensated) > 0.4) {
              activeYt.seekTo(compensated);
            }
            if (command === 'play') {
              activeYt.play();
              startProgressRaf();
            }
          } else if (activeMode === 'html5' && activeVideo) {
            beginRemoteSuppression(opts.actionId);
            if (Number.isFinite(rate) && rate > 0) {
              activeVideo.playbackRate = rate;
            }
            if (
              !isLocalDraggingRef.current &&
              canSeekHtml5Video(activeVideo) &&
              shouldSeekVideo(activeVideo.currentTime, compensated, 0.08)
            ) {
              const maxDur = isValidDuration(activeVideo.duration) ? activeVideo.duration : compensated;
              activeVideo.currentTime = clampNumber(compensated, 0, maxDur);
            }
            if (command === 'play') {
              if (activeVideo.paused) {
                void attemptHtml5Play(activeVideo, compensated);
              } else {
                startProgressRaf();
              }
            }
          } else if (activeMode === 'virtual' && command === 'play') {
            startProgressRaf();
          }
        });
      }
    },
    [
      attemptHtml5Play,
      beginRemoteSuppression,
      setAutoplayBlockedState,
      startProgressRaf,
      stopProgressRaf,
      videoRef,
      youtubeBridgeRef,
    ]
  );

  const applyPlaybackCommandRef = useRef(applyPlaybackCommand);
  applyPlaybackCommandRef.current = applyPlaybackCommand;
  const startProgressRafRef = useRef(startProgressRaf);
  startProgressRafRef.current = startProgressRaf;
  const stopProgressRafRef = useRef(stopProgressRaf);
  stopProgressRafRef.current = stopProgressRaf;

  const openConnection = useCallback(
    (creds: NonNullable<typeof sessionCredsRef.current>) => {
      stopTimers();
      closeSocketSafely(socketRef.current);
      socketRef.current = null;

      userDisconnectedRef.current = false;
      roomCreatedFlagRef.current = false;
      clockRef.current.reset();
      setLastError(null);
      setRoomFullNotice(null);
      setWaitingRoomState(null);
      setAutoplayBlockedState(false);
      setAutoplayMuted(false);
      updatePhase('connecting');

      const origin = normalizeSocketIoOrigin(creds.serverUrl);
      const socket = io(origin, {
        path: '/socket.io',
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 500,
        reconnectionDelayMax: 15_000,
        randomizationFactor: 0.4,
        timeout: 10_000,
      });
      socketRef.current = socket;

      const emitJoinPayload = () => {
        const currentCreds = sessionCredsRef.current ?? creds;
        socket.emit('message', {
          type: 'join',
          roomCode: currentCreds.roomCode || undefined,
          name: sanitizeDisplayName(currentCreds.name),
          sessionToken: currentCreds.sessionToken,
          inviteToken: currentCreds.inviteToken,
          roomName: currentCreds.roomName,
          isPublic: currentCreds.isPublic,
          controlMode: currentCreds.controlMode,
          category: currentCreds.category,
          maxCapacity: currentCreds.maxCapacity,
          waitingRoomEnabled: currentCreds.waitingRoomEnabled,
          avatarAccent: currentCreds.avatarAccent,
          statusText: currentCreds.statusText,
          videoUrl: currentCreds.videoUrl ?? '',
          videoId: currentCreds.videoUrl || 'featured-party-stage',
          videoTitle: currentCreds.videoTitle || 'Movie Night · Big Buck Bunny',
          durationSec: defaultDurationSecRef.current,
        } satisfies ClientWireMessage);
      };

      socket.on('connect', () => {
        if (socketRef.current !== socket) return;
        updatePhase('calibrating');
        runClockBurst(8, 40);
        emitJoinPayload();

        if (resyncIntervalRef.current) clearInterval(resyncIntervalRef.current);
        resyncIntervalRef.current = setInterval(() => {
          runClockBurst(3, 45);
        }, 20_000);
      });

      socket.io.on('reconnect_attempt', () => {
        if (socketRef.current !== socket || userDisconnectedRef.current) return;
        updatePhase('reconnecting');
      });

      socket.on('disconnect', () => {
        if (socketRef.current !== socket) return;
        stopTimers();
        if (!userDisconnectedRef.current && sessionCredsRef.current?.roomCode) {
          updatePhase('reconnecting');
        } else {
          updatePhase('disconnected');
        }
      });

      socket.on('connect_error', () => {
        if (socketRef.current !== socket) return;
        setLastError('Reconnecting to Watch Together server...');
        if (!userDisconnectedRef.current) {
          updatePhase('reconnecting');
        }
      });

      // --- Clock Sync ---
      socket.on('PONG', (msg: { t0: number; t1: number; t2: number }) => {
        const { justCalibrated } = clockRef.current.recordPong(msg.t0, msg.t1, msg.t2, Date.now());
        if (justCalibrated && phaseRef.current === 'calibrating') {
          updatePhase('connected');
        } else {
          refreshMetrics();
        }
      });

      socket.on('ROOM_CREATED', () => {
        roomCreatedFlagRef.current = true;
      });

      // --- Full State Snapshot ---
      socket.on('SYNC_STATE', (payload: { snapshot: RoomSnapshot }) => {
        const snap = payload.snapshot;
        snapshotRef.current = snap;
        if (sessionCredsRef.current) {
          sessionCredsRef.current.roomCode = snap.roomCode;
          sessionCredsRef.current.sessionToken = snap.sessionToken;
        }
        setWaitingRoomState(null);
        setRoomFullNotice(null);
        setMediaError(null);
        typingMapRef.current.clear();
        syncTypingList();
        setSnapshot(snap);
        setLastError(null);
        updatePhase(clockRef.current.isCalibrated() ? 'connected' : 'calibrating');

        const v = videoRef.current;
        if (hasExternalVideoRef.current && v && isValidDuration(v.duration)) {
          setDurationSec(v.duration);
          setDurationValid(true);
        } else if (isValidDuration(snap.state.durationSec)) {
          setDurationSec(snap.state.durationSec);
          setDurationValid(true);
        } else {
          setDurationSec(0);
          setDurationValid(false);
        }

        const expectedPos = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
        virtualRateRef.current = snap.state.playbackRate;
        applyPlaybackCommandRef.current('rate', {
          rate: snap.state.playbackRate,
          actionId: createActionId(),
        });
        applyPlaybackCommandRef.current(snap.state.paused ? 'pause' : 'play', {
          position: expectedPos,
          executeAt: clockRef.current.serverNow() + 60,
          actionId: createActionId(),
        });

        if (roomCreatedFlagRef.current) {
          roomCreatedFlagRef.current = false;
          const prefSpeed = sessionCredsRef.current?.defaultSpeed;
          if (typeof prefSpeed === 'number' && Math.abs(prefSpeed - snap.state.playbackRate) > 0.01) {
            const normalized = normalizePlaybackRate(prefSpeed);
            socket.emit('message', {
              type: 'rate',
              rate: normalized,
              position: expectedPos,
              actionId: createActionId(),
              version: snap.state.version,
            } satisfies ClientWireMessage);
          }
        }
      });

      // --- On-Demand Sync Response (reconnect / recovery) ---
      socket.on(
        'SYNC_RESPONSE',
        (msg: { state: PlaybackState; expectedPosition?: number; serverTime?: number }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.state.version < cur.state.version) return;
          const next: RoomSnapshot = { ...cur, state: msg.state };
          snapshotRef.current = next;
          setSnapshot(next);
          const targetPos =
            typeof msg.expectedPosition === 'number'
              ? msg.expectedPosition
              : computeExpectedPositionSec(msg.state, clockRef.current.serverNow());
          applyPlaybackCommandRef.current('rate', {
            rate: msg.state.playbackRate,
            actionId: createActionId(),
          });
          applyPlaybackCommandRef.current(msg.state.paused ? 'pause' : 'play', {
            position: targetPos,
            executeAt: clockRef.current.serverNow() + 40,
            actionId: createActionId(),
          });
        }
      );

      // --- Waiting Room Events ---
      socket.on('WAITING_ROOM_ENTER', (payload: WaitingRoomState) => {
        setWaitingRoomState(payload);
        updatePhase('waiting');
        showToast(
          payload.reason === 'room_full'
            ? 'Room is full — placed in waiting room'
            : 'Waiting for host to admit you'
        );
      });

      socket.on('WAITING_ROOM_UPDATE', (payload: { waitingMembers: WaitingMember[] }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, waitingMembers: payload.waitingMembers };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('WAITING_ROOM_REJECTED', (payload: { roomCode: string; message: string }) => {
        userDisconnectedRef.current = true;
        setWaitingRoomState(null);
        setLastError(payload.message);
        showToast(payload.message);
        closeSocketSafely(socket);
        if (socketRef.current === socket) socketRef.current = null;
        updatePhase('disconnected');
      });

      // --- Playback Sync ---
      socket.on(
        'PLAY',
        (msg: {
          version: number;
          position: number;
          executeAt: number;
          actionId: string;
          actorId?: string;
          actorName?: string;
        }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.version <= cur.state.version) return;
          const next: RoomSnapshot = {
            ...cur,
            state: {
              ...cur.state,
              paused: false,
              anchorPosition: msg.position,
              anchorServerTime: msg.executeAt,
              version: msg.version,
            },
            ...(cur.party ? { party: { ...cur.party, countdownEndAt: null, intermission: false } } : {}),
          };
          snapshotRef.current = next;
          setSnapshot(next);
          isAdjustingRateRef.current = false;
          if (!echoGuardRef.current.hasSeenActionId(msg.actionId)) {
            applyPlaybackCommandRef.current('play', {
              position: msg.position,
              executeAt: msg.executeAt,
              actionId: msg.actionId,
            });
          } else {
            startProgressRafRef.current();
          }
          if (msg.actorName) {
            const notice = `${msg.actorName} resumed at ${formatTimestamp(msg.position)}`;
            showToast(notice);
            pushNotification(notice);
          }
        }
      );

      socket.on(
        'PAUSE',
        (msg: {
          version: number;
          position: number;
          actionId: string;
          actorId?: string;
          actorName?: string;
        }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.version <= cur.state.version) return;
          const next: RoomSnapshot = {
            ...cur,
            state: {
              ...cur.state,
              paused: true,
              anchorPosition: msg.position,
              anchorServerTime: clockRef.current.serverNow(),
              version: msg.version,
            },
          };
          snapshotRef.current = next;
          setSnapshot(next);
          isAdjustingRateRef.current = false;
          if (!echoGuardRef.current.hasSeenActionId(msg.actionId)) {
            applyPlaybackCommandRef.current('pause', { position: msg.position, actionId: msg.actionId });
          } else {
            stopProgressRafRef.current();
          }
          if (msg.actorName) {
            const notice = `${msg.actorName} paused at ${formatTimestamp(msg.position)}`;
            showToast(notice);
            pushNotification(notice);
          }
        }
      );

      socket.on(
        'SEEK',
        (msg: {
          version: number;
          position: number;
          executeAt: number;
          actionId: string;
          actorId?: string;
          actorName?: string;
        }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.version <= cur.state.version) return;
          const next: RoomSnapshot = {
            ...cur,
            state: {
              ...cur.state,
              anchorPosition: msg.position,
              anchorServerTime: msg.executeAt,
              version: msg.version,
            },
          };
          snapshotRef.current = next;
          setSnapshot(next);
          isAdjustingRateRef.current = false;

          // Never echo SEEK back onto originator's player or interrupt an active local drag
          if (msg.actorId && msg.actorId === cur.selfId) return;
          if (echoGuardRef.current.hasSeenActionId(msg.actionId)) return;
          if (isLocalDraggingRef.current) return;

          applyPlaybackCommandRef.current(cur.state.paused ? 'seek' : 'play', {
            position: msg.position,
            executeAt: msg.executeAt,
            actionId: msg.actionId,
          });
          if (msg.actorName) {
            const notice = `${msg.actorName} jumped to ${formatTimestamp(msg.position)}`;
            showToast(notice);
            pushNotification(notice);
          }
        }
      );

      socket.on(
        'SPEED_CHANGE',
        (msg: {
          version: number;
          rate: number;
          position: number;
          anchorTime: number;
          actionId: string;
          actorId?: string;
          actorName?: string;
        }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.version <= cur.state.version) return;
          const next: RoomSnapshot = {
            ...cur,
            state: {
              ...cur.state,
              playbackRate: msg.rate,
              anchorPosition: msg.position,
              anchorServerTime: msg.anchorTime,
              version: msg.version,
            },
          };
          snapshotRef.current = next;
          setSnapshot(next);
          isAdjustingRateRef.current = false;
          applyPlaybackCommandRef.current('rate', { rate: msg.rate, actionId: msg.actionId });
          if (msg.actorName) {
            const notice = `${msg.actorName} set speed to ${msg.rate}x`;
            showToast(notice);
            pushNotification(notice);
          }
        }
      );

      socket.on(
        'buffering',
        (msg: { version: number; buffering: boolean; pausedByBuffering: boolean; position: number; executeAt?: number }) => {
          const cur = snapshotRef.current;
          if (!cur || msg.version <= cur.state.version) return;
          const next: RoomSnapshot = {
            ...cur,
            state: {
              ...cur.state,
              paused: Boolean(msg.pausedByBuffering),
              anchorPosition: msg.position,
              anchorServerTime: msg.executeAt ?? clockRef.current.serverNow(),
              version: msg.version,
            },
          };
          snapshotRef.current = next;
          setSnapshot(next);
          if (msg.pausedByBuffering) {
            applyPlaybackCommandRef.current('pause', { position: msg.position, actionId: createActionId() });
          } else if (!msg.buffering && typeof msg.executeAt === 'number') {
            applyPlaybackCommandRef.current('play', {
              position: msg.position,
              executeAt: msg.executeAt,
              actionId: createActionId(),
            });
          }
        }
      );

      // --- Delta Presence & Roles (O(N)) ---
      socket.on('USER_JOINED', (payload: { member: RoomMember }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const exists = cur.members.some((m) => m.id === payload.member.id);
        const members = exists
          ? cur.members.map((m) => (m.id === payload.member.id ? payload.member : m))
          : [...cur.members, payload.member];
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('USER_RECONNECTED', (payload: { member: RoomMember }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const exists = cur.members.some((m) => m.id === payload.member.id);
        const members = exists
          ? cur.members.map((m) => (m.id === payload.member.id ? payload.member : m))
          : [...cur.members, payload.member];
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('USER_LEFT', (payload: { memberId: string; newHostId?: string }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        if (typingMapRef.current.delete(payload.memberId)) {
          syncTypingList();
        }
        const members = cur.members
          .filter((m) => m.id !== payload.memberId)
          .map((m) =>
            payload.newHostId && m.id === payload.newHostId
              ? { ...m, isHost: true, role: 'host' as RoomRole }
              : m
          );
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('PRESENCE_UPDATE', (payload: { patch: Partial<RoomMember> & { id: string } }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const members = cur.members.map((m) =>
          m.id === payload.patch.id ? { ...m, ...payload.patch } : m
        );
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('HOST_CHANGED', (payload: { newHostId: string }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const members = cur.members.map((m) => ({
          ...m,
          isHost: m.id === payload.newHostId,
          role: (m.id === payload.newHostId
            ? 'host'
            : m.isHost
              ? 'moderator'
              : m.role ?? 'participant') as RoomRole,
        }));
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('ROLE_UPDATED', (payload: { memberId: string; role: RoomRole; isHost: boolean }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const members = cur.members.map((m) =>
          m.id === payload.memberId ? { ...m, role: payload.role, isHost: payload.isHost } : m
        );
        const next = { ...cur, members };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      // --- Chat, Reactions, Typing ---
      socket.on('CHAT_MESSAGE', (payload: { message: ChatMessage }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        if (typingMapRef.current.delete(payload.message.authorId)) {
          syncTypingList();
        }
        if (cur.chat.some((c) => c.id === payload.message.id)) return;
        const next = { ...cur, chat: [...cur.chat.slice(-299), payload.message] };
        snapshotRef.current = next;
        setSnapshot(next);
        if (payload.message.kind === 'system') {
          pushNotification(payload.message.text);
        }
      });

      socket.on('TYPING_STATUS', (msg: { memberId: string; name: string; isTyping: boolean }) => {
        const cur = snapshotRef.current;
        if (!cur || msg.memberId === cur.selfId) return;
        if (msg.isTyping) {
          typingMapRef.current.set(msg.memberId, {
            name: msg.name,
            expiresAt: Date.now() + 4500,
          });
        } else {
          typingMapRef.current.delete(msg.memberId);
        }
        syncTypingList();
      });

      socket.on('EMOJI_REACTION', (msg: { messageId: string; reactions: Record<string, string[]> }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = {
          ...cur,
          chat: cur.chat.map((c) =>
            c.id === msg.messageId ? { ...c, reactions: msg.reactions } : c
          ),
        };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('PLAYER_REACT', (msg: { id: string; emoji: ReactionEmoji; memberName: string }) => {
        spawnFloatingReaction(msg.id, msg.emoji, msg.memberName);
      });

      // --- Polls, Games, Party Mode, WebRTC Signaling ---
      socket.on('POLL_UPDATE', (msg: { party: EntertainmentState }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, party: msg.party };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('CELEBRATION', (msg: CelebrationBurst) => {
        setActiveCelebration(msg);
        spawnFloatingReaction(`${msg.id}-1`, msg.emoji, msg.memberName);
        spawnFloatingReaction(`${msg.id}-2`, '🔥', msg.label);
        setTimeout(() => {
          setActiveCelebration((cur) => (cur?.id === msg.id ? null : cur));
        }, 3400);
      });

      socket.on('RTC_SIGNAL', (msg: { fromMemberId: string; signal: RtcSignalPayload }) => {
        rtcSignalListenerRef.current?.(msg.fromMemberId, msg.signal);
      });

      socket.on('NOTE_ADDED', (msg: { note: SharedNote }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, notes: [...cur.notes, msg.note] };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('FLAG_ADDED', (msg: { flag: DoubtFlag }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, flags: [...cur.flags, msg.flag] };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('FLAG_UPVOTED', (msg: { flagId: string; upvoterIds: string[] }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = {
          ...cur,
          flags: cur.flags.map((f) =>
            f.id === msg.flagId ? { ...f, upvoterIds: msg.upvoterIds } : f
          ),
        };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('SETTINGS_UPDATE', (msg: { settings: RoomSettings }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, settings: msg.settings };
        snapshotRef.current = next;
        setSnapshot(next);
      });

      socket.on('VIDEO_UPDATE', (msg: { state: PlaybackState }) => {
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, state: msg.state };
        snapshotRef.current = next;
        setSnapshot(next);
        setAutoplayBlockedState(false);
        virtualTimeRef.current = 0;
        setCurrentTimeSec(0);
        applyPlaybackCommandRef.current('rate', {
          rate: msg.state.playbackRate,
          actionId: createActionId(),
        });
        applyPlaybackCommandRef.current(msg.state.paused ? 'pause' : 'play', {
          position: 0,
          executeAt: msg.state.anchorServerTime,
          actionId: createActionId(),
        });
        pushNotification(`Now playing: ${msg.state.videoTitle}`);
      });

      socket.on(
        'QUEUE_UPDATE',
        (msg: { queue: QueueItem[]; activeQueueIndex: number; shuffle: boolean; repeatMode: RepeatMode }) => {
          const cur = snapshotRef.current;
          if (!cur) return;
          const next: RoomSnapshot = {
            ...cur,
            queue: msg.queue,
            activeQueueIndex: msg.activeQueueIndex,
            settings: {
              ...cur.settings,
              shuffle: msg.shuffle,
              repeatMode: msg.repeatMode,
            },
          };
          snapshotRef.current = next;
          setSnapshot(next);
        }
      );

      socket.on('ROOM_ENDED', (msg: { message: string }) => {
        userDisconnectedRef.current = true;
        stopTimers();
        closeSocketSafely(socket);
        socketRef.current = null;
        snapshotRef.current = null;
        sessionCredsRef.current = null;
        setWaitingRoomState(null);
        setSnapshot(null);
        setLastError(msg.message);
        showToast(msg.message);
        updatePhase('disconnected');
      });

      socket.on('SUMMARY_LOADING', (msg: { loading: boolean }) => {
        setSummaryLoading(msg.loading);
      });

      socket.on('SUMMARY_READY', (msg: { summary: StudySummary }) => {
        setSummaryLoading(false);
        const cur = snapshotRef.current;
        if (!cur) return;
        const next = { ...cur, summary: msg.summary };
        snapshotRef.current = next;
        setSnapshot(next);
        showToast('Party recap ready');
      });

      const handleRoomError = (msg: { code: string; message: string }) => {
        setSummaryLoading(false);
        if (msg.code === 'ROOM_FULL') {
          setRoomFullNotice(msg.message);
        }
        if (msg.code !== 'GAME_MISS') {
          setLastError(msg.message);
        }
        showToast(msg.message);
        if (
          msg.code === 'REMOVED' ||
          ((msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'ROOM_LOCKED') &&
            !snapshotRef.current)
        ) {
          userDisconnectedRef.current = true;
          sessionCredsRef.current = null;
          stopTimers();
          closeSocketSafely(socket);
          if (socketRef.current === socket) socketRef.current = null;
          if (msg.code === 'REMOVED') {
            snapshotRef.current = null;
            setSnapshot(null);
          }
          updatePhase('disconnected');
        }
      };

      socket.on('ERROR', handleRoomError);
      socket.on('ROOM_FULL', handleRoomError);
      socket.on('ROOM_LOCKED', handleRoomError);
    },
    [
      closeSocketSafely,
      pushNotification,
      refreshMetrics,
      runClockBurst,
      sendWs,
      setAutoplayBlockedState,
      showToast,
      spawnFloatingReaction,
      stopTimers,
      syncTypingList,
      updatePhase,
      videoRef,
    ]
  );

  // Sync HTML5 video element whenever video URL mounts or paused state flips
  useEffect(() => {
    const snap = snapshotRef.current;
    if (!hasExternalVideo || !snap) return;
    const video = videoRef.current;
    if (!video) return;

    const rate = snap.state.playbackRate;
    if (Number.isFinite(rate) && rate > 0 && Math.abs(video.playbackRate - rate) > 0.01) {
      video.playbackRate = rate;
    }

    if (snap.state.paused) {
      if (!video.paused) {
        beginRemoteSuppression(createActionId(), 350);
        video.pause();
      }
      return;
    }

    if (video.paused && !video.ended && video.readyState >= 2 && !autoplayBlockedRef.current) {
      const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
      void attemptHtml5Play(video, expected);
    }
  }, [
    attemptHtml5Play,
    beginRemoteSuppression,
    hasExternalVideo,
    snapshot?.state.paused,
    snapshot?.state.videoUrl,
    videoRef,
  ]);

  // 1000ms drift check & conditional progress RAF cleanup
  useEffect(() => {
    const snap = snapshotRef.current;
    if (snap && !snap.state.paused) {
      startProgressRaf();
    } else {
      stopProgressRaf();
    }

    const driftTimer = setInterval(() => {
      const currentSnap = snapshotRef.current;
      if (
        !currentSnap ||
        phaseRef.current === 'disconnected' ||
        phaseRef.current === 'waiting' ||
        isLocalDraggingRef.current
      ) {
        return;
      }

      const expected = computeExpectedPositionSec(currentSnap.state, clockRef.current.serverNow());
      const video = videoRef.current;
      const mode = resolvePlayerMode({
        isYouTube: isYouTubeRef.current,
        hasExternalVideo: hasExternalVideoRef.current,
      });
      const yt = mode === 'youtube' ? youtubeBridgeRef?.current : null;

      if (mode === 'html5' && !currentSnap.state.paused && video && video.paused && !video.ended) {
        lastDriftMsRef.current = (video.currentTime - expected) * 1000;
        if (video.readyState >= 2 && !autoplayBlockedRef.current) {
          void attemptHtml5Play(video, expected);
        }
        refreshMetrics();
        return;
      }

      const actual =
        mode === 'youtube' && yt
          ? yt.getCurrentTime()
          : mode === 'html5' && video
            ? video.currentTime
            : virtualTimeRef.current;
      const isPaused =
        currentSnap.state.paused ||
        (mode === 'youtube' && yt
          ? yt.isPaused()
          : mode === 'html5' && video
            ? video.paused
            : false);
      const isBuffering = mode === 'html5' && video ? video.readyState < 3 : false;
      const isSeeking = mode === 'html5' && video ? video.seeking : false;

      const decision = decideDriftCorrection({
        actualPositionSec: actual,
        expectedPositionSec: expected,
        targetPlaybackRate: currentSnap.state.playbackRate,
        currentPlaybackRate:
          mode === 'html5' && video ? video.playbackRate : virtualRateRef.current,
        isPaused,
        isBuffering,
        isSeeking,
        isAdjustingRate: isAdjustingRateRef.current,
      });

      lastDriftMsRef.current = decision.driftMs;
      isAdjustingRateRef.current = decision.nextAdjustingRate;

      if (decision.action === 'adjust_rate' || decision.action === 'restore_rate') {
        virtualRateRef.current = decision.playbackRate;
        if (mode === 'html5' && video) {
          beginRemoteSuppression(createActionId(), 250);
          video.playbackRate = decision.playbackRate;
        }
      } else if (decision.action === 'hard_seek') {
        virtualTimeRef.current = decision.targetPositionSec;
        virtualRateRef.current = decision.playbackRate;
        if (mode === 'youtube' && yt) {
          beginRemoteSuppression(createActionId());
          yt.seekTo(decision.targetPositionSec);
        } else if (mode === 'html5' && video) {
          beginRemoteSuppression(createActionId());
          if (canSeekHtml5Video(video)) {
            video.currentTime = decision.targetPositionSec;
          }
          video.playbackRate = decision.playbackRate;
        }
      }

      const now = Date.now();
      if (socketRef.current?.connected && now - lastTelemetryAtRef.current >= 5000) {
        lastTelemetryAtRef.current = now;
        sendWs({
          type: 'sync_telemetry',
          driftMs: Math.round(decision.driftMs),
          rttMs: clockRef.current.getRttMs() ?? undefined,
        });
      }

      refreshMetrics();
    }, 1000);

    return () => {
      stopProgressRaf();
      clearInterval(driftTimer);
    };
  }, [
    attemptHtml5Play,
    beginRemoteSuppression,
    hasExternalVideo,
    isYouTube,
    refreshMetrics,
    sendWs,
    startProgressRaf,
    stopProgressRaf,
    videoRef,
    youtubeBridgeRef,
  ]);

  useEffect(() => {
    return () => {
      userDisconnectedRef.current = true;
      stopProgressRaf();
      stopTimers();
      if (dragThrottleTimerRef.current) clearTimeout(dragThrottleTimerRef.current);
      if (remoteClearTimerRef.current) clearTimeout(remoteClearTimerRef.current);
      cancelScheduledRef.current?.();
      closeSocketSafely(socketRef.current);
      socketRef.current = null;
    };
  }, [closeSocketSafely, stopProgressRaf, stopTimers]);

  const joinOrCreate = useCallback(
    (opts: {
      name: string;
      roomCode?: string;
      inviteToken?: string;
      serverUrl?: string;
      roomName?: string;
      isPublic?: boolean;
      controlMode?: ControlMode;
      category?: PartyCategory;
      maxCapacity?: number;
      waitingRoomEnabled?: boolean;
      avatarAccent?: string;
      statusText?: string;
      videoTitle?: string;
      videoUrl?: string;
      defaultSpeed?: number;
    }) => {
      const creds = {
        serverUrl: opts.serverUrl || getDefaultWsUrl(),
        name: opts.name,
        roomCode: opts.roomCode?.trim().toUpperCase() || undefined,
        inviteToken: opts.inviteToken,
        roomName: opts.roomName,
        isPublic: opts.isPublic,
        controlMode: opts.controlMode,
        category: opts.category,
        maxCapacity: opts.maxCapacity,
        waitingRoomEnabled: opts.waitingRoomEnabled,
        avatarAccent: opts.avatarAccent,
        statusText: opts.statusText,
        videoTitle: opts.videoTitle,
        videoUrl: opts.videoUrl,
        defaultSpeed: opts.defaultSpeed,
      };
      sessionCredsRef.current = creds;
      openConnection(creds);
    },
    [openConnection]
  );

  const leaveRoom = useCallback(() => {
    userDisconnectedRef.current = true;
    sendWs({ type: 'leave' });
    stopProgressRaf();
    stopTimers();
    if (dragThrottleTimerRef.current) clearTimeout(dragThrottleTimerRef.current);
    cancelScheduledRef.current?.();
    closeSocketSafely(socketRef.current);
    socketRef.current = null;
    snapshotRef.current = null;
    sessionCredsRef.current = null;
    typingMapRef.current.clear();
    setTypingUsers([]);
    setWaitingRoomState(null);
    setSnapshot(null);
    setSummaryLoading(false);
    setLastError(null);
    updatePhase('disconnected');
  }, [closeSocketSafely, sendWs, stopProgressRaf, stopTimers, updatePhase]);

  const resumeBlockedPlayback = useCallback(
    async (unmute = true) => {
      const video = videoRef.current;
      const snap = snapshotRef.current;
      if (!video) return;
      setAutoplayBlockedState(false);
      if (unmute) {
        video.muted = false;
        setAutoplayMuted(false);
      }
      const expected = snap
        ? computeExpectedPositionSec(snap.state, clockRef.current.serverNow())
        : video.currentTime;
      await attemptHtml5Play(video, expected);
    },
    [attemptHtml5Play, setAutoplayBlockedState, videoRef]
  );

  const togglePlayPause = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap) return;
    const mode = resolvePlayerMode({
      isYouTube: isYouTubeRef.current,
      hasExternalVideo: hasExternalVideoRef.current,
    });
    const yt = mode === 'youtube' ? youtubeBridgeRef?.current : null;
    if (
      !snap.state.paused &&
      mode === 'html5' &&
      videoRef.current?.paused &&
      !videoRef.current.ended &&
      autoplayBlockedRef.current
    ) {
      void resumeBlockedPlayback(true);
      return;
    }
    const pos = yt
      ? yt.getCurrentTime()
      : mode === 'html5' && videoRef.current
        ? videoRef.current.currentTime
        : virtualTimeRef.current;
    if (snap.state.paused) {
      sendWs({ type: 'play', position: pos, actionId: createActionId(), version: snap.state.version });
    } else {
      sendWs({ type: 'pause', position: pos, actionId: createActionId(), version: snap.state.version });
    }
  }, [resumeBlockedPlayback, sendWs, videoRef, youtubeBridgeRef]);

  const pauseRoom = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap || snap.state.paused) return;
    const mode = resolvePlayerMode({
      isYouTube: isYouTubeRef.current,
      hasExternalVideo: hasExternalVideoRef.current,
    });
    const yt = mode === 'youtube' ? youtubeBridgeRef?.current : null;
    const pos = yt
      ? yt.getCurrentTime()
      : mode === 'html5' && videoRef.current
        ? videoRef.current.currentTime
        : virtualTimeRef.current;
    sendWs({ type: 'pause', position: pos, actionId: createActionId(), version: snap.state.version });
  }, [sendWs, videoRef, youtubeBridgeRef]);

  const getEffectiveDurationSec = useCallback(() => {
    const v = videoRef.current;
    if (hasExternalVideoRef.current && v && isValidDuration(v.duration)) return v.duration;
    if (isValidDuration(durationSec)) return durationSec;
    if (isValidDuration(snapshotRef.current?.state.durationSec)) {
      return snapshotRef.current!.state.durationSec;
    }
    return defaultDurationSecRef.current;
  }, [durationSec, videoRef]);

  const sendSeekWithAck = useCallback(
    (clampedPos: number) => {
      const snap = snapshotRef.current;
      if (!snap || !socketRef.current?.connected) return;
      const actionId = createActionId();
      echoGuardRef.current.markRemoteAction(actionId, 350);
      socketRef.current.emit(
        'message',
        {
          type: 'seek',
          position: clampedPos,
          actionId,
          version: snap.state.version,
        } satisfies ClientWireMessage,
        (ack?: {
          ok?: boolean;
          version?: number;
          position?: number;
          anchorServerTime?: number;
          paused?: boolean;
        }) => {
          const cur = snapshotRef.current;
          if (!cur || !ack?.ok || typeof ack.version !== 'number') return;
          if (ack.version > cur.state.version) {
            const next: RoomSnapshot = {
              ...cur,
              state: {
                ...cur.state,
                version: ack.version,
                anchorPosition: typeof ack.position === 'number' ? ack.position : clampedPos,
                anchorServerTime:
                  typeof ack.anchorServerTime === 'number'
                    ? ack.anchorServerTime
                    : clockRef.current.serverNow(),
              },
            };
            snapshotRef.current = next;
            setSnapshot(next);
          }
        }
      );
    },
    []
  );

  const previewSeekLocally = useCallback(
    (targetSec: number) => {
      const maxDur = getEffectiveDurationSec();
      const clamped = clampNumber(targetSec, 0, maxDur);
      setMediaEnded(false);
      setCurrentTimeSec(clamped);
      virtualTimeRef.current = clamped;
      virtualLastTickRef.current = performance.now();

      const yt = isYouTube ? youtubeBridgeRef?.current : null;
      const v = videoRef.current;
      if (yt) {
        suppressNativeSeekUntilRef.current = Date.now() + 250;
        yt.seekTo(clamped);
      } else if (hasExternalVideo && v) {
        suppressNativeSeekUntilRef.current = Date.now() + 250;
        if (Math.abs(v.currentTime - clamped) > 0.02) {
          v.currentTime = clamped;
        }
      }
      return clamped;
    },
    [getEffectiveDurationSec, hasExternalVideo, isYouTube, videoRef, youtubeBridgeRef]
  );

  const scheduleThrottledSeek = useCallback(
    (clampedPos: number) => {
      const now = Date.now();
      const elapsed = now - lastDragBroadcastAtRef.current;
      if (elapsed >= SEEK_DRAG_THROTTLE_MS) {
        if (dragThrottleTimerRef.current) {
          clearTimeout(dragThrottleTimerRef.current);
          dragThrottleTimerRef.current = null;
        }
        pendingDragTargetRef.current = null;
        lastDragBroadcastAtRef.current = now;
        sendSeekWithAck(clampedPos);
        return;
      }

      pendingDragTargetRef.current = clampedPos;
      if (!dragThrottleTimerRef.current) {
        const waitMs = Math.max(16, SEEK_DRAG_THROTTLE_MS - elapsed);
        dragThrottleTimerRef.current = setTimeout(() => {
          dragThrottleTimerRef.current = null;
          const pending = pendingDragTargetRef.current;
          pendingDragTargetRef.current = null;
          if (pending !== null) {
            lastDragBroadcastAtRef.current = Date.now();
            sendSeekWithAck(pending);
          }
        }, waitMs);
      }
    },
    [sendSeekWithAck]
  );

  const beginTimelineDrag = useCallback(
    (targetSec: number) => {
      isLocalDraggingRef.current = true;
      const clamped = previewSeekLocally(targetSec);
      scheduleThrottledSeek(clamped);
    },
    [previewSeekLocally, scheduleThrottledSeek]
  );

  const updateTimelineDrag = useCallback(
    (targetSec: number) => {
      const clamped = previewSeekLocally(targetSec);
      scheduleThrottledSeek(clamped);
    },
    [previewSeekLocally, scheduleThrottledSeek]
  );

  const endTimelineDrag = useCallback(
    (finalTargetSec: number) => {
      if (dragThrottleTimerRef.current) {
        clearTimeout(dragThrottleTimerRef.current);
        dragThrottleTimerRef.current = null;
      }
      pendingDragTargetRef.current = null;
      const clamped = previewSeekLocally(finalTargetSec);
      isLocalDraggingRef.current = false;
      lastDragBroadcastAtRef.current = Date.now();
      sendSeekWithAck(clamped);
      const v = videoRef.current;
      if (hasExternalVideo && v && !v.paused && !v.ended) {
        startProgressRaf();
      }
    },
    [hasExternalVideo, previewSeekLocally, sendSeekWithAck, startProgressRaf, videoRef]
  );

  const seekRoom = useCallback(
    (positionSec: number) => {
      const clamped = previewSeekLocally(positionSec);
      sendSeekWithAck(clamped);
    },
    [previewSeekLocally, sendSeekWithAck]
  );

  const restartRoom = useCallback(() => {
    const snap = snapshotRef.current;
    previewSeekLocally(0);
    if (!snap) {
      if (hasExternalVideo && videoRef.current) {
        void videoRef.current.play().catch(() => {});
      }
      return;
    }
    sendWs({
      type: 'play',
      position: 0,
      actionId: createActionId(),
      version: snap.state.version,
    });
  }, [hasExternalVideo, previewSeekLocally, sendWs, videoRef]);

  const requestSync = useCallback(() => {
    sendWs({ type: 'sync_request' });
  }, [sendWs]);

  const handleMediaLoadedMetadata = useCallback(
    (video: HTMLVideoElement) => {
      setMediaError(null);
      setMediaEnded(video.ended);
      if (isValidDuration(video.duration)) {
        setDurationSec(video.duration);
        setDurationValid(true);
      } else {
        setDurationValid(false);
      }
      syncBuffersFromElement(video, snapshotRef.current?.state.durationSec);
      const snap = snapshotRef.current;
      if (snap && !isLocalDraggingRef.current) {
        if (Number.isFinite(snap.state.playbackRate) && snap.state.playbackRate > 0) {
          video.playbackRate = snap.state.playbackRate;
        }
        const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
        const maxDur = isValidDuration(video.duration) ? video.duration : expected;
        const target = clampNumber(expected, 0, maxDur);
        if (canSeekHtml5Video(video) && shouldSeekVideo(video.currentTime, target, 0.25)) {
          beginRemoteSuppression(createActionId(), 400);
          video.currentTime = target;
        }
        setCurrentTimeSec(target);
        if (!snap.state.paused && video.paused && !video.ended && !autoplayBlockedRef.current) {
          void attemptHtml5Play(video, target);
          return;
        }
        if (snap.state.paused && !video.paused) {
          beginRemoteSuppression(createActionId(), 350);
          video.pause();
        }
      }
      if (!video.paused && !video.ended) {
        startProgressRaf();
      } else {
        stopProgressRaf();
      }
    },
    [attemptHtml5Play, beginRemoteSuppression, startProgressRaf, stopProgressRaf, syncBuffersFromElement]
  );

  const handleMediaCanPlay = useCallback(
    (video: HTMLVideoElement) => {
      syncBuffersFromElement(video, snapshotRef.current?.state.durationSec);
      const snap = snapshotRef.current;
      if (
        snap &&
        !snap.state.paused &&
        video.paused &&
        !video.ended &&
        !autoplayBlockedRef.current &&
        !isLocalDraggingRef.current
      ) {
        const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
        void attemptHtml5Play(video, expected);
      }
    },
    [attemptHtml5Play, syncBuffersFromElement]
  );

  const handleMediaDurationChange = useCallback(
    (video: HTMLVideoElement) => {
      if (isValidDuration(video.duration)) {
        setDurationSec(video.duration);
        setDurationValid(true);
        syncBuffersFromElement(video, video.duration);
      } else {
        setDurationSec(0);
        setDurationValid(false);
      }
    },
    [syncBuffersFromElement]
  );

  const handleMediaTimeUpdate = useCallback(
    (video: HTMLVideoElement) => {
      if (isLocalDraggingRef.current) return;
      if (Number.isFinite(video.currentTime)) {
        setCurrentTimeSec(Math.max(0, video.currentTime));
      }
      syncBuffersFromElement(video, snapshotRef.current?.state.durationSec);
    },
    [syncBuffersFromElement]
  );

  const handleMediaProgress = useCallback(
    (video: HTMLVideoElement) => {
      syncBuffersFromElement(video, snapshotRef.current?.state.durationSec);
    },
    [syncBuffersFromElement]
  );

  const handleMediaPlay = useCallback(
    (video: HTMLVideoElement) => {
      setAutoplayBlockedState(false);
      setMediaEnded(false);
      setMediaError(null);
      if (!video.paused && !video.ended) {
        startProgressRaf();
      }
    },
    [setAutoplayBlockedState, startProgressRaf]
  );

  const handleMediaPause = useCallback(
    (video: HTMLVideoElement) => {
      stopProgressRaf();
      if (!isLocalDraggingRef.current && Number.isFinite(video.currentTime)) {
        setCurrentTimeSec(Math.max(0, video.currentTime));
      }
    },
    [stopProgressRaf]
  );

  const handleMediaSeeking = useCallback(
    (video: HTMLVideoElement) => {
      if (
        isApplyingRemoteActionRef.current ||
        echoGuardRef.current.isApplyingRemote() ||
        isLocalDraggingRef.current ||
        Date.now() < suppressNativeSeekUntilRef.current
      ) {
        return;
      }
      if (!Number.isFinite(video.currentTime)) return;
      const clamped = clampNumber(video.currentTime, 0, getEffectiveDurationSec());
      setCurrentTimeSec(clamped);
      scheduleThrottledSeek(clamped);
    },
    [getEffectiveDurationSec, scheduleThrottledSeek]
  );

  const handleMediaSeeked = useCallback(
    (video: HTMLVideoElement) => {
      if (remoteClearTimerRef.current) {
        clearTimeout(remoteClearTimerRef.current);
        remoteClearTimerRef.current = null;
      }
      isApplyingRemoteActionRef.current = false;
      if (!isLocalDraggingRef.current && Number.isFinite(video.currentTime)) {
        setCurrentTimeSec(Math.max(0, video.currentTime));
      }
      syncBuffersFromElement(video, snapshotRef.current?.state.durationSec);
    },
    [syncBuffersFromElement]
  );

  const handleMediaEnded = useCallback(
    (video: HTMLVideoElement) => {
      stopProgressRaf();
      setMediaEnded(true);
      const dur = isValidDuration(video.duration)
        ? video.duration
        : snapshotRef.current?.state.durationSec || 0;
      if (isValidDuration(dur)) {
        setDurationSec(dur);
        setDurationValid(true);
        setCurrentTimeSec(dur);
      }
    },
    [stopProgressRaf]
  );

  const handleMediaError = useCallback(
    (message?: string) => {
      if (!message) {
        setMediaError(null);
        return;
      }
      stopProgressRaf();
      setMediaError(message);
    },
    [stopProgressRaf]
  );

  const setPlaybackRateRoom = useCallback(
    (rate: number) => {
      const snap = snapshotRef.current;
      if (!snap) return;
      const clamped = normalizePlaybackRate(rate);
      const yt = isYouTube ? youtubeBridgeRef?.current : null;
      const pos = yt
        ? yt.getCurrentTime()
        : hasExternalVideo && videoRef.current
          ? videoRef.current.currentTime
          : computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
      sendWs({
        type: 'rate',
        rate: clamped,
        position: pos,
        actionId: createActionId(),
        version: snap.state.version,
      });
    },
    [hasExternalVideo, isYouTube, sendWs, videoRef, youtubeBridgeRef]
  );

  const resyncRoom = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap) return;
    const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
    sendWs({ type: 'resync', position: expected, actionId: createActionId() });
    showToast('Resynced all participants');
  }, [sendWs, showToast]);

  const sendChat = useCallback(
    (text: string, replyTo?: ChatReplyRef, opts?: { spoiler?: boolean; sticker?: string }) => {
      sendWs({
        type: 'chat',
        text,
        ...(replyTo ? { replyTo } : {}),
        ...(opts?.spoiler ? { spoiler: true } : {}),
        ...(opts?.sticker ? { sticker: opts.sticker } : {}),
      });
    },
    [sendWs]
  );

  const loadOlderChat = useCallback(async () => {
    const snap = snapshotRef.current;
    if (!snap || loadingOlderChat) return;
    const oldestTs = snap.chat[0]?.createdAt;
    setLoadingOlderChat(true);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (oldestTs) qs.set('before', String(oldestTs));
      const res = await fetch(`/api/rooms/${snap.roomCode}/messages?${qs.toString()}`, {
        headers: snap.sessionToken
          ? { Authorization: `Bearer ${snap.sessionToken}` }
          : undefined,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { messages?: ChatMessage[]; hasMore?: boolean };
      const older = data.messages ?? [];
      if (older.length > 0) {
        const cur = snapshotRef.current;
        if (!cur) return;
        const existingIds = new Set(cur.chat.map((m) => m.id));
        const deduped = older.filter((m) => !existingIds.has(m.id));
        const next: RoomSnapshot = {
          ...cur,
          chat: [...deduped, ...cur.chat],
          hasMoreChat: Boolean(data.hasMore),
        };
        snapshotRef.current = next;
        setSnapshot(next);
      } else if (snapshotRef.current) {
        const next = { ...snapshotRef.current, hasMoreChat: false };
        snapshotRef.current = next;
        setSnapshot(next);
      }
    } finally {
      setLoadingOlderChat(false);
    }
  }, [loadingOlderChat]);

  const toggleReaction = useCallback(
    (messageId: string, emoji: ReactionEmoji) => {
      sendWs({ type: 'chat_react', messageId, emoji });
    },
    [sendWs]
  );

  const sendPlayerReaction = useCallback(
    (emoji: ReactionEmoji) => {
      sendWs({ type: 'player_react', emoji });
    },
    [sendWs]
  );

  const setTypingStatus = useCallback(
    (isTyping: boolean) => {
      sendWs({ type: 'typing_status', isTyping });
    },
    [sendWs]
  );

  const sendVoiceState = useCallback(
    (voiceJoined: boolean, voiceMuted: boolean, isSpeaking: boolean, camEnabled?: boolean) => {
      sendWs({ type: 'voice_state', voiceJoined, voiceMuted, isSpeaking, camEnabled });
    },
    [sendWs]
  );

  const updateProfile = useCallback(
    (opts: { name?: string; avatarAccent?: string; statusText?: string }) => {
      sendWs({ type: 'profile_update', ...opts });
    },
    [sendWs]
  );

  const sendRtcSignal = useCallback(
    (targetMemberId: string, signal: RtcSignalPayload) => {
      sendWs({ type: 'rtc_signal', targetMemberId, signal });
    },
    [sendWs]
  );

  const setRtcSignalHandler = useCallback(
    (handler: ((fromMemberId: string, signal: RtcSignalPayload) => void) | null) => {
      rtcSignalListenerRef.current = handler;
    },
    []
  );

  const updatePartyMode = useCallback(
    (opts: {
      category?: PartyCategory;
      intermission?: boolean;
      spoilerFree?: boolean;
      countdownSec?: number;
      sportType?: SportKind;
      teamA?: string;
      teamB?: string;
    }) => {
      sendWs({ type: 'party_mode_update', ...opts });
    },
    [sendWs]
  );

  const rateMovie = useCallback(
    (rating: number) => {
      sendWs({ type: 'movie_rate', rating });
    },
    [sendWs]
  );

  const voteTeam = useCallback(
    (side: 'A' | 'B') => {
      sendWs({ type: 'team_vote', side });
    },
    [sendWs]
  );

  const triggerCelebration = useCallback(
    (label: string, emoji: ReactionEmoji) => {
      sendWs({ type: 'celebration_trigger', label, emoji });
    },
    [sendWs]
  );

  const createPoll = useCallback(
    (question: string, options: string[]) => {
      sendWs({ type: 'poll_create', question, options });
    },
    [sendWs]
  );

  const votePoll = useCallback(
    (pollId: string, optionId: string) => {
      sendWs({ type: 'poll_vote', pollId, optionId });
    },
    [sendWs]
  );

  const closePoll = useCallback(() => {
    sendWs({ type: 'poll_close' });
  }, [sendWs]);

  const gameAction = useCallback(
    (opts: {
      action: 'start' | 'next' | 'vote' | 'guess' | 'reveal' | 'end';
      kind?: PartyGameKind;
      optionIndex?: number;
      guessText?: string;
    }) => {
      sendWs({ type: 'game_action', ...opts });
    },
    [sendWs]
  );

  const updateSettings = useCallback(
    (update: {
      controlMode?: ControlMode;
      waitForEveryone?: boolean;
      roomName?: string;
      isPublic?: boolean;
      locked?: boolean;
      maxCapacity?: number;
      waitingRoomEnabled?: boolean;
      category?: PartyCategory;
    }) => {
      sendWs({ type: 'update_settings', ...update });
    },
    [sendWs]
  );

  const transferHost = useCallback(
    (targetMemberId: string) => {
      sendWs({ type: 'host_transfer', targetMemberId });
    },
    [sendWs]
  );

  const updateMemberRole = useCallback(
    (targetMemberId: string, role: 'moderator' | 'participant') => {
      sendWs({ type: 'role_update', targetMemberId, role });
    },
    [sendWs]
  );

  const admitWaitingGuest = useCallback(
    (targetWaitingId: string) => {
      sendWs({ type: 'waiting_admit', targetWaitingId });
    },
    [sendWs]
  );

  const rejectWaitingGuest = useCallback(
    (targetWaitingId: string) => {
      sendWs({ type: 'waiting_reject', targetWaitingId });
    },
    [sendWs]
  );

  const muteMember = useCallback(
    (targetMemberId: string, muted: boolean) => {
      sendWs({ type: 'mute_member', targetMemberId, muted });
    },
    [sendWs]
  );

  const removeMember = useCallback(
    (targetMemberId: string) => {
      sendWs({ type: 'remove_member', targetMemberId });
    },
    [sendWs]
  );

  const endRoom = useCallback(() => {
    sendWs({ type: 'end_room' });
  }, [sendWs]);

  const updateVideo = useCallback(
    (videoUrl: string, videoTitle: string, durationSec: number) => {
      sendWs({
        type: 'update_video',
        videoUrl,
        videoId: videoUrl || 'featured-party-stage',
        videoTitle,
        durationSec,
      });
    },
    [sendWs]
  );

  const addQueueItem = useCallback(
    (
      item: {
        title: string;
        videoUrl: string;
        videoId: string;
        durationSec: number;
        thumbnailUrl?: string;
        sourceKind: VideoSourceKind;
      },
      playNow = false,
      playNext = false
    ) => {
      sendWs({ type: 'queue_add', item, playNow, playNext });
    },
    [sendWs]
  );

  const removeQueueItem = useCallback(
    (itemId: string) => {
      sendWs({ type: 'queue_remove', itemId });
    },
    [sendWs]
  );

  const reorderQueue = useCallback(
    (fromIndex: number, toIndex: number) => {
      sendWs({ type: 'queue_reorder', fromIndex, toIndex });
    },
    [sendWs]
  );

  const playQueueIndex = useCallback(
    (index: number) => {
      sendWs({ type: 'queue_play_index', index });
    },
    [sendWs]
  );

  const updateQueueSettings = useCallback(
    (opts: { shuffle?: boolean; repeatMode?: RepeatMode }) => {
      sendWs({ type: 'queue_settings', ...opts });
    },
    [sendWs]
  );

  const fetchPublicRooms = useCallback(async (): Promise<PublicRoomListing[]> => {
    try {
      const res = await fetch('/api/rooms/public');
      if (!res.ok) return [];
      const data = (await res.json()) as { rooms?: PublicRoomListing[] };
      return data.rooms ?? [];
    } catch {
      return [];
    }
  }, []);

  const createSignedInviteLink = useCallback(async (): Promise<string | null> => {
    const snap = snapshotRef.current;
    if (!snap || typeof window === 'undefined') return null;
    const base = `${window.location.origin}${window.location.pathname}?room=${snap.roomCode}`;
    try {
      const res = await fetch(`/api/rooms/${snap.roomCode}/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${snap.sessionToken}`,
        },
        body: JSON.stringify({ sessionToken: snap.sessionToken }),
      });
      if (!res.ok) return base;
      const data = (await res.json()) as { inviteToken?: string };
      return data.inviteToken ? `${base}&invite=${encodeURIComponent(data.inviteToken)}` : base;
    } catch {
      return base;
    }
  }, []);

  return {
    phase,
    snapshot,
    metrics,
    summaryLoading,
    lastError,
    roomFullNotice,
    waitingRoomState,
    loadingOlderChat,
    currentTimeSec,
    durationSec,
    durationValid,
    bufferedSec,
    bufferedRanges,
    mediaEnded,
    mediaError,
    autoplayMuted,
    autoplayBlocked,
    toastMessage,
    typingUsers,
    floatingReactions,
    activeCelebration,
    notifications,
    echoGuard: echoGuardRef.current,
    isApplyingRemoteAction: () =>
      isApplyingRemoteActionRef.current || echoGuardRef.current.isApplyingRemote(),
    serverNow: () => clockRef.current.serverNow(),
    dismissRoomFullNotice: () => setRoomFullNotice(null),
    showToast,
    clearAutoplayMuted,
    resumeBlockedPlayback,
    markAllNotificationsRead,
    joinOrCreate,
    leaveRoom,
    togglePlayPause,
    pauseRoom,
    seekRoom,
    restartRoom,
    beginTimelineDrag,
    updateTimelineDrag,
    endTimelineDrag,
    requestSync,
    handleMediaLoadedMetadata,
    handleMediaCanPlay,
    handleMediaDurationChange,
    handleMediaTimeUpdate,
    handleMediaProgress,
    handleMediaPlay,
    handleMediaPause,
    handleMediaSeeking,
    handleMediaSeeked,
    handleMediaEnded,
    handleMediaError,
    setPlaybackRateRoom,
    resyncRoom,
    sendChat,
    loadOlderChat,
    toggleReaction,
    sendPlayerReaction,
    setTypingStatus,
    sendVoiceState,
    updateProfile,
    sendRtcSignal,
    setRtcSignalHandler,
    updatePartyMode,
    rateMovie,
    voteTeam,
    triggerCelebration,
    createPoll,
    votePoll,
    closePoll,
    gameAction,
    updateSettings,
    transferHost,
    updateMemberRole,
    admitWaitingGuest,
    rejectWaitingGuest,
    muteMember,
    removeMember,
    endRoom,
    updateVideo,
    addQueueItem,
    removeQueueItem,
    reorderQueue,
    playQueueIndex,
    updateQueueSettings,
    fetchPublicRooms,
    createSignedInviteLink,
    sendWs,
  };
}
