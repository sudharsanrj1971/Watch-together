import { useCallback, useEffect, useRef, useState } from 'react';
import { ClockSyncManager } from '../../extension/src/shared/clock.ts';
import { sanitizeDisplayName, sanitizeWsUrl } from '../../extension/src/shared/sanitize.ts';
import {
  computeExpectedPositionSec,
  createActionId,
  decideDriftCorrection,
  EchoGuard,
  getSyncHealthStatus,
  scheduleAtServerTime,
} from '../../extension/src/shared/syncEngine.ts';
import type {
  ClientWireMessage,
  ConnectionPhase,
  ControlMode,
  ReactionEmoji,
  RoomSnapshot,
  ServerWireMessage,
  SyncMetrics,
  TypingUser,
} from '../../extension/src/shared/types.ts';

export interface StudySyncClientOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  hasExternalVideo: boolean;
  defaultDurationSec?: number;
}

const DEFAULT_METRICS: SyncMetrics = {
  rttMs: null,
  offsetMs: 0,
  driftMs: 0,
  health: 'red',
  healthLabel: 'Offline',
  calibrated: false,
  lastSyncAt: null,
  adjustingRate: false,
};

export function getDefaultWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function useStudySyncClient({
  videoRef,
  hasExternalVideo,
  defaultDurationSec = 480,
}: StudySyncClientOptions) {
  const [phase, setPhase] = useState<ConnectionPhase>('disconnected');
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [metrics, setMetrics] = useState<SyncMetrics>(DEFAULT_METRICS);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const clockRef = useRef(new ClockSyncManager({ initialRounds: 8, keepBestCount: 5, emaAlpha: 0.25 }));
  const echoGuardRef = useRef(new EchoGuard());
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const phaseRef = useRef<ConnectionPhase>('disconnected');
  const isAdjustingRateRef = useRef(false);
  const lastDriftMsRef = useRef(0);
  const cancelScheduledRef = useRef<(() => void) | null>(null);

  // Virtual lecture clock when using built-in canvas player
  const virtualTimeRef = useRef(0);
  const virtualLastTickRef = useRef(performance.now());
  const virtualRateRef = useRef(1);

  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resyncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userDisconnectedRef = useRef(false);
  const typingMapRef = useRef<Map<string, { name: string; expiresAt: number }>>(new Map());
  const typingSweepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionCredsRef = useRef<{
    serverUrl: string;
    name: string;
    roomCode?: string;
    sessionToken?: string;
    videoTitle?: string;
    videoUrl?: string;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2400);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const refreshMetrics = useCallback(() => {
    const connected = phaseRef.current === 'connected' && wsRef.current?.readyState === WebSocket.OPEN;
    const { health, label } = getSyncHealthStatus(lastDriftMsRef.current, connected);
    setMetrics({
      rttMs: clockRef.current.getRttMs(),
      offsetMs: Math.round(clockRef.current.getOffsetMs()),
      driftMs: Math.round(lastDriftMsRef.current),
      health,
      healthLabel: phaseRef.current === 'calibrating' ? 'Calibrating' : label,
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
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const stopTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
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
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
  }, []);

  const closeSocketSafely = useCallback((socket: WebSocket | null) => {
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => {
          try {
            socket.close(1000, 'Closed before handshake');
          } catch {
            // ignore
          }
        };
      } else if (socket.readyState === WebSocket.OPEN) {
        socket.close(1000, 'Client closed');
      }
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
        if (wsRef.current?.readyState !== WebSocket.OPEN || left <= 0) return;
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

  const applyPlaybackCommand = useCallback(
    (
      command: 'play' | 'pause' | 'seek' | 'rate',
      opts: { position?: number; executeAt?: number; rate?: number; actionId: string }
    ) => {
      const video = videoRef.current;
      const getServerNow = () => clockRef.current.serverNow();

      if (command === 'rate' && typeof opts.rate === 'number') {
        virtualRateRef.current = opts.rate;
        if (hasExternalVideo && video) {
          echoGuardRef.current.markRemoteAction(opts.actionId);
          video.playbackRate = opts.rate;
        }
        return;
      }

      if (command === 'pause') {
        cancelScheduledRef.current?.();
        cancelScheduledRef.current = null;
        if (typeof opts.position === 'number') {
          virtualTimeRef.current = opts.position;
          setCurrentTimeSec(opts.position);
        }
        if (hasExternalVideo && video) {
          echoGuardRef.current.markRemoteAction(opts.actionId);
          if (!video.paused) video.pause();
          if (typeof opts.position === 'number' && Math.abs(video.currentTime - opts.position) > 0.05) {
            video.currentTime = opts.position;
          }
        }
        return;
      }

      if (command === 'play' || command === 'seek') {
        cancelScheduledRef.current?.();
        const targetPos = opts.position ?? virtualTimeRef.current;
        const executeAt = opts.executeAt ?? getServerNow() + 60;

        if (hasExternalVideo && video && Math.abs(video.currentTime - targetPos) > 0.12) {
          echoGuardRef.current.markRemoteAction(opts.actionId);
          video.currentTime = targetPos;
        }

        cancelScheduledRef.current = scheduleAtServerTime(executeAt, getServerNow, () => {
          const lateSec = Math.max(0, (getServerNow() - executeAt) / 1000);
          const rate = snapshotRef.current?.state.playbackRate ?? 1;
          const compensated = targetPos + lateSec * rate;

          virtualTimeRef.current = compensated;
          virtualLastTickRef.current = performance.now();
          setCurrentTimeSec(compensated);

          if (hasExternalVideo && video) {
            echoGuardRef.current.markRemoteAction(opts.actionId);
            if (Math.abs(video.currentTime - compensated) > 0.08) {
              video.currentTime = compensated;
            }
            if (command === 'play' && video.paused) {
              video.play().catch(() => {
                showToast('Click video once to allow browser audio playback');
              });
            }
          }
        });
      }
    },
    [hasExternalVideo, showToast, videoRef]
  );

  const openConnection = useCallback(
    (creds: NonNullable<typeof sessionCredsRef.current>) => {
      const safeWs = sanitizeWsUrl(creds.serverUrl);
      if (!safeWs) {
        setLastError('Invalid WebSocket URL.');
        return;
      }

      stopTimers();
      closeSocketSafely(wsRef.current);
      wsRef.current = null;

      userDisconnectedRef.current = false;
      clockRef.current.reset();
      setLastError(null);
      updatePhase('connecting');

      const socket = new WebSocket(safeWs);
      wsRef.current = socket;

      connectTimeoutRef.current = setTimeout(() => {
        connectTimeoutRef.current = null;
        if (wsRef.current === socket && socket.readyState === WebSocket.CONNECTING) {
          setLastError('WebSocket connection timed out. Retrying...');
          closeSocketSafely(socket);
          wsRef.current = null;
          if (!userDisconnectedRef.current && sessionCredsRef.current?.roomCode) {
            updatePhase('reconnecting');
            const base = Math.min(15_000, 500 * Math.pow(2, reconnectAttemptRef.current));
            reconnectAttemptRef.current += 1;
            reconnectTimerRef.current = setTimeout(() => {
              if (sessionCredsRef.current) openConnection(sessionCredsRef.current);
            }, base);
          } else {
            updatePhase('disconnected');
          }
        }
      }, 8000);

      socket.onopen = () => {
        if (connectTimeoutRef.current) {
          clearTimeout(connectTimeoutRef.current);
          connectTimeoutRef.current = null;
        }
        if (wsRef.current !== socket) return;
        reconnectAttemptRef.current = 0;
        updatePhase('calibrating');
        runClockBurst(8, 40);

        sendWs({
          type: 'join',
          roomCode: creds.roomCode || undefined,
          name: sanitizeDisplayName(creds.name),
          sessionToken: creds.sessionToken,
          videoUrl: creds.videoUrl ?? '',
          videoId: creds.videoUrl || 'binary-trees-lecture-7',
          videoTitle: creds.videoTitle || 'Lecture 7 · Binary Trees Explained',
          durationSec: defaultDurationSec,
        });

        resyncIntervalRef.current = setInterval(() => {
          runClockBurst(3, 45);
        }, 20_000);
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        let msg: ServerWireMessage;
        try {
          msg = JSON.parse(event.data) as ServerWireMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'pong': {
            const { justCalibrated } = clockRef.current.recordPong(msg.t0, msg.t1, msg.t2, Date.now());
            if (justCalibrated && phaseRef.current === 'calibrating') {
              updatePhase('connected');
            } else {
              refreshMetrics();
            }
            break;
          }
          case 'state_snapshot': {
            snapshotRef.current = msg.snapshot;
            if (sessionCredsRef.current) {
              sessionCredsRef.current.roomCode = msg.snapshot.roomCode;
              sessionCredsRef.current.sessionToken = msg.snapshot.sessionToken;
            }
            typingMapRef.current.clear();
            syncTypingList();
            setSnapshot(msg.snapshot);
            setLastError(null);
            updatePhase(clockRef.current.isCalibrated() ? 'connected' : 'calibrating');

            const expectedPos = computeExpectedPositionSec(
              msg.snapshot.state,
              clockRef.current.serverNow()
            );
            virtualRateRef.current = msg.snapshot.state.playbackRate;
            applyPlaybackCommand(msg.snapshot.state.paused ? 'pause' : 'play', {
              position: expectedPos,
              executeAt: clockRef.current.serverNow() + 60,
              actionId: createActionId(),
            });
            break;
          }
          case 'play': {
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
            };
            snapshotRef.current = next;
            setSnapshot(next);
            isAdjustingRateRef.current = false;
            applyPlaybackCommand('play', {
              position: msg.position,
              executeAt: msg.executeAt,
              actionId: msg.actionId,
            });
            break;
          }
          case 'pause': {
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
            applyPlaybackCommand('pause', {
              position: msg.position,
              actionId: msg.actionId,
            });
            break;
          }
          case 'seek': {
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
            applyPlaybackCommand(cur.state.paused ? 'seek' : 'play', {
              position: msg.position,
              executeAt: msg.executeAt,
              actionId: msg.actionId,
            });
            break;
          }
          case 'rate': {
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
            applyPlaybackCommand('rate', { rate: msg.rate, actionId: msg.actionId });
            break;
          }
          case 'buffering': {
            const cur = snapshotRef.current;
            if (!cur || msg.version <= cur.state.version) return;
            const next: RoomSnapshot = {
              ...cur,
              state: {
                ...cur.state,
                paused: msg.pausedByBuffering ? true : false,
                anchorPosition: msg.position,
                anchorServerTime: msg.executeAt ?? clockRef.current.serverNow(),
                version: msg.version,
              },
            };
            snapshotRef.current = next;
            setSnapshot(next);
            if (msg.pausedByBuffering) {
              applyPlaybackCommand('pause', { position: msg.position, actionId: createActionId() });
            } else if (!msg.buffering && typeof msg.executeAt === 'number') {
              applyPlaybackCommand('play', {
                position: msg.position,
                executeAt: msg.executeAt,
                actionId: createActionId(),
              });
            }
            break;
          }
          case 'chat': {
            const cur = snapshotRef.current;
            if (!cur) return;
            if (typingMapRef.current.delete(msg.message.authorId)) {
              syncTypingList();
            }
            const next = { ...cur, chat: [...cur.chat, msg.message] };
            snapshotRef.current = next;
            setSnapshot(next);
            break;
          }
          case 'typing_status': {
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
            break;
          }
          case 'chat_react': {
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
            break;
          }
          case 'note': {
            const cur = snapshotRef.current;
            if (!cur) return;
            const next = { ...cur, notes: [...cur.notes, msg.note] };
            snapshotRef.current = next;
            setSnapshot(next);
            break;
          }
          case 'flag': {
            const cur = snapshotRef.current;
            if (!cur) return;
            const next = { ...cur, flags: [...cur.flags, msg.flag] };
            snapshotRef.current = next;
            setSnapshot(next);
            break;
          }
          case 'flag_upvote': {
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
            break;
          }
          case 'members_update':
          case 'host_transfer': {
            const cur = snapshotRef.current;
            if (!cur) return;
            const memberIds = new Set(msg.members.map((m) => m.id));
            let changed = false;
            for (const id of typingMapRef.current.keys()) {
              if (!memberIds.has(id)) {
                typingMapRef.current.delete(id);
                changed = true;
              }
            }
            if (changed) syncTypingList();
            const next = { ...cur, members: msg.members };
            snapshotRef.current = next;
            setSnapshot(next);
            break;
          }
          case 'settings_update': {
            const cur = snapshotRef.current;
            if (!cur) return;
            const next = { ...cur, settings: msg.settings };
            snapshotRef.current = next;
            setSnapshot(next);
            break;
          }
          case 'video_update': {
            const cur = snapshotRef.current;
            if (!cur) return;
            const next = { ...cur, state: msg.state };
            snapshotRef.current = next;
            setSnapshot(next);
            virtualTimeRef.current = 0;
            setCurrentTimeSec(0);
            break;
          }
          case 'summary_loading': {
            setSummaryLoading(msg.loading);
            break;
          }
          case 'summary_ready': {
            setSummaryLoading(false);
            const cur = snapshotRef.current;
            if (!cur) return;
            const next = { ...cur, summary: msg.summary };
            snapshotRef.current = next;
            setSnapshot(next);
            showToast('AI summary ready');
            break;
          }
          case 'error': {
            setSummaryLoading(false);
            setLastError(msg.message);
            showToast(msg.message);
            if ((msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL') && !snapshotRef.current) {
              sessionCredsRef.current = null;
              stopTimers();
              closeSocketSafely(socket);
              if (wsRef.current === socket) wsRef.current = null;
              updatePhase('disconnected');
            }
            break;
          }
        }
      };

      socket.onerror = () => {
        if (wsRef.current !== socket) return;
        setLastError('Unable to reach StudySync WebSocket server.');
      };

      socket.onclose = () => {
        if (wsRef.current !== socket) return;
        stopTimers();
        if (!userDisconnectedRef.current && sessionCredsRef.current?.roomCode) {
          updatePhase('reconnecting');
          const base = Math.min(15_000, 500 * Math.pow(2, reconnectAttemptRef.current));
          const jitter = Math.floor(Math.random() * 400);
          reconnectAttemptRef.current += 1;
          reconnectTimerRef.current = setTimeout(() => {
            if (sessionCredsRef.current) openConnection(sessionCredsRef.current);
          }, base + jitter);
        } else {
          updatePhase('disconnected');
        }
      };
    },
    [applyPlaybackCommand, closeSocketSafely, defaultDurationSec, refreshMetrics, runClockBurst, sendWs, showToast, stopTimers, syncTypingList, updatePhase]
  );

  // Virtual lecture clock animation + 1000ms continuous drift correction
  useEffect(() => {
    let rafId = 0;
    const step = (now: number) => {
      const snap = snapshotRef.current;
      if (snap && !hasExternalVideo) {
        const dtSec = Math.max(0, (now - virtualLastTickRef.current) / 1000);
        virtualLastTickRef.current = now;
        if (!snap.state.paused) {
          const duration = snap.state.durationSec || defaultDurationSec;
          virtualTimeRef.current = Math.min(
            duration,
            virtualTimeRef.current + dtSec * virtualRateRef.current
          );
        }
        setCurrentTimeSec(virtualTimeRef.current);
      } else if (hasExternalVideo && videoRef.current) {
        setCurrentTimeSec(videoRef.current.currentTime || 0);
      }
      rafId = requestAnimationFrame(step);
    };
    virtualLastTickRef.current = performance.now();
    rafId = requestAnimationFrame(step);

    const driftTimer = setInterval(() => {
      const snap = snapshotRef.current;
      if (!snap || phaseRef.current === 'disconnected') return;

      const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
      const video = videoRef.current;
      const actual = hasExternalVideo && video ? video.currentTime : virtualTimeRef.current;
      const isPaused = snap.state.paused || (hasExternalVideo && video ? video.paused : false);
      const isBuffering = hasExternalVideo && video ? video.readyState < 3 : false;
      const isSeeking = hasExternalVideo && video ? video.seeking : false;

      const decision = decideDriftCorrection({
        actualPositionSec: actual,
        expectedPositionSec: expected,
        targetPlaybackRate: snap.state.playbackRate,
        currentPlaybackRate: hasExternalVideo && video ? video.playbackRate : virtualRateRef.current,
        isPaused,
        isBuffering,
        isSeeking,
        isAdjustingRate: isAdjustingRateRef.current,
      });

      lastDriftMsRef.current = decision.driftMs;
      isAdjustingRateRef.current = decision.nextAdjustingRate;

      if (decision.action === 'adjust_rate' || decision.action === 'restore_rate') {
        virtualRateRef.current = decision.playbackRate;
        if (hasExternalVideo && video) {
          echoGuardRef.current.markRemoteAction(createActionId(), 250);
          video.playbackRate = decision.playbackRate;
        }
      } else if (decision.action === 'hard_seek') {
        virtualTimeRef.current = decision.targetPositionSec;
        virtualRateRef.current = decision.playbackRate;
        if (hasExternalVideo && video) {
          echoGuardRef.current.markRemoteAction(createActionId());
          video.currentTime = decision.targetPositionSec;
          video.playbackRate = decision.playbackRate;
        }
      }

      refreshMetrics();
    }, 1000);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(driftTimer);
    };
  }, [defaultDurationSec, hasExternalVideo, refreshMetrics, videoRef]);

  useEffect(() => {
    return () => {
      userDisconnectedRef.current = true;
      stopTimers();
      cancelScheduledRef.current?.();
      closeSocketSafely(wsRef.current);
      wsRef.current = null;
    };
  }, [closeSocketSafely, stopTimers]);

  const joinOrCreate = useCallback(
    (opts: {
      name: string;
      roomCode?: string;
      serverUrl?: string;
      videoTitle?: string;
      videoUrl?: string;
    }) => {
      const creds = {
        serverUrl: opts.serverUrl || getDefaultWsUrl(),
        name: opts.name,
        roomCode: opts.roomCode?.trim().toUpperCase() || undefined,
        videoTitle: opts.videoTitle,
        videoUrl: opts.videoUrl,
      };
      sessionCredsRef.current = creds;
      openConnection(creds);
    },
    [openConnection]
  );

  const leaveRoom = useCallback(() => {
    userDisconnectedRef.current = true;
    sendWs({ type: 'leave' });
    stopTimers();
    cancelScheduledRef.current?.();
    closeSocketSafely(wsRef.current);
    wsRef.current = null;
    snapshotRef.current = null;
    sessionCredsRef.current = null;
    typingMapRef.current.clear();
    setTypingUsers([]);
    setSnapshot(null);
    setSummaryLoading(false);
    setLastError(null);
    updatePhase('disconnected');
  }, [closeSocketSafely, sendWs, stopTimers, updatePhase]);

  const togglePlayPause = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap) return;
    const pos =
      hasExternalVideo && videoRef.current ? videoRef.current.currentTime : virtualTimeRef.current;
    if (snap.state.paused) {
      sendWs({ type: 'play', position: pos, actionId: createActionId(), version: snap.state.version });
    } else {
      sendWs({ type: 'pause', position: pos, actionId: createActionId(), version: snap.state.version });
    }
  }, [hasExternalVideo, sendWs, videoRef]);

  const pauseRoom = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap || snap.state.paused) return;
    const pos =
      hasExternalVideo && videoRef.current ? videoRef.current.currentTime : virtualTimeRef.current;
    sendWs({ type: 'pause', position: pos, actionId: createActionId(), version: snap.state.version });
  }, [hasExternalVideo, sendWs, videoRef]);

  const seekRoom = useCallback(
    (positionSec: number) => {
      const snap = snapshotRef.current;
      if (!snap) return;
      const clamped = Math.max(0, Math.min(snap.state.durationSec || defaultDurationSec, positionSec));
      sendWs({ type: 'seek', position: clamped, actionId: createActionId(), version: snap.state.version });
    },
    [defaultDurationSec, sendWs]
  );

  const resyncRoom = useCallback(() => {
    const snap = snapshotRef.current;
    if (!snap) return;
    const expected = computeExpectedPositionSec(snap.state, clockRef.current.serverNow());
    sendWs({ type: 'resync', position: expected, actionId: createActionId() });
    showToast('Everyone resynced');
  }, [sendWs, showToast]);

  const addNote = useCallback(
    (timestampSec: number, text: string, thumbnailDataUrl?: string) => {
      sendWs({ type: 'note', timestampSec, text, thumbnailDataUrl });
    },
    [sendWs]
  );

  const addFlag = useCallback(
    (timestampSec: number, topic?: string, anonymous = true) => {
      sendWs({ type: 'flag', timestampSec, topic, anonymous });
    },
    [sendWs]
  );

  const upvoteFlag = useCallback(
    (flagId: string) => {
      sendWs({ type: 'flag_upvote', flagId });
    },
    [sendWs]
  );

  const sendChat = useCallback(
    (text: string) => {
      sendWs({ type: 'chat', text });
    },
    [sendWs]
  );

  const toggleReaction = useCallback(
    (messageId: string, emoji: ReactionEmoji) => {
      sendWs({ type: 'chat_react', messageId, emoji });
    },
    [sendWs]
  );

  const setTypingStatus = useCallback(
    (isTyping: boolean) => {
      sendWs({ type: 'typing_status', isTyping });
    },
    [sendWs]
  );

  const updateSettings = useCallback(
    (update: { controlMode?: ControlMode; waitForEveryone?: boolean }) => {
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

  const updateVideo = useCallback(
    (videoUrl: string, videoTitle: string, durationSec: number) => {
      sendWs({
        type: 'update_video',
        videoUrl,
        videoId: videoUrl || 'lecture-session',
        videoTitle,
        durationSec,
      });
    },
    [sendWs]
  );

  const requestSummary = useCallback(
    (force = false) => {
      sendWs({ type: 'request_summary', force });
    },
    [sendWs]
  );

  return {
    phase,
    snapshot,
    metrics,
    summaryLoading,
    lastError,
    currentTimeSec,
    toastMessage,
    typingUsers,
    echoGuard: echoGuardRef.current,
    showToast,
    joinOrCreate,
    leaveRoom,
    togglePlayPause,
    pauseRoom,
    seekRoom,
    resyncRoom,
    addNote,
    addFlag,
    upvoteFlag,
    sendChat,
    toggleReaction,
    setTypingStatus,
    updateSettings,
    transferHost,
    updateVideo,
    requestSummary,
    sendWs,
  };
}
