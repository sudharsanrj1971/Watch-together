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

export class BackgroundSyncEngine {
  private ws: WebSocket | null = null;
  private debugMode = false;
  private clock = new ClockSyncManager({ initialRounds: 8, keepBestCount: 5, emaAlpha: 0.25 });

  private phase: ConnectionPhase = 'disconnected';
  private serverUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_EXTENSION_WS_URL ||
    ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
      ? 'ws://localhost:3000/ws'
      : '');
  private displayName = 'Guest';
  private activeRoomCode: string | null = null;
  private sessionToken: string | null = null;
  private snapshot: RoomSnapshot | null = null;
  private videoInfo: LocalVideoInfo | null = null;
  private summaryLoading = false;
  private lastError: string | null = null;

  private isAdjustingRate = false;
  private lastDriftMs = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncInterval: ReturnType<typeof setInterval> | null = null;
  private initialBurstTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private userInitiatedDisconnect = false;
  private pongWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly typingMap = new Map<string, { name: string; expiresAt: number }>();
  private typingSweepTimer: ReturnType<typeof setTimeout> | null = null;

  private sidePanelPorts = new Set<chrome.runtime.Port>();
  private contentPorts = new Map<number, chrome.runtime.Port>();
  private activeTabId: number | null = null;

  constructor() {
    this.initAlarms();
    this.restorePersistedSession();
  }

  private initAlarms(): void {
    if (typeof chrome !== 'undefined' && chrome.alarms) {
      // Manifest V3 requires minimum 1 minute in released extensions to avoid warnings/throttling
      chrome.alarms.create('watch_together_keepalive', { periodInMinutes: 1 });
      chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === 'watch_together_keepalive') {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.sendWs({ type: 'ping', t0: Date.now(), rtt: this.clock.getRttMs() ?? undefined });
          }
        }
      });
    }
  }

  private persistActiveSession(): void {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      if (this.activeRoomCode && this.sessionToken) {
        chrome.storage.local.set({
          watchtogether_session: {
            activeRoomCode: this.activeRoomCode,
            sessionToken: this.sessionToken,
            displayName: this.displayName,
            serverUrl: this.serverUrl,
            savedAt: Date.now(),
          },
        });
      }
    }
  }

  private clearPersistedSession(): void {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.remove('watchtogether_session');
    }
  }

  private restorePersistedSession(): void {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['watchtogether_session'], (res) => {
        const session = res?.watchtogether_session as
          | {
              activeRoomCode?: string;
              sessionToken?: string;
              displayName?: string;
              serverUrl?: string;
              savedAt?: number;
            }
          | undefined;

        if (
          session?.activeRoomCode &&
          session?.sessionToken &&
          this.phase === 'disconnected' &&
          !this.userInitiatedDisconnect
        ) {
          const ageMs = Date.now() - (session.savedAt ?? 0);
          if (ageMs < 6 * 60 * 60 * 1000) {
            this.activeRoomCode = session.activeRoomCode;
            this.sessionToken = session.sessionToken;
            if (session.displayName) this.displayName = session.displayName;
            if (session.serverUrl) this.serverUrl = session.serverUrl;
            this.logDebug('Restored session from chrome.storage, reconnecting:', this.activeRoomCode);
            this.scheduleReconnect();
          } else {
            this.clearPersistedSession();
          }
        }
      });
    }
  }

  public registerSidePanelPort(port: chrome.runtime.Port): void {
    this.sidePanelPorts.add(port);
    port.onMessage.addListener((msg) => {
      void this.handleSidePanelMessage(msg as SidePanelToOffscreenMessage);
    });
    port.onDisconnect.addListener(() => {
      this.sidePanelPorts.delete(port);
    });
    port.postMessage({ type: 'status_update', status: this.getStatus() });
  }

  public registerContentPort(tabId: number, port: chrome.runtime.Port): void {
    this.contentPorts.set(tabId, port);
    if (port.sender?.tab?.active) {
      this.activeTabId = tabId;
    }
    port.onMessage.addListener((msg) => {
      void this.handleContentMessage(tabId, msg as ContentToEngineMessage);
    });
    port.onDisconnect.addListener(() => {
      if (this.contentPorts.get(tabId) === port) {
        this.contentPorts.delete(tabId);
        if (this.activeTabId === tabId) {
          this.activeTabId = null;
          this.videoInfo = null;
          this.pushStatusToSidePanel();
        }
      }
    });
  }

  public handleTabRemoved(tabId: number): void {
    this.contentPorts.delete(tabId);
    if (this.activeTabId === tabId) {
      this.activeTabId = null;
      this.videoInfo = null;
      this.pushStatusToSidePanel();
    }
  }

  public setActiveTabId(tabId: number): void {
    this.activeTabId = tabId;
    const port = this.contentPorts.get(tabId);
    if (port) {
      port.postMessage({ type: 'request_video_info' });
    }
  }

  private getActiveTypingUsers(now = Date.now()): TypingUser[] {
    const result: TypingUser[] = [];
    for (const [id, entry] of this.typingMap.entries()) {
      if (entry.expiresAt <= now) {
        this.typingMap.delete(id);
      } else {
        result.push({ id, name: entry.name });
      }
    }
    return result;
  }

  private scheduleTypingSweep(): void {
    if (this.typingSweepTimer) {
      clearTimeout(this.typingSweepTimer);
      this.typingSweepTimer = null;
    }
    if (this.typingMap.size === 0) return;
    let nextExpiry = Infinity;
    for (const entry of this.typingMap.values()) {
      if (entry.expiresAt < nextExpiry) nextExpiry = entry.expiresAt;
    }
    const waitMs = Math.max(100, nextExpiry - Date.now() + 25);
    this.typingSweepTimer = setTimeout(() => {
      this.typingSweepTimer = null;
      this.getActiveTypingUsers();
      this.pushStatusToSidePanel();
      this.scheduleTypingSweep();
    }, waitMs);
  }

  private logDebug(...args: unknown[]): void {
    if (this.debugMode) {
      console.debug('[WatchTogether BG]', ...args);
    }
  }

  private buildMetrics(): SyncMetrics {
    const connected = this.phase === 'connected' && this.ws?.readyState === WebSocket.OPEN;
    const { health, label } = getSyncHealthStatus(this.lastDriftMs, connected);
    return {
      rttMs: this.clock.getRttMs(),
      offsetMs: Math.round(this.clock.getOffsetMs()),
      driftMs: Math.round(this.lastDriftMs),
      health,
      healthLabel: this.phase === 'calibrating' ? 'Calibrating' : label,
      calibrated: this.clock.isCalibrated(),
      lastSyncAt: this.clock.getLastSyncAt(),
      adjustingRate: this.isAdjustingRate,
    };
  }

  private getStatus(): ExtensionStatus {
    return {
      phase: this.phase,
      roomCode: this.activeRoomCode,
      snapshot: this.snapshot,
      metrics: this.buildMetrics(),
      typingUsers: this.getActiveTypingUsers(),
      summaryLoading: this.summaryLoading,
      lastError: this.lastError,
      videoInfo: this.videoInfo,
    };
  }

  private pushStatusToSidePanel(): void {
    const status = this.getStatus();
    for (const sp of this.sidePanelPorts) {
      try {
        sp.postMessage({ type: 'status_update', status });
      } catch {
        // disconnected port
      }
    }
  }

  private sendToContent(msg: EngineToContentMessage): void {
    if (this.activeTabId !== null && this.contentPorts.has(this.activeTabId)) {
      this.contentPorts.get(this.activeTabId)?.postMessage(msg);
    } else {
      for (const cp of this.contentPorts.values()) {
        cp.postMessage(msg);
      }
    }
  }

  private sendWs(msg: ClientWireMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private canSelfControl(): boolean {
    const snap = this.snapshot;
    if (!snap) return false;
    if (snap.settings.controlMode === 'everyone') return true;
    const self = snap.members.find((m) => m.id === snap.selfId);
    return Boolean(self?.isHost || self?.role === 'moderator');
  }

  private runClockBurst(rounds: number, spacingMs = 45): void {
    if (this.initialBurstTimer) clearTimeout(this.initialBurstTimer);
    let remaining = rounds;
    const sendOne = () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || remaining <= 0) return;
      remaining -= 1;
      this.sendWs({
        type: 'ping',
        t0: Date.now(),
        rtt: this.clock.getRttMs() ?? undefined,
      });
      if (remaining > 0) {
        this.initialBurstTimer = setTimeout(sendOne, spacingMs);
      }
    };
    sendOne();
  }

  private stopTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.resyncInterval) {
      clearInterval(this.resyncInterval);
      this.resyncInterval = null;
    }
    if (this.initialBurstTimer) {
      clearTimeout(this.initialBurstTimer);
      this.initialBurstTimer = null;
    }
    if (this.typingSweepTimer) {
      clearTimeout(this.typingSweepTimer);
      this.typingSweepTimer = null;
    }
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.pongWatchdogTimer) {
      clearTimeout(this.pongWatchdogTimer);
      this.pongWatchdogTimer = null;
    }
  }

  private resetPongWatchdog(): void {
    if (this.pongWatchdogTimer) clearTimeout(this.pongWatchdogTimer);
    this.pongWatchdogTimer = setTimeout(() => {
      this.logDebug('WebSocket pong watchdog expired (45s silence); reconnecting socket');
      if (this.ws) {
        try {
          this.ws.close(4000, 'Pong watchdog timeout');
        } catch {
          // ignore
        }
      }
    }, 45_000);
  }

  private closeSocketSafely(socket: WebSocket | null): void {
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

  private scheduleReconnect(): void {
    if (this.userInitiatedDisconnect || !this.activeRoomCode) return;
    if (this.reconnectTimer) return;
    if (this.reconnectAttempt >= 15) {
      this.phase = 'disconnected';
      this.lastError = 'Unable to reconnect to sync server. Check network connection or rejoin room.';
      this.reconnectAttempt = 0;
      this.stopTimers();
      this.pushStatusToSidePanel();
      return;
    }
    this.phase = 'reconnecting';
    this.pushStatusToSidePanel();

    const baseDelay = Math.min(15000, 500 * Math.pow(2, this.reconnectAttempt));
    const jitter = Math.floor(Math.random() * 400);
    const delay = baseDelay + jitter;
    this.reconnectAttempt += 1;
    this.logDebug(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempt})`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openWebSocket(this.activeRoomCode ?? undefined);
    }, delay);
  }

  private applySnapshotToContent(snap: RoomSnapshot): void {
    const expectedPos = computeExpectedPositionSec(snap.state, this.clock.serverNow());
    const actionId = createActionId();
    this.isAdjustingRate = false;

    this.sendToContent({
      type: 'apply_remote_command',
      command: 'rate',
      rate: snap.state.playbackRate,
      offsetMs: this.clock.getOffsetMs(),
      actionId,
    });

    if (snap.state.paused) {
      this.sendToContent({
        type: 'apply_remote_command',
        command: 'pause',
        position: expectedPos,
        offsetMs: this.clock.getOffsetMs(),
        actionId,
      });
    } else {
      this.sendToContent({
        type: 'apply_remote_command',
        command: 'play',
        position: expectedPos,
        executeAt: this.clock.serverNow() + 60,
        offsetMs: this.clock.getOffsetMs(),
        actionId,
      });
    }
  }

  private handleServerMessage(msg: ServerWireMessage): void {
    switch (msg.type) {
      case 'pong': {
        this.resetPongWatchdog();
        const t3 = Date.now();
        const { sample, justCalibrated } = this.clock.recordPong(msg.t0, msg.t1, msg.t2, t3);
        this.logDebug(`NTP pong rtt=${sample.rttMs}ms offset=${sample.offsetMs.toFixed(1)}ms`);
        if (justCalibrated && this.phase === 'calibrating') {
          this.phase = 'connected';
        }
        this.pushStatusToSidePanel();
        break;
      }

      case 'state_snapshot': {
        this.snapshot = msg.snapshot;
        this.activeRoomCode = msg.snapshot.roomCode;
        this.sessionToken = msg.snapshot.sessionToken;
        this.lastError = null;
        this.typingMap.clear();
        this.scheduleTypingSweep();
        this.phase = this.clock.isCalibrated() ? 'connected' : 'calibrating';
        this.applySnapshotToContent(msg.snapshot);
        this.pushStatusToSidePanel();
        this.persistActiveSession();
        break;
      }

      case 'play': {
        if (!this.snapshot || msg.version <= this.snapshot.state.version) return;
        this.snapshot = {
          ...this.snapshot,
          state: {
            ...this.snapshot.state,
            paused: false,
            anchorPosition: msg.position,
            anchorServerTime: msg.executeAt,
            version: msg.version,
          },
        };
        this.isAdjustingRate = false;
        this.sendToContent({
          type: 'apply_remote_command',
          command: 'play',
          position: msg.position,
          executeAt: msg.executeAt,
          offsetMs: this.clock.getOffsetMs(),
          actionId: msg.actionId,
        });
        this.pushStatusToSidePanel();
        break;
      }

      case 'pause': {
        if (!this.snapshot || msg.version <= this.snapshot.state.version) return;
        this.snapshot = {
          ...this.snapshot,
          state: {
            ...this.snapshot.state,
            paused: true,
            anchorPosition: msg.position,
            anchorServerTime: this.clock.serverNow(),
            version: msg.version,
          },
        };
        this.isAdjustingRate = false;
        this.sendToContent({
          type: 'apply_remote_command',
          command: 'pause',
          position: msg.position,
          offsetMs: this.clock.getOffsetMs(),
          actionId: msg.actionId,
        });
        this.pushStatusToSidePanel();
        break;
      }

      case 'seek': {
        if (!this.snapshot || msg.version <= this.snapshot.state.version) return;
        this.snapshot = {
          ...this.snapshot,
          state: {
            ...this.snapshot.state,
            anchorPosition: msg.position,
            anchorServerTime: msg.executeAt,
            version: msg.version,
          },
        };
        this.isAdjustingRate = false;
        this.sendToContent({
          type: 'apply_remote_command',
          command: 'seek',
          position: msg.position,
          executeAt: msg.executeAt,
          offsetMs: this.clock.getOffsetMs(),
          actionId: msg.actionId,
        });
        this.pushStatusToSidePanel();
        break;
      }

      case 'rate': {
        if (!this.snapshot || msg.version <= this.snapshot.state.version) return;
        this.snapshot = {
          ...this.snapshot,
          state: {
            ...this.snapshot.state,
            playbackRate: msg.rate,
            anchorPosition: msg.position,
            anchorServerTime: msg.anchorTime,
            version: msg.version,
          },
        };
        this.isAdjustingRate = false;
        this.sendToContent({
          type: 'apply_remote_command',
          command: 'rate',
          rate: msg.rate,
          offsetMs: this.clock.getOffsetMs(),
          actionId: msg.actionId,
        });
        this.pushStatusToSidePanel();
        break;
      }

      case 'buffering': {
        if (!this.snapshot || msg.version <= this.snapshot.state.version) return;
        const actionId = createActionId();
        if (msg.pausedByBuffering) {
          this.snapshot = {
            ...this.snapshot,
            state: {
              ...this.snapshot.state,
              paused: true,
              anchorPosition: msg.position,
              anchorServerTime: this.clock.serverNow(),
              version: msg.version,
            },
          };
          this.sendToContent({
            type: 'apply_remote_command',
            command: 'pause',
            position: msg.position,
            offsetMs: this.clock.getOffsetMs(),
            actionId,
          });
        } else if (!msg.buffering && typeof msg.executeAt === 'number') {
          this.snapshot = {
            ...this.snapshot,
            state: {
              ...this.snapshot.state,
              paused: false,
              anchorPosition: msg.position,
              anchorServerTime: msg.executeAt,
              version: msg.version,
            },
          };
          this.sendToContent({
            type: 'apply_remote_command',
            command: 'play',
            position: msg.position,
            executeAt: msg.executeAt,
            offsetMs: this.clock.getOffsetMs(),
            actionId,
          });
        }
        this.pushStatusToSidePanel();
        break;
      }

      case 'chat': {
        if (!this.snapshot) return;
        if (this.typingMap.delete(msg.message.authorId)) {
          this.scheduleTypingSweep();
        }
        this.snapshot = { ...this.snapshot, chat: [...this.snapshot.chat, msg.message] };
        this.pushStatusToSidePanel();
        break;
      }

      case 'typing_status': {
        if (!this.snapshot || msg.memberId === this.snapshot.selfId) return;
        if (msg.isTyping) {
          this.typingMap.set(msg.memberId, {
            name: msg.name,
            expiresAt: Date.now() + 4500,
          });
        } else {
          this.typingMap.delete(msg.memberId);
        }
        this.scheduleTypingSweep();
        this.pushStatusToSidePanel();
        break;
      }

      case 'chat_react': {
        if (!this.snapshot) return;
        this.snapshot = {
          ...this.snapshot,
          chat: this.snapshot.chat.map((c) =>
            c.id === msg.messageId ? { ...c, reactions: msg.reactions } : c
          ),
        };
        this.pushStatusToSidePanel();
        break;
      }

      case 'note': {
        if (!this.snapshot) return;
        this.snapshot = { ...this.snapshot, notes: [...this.snapshot.notes, msg.note] };
        this.pushStatusToSidePanel();
        break;
      }

      case 'flag': {
        if (!this.snapshot) return;
        this.snapshot = { ...this.snapshot, flags: [...this.snapshot.flags, msg.flag] };
        this.pushStatusToSidePanel();
        break;
      }

      case 'flag_upvote': {
        if (!this.snapshot) return;
        this.snapshot = {
          ...this.snapshot,
          flags: this.snapshot.flags.map((f) =>
            f.id === msg.flagId ? { ...f, upvoterIds: msg.upvoterIds } : f
          ),
        };
        this.pushStatusToSidePanel();
        break;
      }

      case 'host_transfer': {
        if (!this.snapshot) return;
        const members =
          msg.members ??
          this.snapshot.members.map((m) => ({
            ...m,
            isHost: m.id === msg.newHostId,
            role:
              m.id === msg.newHostId
                ? ('host' as const)
                : m.role === 'host'
                  ? ('moderator' as const)
                  : m.role,
          }));
        this.snapshot = { ...this.snapshot, members };
        this.pushStatusToSidePanel();
        break;
      }

      case 'members_update': {
        if (!this.snapshot || !msg.members) return;
        this.snapshot = { ...this.snapshot, members: msg.members };
        this.pushStatusToSidePanel();
        break;
      }

      case 'user_joined':
      case 'user_reconnected': {
        if (!this.snapshot) return;
        const exists = this.snapshot.members.some((m) => m.id === msg.member.id);
        const members = exists
          ? this.snapshot.members.map((m) => (m.id === msg.member.id ? msg.member : m))
          : [...this.snapshot.members, msg.member];
        this.snapshot = { ...this.snapshot, members };
        this.pushStatusToSidePanel();
        break;
      }

      case 'user_left': {
        if (!this.snapshot) return;
        this.typingMap.delete(msg.memberId);
        const members = this.snapshot.members
          .filter((m) => m.id !== msg.memberId)
          .map((m) =>
            msg.newHostId && m.id === msg.newHostId
              ? { ...m, isHost: true, role: 'host' as const }
              : m
          );
        this.snapshot = { ...this.snapshot, members };
        this.pushStatusToSidePanel();
        break;
      }

      case 'presence_update': {
        if (!this.snapshot) return;
        this.snapshot = {
          ...this.snapshot,
          members: this.snapshot.members.map((m) =>
            m.id === msg.patch.id ? { ...m, ...msg.patch } : m
          ),
        };
        this.pushStatusToSidePanel();
        break;
      }

      case 'role_updated': {
        if (!this.snapshot) return;
        this.snapshot = {
          ...this.snapshot,
          members: this.snapshot.members.map((m) =>
            m.id === msg.memberId ? { ...m, role: msg.role, isHost: msg.isHost } : m
          ),
        };
        this.pushStatusToSidePanel();
        break;
      }

      case 'settings_update': {
        if (!this.snapshot) return;
        this.snapshot = { ...this.snapshot, settings: msg.settings };
        this.pushStatusToSidePanel();
        break;
      }

      case 'video_update': {
        if (!this.snapshot) return;
        this.snapshot = { ...this.snapshot, state: msg.state };
        this.applySnapshotToContent(this.snapshot);
        this.pushStatusToSidePanel();
        break;
      }

      case 'summary_loading': {
        this.summaryLoading = msg.loading;
        this.pushStatusToSidePanel();
        break;
      }

      case 'summary_ready': {
        this.summaryLoading = false;
        if (this.snapshot) {
          this.snapshot = { ...this.snapshot, summary: msg.summary };
        }
        this.pushStatusToSidePanel();
        break;
      }

      case 'waiting_room_enter': {
        this.lastError =
          msg.reason === 'room_full'
            ? `Room #${msg.roomCode} is full — waiting in queue (#${msg.position}).`
            : `Waiting for host to admit you to #${msg.roomCode} (#${msg.position}).`;
        this.phase = 'waiting';
        this.pushStatusToSidePanel();
        break;
      }

      case 'waiting_room_rejected': {
        this.userInitiatedDisconnect = true;
        this.clearPersistedSession();
        this.activeRoomCode = null;
        this.sessionToken = null;
        this.snapshot = null;
        this.lastError = msg.message;
        this.stopTimers();
        this.closeSocketSafely(this.ws);
        this.ws = null;
        this.phase = 'disconnected';
        this.pushStatusToSidePanel();
        break;
      }

      case 'room_ended': {
        this.userInitiatedDisconnect = true;
        this.clearPersistedSession();
        this.activeRoomCode = null;
        this.sessionToken = null;
        this.snapshot = null;
        this.summaryLoading = false;
        this.typingMap.clear();
        this.lastError = msg.message;
        this.stopTimers();
        this.closeSocketSafely(this.ws);
        this.ws = null;
        this.phase = 'disconnected';
        this.pushStatusToSidePanel();
        break;
      }

      case 'error': {
        this.summaryLoading = false;
        this.lastError = msg.message;
        const fatalRemoved = msg.code === 'REMOVED';
        const fatalJoinError =
          (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'ROOM_LOCKED') &&
          !this.snapshot;
        if (fatalRemoved || fatalJoinError) {
          this.userInitiatedDisconnect = true;
          this.clearPersistedSession();
          this.activeRoomCode = null;
          this.sessionToken = null;
          if (fatalRemoved) this.snapshot = null;
          this.stopTimers();
          this.closeSocketSafely(this.ws);
          this.ws = null;
          this.phase = 'disconnected';
        }
        this.pushStatusToSidePanel();
        break;
      }
    }
  }

  private openWebSocket(roomCode?: string): void {
    const safeUrl = sanitizeWsUrl(this.serverUrl);
    if (!safeUrl) {
      this.lastError = 'Invalid WebSocket server URL. Use ws:// or wss://.';
      this.phase = 'disconnected';
      this.pushStatusToSidePanel();
      return;
    }

    this.stopTimers();
    this.closeSocketSafely(this.ws);
    this.ws = null;

    this.userInitiatedDisconnect = false;
    this.clock.reset();
    this.phase = 'connecting';
    this.lastError = null;
    this.pushStatusToSidePanel();

    const socket = new WebSocket(safeUrl);
    this.ws = socket;
    this.resetPongWatchdog();

    this.connectTimeoutTimer = setTimeout(() => {
      this.connectTimeoutTimer = null;
      if (this.ws === socket && socket.readyState === WebSocket.CONNECTING) {
        this.lastError = 'Connection attempt timed out.';
        this.closeSocketSafely(socket);
        this.ws = null;
        if (!this.userInitiatedDisconnect && this.activeRoomCode) {
          this.scheduleReconnect();
        } else {
          this.phase = 'disconnected';
          this.pushStatusToSidePanel();
        }
      }
    }, 8000);

    socket.onopen = () => {
      if (this.connectTimeoutTimer) {
        clearTimeout(this.connectTimeoutTimer);
        this.connectTimeoutTimer = null;
      }
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.phase = 'calibrating';
      this.pushStatusToSidePanel();

      this.runClockBurst(8, 40);

      // Do NOT transmit tab video automatically on join without user intent (SEC-06)
      this.sendWs({
        type: 'join',
        roomCode: roomCode || undefined,
        name: this.displayName,
        sessionToken: this.sessionToken || undefined,
      });

      this.resyncInterval = setInterval(() => {
        this.runClockBurst(3, 45);
      }, 20_000);
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket || typeof event.data !== 'string') return;
      if (event.data.length > 131072) {
        this.logDebug('Incoming payload exceeded 128KB limit, discarding');
        return;
      }
      try {
        const parsed = JSON.parse(event.data) as ServerWireMessage;
        if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
          return;
        }
        this.handleServerMessage(parsed);
      } catch (err) {
        this.logDebug('Failed to parse server message', err);
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.lastError = 'Connection error reaching sync server.';
      this.pushStatusToSidePanel();
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.stopTimers();
      if (!this.userInitiatedDisconnect && this.activeRoomCode) {
        this.scheduleReconnect();
      } else {
        this.phase = 'disconnected';
        this.pushStatusToSidePanel();
      }
    };
  }

  private handleContentMessage(tabId: number, msg: ContentToEngineMessage): void {
    if (msg.type === 'content_ready' || msg.type === 'video_state_changed') {
      this.videoInfo = msg.videoInfo;
      this.pushStatusToSidePanel();
      return;
    }

    if (msg.type === 'drift_sample') {
      if (!this.snapshot || this.phase === 'disconnected') return;
      const expectedSec = computeExpectedPositionSec(this.snapshot.state, this.clock.serverNow());
      const decision = decideDriftCorrection({
        actualPositionSec: msg.actualPosition,
        expectedPositionSec: expectedSec,
        targetPlaybackRate: this.snapshot.state.playbackRate,
        currentPlaybackRate: msg.rate,
        isPaused: this.snapshot.state.paused || msg.paused,
        isBuffering: msg.buffering,
        isSeeking: msg.seeking,
        isAdjustingRate: this.isAdjustingRate,
      });

      this.lastDriftMs = decision.driftMs;
      this.isAdjustingRate = decision.nextAdjustingRate;

      if (decision.action === 'adjust_rate' || decision.action === 'restore_rate') {
        this.sendToContent({
          type: 'apply_remote_command',
          command: decision.action,
          rate: decision.playbackRate,
          offsetMs: this.clock.getOffsetMs(),
          actionId: createActionId(),
        });
      } else if (decision.action === 'hard_seek') {
        this.sendToContent({
          type: 'apply_remote_command',
          command: 'hard_seek',
          position: decision.targetPositionSec,
          rate: decision.playbackRate,
          offsetMs: this.clock.getOffsetMs(),
          actionId: createActionId(),
        });
      }
      this.pushStatusToSidePanel();
      return;
    }

    if (msg.type === 'local_video_event') {
      if (!this.snapshot || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      if (msg.event === 'waiting') {
        this.sendWs({ type: 'buffering', buffering: true, position: msg.position });
        return;
      }
      if (msg.event === 'playing') {
        this.sendWs({ type: 'buffering', buffering: false, position: msg.position });
        return;
      }

      if (!this.canSelfControl()) return;

      const actionId = createActionId();
      const version = this.snapshot.state.version;
      if (msg.event === 'play') {
        this.sendWs({ type: 'play', position: msg.position, actionId, version });
      } else if (msg.event === 'pause') {
        this.sendWs({ type: 'pause', position: msg.position, actionId, version });
      } else if (msg.event === 'seeked') {
        this.sendWs({ type: 'seek', position: msg.position, actionId, version });
      } else if (msg.event === 'ratechange') {
        this.sendWs({ type: 'rate', rate: msg.rate, position: msg.position, actionId, version });
      }
    }
  }

  private async handleSidePanelMessage(msg: SidePanelToOffscreenMessage): Promise<void> {
    switch (msg.type) {
      case 'get_status': {
        this.pushStatusToSidePanel();
        break;
      }
      case 'connect_and_join': {
        this.serverUrl = msg.serverUrl;
        this.displayName = msg.name;
        if (msg.videoInfo) this.videoInfo = msg.videoInfo;
        this.activeRoomCode = msg.roomCode?.trim().toUpperCase() || null;
        this.sessionToken = null;
        this.openWebSocket(this.activeRoomCode ?? undefined);
        break;
      }
      case 'leave_room': {
        this.userInitiatedDisconnect = true;
        this.clearPersistedSession();
        this.sendWs({ type: 'leave' });
        this.stopTimers();
        this.closeSocketSafely(this.ws);
        this.ws = null;
        this.snapshot = null;
        this.typingMap.clear();
        this.activeRoomCode = null;
        this.sessionToken = null;
        this.lastDriftMs = 0;
        this.isAdjustingRate = false;
        this.phase = 'disconnected';
        this.pushStatusToSidePanel();
        break;
      }
      case 'send_chat': {
        this.sendWs({ type: 'chat', text: msg.text });
        break;
      }
      case 'send_reaction': {
        this.sendWs({ type: 'chat_react', messageId: msg.messageId, emoji: msg.emoji });
        break;
      }
      case 'send_player_reaction': {
        this.sendWs({ type: 'player_react', emoji: msg.emoji });
        break;
      }
      case 'set_typing': {
        this.sendWs({ type: 'typing_status', isTyping: msg.isTyping });
        break;
      }
      case 'add_note': {
        const ts = msg.timestampSec ?? this.videoInfo?.currentTimeSec ?? 0;
        this.sendWs({
          type: 'note',
          timestampSec: ts,
          text: msg.text,
          ...(msg.thumbnailDataUrl ? { thumbnailDataUrl: msg.thumbnailDataUrl } : {}),
        });
        break;
      }
      case 'add_flag': {
        const ts = msg.timestampSec ?? this.videoInfo?.currentTimeSec ?? 0;
        this.sendWs({ type: 'flag', timestampSec: ts, topic: msg.topic, anonymous: msg.anonymous });
        break;
      }
      case 'upvote_flag': {
        this.sendWs({ type: 'flag_upvote', flagId: msg.flagId });
        break;
      }
      case 'resync_room': {
        if (this.snapshot && this.canSelfControl()) {
          const expected = computeExpectedPositionSec(this.snapshot.state, this.clock.serverNow());
          this.sendWs({ type: 'resync', position: expected, actionId: createActionId() });
        }
        break;
      }
      case 'seek_to': {
        if (msg.roomWide && this.snapshot && this.canSelfControl()) {
          this.sendWs({
            type: 'seek',
            position: msg.timestampSec,
            actionId: createActionId(),
            version: this.snapshot.state.version,
          });
        } else {
          this.sendToContent({
            type: 'apply_remote_command',
            command: 'hard_seek',
            position: msg.timestampSec,
            rate: this.snapshot?.state.playbackRate ?? 1,
            offsetMs: this.clock.getOffsetMs(),
            actionId: createActionId(),
          });
        }
        break;
      }
      case 'set_rate': {
        if (this.snapshot && this.canSelfControl()) {
          const rate = normalizePlaybackRate(msg.rate);
          const pos = computeExpectedPositionSec(this.snapshot.state, this.clock.serverNow());
          this.sendWs({
            type: 'rate',
            rate,
            position: pos,
            actionId: createActionId(),
            version: this.snapshot.state.version,
          });
        }
        break;
      }
      case 'transfer_host': {
        this.sendWs({ type: 'host_transfer', targetMemberId: msg.targetMemberId });
        break;
      }
      case 'update_settings': {
        this.sendWs({
          type: 'update_settings',
          controlMode: msg.controlMode,
          waitForEveryone: msg.waitForEveryone,
        });
        break;
      }
      case 'request_summary': {
        this.sendWs({ type: 'request_summary', force: msg.force });
        break;
      }
      case 'set_debug': {
        this.debugMode = msg.debugMode;
        this.sendToContent({ type: 'set_debug', debugMode: this.debugMode });
        break;
      }
      case 'attach_active_tab': {
        if (typeof chrome !== 'undefined' && chrome.tabs) {
          const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          const tab = tabs[0];
          if (tab?.id) {
            this.activeTabId = tab.id;
            try {
              if (tab.url) {
                const urlObj = new URL(tab.url);
                if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
                  throw new Error(`Cannot attach to internal or system page (${urlObj.protocol})`);
                }
                if (chrome.permissions?.contains) {
                  const hasPerm = await chrome.permissions.contains({
                    origins: [`${urlObj.protocol}//${urlObj.host}/*`],
                  });
                  if (!hasPerm) {
                    throw new Error('Permission to access this website was not granted.');
                  }
                }
              }
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content.js'],
              });
              const port = this.contentPorts.get(tab.id);
              if (port) port.postMessage({ type: 'request_video_info' });
              for (const sp of this.sidePanelPorts) {
                sp.postMessage({ type: 'attach_result', ok: true });
              }
            } catch (err) {
              for (const sp of this.sidePanelPorts) {
                sp.postMessage({
                  type: 'attach_result',
                  ok: false,
                  error: err instanceof Error ? err.message : 'Failed to attach to tab',
                });
              }
            }
          }
        }
        break;
      }
      case 'refresh_video_info':
      case 'capture_frame': {
        if (this.activeTabId !== null && this.contentPorts.has(this.activeTabId)) {
          const tType = msg.type === 'capture_frame' ? 'capture_frame' : 'request_video_info';
          this.contentPorts.get(this.activeTabId)?.postMessage({ type: tType });
        }
        break;
      }
    }
  }
}
