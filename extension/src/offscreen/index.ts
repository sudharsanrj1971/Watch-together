import { ClockSyncManager } from '../shared/clock.ts';
import { isSafeHttpUrl, sanitizeWsUrl } from '../shared/sanitize.ts';
import {
  computeExpectedPositionSec,
  createActionId,
  decideDriftCorrection,
  getSyncHealthStatus,
  normalizePlaybackRate,
} from '../shared/syncEngine.ts';
import type {
  ClientWireMessage,
  ConnectionPhase,
  ContentToEngineMessage,
  EngineToContentMessage,
  ExtensionStatus,
  LocalVideoInfo,
  PlaybackState,
  RoomSnapshot,
  ServerWireMessage,
  SidePanelToOffscreenMessage,
  SyncMetrics,
  TypingUser,
} from '../shared/types.ts';

let bgPort: chrome.runtime.Port | null = null;
let ws: WebSocket | null = null;
let debugMode = false;

const clock = new ClockSyncManager({ initialRounds: 8, keepBestCount: 5, emaAlpha: 0.25 });

let phase: ConnectionPhase = 'disconnected';
let serverUrl = 'ws://localhost:3000/ws';
let displayName = 'Guest';
let activeRoomCode: string | null = null;
let sessionToken: string | null = null;
let snapshot: RoomSnapshot | null = null;
let videoInfo: LocalVideoInfo | null = null;
let summaryLoading = false;
let lastError: string | null = null;

let isAdjustingRate = false;
let lastDriftMs = 0;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let resyncInterval: ReturnType<typeof setInterval> | null = null;
let initialBurstTimer: ReturnType<typeof setTimeout> | null = null;
let connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
let userInitiatedDisconnect = false;

const TYPING_TTL_MS = 4500;
const typingMap = new Map<string, { name: string; expiresAt: number }>();
let typingSweepTimer: ReturnType<typeof setTimeout> | null = null;

function getActiveTypingUsers(now = Date.now()): TypingUser[] {
  const result: TypingUser[] = [];
  for (const [id, entry] of typingMap.entries()) {
    if (entry.expiresAt <= now) {
      typingMap.delete(id);
    } else {
      result.push({ id, name: entry.name });
    }
  }
  return result;
}

function scheduleTypingSweep(): void {
  if (typingSweepTimer) {
    clearTimeout(typingSweepTimer);
    typingSweepTimer = null;
  }
  if (typingMap.size === 0) return;
  let nextExpiry = Infinity;
  for (const entry of typingMap.values()) {
    if (entry.expiresAt < nextExpiry) nextExpiry = entry.expiresAt;
  }
  const waitMs = Math.max(100, nextExpiry - Date.now() + 25);
  typingSweepTimer = setTimeout(() => {
    typingSweepTimer = null;
    const beforeSize = typingMap.size;
    getActiveTypingUsers();
    if (typingMap.size !== beforeSize) {
      pushStatusToSidePanel();
    }
    scheduleTypingSweep();
  }, waitMs);
}

function logDebug(...args: unknown[]): void {
  if (debugMode) {
    console.debug('[StudySync Offscreen]', ...args);
  }
}

function buildMetrics(): SyncMetrics {
  const connected = phase === 'connected' && ws?.readyState === WebSocket.OPEN;
  const { health, label } = getSyncHealthStatus(lastDriftMs, connected);
  return {
    rttMs: clock.getRttMs(),
    offsetMs: Math.round(clock.getOffsetMs()),
    driftMs: Math.round(lastDriftMs),
    health,
    healthLabel: phase === 'calibrating' ? 'Calibrating' : label,
    calibrated: clock.isCalibrated(),
    lastSyncAt: clock.getLastSyncAt(),
    adjustingRate: isAdjustingRate,
  };
}

function getStatus(): ExtensionStatus {
  return {
    phase,
    roomCode: activeRoomCode,
    snapshot,
    metrics: buildMetrics(),
    typingUsers: getActiveTypingUsers(),
    summaryLoading,
    lastError,
    videoInfo,
  };
}

function pushStatusToSidePanel(): void {
  bgPort?.postMessage({ target: 'sidepanel', payload: { type: 'status_update', status: getStatus() } });
}

function sendToContent(msg: EngineToContentMessage): void {
  bgPort?.postMessage({ target: 'content', payload: msg });
}

function sendWs(msg: ClientWireMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function canSelfControl(): boolean {
  const snap = snapshot;
  if (!snap) return false;
  if (snap.settings.controlMode === 'everyone') return true;
  const self = snap.members.find((m) => m.id === snap.selfId);
  return Boolean(self?.isHost || self?.role === 'moderator');
}

function runClockBurst(rounds: number, spacingMs = 45): void {
  if (initialBurstTimer) clearTimeout(initialBurstTimer);
  let remaining = rounds;
  const sendOne = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN || remaining <= 0) return;
    remaining -= 1;
    sendWs({
      type: 'ping',
      t0: Date.now(),
      rtt: clock.getRttMs() ?? undefined,
    });
    if (remaining > 0) {
      initialBurstTimer = setTimeout(sendOne, spacingMs);
    }
  };
  sendOne();
}

function stopTimers(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (resyncInterval) {
    clearInterval(resyncInterval);
    resyncInterval = null;
  }
  if (initialBurstTimer) {
    clearTimeout(initialBurstTimer);
    initialBurstTimer = null;
  }
  if (typingSweepTimer) {
    clearTimeout(typingSweepTimer);
    typingSweepTimer = null;
  }
  if (connectTimeoutTimer) {
    clearTimeout(connectTimeoutTimer);
    connectTimeoutTimer = null;
  }
}

function closeSocketSafely(socket: WebSocket | null): void {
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
}

function scheduleReconnect(): void {
  if (userInitiatedDisconnect || !activeRoomCode) return;
  if (reconnectTimer) return;
  phase = 'reconnecting';
  pushStatusToSidePanel();

  const baseDelay = Math.min(15000, 500 * Math.pow(2, reconnectAttempt));
  const jitter = Math.floor(Math.random() * 400);
  const delay = baseDelay + jitter;
  reconnectAttempt += 1;
  logDebug(`Reconnecting in ${delay}ms (attempt ${reconnectAttempt})`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    openWebSocket(activeRoomCode ?? undefined);
  }, delay);
}

function applySnapshotToContent(snap: RoomSnapshot): void {
  const expectedPos = computeExpectedPositionSec(snap.state, clock.serverNow());
  const actionId = createActionId();
  isAdjustingRate = false;

  sendToContent({
    type: 'apply_remote_command',
    command: 'rate',
    rate: snap.state.playbackRate,
    offsetMs: clock.getOffsetMs(),
    actionId,
  });

  if (snap.state.paused) {
    sendToContent({
      type: 'apply_remote_command',
      command: 'pause',
      position: expectedPos,
      offsetMs: clock.getOffsetMs(),
      actionId,
    });
  } else {
    sendToContent({
      type: 'apply_remote_command',
      command: 'play',
      position: expectedPos,
      executeAt: clock.serverNow() + 60,
      offsetMs: clock.getOffsetMs(),
      actionId,
    });
  }
}

function handleServerMessage(msg: ServerWireMessage): void {
  switch (msg.type) {
    case 'pong': {
      const t3 = Date.now();
      const { sample, justCalibrated } = clock.recordPong(msg.t0, msg.t1, msg.t2, t3);
      logDebug(`NTP pong rtt=${sample.rttMs}ms offset=${sample.offsetMs.toFixed(1)}ms ema=${clock.getOffsetMs().toFixed(1)}ms`);
      if (justCalibrated && phase === 'calibrating') {
        phase = 'connected';
      }
      pushStatusToSidePanel();
      break;
    }

    case 'state_snapshot': {
      snapshot = msg.snapshot;
      activeRoomCode = msg.snapshot.roomCode;
      sessionToken = msg.snapshot.sessionToken;
      lastError = null;
      typingMap.clear();
      scheduleTypingSweep();
      phase = clock.isCalibrated() ? 'connected' : 'calibrating';
      applySnapshotToContent(msg.snapshot);
      pushStatusToSidePanel();
      break;
    }

    case 'play': {
      if (!snapshot || msg.version <= snapshot.state.version) return;
      snapshot = {
        ...snapshot,
        state: {
          ...snapshot.state,
          paused: false,
          anchorPosition: msg.position,
          anchorServerTime: msg.executeAt,
          version: msg.version,
        },
      };
      isAdjustingRate = false;
      sendToContent({
        type: 'apply_remote_command',
        command: 'play',
        position: msg.position,
        executeAt: msg.executeAt,
        offsetMs: clock.getOffsetMs(),
        actionId: msg.actionId,
      });
      pushStatusToSidePanel();
      break;
    }

    case 'pause': {
      if (!snapshot || msg.version <= snapshot.state.version) return;
      snapshot = {
        ...snapshot,
        state: {
          ...snapshot.state,
          paused: true,
          anchorPosition: msg.position,
          anchorServerTime: clock.serverNow(),
          version: msg.version,
        },
      };
      isAdjustingRate = false;
      sendToContent({
        type: 'apply_remote_command',
        command: 'pause',
        position: msg.position,
        offsetMs: clock.getOffsetMs(),
        actionId: msg.actionId,
      });
      pushStatusToSidePanel();
      break;
    }

    case 'seek': {
      if (!snapshot || msg.version <= snapshot.state.version) return;
      snapshot = {
        ...snapshot,
        state: {
          ...snapshot.state,
          anchorPosition: msg.position,
          anchorServerTime: msg.executeAt,
          version: msg.version,
        },
      };
      isAdjustingRate = false;
      sendToContent({
        type: 'apply_remote_command',
        command: 'seek',
        position: msg.position,
        executeAt: msg.executeAt,
        offsetMs: clock.getOffsetMs(),
        actionId: msg.actionId,
      });
      pushStatusToSidePanel();
      break;
    }

    case 'rate': {
      if (!snapshot || msg.version <= snapshot.state.version) return;
      snapshot = {
        ...snapshot,
        state: {
          ...snapshot.state,
          playbackRate: msg.rate,
          anchorPosition: msg.position,
          anchorServerTime: msg.anchorTime,
          version: msg.version,
        },
      };
      isAdjustingRate = false;
      sendToContent({
        type: 'apply_remote_command',
        command: 'rate',
        rate: msg.rate,
        offsetMs: clock.getOffsetMs(),
        actionId: msg.actionId,
      });
      pushStatusToSidePanel();
      break;
    }

    case 'buffering': {
      if (!snapshot || msg.version <= snapshot.state.version) return;
      const actionId = createActionId();
      if (msg.pausedByBuffering) {
        snapshot = {
          ...snapshot,
          state: {
            ...snapshot.state,
            paused: true,
            anchorPosition: msg.position,
            anchorServerTime: clock.serverNow(),
            version: msg.version,
          },
        };
        sendToContent({
          type: 'apply_remote_command',
          command: 'pause',
          position: msg.position,
          offsetMs: clock.getOffsetMs(),
          actionId,
        });
      } else if (!msg.buffering && typeof msg.executeAt === 'number') {
        snapshot = {
          ...snapshot,
          state: {
            ...snapshot.state,
            paused: false,
            anchorPosition: msg.position,
            anchorServerTime: msg.executeAt,
            version: msg.version,
          },
        };
        sendToContent({
          type: 'apply_remote_command',
          command: 'play',
          position: msg.position,
          executeAt: msg.executeAt,
          offsetMs: clock.getOffsetMs(),
          actionId,
        });
      }
      pushStatusToSidePanel();
      break;
    }

    case 'chat': {
      if (!snapshot) return;
      if (typingMap.delete(msg.message.authorId)) {
        scheduleTypingSweep();
      }
      snapshot = { ...snapshot, chat: [...snapshot.chat, msg.message] };
      pushStatusToSidePanel();
      break;
    }

    case 'typing_status': {
      if (!snapshot || msg.memberId === snapshot.selfId) return;
      if (msg.isTyping) {
        typingMap.set(msg.memberId, {
          name: msg.name,
          expiresAt: Date.now() + TYPING_TTL_MS,
        });
      } else {
        typingMap.delete(msg.memberId);
      }
      scheduleTypingSweep();
      pushStatusToSidePanel();
      break;
    }

    case 'chat_react': {
      if (!snapshot) return;
      snapshot = {
        ...snapshot,
        chat: snapshot.chat.map((c) =>
          c.id === msg.messageId ? { ...c, reactions: msg.reactions } : c
        ),
      };
      pushStatusToSidePanel();
      break;
    }

    case 'note': {
      if (!snapshot) return;
      snapshot = { ...snapshot, notes: [...snapshot.notes, msg.note] };
      pushStatusToSidePanel();
      break;
    }

    case 'flag': {
      if (!snapshot) return;
      snapshot = { ...snapshot, flags: [...snapshot.flags, msg.flag] };
      pushStatusToSidePanel();
      break;
    }

    case 'flag_upvote': {
      if (!snapshot) return;
      snapshot = {
        ...snapshot,
        flags: snapshot.flags.map((f) =>
          f.id === msg.flagId ? { ...f, upvoterIds: msg.upvoterIds } : f
        ),
      };
      pushStatusToSidePanel();
      break;
    }

    case 'host_transfer': {
      if (!snapshot) return;
      const members =
        msg.members ??
        snapshot.members.map((m) => ({
          ...m,
          isHost: m.id === msg.newHostId,
          role:
            m.id === msg.newHostId
              ? ('host' as const)
              : m.role === 'host'
                ? ('moderator' as const)
                : m.role,
        }));
      snapshot = { ...snapshot, members };
      const memberIds = new Set(members.map((m) => m.id));
      for (const id of typingMap.keys()) {
        if (!memberIds.has(id)) typingMap.delete(id);
      }
      scheduleTypingSweep();
      pushStatusToSidePanel();
      break;
    }

    case 'members_update': {
      if (!snapshot || !msg.members) return;
      snapshot = { ...snapshot, members: msg.members };
      const memberIds = new Set(msg.members.map((m) => m.id));
      for (const id of typingMap.keys()) {
        if (!memberIds.has(id)) typingMap.delete(id);
      }
      scheduleTypingSweep();
      pushStatusToSidePanel();
      break;
    }

    case 'user_joined':
    case 'user_reconnected': {
      if (!snapshot) return;
      const exists = snapshot.members.some((m) => m.id === msg.member.id);
      const members = exists
        ? snapshot.members.map((m) => (m.id === msg.member.id ? msg.member : m))
        : [...snapshot.members, msg.member];
      snapshot = { ...snapshot, members };
      pushStatusToSidePanel();
      break;
    }

    case 'user_left': {
      if (!snapshot) return;
      typingMap.delete(msg.memberId);
      const members = snapshot.members
        .filter((m) => m.id !== msg.memberId)
        .map((m) =>
          msg.newHostId && m.id === msg.newHostId
            ? { ...m, isHost: true, role: 'host' as const }
            : m
        );
      snapshot = { ...snapshot, members };
      scheduleTypingSweep();
      pushStatusToSidePanel();
      break;
    }

    case 'presence_update': {
      if (!snapshot) return;
      snapshot = {
        ...snapshot,
        members: snapshot.members.map((m) =>
          m.id === msg.patch.id ? { ...m, ...msg.patch } : m
        ),
      };
      pushStatusToSidePanel();
      break;
    }

    case 'role_updated': {
      if (!snapshot) return;
      snapshot = {
        ...snapshot,
        members: snapshot.members.map((m) =>
          m.id === msg.memberId ? { ...m, role: msg.role, isHost: msg.isHost } : m
        ),
      };
      pushStatusToSidePanel();
      break;
    }

    case 'settings_update': {
      if (!snapshot) return;
      snapshot = { ...snapshot, settings: msg.settings };
      pushStatusToSidePanel();
      break;
    }

    case 'video_update': {
      if (!snapshot) return;
      snapshot = { ...snapshot, state: msg.state };
      applySnapshotToContent(snapshot);
      pushStatusToSidePanel();
      break;
    }

    case 'summary_loading': {
      summaryLoading = msg.loading;
      pushStatusToSidePanel();
      break;
    }

    case 'summary_ready': {
      summaryLoading = false;
      if (snapshot) {
        snapshot = { ...snapshot, summary: msg.summary };
      }
      pushStatusToSidePanel();
      break;
    }

    case 'waiting_room_enter': {
      lastError =
        msg.reason === 'room_full'
          ? `Room #${msg.roomCode} is full — waiting in queue (#${msg.position}).`
          : `Waiting for host to admit you to #${msg.roomCode} (#${msg.position}).`;
      phase = 'waiting';
      pushStatusToSidePanel();
      break;
    }

    case 'waiting_room_rejected': {
      userInitiatedDisconnect = true;
      activeRoomCode = null;
      sessionToken = null;
      snapshot = null;
      lastError = msg.message;
      stopTimers();
      closeSocketSafely(ws);
      ws = null;
      phase = 'disconnected';
      pushStatusToSidePanel();
      break;
    }

    case 'room_ended': {
      userInitiatedDisconnect = true;
      activeRoomCode = null;
      sessionToken = null;
      snapshot = null;
      summaryLoading = false;
      typingMap.clear();
      lastError = msg.message;
      stopTimers();
      closeSocketSafely(ws);
      ws = null;
      phase = 'disconnected';
      pushStatusToSidePanel();
      break;
    }

    case 'error': {
      summaryLoading = false;
      lastError = msg.message;
      const fatalRemoved = msg.code === 'REMOVED';
      const fatalJoinError =
        (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'ROOM_LOCKED') &&
        !snapshot;
      if (fatalRemoved || fatalJoinError) {
        userInitiatedDisconnect = true;
        activeRoomCode = null;
        sessionToken = null;
        if (fatalRemoved) {
          snapshot = null;
        }
        stopTimers();
        closeSocketSafely(ws);
        ws = null;
        phase = 'disconnected';
      }
      pushStatusToSidePanel();
      break;
    }
  }
}

function openWebSocket(roomCode?: string): void {
  const safeUrl = sanitizeWsUrl(serverUrl);
  if (!safeUrl) {
    lastError = 'Invalid WebSocket server URL. Use ws:// or wss://.';
    phase = 'disconnected';
    pushStatusToSidePanel();
    return;
  }

  stopTimers();
  closeSocketSafely(ws);
  ws = null;

  userInitiatedDisconnect = false;
  clock.reset();
  phase = 'connecting';
  lastError = null;
  pushStatusToSidePanel();

  const socket = new WebSocket(safeUrl);
  ws = socket;

  connectTimeoutTimer = setTimeout(() => {
    connectTimeoutTimer = null;
    if (ws === socket && socket.readyState === WebSocket.CONNECTING) {
      lastError = 'Connection attempt timed out.';
      closeSocketSafely(socket);
      ws = null;
      if (!userInitiatedDisconnect && activeRoomCode) {
        scheduleReconnect();
      } else {
        phase = 'disconnected';
        pushStatusToSidePanel();
      }
    }
  }, 8000);

  socket.onopen = () => {
    if (connectTimeoutTimer) {
      clearTimeout(connectTimeoutTimer);
      connectTimeoutTimer = null;
    }
    if (ws !== socket) return;
    reconnectAttempt = 0;
    phase = 'calibrating';
    pushStatusToSidePanel();

    // 8 NTP ping/pong rounds on connect
    runClockBurst(8, 40);

    // Join or resume room immediately
    const safeVideoUrl =
      videoInfo?.url && isSafeHttpUrl(videoInfo.url)
        ? videoInfo.url.slice(0, 2048)
        : undefined;
    sendWs({
      type: 'join',
      roomCode: roomCode || undefined,
      name: displayName,
      sessionToken: sessionToken || undefined,
      videoUrl: safeVideoUrl,
      videoId: videoInfo?.videoId,
      videoTitle: videoInfo?.title,
      durationSec: videoInfo?.durationSec,
    });

    // Background re-sync every 20 seconds
    resyncInterval = setInterval(() => {
      runClockBurst(3, 45);
    }, 20_000);
  };

  socket.onmessage = (event) => {
    if (ws !== socket || typeof event.data !== 'string') return;
    try {
      const parsed = JSON.parse(event.data) as ServerWireMessage;
      handleServerMessage(parsed);
    } catch (err) {
      logDebug('Failed to parse server message', err);
    }
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    lastError = 'Connection error reaching sync server.';
    pushStatusToSidePanel();
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    stopTimers();
    if (!userInitiatedDisconnect && activeRoomCode) {
      scheduleReconnect();
    } else {
      phase = 'disconnected';
      pushStatusToSidePanel();
    }
  };
}

function handleContentMessage(msg: ContentToEngineMessage): void {
  if (msg.type === 'content_ready' || msg.type === 'video_state_changed') {
    const prevUrl = videoInfo?.url;
    videoInfo = msg.videoInfo;
    if (
      snapshot &&
      canSelfControl() &&
      msg.videoInfo.found &&
      msg.videoInfo.url &&
      isSafeHttpUrl(msg.videoInfo.url) &&
      msg.videoInfo.url !== prevUrl &&
      msg.videoInfo.url !== snapshot.state.videoUrl
    ) {
      sendWs({
        type: 'update_video',
        videoUrl: msg.videoInfo.url.slice(0, 2048),
        videoId: msg.videoInfo.videoId,
        videoTitle: msg.videoInfo.title,
        durationSec: msg.videoInfo.durationSec,
      });
    }
    pushStatusToSidePanel();
    return;
  }

  if (msg.type === 'drift_sample') {
    if (!snapshot || phase === 'disconnected') return;
    const expectedSec = computeExpectedPositionSec(snapshot.state, clock.serverNow());
    const decision = decideDriftCorrection({
      actualPositionSec: msg.actualPosition,
      expectedPositionSec: expectedSec,
      targetPlaybackRate: snapshot.state.playbackRate,
      currentPlaybackRate: msg.rate,
      isPaused: snapshot.state.paused || msg.paused,
      isBuffering: msg.buffering,
      isSeeking: msg.seeking,
      isAdjustingRate,
    });

    lastDriftMs = decision.driftMs;
    isAdjustingRate = decision.nextAdjustingRate;

    if (decision.action === 'adjust_rate' || decision.action === 'restore_rate') {
      logDebug(`Drift ${Math.round(decision.driftMs)}ms -> ${decision.action} (${decision.playbackRate}x)`);
      sendToContent({
        type: 'apply_remote_command',
        command: decision.action,
        rate: decision.playbackRate,
        offsetMs: clock.getOffsetMs(),
        actionId: createActionId(),
      });
    } else if (decision.action === 'hard_seek') {
      logDebug(`Drift ${Math.round(decision.driftMs)}ms -> hard_seek to ${decision.targetPositionSec.toFixed(2)}s`);
      sendToContent({
        type: 'apply_remote_command',
        command: 'hard_seek',
        position: decision.targetPositionSec,
        rate: decision.playbackRate,
        offsetMs: clock.getOffsetMs(),
        actionId: createActionId(),
      });
    }

    pushStatusToSidePanel();
    return;
  }

  if (msg.type === 'local_video_event') {
    if (!snapshot || !ws || ws.readyState !== WebSocket.OPEN) return;

    if (msg.event === 'waiting') {
      sendWs({ type: 'buffering', buffering: true, position: msg.position });
      return;
    }

    if (msg.event === 'playing') {
      sendWs({ type: 'buffering', buffering: false, position: msg.position });
      return;
    }

    if (!canSelfControl()) {
      // Snap back non-controller player on next drift tick
      return;
    }

    const actionId = createActionId();
    const version = snapshot.state.version;
    if (msg.event === 'play') {
      sendWs({ type: 'play', position: msg.position, actionId, version });
    } else if (msg.event === 'pause') {
      sendWs({ type: 'pause', position: msg.position, actionId, version });
    } else if (msg.event === 'seeked') {
      sendWs({ type: 'seek', position: msg.position, actionId, version });
    } else if (msg.event === 'ratechange') {
      sendWs({ type: 'rate', rate: msg.rate, position: msg.position, actionId, version });
    }
  }
}

function handleSidePanelMessage(msg: SidePanelToOffscreenMessage): void {
  switch (msg.type) {
    case 'get_status': {
      pushStatusToSidePanel();
      break;
    }
    case 'connect_and_join': {
      serverUrl = msg.serverUrl;
      displayName = msg.name;
      if (msg.videoInfo) videoInfo = msg.videoInfo;
      activeRoomCode = msg.roomCode?.trim().toUpperCase() || null;
      sessionToken = null;
      openWebSocket(activeRoomCode ?? undefined);
      break;
    }
    case 'leave_room': {
      userInitiatedDisconnect = true;
      sendWs({ type: 'leave' });
      stopTimers();
      closeSocketSafely(ws);
      ws = null;
      snapshot = null;
      typingMap.clear();
      activeRoomCode = null;
      sessionToken = null;
      lastDriftMs = 0;
      isAdjustingRate = false;
      phase = 'disconnected';
      pushStatusToSidePanel();
      break;
    }
    case 'send_chat': {
      sendWs({ type: 'chat', text: msg.text });
      break;
    }
    case 'send_reaction': {
      sendWs({ type: 'chat_react', messageId: msg.messageId, emoji: msg.emoji });
      break;
    }
    case 'send_player_reaction': {
      sendWs({ type: 'player_react', emoji: msg.emoji });
      break;
    }
    case 'set_typing': {
      sendWs({ type: 'typing_status', isTyping: msg.isTyping });
      break;
    }
    case 'add_note': {
      const ts = msg.timestampSec ?? videoInfo?.currentTimeSec ?? 0;
      sendWs({
        type: 'note',
        timestampSec: ts,
        text: msg.text,
        ...(msg.thumbnailDataUrl ? { thumbnailDataUrl: msg.thumbnailDataUrl } : {}),
      });
      break;
    }
    case 'add_flag': {
      const ts = msg.timestampSec ?? videoInfo?.currentTimeSec ?? 0;
      sendWs({ type: 'flag', timestampSec: ts, topic: msg.topic, anonymous: msg.anonymous });
      break;
    }
    case 'upvote_flag': {
      sendWs({ type: 'flag_upvote', flagId: msg.flagId });
      break;
    }
    case 'resync_room': {
      if (snapshot && canSelfControl()) {
        const expected = computeExpectedPositionSec(snapshot.state, clock.serverNow());
        sendWs({ type: 'resync', position: expected, actionId: createActionId() });
      }
      break;
    }
    case 'seek_to': {
      if (msg.roomWide && snapshot && canSelfControl()) {
        sendWs({
          type: 'seek',
          position: msg.timestampSec,
          actionId: createActionId(),
          version: snapshot.state.version,
        });
      } else {
        sendToContent({
          type: 'apply_remote_command',
          command: 'hard_seek',
          position: msg.timestampSec,
          rate: snapshot?.state.playbackRate ?? 1,
          offsetMs: clock.getOffsetMs(),
          actionId: createActionId(),
        });
      }
      break;
    }
    case 'set_rate': {
      if (snapshot && canSelfControl()) {
        const rate = normalizePlaybackRate(msg.rate);
        const pos = computeExpectedPositionSec(snapshot.state, clock.serverNow());
        sendWs({
          type: 'rate',
          rate,
          position: pos,
          actionId: createActionId(),
          version: snapshot.state.version,
        });
      }
      break;
    }
    case 'transfer_host': {
      sendWs({ type: 'host_transfer', targetMemberId: msg.targetMemberId });
      break;
    }
    case 'update_settings': {
      sendWs({
        type: 'update_settings',
        controlMode: msg.controlMode,
        waitForEveryone: msg.waitForEveryone,
      });
      break;
    }
    case 'request_summary': {
      sendWs({ type: 'request_summary', force: msg.force });
      break;
    }
    case 'set_debug': {
      debugMode = msg.debugMode;
      sendToContent({ type: 'set_debug', debugMode });
      break;
    }
  }
}

function connectBackgroundPort(): void {
  bgPort = chrome.runtime.connect({ name: 'studysync-offscreen' });
  bgPort.onMessage.addListener((envelope) => {
    if (envelope?.source === 'sidepanel') {
      handleSidePanelMessage(envelope.payload as SidePanelToOffscreenMessage);
    } else if (envelope?.source === 'content') {
      handleContentMessage(envelope.payload as ContentToEngineMessage);
    }
  });
  bgPort.onDisconnect.addListener(() => {
    bgPort = null;
    setTimeout(connectBackgroundPort, 500);
  });
}

connectBackgroundPort();
