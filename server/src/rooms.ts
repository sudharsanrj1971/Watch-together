import crypto from 'node:crypto';
import {
  generateStudySummary,
  isGeminiSummaryConfigured,
  type GeneratedStudySummary,
} from './ai.js';
import { issueSessionToken, verifyInviteToken, verifySessionToken } from './auth.js';
import { logEvent } from './logger.js';
import type { MetricsCollector } from './metrics.js';
import {
  buildGameRound,
  matchesGuess,
  serializeGameForMember,
  type PartyGameRecord,
} from './partyGames.js';
import { sanitizeString, type ValidatedClientMessage } from './protocol.js';
import { getVoiceRoutingPolicy } from './sfu.js';
import type { MongoPersistenceStore } from './store/mongoStore.js';
import type { RedisCoordinator } from './store/redisStore.js';

export const DEFAULT_ROOM_CAPACITY = Math.max(
  10,
  Math.min(1000, Number(process.env.DEFAULT_ROOM_CAPACITY) || 100)
);
export const MAX_ROOM_CAPACITY = Math.max(
  100,
  Math.min(2000, Number(process.env.MAX_ROOM_CAPACITY) || 1000)
);
const ROOM_TTL_AFTER_EMPTY_MS = 30 * 60 * 1000;
const MAX_MESSAGES_PER_SECOND = Math.max(10, Number(process.env.MAX_MESSAGES_PER_SECOND) || 25);
const MAX_AI_REQUESTS_PER_HOUR = 5;
const AI_RATE_WINDOW_MS = 60 * 60 * 1000;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INITIAL_CHAT_WINDOW = 60;
const MAX_IN_MEMORY_CHAT = 250;
export const DEFAULT_VIDEO_URL =
  'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';

export type PartyCategory = 'movie' | 'sports' | 'youtube' | 'music' | 'gaming';
export type SportKind = 'cricket' | 'football' | 'basketball';
export type RoomRole = 'host' | 'moderator' | 'participant';

export interface PlaybackState {
  videoUrl: string;
  videoId: string;
  videoTitle: string;
  durationSec: number;
  anchorPosition: number;
  anchorServerTime: number;
  paused: boolean;
  playbackRate: number;
  version: number;
}

export interface QueueItemRecord {
  id: string;
  title: string;
  videoUrl: string;
  videoId: string;
  durationSec: number;
  thumbnailUrl?: string;
  sourceKind: 'youtube' | 'mp4' | 'local' | 'demo';
  addedBy: string;
}

export interface ClientTransport {
  readonly id: string;
  readonly kind: 'socketio' | 'ws';
  isOpen(): boolean;
  send(canonicalEvent: string, legacyType: string, payload: Record<string, unknown>): void;
  joinChannel(channel: string): void;
  leaveChannel(channel: string): void;
  close(reason?: string): void;
}

export interface SocketIoEmitter {
  emitToRoom(roomCode: string, event: string, payload: Record<string, unknown>, excludeSocketId?: string): void;
}

export interface MemberRecord {
  id: string;
  sessionKey: string;
  sessionToken: string;
  name: string;
  isHost: boolean;
  role: RoomRole;
  buffering: boolean;
  isTyping: boolean;
  muted: boolean;
  voiceJoined: boolean;
  voiceMuted: boolean;
  isSpeaking: boolean;
  camEnabled: boolean;
  avatarAccent: string;
  statusText: string;
  teamSide?: 'A' | 'B';
  rttMs: number;
  joinedAt: number;
  transport: ClientTransport;
}

export interface WaitingRecord {
  id: string;
  sessionKey: string;
  name: string;
  avatarAccent: string;
  statusText: string;
  requestedAt: number;
  reason: 'waiting_room' | 'room_full';
  transport: ClientTransport;
}

export interface ChatRecord {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
  reactions: Record<string, string[]>;
  kind?: 'user' | 'system';
  spoiler?: boolean;
  sticker?: string;
  replyTo?: {
    id: string;
    authorName: string;
    text: string;
  };
}

export interface NoteRecord {
  id: string;
  authorId: string;
  authorName: string;
  timestampSec: number;
  text: string;
  thumbnailDataUrl?: string;
  createdAt: number;
}

export interface FlagRecord {
  id: string;
  authorId: string;
  authorName: string;
  timestampSec: number;
  topic?: string;
  anonymous?: boolean;
  upvoterIds: string[];
  createdAt: number;
}

export interface PartyPollRecord {
  id: string;
  question: string;
  options: Array<{ id: string; label: string; voterIds: string[] }>;
  createdBy: string;
  createdAt: number;
  closed: boolean;
}

export interface EntertainmentRecord {
  category: PartyCategory;
  countdownEndAt: number | null;
  intermission: boolean;
  spoilerFree: boolean;
  movieRatings: Record<string, number>;
  sportType: SportKind;
  teamA: string;
  teamB: string;
  teamVotes: Record<string, 'A' | 'B'>;
  activePoll: PartyPollRecord | null;
  activeGame: PartyGameRecord | null;
}

export interface RoomRecord {
  code: string;
  createdAt: number;
  lastEmptyAt: number | null;
  state: PlaybackState;
  lastPlaybackMutationAt: number;
  settings: {
    controlMode: 'host-only' | 'everyone';
    waitForEveryone: boolean;
    roomName: string;
    isPublic: boolean;
    locked: boolean;
    maxCapacity: number;
    waitingRoomEnabled: boolean;
    shuffle: boolean;
    repeatMode: 'off' | 'all' | 'one';
    category: PartyCategory;
  };
  party: EntertainmentRecord;
  queue: QueueItemRecord[];
  activeQueueIndex: number;
  members: Map<string, MemberRecord>;
  waitingRoom: Map<string, WaitingRecord>;
  pausedByBuffering: boolean;
  chat: ChatRecord[];
  totalChatCount: number;
  notes: NoteRecord[];
  flags: FlagRecord[];
  summary: GeneratedStudySummary | null;
  summaryDirty: boolean;
  aiRequestTimestamps: number[];
}

export interface ConnectionMeta {
  memberId: string;
  roomCode: string | null;
  waitingRoomCode: string | null;
  msgTimestamps: number[];
  isAlive: boolean;
  transport: ClientTransport;
}

export interface RoomManagerDeps {
  redis: RedisCoordinator;
  mongo: MongoPersistenceStore;
  metrics: MetricsCollector;
  socketIoEmitter?: SocketIoEmitter;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly connMeta = new WeakMap<ClientTransport, ConnectionMeta>();
  private readonly redis: RedisCoordinator;
  private readonly mongo: MongoPersistenceStore;
  private readonly metrics: MetricsCollector;
  private socketIoEmitter?: SocketIoEmitter;

  constructor(deps: RoomManagerDeps) {
    this.redis = deps.redis;
    this.mongo = deps.mongo;
    this.metrics = deps.metrics;
    this.socketIoEmitter = deps.socketIoEmitter;
  }

  setSocketIoEmitter(emitter: SocketIoEmitter): void {
    this.socketIoEmitter = emitter;
  }

  initConnection(transport: ClientTransport): ConnectionMeta {
    const meta: ConnectionMeta = {
      memberId: crypto.randomUUID().slice(0, 12),
      roomCode: null,
      waitingRoomCode: null,
      msgTimestamps: [],
      isAlive: true,
      transport,
    };
    this.connMeta.set(transport, meta);
    return meta;
  }

  getMeta(transport: ClientTransport): ConnectionMeta | undefined {
    return this.connMeta.get(transport);
  }

  async checkRateLimit(transport: ClientTransport): Promise<boolean> {
    const meta = this.connMeta.get(transport);
    if (!meta) return false;
    return this.redis.checkRateLimit(meta.memberId, MAX_MESSAGES_PER_SECOND);
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  getRoomStats(): {
    activeRooms: number;
    totalParticipants: number;
    totalWaiting: number;
    maxRoomOccupancy: number;
  } {
    let totalParticipants = 0;
    let totalWaiting = 0;
    let maxRoomOccupancy = 0;
    for (const room of this.rooms.values()) {
      totalParticipants += room.members.size;
      totalWaiting += room.waitingRoom.size;
      if (room.members.size > maxRoomOccupancy) {
        maxRoomOccupancy = room.members.size;
      }
    }
    return {
      activeRooms: this.rooms.size,
      totalParticipants,
      totalWaiting,
      maxRoomOccupancy,
    };
  }

  getMemberSession(roomCode: string, sessionToken: string): MemberRecord | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return null;
    const verified = verifySessionToken(sessionToken);
    if (verified && verified.roomCode === room.code) {
      for (const m of room.members.values()) {
        if (m.sessionKey === verified.sub) return m;
      }
    }
    for (const m of room.members.values()) {
      if (m.sessionToken === sessionToken) return m;
    }
    return null;
  }

  getPublicRooms() {
    const list: Array<{
      roomCode: string;
      roomName: string;
      category: PartyCategory;
      videoTitle: string;
      memberCount: number;
      maxCapacity: number;
      locked: boolean;
      createdAt: number;
    }> = [];
    for (const room of this.rooms.values()) {
      if (!room.settings.isPublic || room.members.size === 0) continue;
      list.push({
        roomCode: room.code,
        roomName: room.settings.roomName,
        category: room.settings.category,
        videoTitle: room.state.videoTitle,
        memberCount: room.members.size,
        maxCapacity: room.settings.maxCapacity,
        locked: room.settings.locked,
        createdAt: room.createdAt,
      });
    }
    return list.sort((a, b) => b.memberCount - a.memberCount || b.createdAt - a.createdAt);
  }

  getRoomSummaryData(roomCode: string): GeneratedStudySummary | null {
    return this.rooms.get(roomCode.toUpperCase())?.summary ?? null;
  }

  async getPaginatedMessages(roomCode: string, beforeTs?: number, limit = 50) {
    return this.mongo.fetchChatHistory(roomCode, beforeTs, limit);
  }

  sweepExpiredRooms(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (
        room.members.size === 0 &&
        room.waitingRoom.size === 0 &&
        room.lastEmptyAt !== null &&
        now - room.lastEmptyAt >= ROOM_TTL_AFTER_EMPTY_MS
      ) {
        this.rooms.delete(code);
        void this.redis.deleteRoom(code);
        void this.mongo.deleteRoom(code);
        removed += 1;
        logEvent('info', 'room_expired', { roomCode: code });
      }
    }
    return removed;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private sendTo(
    transport: ClientTransport,
    canonicalEvent: string,
    legacyType: string,
    payload: Record<string, unknown>
  ): void {
    if (transport.isOpen()) {
      transport.send(canonicalEvent, legacyType, payload);
      this.metrics.recordBroadcastOut(1);
    }
  }

  private emitRoomEvent(
    room: RoomRecord,
    canonicalEvent: string,
    legacyType: string,
    payload: Record<string, unknown>,
    excludeMemberId?: string
  ): void {
    let excludeSocketId: string | undefined;
    if (excludeMemberId) {
      const excluded = room.members.get(excludeMemberId);
      if (excluded?.transport.kind === 'socketio') {
        excludeSocketId = excluded.transport.id;
      }
    }

    if (this.socketIoEmitter) {
      this.socketIoEmitter.emitToRoom(room.code, canonicalEvent, payload, excludeSocketId);
    }

    let wsCount = 0;
    for (const member of room.members.values()) {
      if (excludeMemberId && member.id === excludeMemberId) continue;
      if (member.transport.kind === 'ws' && member.transport.isOpen()) {
        member.transport.send(canonicalEvent, legacyType, payload);
        wsCount += 1;
      }
    }

    const expectedRecipients = Math.max(0, room.members.size - (excludeMemberId ? 1 : 0));
    this.metrics.recordBroadcastOut(Math.max(wsCount, expectedRecipients));
  }

  private emitToStaff(
    room: RoomRecord,
    canonicalEvent: string,
    legacyType: string,
    payload: Record<string, unknown>
  ): void {
    for (const member of room.members.values()) {
      if (member.isHost || member.role === 'moderator') {
        this.sendTo(member.transport, canonicalEvent, legacyType, payload);
      }
    }
  }

  private serializeMember(m: MemberRecord) {
    return {
      id: m.id,
      name: m.name,
      isHost: m.isHost,
      role: m.role,
      buffering: m.buffering,
      rttMs: Math.round(m.rttMs),
      joinedAt: m.joinedAt,
      muted: m.muted,
      voiceJoined: m.voiceJoined,
      voiceMuted: m.voiceMuted,
      isSpeaking: m.isSpeaking,
      camEnabled: m.camEnabled,
      avatarAccent: m.avatarAccent,
      statusText: m.statusText,
      teamSide: m.teamSide,
    };
  }

  private serializeMembers(room: RoomRecord) {
    return Array.from(room.members.values()).map((m) => this.serializeMember(m));
  }

  private serializeWaiting(room: RoomRecord) {
    return Array.from(room.waitingRoom.values()).map((w) => ({
      id: w.id,
      name: w.name,
      avatarAccent: w.avatarAccent,
      statusText: w.statusText,
      requestedAt: w.requestedAt,
    }));
  }

  private serializePartyForMember(room: RoomRecord, memberId?: string) {
    return {
      category: room.party.category,
      countdownEndAt: room.party.countdownEndAt,
      intermission: room.party.intermission,
      spoilerFree: room.party.spoilerFree,
      movieRatings: room.party.movieRatings,
      sportType: room.party.sportType,
      teamA: room.party.teamA,
      teamB: room.party.teamB,
      teamVotes: room.party.teamVotes,
      activePoll: room.party.activePoll,
      activeGame: serializeGameForMember(room.party.activeGame, memberId),
    };
  }

  private broadcastParty(room: RoomRecord): void {
    if (!room.party.activeGame) {
      // No per-member secret in party state -> single Socket.IO room broadcast!
      const party = this.serializePartyForMember(room);
      this.emitRoomEvent(room, 'POLL_UPDATE', 'party_update', { party });
      return;
    }
    for (const member of room.members.values()) {
      this.sendTo(member.transport, 'POLL_UPDATE', 'party_update', {
        party: this.serializePartyForMember(room, member.id),
      });
    }
  }

  private computeLeadTimeMs(room: RoomRecord): number {
    let maxRtt = 0;
    for (const member of room.members.values()) {
      if (member.rttMs > maxRtt) maxRtt = member.rttMs;
    }
    const derived = Math.ceil(maxRtt / 2 + 30);
    return Math.min(400, Math.max(120, derived));
  }

  private computeExpectedPos(state: PlaybackState, now = Date.now()): number {
    if (state.paused) return state.anchorPosition;
    const elapsed = Math.max(0, (now - state.anchorServerTime) / 1000);
    return Math.max(0, state.anchorPosition + elapsed * state.playbackRate);
  }

  private schedulePersistence(room: RoomRecord, immediate = false): void {
    void this.redis.cachePlaybackState(room.code, room.state as unknown as Record<string, unknown>);
    const buildDoc = () => {
      const current = this.rooms.get(room.code);
      if (!current) return null;
      return {
        roomCode: current.code,
        roomName: current.settings.roomName,
        category: current.settings.category,
        isPublic: current.settings.isPublic,
        locked: current.settings.locked,
        maxCapacity: current.settings.maxCapacity,
        waitingRoomEnabled: current.settings.waitingRoomEnabled,
        controlMode: current.settings.controlMode,
        waitForEveryone: current.settings.waitForEveryone,
        playbackState: current.state as unknown as Record<string, unknown>,
        queue: current.queue,
        activeQueueIndex: current.activeQueueIndex,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
        lastEmptyAt: current.lastEmptyAt,
      };
    };
    if (immediate) {
      const doc = buildDoc();
      if (doc) void this.mongo.upsertRoomNow(doc);
    } else {
      this.mongo.scheduleRoomUpsert(buildDoc, room.code, 1500);
    }
  }

  private appendSystemMessage(room: RoomRecord, text: string): void {
    const sysMsg: ChatRecord = {
      id: crypto.randomUUID().slice(0, 10),
      authorId: 'system',
      authorName: 'System',
      text,
      createdAt: Date.now(),
      reactions: {},
      kind: 'system',
    };
    room.chat.push(sysMsg);
    room.totalChatCount += 1;
    if (room.chat.length > MAX_IN_MEMORY_CHAT) room.chat.shift();
    void this.mongo.appendChatMessage({ ...sysMsg, roomCode: room.code });
    this.emitRoomEvent(room, 'CHAT_MESSAGE', 'chat', { message: sysMsg });
  }

  private hasControlPermission(room: RoomRecord, member: MemberRecord): boolean {
    return (
      room.settings.controlMode === 'everyone' ||
      member.isHost ||
      member.role === 'moderator'
    );
  }

  private hasModerationPermission(member: MemberRecord): boolean {
    return member.isHost || member.role === 'moderator';
  }

  async handleMessage(
    transport: ClientTransport,
    msg: ValidatedClientMessage
  ): Promise<Record<string, unknown> | void> {
    const startMs = performance.now();
    const meta = this.connMeta.get(transport);
    if (!meta) return;

    this.metrics.recordMessageIn(1);

    try {
      if (msg.type === 'ping') {
        const t1 = Date.now();
        if (typeof msg.rtt === 'number' && meta.roomCode) {
          const room = this.rooms.get(meta.roomCode);
          const member = room?.members.get(meta.memberId);
          if (member) member.rttMs = msg.rtt;
        }
        const t2 = Date.now();
        this.sendTo(transport, 'PONG', 'pong', { t0: msg.t0, t1, t2 });
        return;
      }

      if (msg.type === 'sync_telemetry') {
        this.metrics.recordDriftMs(msg.driftMs);
        if (typeof msg.rttMs === 'number' && meta.roomCode) {
          const room = this.rooms.get(meta.roomCode);
          const member = room?.members.get(meta.memberId);
          if (member) member.rttMs = msg.rttMs;
        }
        return;
      }

      if (msg.type === 'join') {
        await this.handleJoin(transport, meta, msg);
        return;
      }

      if (msg.type === 'leave') {
        await this.handleDisconnect(transport);
        return;
      }

      if (!meta.roomCode) {
        this.sendTo(transport, 'ERROR', 'error', {
          code: 'NOT_IN_ROOM',
          message: 'Join a room first.',
        });
        return;
      }

      const room = this.rooms.get(meta.roomCode);
      if (!room) {
        this.sendTo(transport, 'ERROR', 'error', {
          code: 'ROOM_NOT_FOUND',
          message: 'Room no longer exists.',
        });
        return;
      }

      const member = room.members.get(meta.memberId);
      if (!member) return;

      return this.dispatchRoomMessage(transport, room, member, msg);
    } finally {
      this.metrics.recordLatencyMs(performance.now() - startMs);
    }
  }

  private dispatchRoomMessage(
    transport: ClientTransport,
    room: RoomRecord,
    member: MemberRecord,
    msg: ValidatedClientMessage
  ): Record<string, unknown> | void {
    const now = Date.now();

    switch (msg.type) {
      case 'play': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the room host or moderators can control playback.',
          });
          return;
        }
        // Deduplicate identical consecutive play commands
        const expected = this.computeExpectedPos(room.state, now);
        if (
          !room.state.paused &&
          now - room.lastPlaybackMutationAt < 150 &&
          Math.abs(expected - msg.position) < 0.08
        ) {
          return {
            version: room.state.version,
            position: room.state.anchorPosition,
            anchorServerTime: room.state.anchorServerTime,
            paused: room.state.paused,
          };
        }
        room.lastPlaybackMutationAt = now;
        const leadTime = this.computeLeadTimeMs(room);
        const executeAt = now + leadTime;
        room.pausedByBuffering = false;
        room.party.countdownEndAt = null;
        room.party.intermission = false;
        room.state.version += 1;
        room.state.paused = false;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = executeAt;

        this.emitRoomEvent(room, 'PLAY', 'play', {
          version: room.state.version,
          position: msg.position,
          executeAt,
          actionId: msg.actionId,
          actorId: member.id,
          actorName: member.name,
        });
        this.schedulePersistence(room);
        return {
          version: room.state.version,
          position: room.state.anchorPosition,
          anchorServerTime: room.state.anchorServerTime,
          paused: room.state.paused,
        };
      }

      case 'pause': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the room host or moderators can control playback.',
          });
          return;
        }
        if (
          room.state.paused &&
          now - room.lastPlaybackMutationAt < 150 &&
          Math.abs(room.state.anchorPosition - msg.position) < 0.08
        ) {
          return {
            version: room.state.version,
            position: room.state.anchorPosition,
            anchorServerTime: room.state.anchorServerTime,
            paused: room.state.paused,
          };
        }
        room.lastPlaybackMutationAt = now;
        room.pausedByBuffering = false;
        room.state.version += 1;
        room.state.paused = true;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = now;

        this.emitRoomEvent(room, 'PAUSE', 'pause', {
          version: room.state.version,
          position: msg.position,
          actionId: msg.actionId,
          actorId: member.id,
          actorName: member.name,
        });
        this.schedulePersistence(room);
        return {
          version: room.state.version,
          position: room.state.anchorPosition,
          anchorServerTime: room.state.anchorServerTime,
          paused: room.state.paused,
        };
      }

      case 'seek': {
        // Any authenticated connected participant in the room can seek for everyone.
        const maxDur = room.state.durationSec > 0 ? room.state.durationSec : 86400;
        const clampedPos = Math.max(
          0,
          Math.min(maxDur, Number.isFinite(msg.position) ? msg.position : 0)
        );
        if (
          now - room.lastPlaybackMutationAt < 30 &&
          Math.abs(room.state.anchorPosition - clampedPos) < 0.02
        ) {
          return {
            version: room.state.version,
            position: room.state.anchorPosition,
            anchorServerTime: room.state.anchorServerTime,
            paused: room.state.paused,
          };
        }
        room.lastPlaybackMutationAt = now;
        const executeAt = room.state.paused ? now : now + this.computeLeadTimeMs(room);
        room.state.version += 1;
        room.state.anchorPosition = clampedPos;
        room.state.anchorServerTime = executeAt;

        // Exclude originating member so originator never receives its own SEEK echo back.
        this.emitRoomEvent(
          room,
          'SEEK',
          'seek',
          {
            version: room.state.version,
            position: clampedPos,
            executeAt,
            actionId: msg.actionId,
            actorId: member.id,
            actorName: member.name,
          },
          member.id
        );
        this.schedulePersistence(room);
        return {
          version: room.state.version,
          position: clampedPos,
          anchorServerTime: executeAt,
          paused: room.state.paused,
        };
      }

      case 'rate': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the room host or moderators can change playback speed.',
          });
          return;
        }
        if (room.state.playbackRate === msg.rate && now - room.lastPlaybackMutationAt < 150) {
          return {
            version: room.state.version,
            position: room.state.anchorPosition,
            anchorServerTime: room.state.anchorServerTime,
            paused: room.state.paused,
          };
        }
        room.lastPlaybackMutationAt = now;
        room.state.version += 1;
        room.state.playbackRate = msg.rate;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = now;

        this.emitRoomEvent(room, 'SPEED_CHANGE', 'rate', {
          version: room.state.version,
          rate: msg.rate,
          position: msg.position,
          anchorTime: now,
          actionId: msg.actionId,
          actorId: member.id,
          actorName: member.name,
        });
        this.schedulePersistence(room);
        return {
          version: room.state.version,
          position: msg.position,
          anchorServerTime: now,
          paused: room.state.paused,
        };
      }

      case 'resync': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the room host or moderators can resync everyone.',
          });
          return;
        }
        const pos =
          typeof msg.position === 'number' ? msg.position : this.computeExpectedPos(room.state, now);
        room.state.version += 1;
        room.state.anchorPosition = pos;
        if (room.state.paused) {
          room.state.anchorServerTime = now;
          this.emitRoomEvent(room, 'PAUSE', 'pause', {
            version: room.state.version,
            position: pos,
            actionId: msg.actionId,
            actorId: member.id,
            actorName: member.name,
          });
        } else {
          const executeAt = now + this.computeLeadTimeMs(room);
          room.state.anchorServerTime = executeAt;
          this.emitRoomEvent(room, 'SEEK', 'seek', {
            version: room.state.version,
            position: pos,
            executeAt,
            actionId: msg.actionId,
            actorId: member.id,
            actorName: member.name,
          });
        }
        this.schedulePersistence(room);
        return {
          version: room.state.version,
          position: pos,
          anchorServerTime: room.state.anchorServerTime,
          paused: room.state.paused,
        };
      }

      case 'sync_request': {
        const expectedPosition = this.computeExpectedPos(room.state, now);
        this.sendTo(transport, 'SYNC_RESPONSE', 'sync_response', {
          state: room.state,
          expectedPosition,
          serverTime: now,
        });
        return {
          version: room.state.version,
          position: expectedPosition,
          anchorServerTime: room.state.anchorServerTime,
          paused: room.state.paused,
        };
      }

      case 'buffering': {
        if (member.buffering === msg.buffering) return;
        member.buffering = msg.buffering;

        // Compact delta presence update (O(N) bytes instead of O(N^2))
        this.emitRoomEvent(room, 'PRESENCE_UPDATE', 'presence_update', {
          patch: { id: member.id, buffering: member.buffering },
        });

        if (!room.settings.waitForEveryone) return;

        const anyBuffering = Array.from(room.members.values()).some((m) => m.buffering);
        if (msg.buffering && !room.state.paused) {
          const pos = this.computeExpectedPos(room.state, now);
          room.pausedByBuffering = true;
          room.state.version += 1;
          room.state.paused = true;
          room.state.anchorPosition = pos;
          room.state.anchorServerTime = now;

          this.emitRoomEvent(room, 'buffering', 'buffering', {
            version: room.state.version,
            buffering: true,
            memberId: member.id,
            pausedByBuffering: true,
            position: pos,
          });
        } else if (!anyBuffering && room.pausedByBuffering) {
          const executeAt = now + this.computeLeadTimeMs(room);
          room.pausedByBuffering = false;
          room.state.version += 1;
          room.state.paused = false;
          room.state.anchorServerTime = executeAt;

          this.emitRoomEvent(room, 'buffering', 'buffering', {
            version: room.state.version,
            buffering: false,
            memberId: member.id,
            pausedByBuffering: false,
            position: room.state.anchorPosition,
            executeAt,
          });
        }
        break;
      }

      case 'chat': {
        if (member.muted) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'MUTED',
            message: 'You are currently muted by the room host.',
          });
          return;
        }
        const text = sanitizeString(msg.text, 500);
        if (!text) return;
        if (member.isTyping) {
          member.isTyping = false;
          this.emitRoomEvent(
            room,
            'TYPING_STATUS',
            'typing_status',
            { memberId: member.id, name: member.name, isTyping: false },
            member.id
          );
        }
        const replyTo = msg.replyTo
          ? {
              id: sanitizeString(msg.replyTo.id, 64),
              authorName: sanitizeString(msg.replyTo.authorName, 32) || 'Guest',
              text: sanitizeString(msg.replyTo.text, 160),
            }
          : undefined;
        const sticker = msg.sticker ? sanitizeString(msg.sticker, 40) : undefined;
        const chatMsg: ChatRecord = {
          id: crypto.randomUUID().slice(0, 10),
          authorId: member.id,
          authorName: member.name,
          text,
          createdAt: now,
          reactions: {},
          kind: 'user',
          ...(msg.spoiler ? { spoiler: true } : {}),
          ...(sticker ? { sticker } : {}),
          ...(replyTo ? { replyTo } : {}),
        };
        room.chat.push(chatMsg);
        room.totalChatCount += 1;
        if (room.chat.length > MAX_IN_MEMORY_CHAT) room.chat.shift();
        room.summaryDirty = true;
        void this.mongo.appendChatMessage({ ...chatMsg, roomCode: room.code });
        this.emitRoomEvent(room, 'CHAT_MESSAGE', 'chat', { message: chatMsg });
        break;
      }

      case 'typing_status': {
        if (member.muted) return;
        if (member.isTyping === msg.isTyping && msg.isTyping === false) return;
        member.isTyping = msg.isTyping;
        this.emitRoomEvent(
          room,
          'TYPING_STATUS',
          'typing_status',
          { memberId: member.id, name: member.name, isTyping: msg.isTyping },
          member.id
        );
        break;
      }

      case 'voice_state': {
        member.voiceJoined = msg.voiceJoined;
        member.voiceMuted = member.muted ? true : msg.voiceMuted;
        member.isSpeaking = member.voiceJoined && !member.voiceMuted ? msg.isSpeaking : false;
        if (typeof msg.camEnabled === 'boolean') {
          member.camEnabled = msg.voiceJoined ? msg.camEnabled : false;
        } else if (!msg.voiceJoined) {
          member.camEnabled = false;
        }
        this.emitRoomEvent(room, 'PRESENCE_UPDATE', 'presence_update', {
          patch: {
            id: member.id,
            voiceJoined: member.voiceJoined,
            voiceMuted: member.voiceMuted,
            isSpeaking: member.isSpeaking,
            camEnabled: member.camEnabled,
          },
        });
        break;
      }

      case 'profile_update': {
        if (msg.name) {
          member.name = sanitizeString(msg.name, 32) || member.name;
        }
        if (msg.avatarAccent) {
          member.avatarAccent = sanitizeString(msg.avatarAccent, 24);
        }
        if (typeof msg.statusText === 'string') {
          member.statusText = sanitizeString(msg.statusText, 64);
        }
        this.emitRoomEvent(room, 'PRESENCE_UPDATE', 'presence_update', {
          patch: {
            id: member.id,
            name: member.name,
            avatarAccent: member.avatarAccent,
            statusText: member.statusText,
          },
        });
        break;
      }

      case 'rtc_signal': {
        const target = room.members.get(msg.targetMemberId);
        if (!target || target.id === member.id) return;
        this.sendTo(target.transport, 'RTC_SIGNAL', 'rtc_signal', {
          fromMemberId: member.id,
          signal: msg.signal,
        });
        break;
      }

      case 'party_mode_update': {
        if (!this.hasControlPermission(room, member) && msg.countdownSec !== undefined) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the host can start a synchronized countdown.',
          });
          return;
        }
        if (msg.category) {
          room.party.category = msg.category;
          room.settings.category = msg.category;
          this.emitRoomEvent(room, 'SETTINGS_UPDATE', 'settings_update', {
            settings: room.settings,
          });
        }
        if (typeof msg.intermission === 'boolean') {
          room.party.intermission = msg.intermission;
          if (msg.intermission && !room.state.paused && this.hasControlPermission(room, member)) {
            const pos = this.computeExpectedPos(room.state, now);
            room.state.version += 1;
            room.state.paused = true;
            room.state.anchorPosition = pos;
            room.state.anchorServerTime = now;
            this.emitRoomEvent(room, 'PAUSE', 'pause', {
              version: room.state.version,
              position: pos,
              actionId: crypto.randomUUID().slice(0, 8),
              actorId: member.id,
              actorName: `${member.name} (Intermission)`,
            });
          }
        }
        if (typeof msg.spoilerFree === 'boolean') room.party.spoilerFree = msg.spoilerFree;
        if (typeof msg.countdownSec === 'number') {
          room.party.countdownEndAt = msg.countdownSec > 0 ? now + msg.countdownSec * 1000 : null;
        }
        if (msg.sportType) room.party.sportType = msg.sportType;
        if (msg.teamA) room.party.teamA = sanitizeString(msg.teamA, 32) || room.party.teamA;
        if (msg.teamB) room.party.teamB = sanitizeString(msg.teamB, 32) || room.party.teamB;
        this.broadcastParty(room);
        break;
      }

      case 'movie_rate': {
        room.party.movieRatings[member.id] = msg.rating;
        this.broadcastParty(room);
        break;
      }

      case 'team_vote': {
        room.party.teamVotes[member.id] = msg.side;
        member.teamSide = msg.side;
        this.emitRoomEvent(room, 'PRESENCE_UPDATE', 'presence_update', {
          patch: { id: member.id, teamSide: member.teamSide },
        });
        this.broadcastParty(room);
        break;
      }

      case 'celebration_trigger': {
        const label = sanitizeString(msg.label, 32) || 'Goal!';
        this.emitRoomEvent(room, 'CELEBRATION', 'celebration', {
          id: crypto.randomUUID().slice(0, 10),
          label,
          emoji: msg.emoji,
          memberName: member.name,
        });
        break;
      }

      case 'poll_create': {
        const question = sanitizeString(msg.question, 140);
        const opts = msg.options.map((o) => sanitizeString(o, 50)).filter(Boolean);
        if (!question || opts.length < 2) return;
        room.party.activePoll = {
          id: crypto.randomUUID().slice(0, 10),
          question,
          options: opts.map((label, idx) => ({
            id: `opt-${idx}`,
            label,
            voterIds: [],
          })),
          createdBy: member.name,
          createdAt: now,
          closed: false,
        };
        this.broadcastParty(room);
        this.appendSystemMessage(room, `${member.name} started a poll: "${question}"`);
        break;
      }

      case 'poll_vote': {
        const poll = room.party.activePoll;
        if (!poll || poll.id !== msg.pollId || poll.closed) return;
        for (const opt of poll.options) {
          opt.voterIds = opt.voterIds.filter((id) => id !== member.id);
        }
        const chosen = poll.options.find((o) => o.id === msg.optionId);
        if (!chosen) return;
        chosen.voterIds.push(member.id);
        this.broadcastParty(room);
        break;
      }

      case 'poll_close': {
        if (!room.party.activePoll) return;
        room.party.activePoll.closed = true;
        this.broadcastParty(room);
        break;
      }

      case 'game_action': {
        const memberList = Array.from(room.members.values()).map((m) => ({
          id: m.id,
          name: m.name,
        }));
        if (msg.action === 'end') {
          room.party.activeGame = null;
          this.broadcastParty(room);
          break;
        }
        if (msg.action === 'start') {
          const kind = msg.kind ?? 'movie_trivia';
          const scores: Record<string, number> = {};
          for (const m of memberList.slice(0, 50)) scores[m.name] = 0;
          room.party.activeGame = buildGameRound(kind, 1, scores, memberList);
          this.broadcastParty(room);
          break;
        }
        const cur = room.party.activeGame;
        if (!cur) return;

        if (msg.action === 'next') {
          room.party.activeGame = buildGameRound(cur.kind, cur.round + 1, cur.scores, memberList);
          this.broadcastParty(room);
          break;
        }
        if (msg.action === 'reveal') {
          cur.revealed = true;
          this.broadcastParty(room);
          break;
        }
        if (msg.action === 'vote' && typeof msg.optionIndex === 'number' && cur.options) {
          const key = String(msg.optionIndex);
          if (!cur.optionVotes) cur.optionVotes = {};
          const alreadyVotedInRound = Object.values(cur.optionVotes).some((list) =>
            list.includes(member.id)
          );
          for (const k of Object.keys(cur.optionVotes)) {
            cur.optionVotes[k] = (cur.optionVotes[k] ?? []).filter((id) => id !== member.id);
          }
          cur.optionVotes[key] = [...(cur.optionVotes[key] ?? []), member.id];
          if (
            cur.kind === 'movie_trivia' &&
            typeof cur.correctIndex === 'number' &&
            msg.optionIndex === cur.correctIndex &&
            !alreadyVotedInRound
          ) {
            cur.scores[member.name] = (cur.scores[member.name] ?? 0) + 100;
            cur.winnerName = member.name;
          }
          this.broadcastParty(room);
          break;
        }
        if (msg.action === 'guess' && msg.guessText && cur.answerKey && !cur.revealed) {
          const guess = sanitizeString(msg.guessText, 100);
          if (!guess || cur.activeActorId === member.id) return;
          if (matchesGuess(guess, cur.answerKey)) {
            cur.revealed = true;
            cur.winnerName = member.name;
            cur.scores[member.name] = (cur.scores[member.name] ?? 0) + 100;
            this.broadcastParty(room);
            this.appendSystemMessage(
              room,
              `${member.name} guessed "${cur.answerKey}" (+100 pts)!`
            );
          } else {
            this.sendTo(transport, 'ERROR', 'error', {
              code: 'GAME_MISS',
              message: `"${guess}" isn't quite it — try again!`,
            });
          }
        }
        break;
      }

      case 'player_react': {
        this.emitRoomEvent(room, 'PLAYER_REACT', 'player_react', {
          id: crypto.randomUUID().slice(0, 10),
          emoji: msg.emoji,
          memberId: member.id,
          memberName: member.name,
        });
        break;
      }

      case 'chat_react': {
        const target = room.chat.find((c) => c.id === msg.messageId);
        if (!target) return;
        const list = target.reactions[msg.emoji] ?? [];
        const existingIdx = list.indexOf(member.id);
        if (existingIdx >= 0) {
          list.splice(existingIdx, 1);
          if (list.length === 0) delete target.reactions[msg.emoji];
        } else {
          target.reactions[msg.emoji] = [...list, member.id];
        }
        void this.mongo.updateChatReactions(room.code, target.id, target.reactions);
        this.emitRoomEvent(room, 'EMOJI_REACTION', 'chat_react', {
          messageId: target.id,
          reactions: target.reactions,
        });
        break;
      }

      case 'note': {
        const text = sanitizeString(msg.text, 800);
        if (!text) return;
        const note: NoteRecord = {
          id: crypto.randomUUID().slice(0, 10),
          authorId: member.id,
          authorName: member.name,
          timestampSec: Math.max(0, msg.timestampSec),
          text,
          ...(msg.thumbnailDataUrl ? { thumbnailDataUrl: msg.thumbnailDataUrl } : {}),
          createdAt: now,
        };
        room.notes.push(note);
        if (room.notes.length > 300) room.notes.shift();
        room.summaryDirty = true;
        this.emitRoomEvent(room, 'NOTE_ADDED', 'note', { note });
        break;
      }

      case 'flag': {
        const anonymous = Boolean(msg.anonymous);
        const flag: FlagRecord = {
          id: crypto.randomUUID().slice(0, 10),
          authorId: member.id,
          authorName: anonymous ? 'Anonymous' : member.name,
          timestampSec: Math.max(0, msg.timestampSec),
          topic: msg.topic ? sanitizeString(msg.topic, 120) : undefined,
          anonymous,
          upvoterIds: [member.id],
          createdAt: now,
        };
        room.flags.push(flag);
        if (room.flags.length > 500) room.flags.shift();
        room.summaryDirty = true;
        this.emitRoomEvent(room, 'FLAG_ADDED', 'flag', { flag });
        break;
      }

      case 'flag_upvote': {
        const target = room.flags.find((f) => f.id === msg.flagId);
        if (!target) return;
        const idx = target.upvoterIds.indexOf(member.id);
        if (idx >= 0) target.upvoterIds.splice(idx, 1);
        else target.upvoterIds.push(member.id);
        room.summaryDirty = true;
        this.emitRoomEvent(room, 'FLAG_UPVOTED', 'flag_upvote', {
          flagId: target.id,
          upvoterIds: target.upvoterIds,
        });
        break;
      }

      case 'host_transfer': {
        if (!member.isHost) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only the current host can transfer host privileges.',
          });
          return;
        }
        const target = room.members.get(msg.targetMemberId);
        if (!target) return;
        member.isHost = false;
        member.role = 'moderator';
        target.isHost = true;
        target.role = 'host';
        this.emitRoomEvent(room, 'HOST_CHANGED', 'host_transfer', {
          newHostId: target.id,
          previousHostId: member.id,
        });
        this.emitRoomEvent(room, 'ROLE_UPDATED', 'role_updated', {
          memberId: member.id,
          role: 'moderator',
          isHost: false,
        });
        this.emitRoomEvent(room, 'ROLE_UPDATED', 'role_updated', {
          memberId: target.id,
          role: 'host',
          isHost: true,
        });
        this.appendSystemMessage(room, `${target.name} is now the party host`);
        break;
      }

      case 'role_update': {
        if (!member.isHost) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only the host can assign moderators.',
          });
          return;
        }
        const target = room.members.get(msg.targetMemberId);
        if (!target || target.isHost) return;
        target.role = msg.role;
        this.emitRoomEvent(room, 'ROLE_UPDATED', 'role_updated', {
          memberId: target.id,
          role: target.role,
          isHost: target.isHost,
        });
        this.appendSystemMessage(
          room,
          msg.role === 'moderator'
            ? `${target.name} was promoted to Moderator`
            : `${target.name} is now a Participant`
        );
        break;
      }

      case 'waiting_admit': {
        if (!this.hasModerationPermission(member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only host or moderators can admit waiting guests.',
          });
          return;
        }
        void this.admitWaitingGuest(room, msg.targetWaitingId);
        break;
      }

      case 'waiting_reject': {
        if (!this.hasModerationPermission(member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only host or moderators can manage the waiting room.',
          });
          return;
        }
        void this.rejectWaitingGuest(room, msg.targetWaitingId);
        break;
      }

      case 'mute_member': {
        if (!this.hasModerationPermission(member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only host or moderators can mute participants.',
          });
          return;
        }
        const target = room.members.get(msg.targetMemberId);
        if (!target || target.id === member.id) return;
        if (target.isHost && !member.isHost) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Moderators cannot mute the room host.',
          });
          return;
        }
        if (target.isHost) return;
        target.muted = msg.muted;
        if (msg.muted) {
          target.voiceMuted = true;
          target.isSpeaking = false;
        }
        this.emitRoomEvent(room, 'PRESENCE_UPDATE', 'presence_update', {
          patch: {
            id: target.id,
            muted: target.muted,
            voiceMuted: target.voiceMuted,
            isSpeaking: target.isSpeaking,
          },
        });
        this.appendSystemMessage(
          room,
          msg.muted ? `${target.name} was muted` : `${target.name} was unmuted`
        );
        break;
      }

      case 'remove_member': {
        if (!this.hasModerationPermission(member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only host or moderators can remove participants.',
          });
          return;
        }
        const target = room.members.get(msg.targetMemberId);
        if (!target || target.id === member.id) return;
        if (target.isHost && !member.isHost) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Moderators cannot remove the room host.',
          });
          return;
        }
        if (target.isHost) return;
        const targetMeta = this.connMeta.get(target.transport);
        if (targetMeta) targetMeta.roomCode = null;
        target.transport.leaveChannel(room.code);
        room.members.delete(target.id);
        void this.redis.releaseMemberSlot(room.code, target.sessionKey);

        this.sendTo(target.transport, 'ERROR', 'error', {
          code: 'REMOVED',
          message: 'You were removed from the room.',
        });
        target.transport.close('Removed by moderator');
        this.emitRoomEvent(room, 'USER_LEFT', 'user_left', {
          memberId: target.id,
          memberCount: room.members.size,
        });
        this.appendSystemMessage(room, `${target.name} was removed from the room`);
        break;
      }

      case 'end_room': {
        if (!member.isHost) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only the host can end the room.',
          });
          return;
        }
        this.emitRoomEvent(room, 'ROOM_ENDED', 'room_ended', {
          message: `${member.name} ended the watch party.`,
        });
        for (const m of room.members.values()) {
          const mMeta = this.connMeta.get(m.transport);
          if (mMeta) mMeta.roomCode = null;
          m.transport.leaveChannel(room.code);
          m.transport.close('Room ended');
        }
        for (const w of room.waitingRoom.values()) {
          const wMeta = this.connMeta.get(w.transport);
          if (wMeta) wMeta.waitingRoomCode = null;
          this.sendTo(w.transport, 'WAITING_ROOM_REJECTED', 'waiting_room_rejected', {
            roomCode: room.code,
            message: 'Watch party ended by host.',
          });
          w.transport.close('Room ended');
        }
        room.members.clear();
        room.waitingRoom.clear();
        this.rooms.delete(room.code);
        void this.redis.deleteRoom(room.code);
        void this.mongo.deleteRoom(room.code);
        logEvent('info', 'room_ended', { roomCode: room.code });
        break;
      }

      case 'update_settings': {
        if (!this.hasModerationPermission(member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'FORBIDDEN',
            message: 'Only the host or moderators can change room settings.',
          });
          return;
        }
        if (msg.controlMode) room.settings.controlMode = msg.controlMode;
        if (typeof msg.waitForEveryone === 'boolean') {
          room.settings.waitForEveryone = msg.waitForEveryone;
        }
        if (typeof msg.roomName === 'string') {
          room.settings.roomName = sanitizeString(msg.roomName, 80) || room.settings.roomName;
        }
        if (typeof msg.isPublic === 'boolean') room.settings.isPublic = msg.isPublic;
        if (typeof msg.maxCapacity === 'number' && member.isHost) {
          room.settings.maxCapacity = Math.max(
            room.members.size,
            Math.min(MAX_ROOM_CAPACITY, msg.maxCapacity)
          );
        }
        if (typeof msg.waitingRoomEnabled === 'boolean') {
          room.settings.waitingRoomEnabled = msg.waitingRoomEnabled;
        }
        if (msg.category) {
          room.settings.category = msg.category;
          room.party.category = msg.category;
          this.broadcastParty(room);
        }
        if (typeof msg.locked === 'boolean' && room.settings.locked !== msg.locked) {
          room.settings.locked = msg.locked;
          if (msg.locked) {
            this.emitRoomEvent(room, 'ROOM_LOCKED', 'settings_update', {
              locked: true,
              settings: room.settings,
            });
          }
          this.appendSystemMessage(
            room,
            msg.locked ? `${member.name} locked the room` : `${member.name} unlocked the room`
          );
        }
        void this.redis.syncRoomMeta(room.code, {
          maxCapacity: room.settings.maxCapacity,
          locked: room.settings.locked,
          waitingRoomEnabled: room.settings.waitingRoomEnabled,
        });
        this.emitRoomEvent(room, 'SETTINGS_UPDATE', 'settings_update', {
          settings: room.settings,
        });
        this.schedulePersistence(room, true);
        break;
      }

      case 'update_video': {
        if (!this.hasControlPermission(room, member)) return;
        room.state.version += 1;
        room.state.videoUrl = sanitizeString(msg.videoUrl, 2048);
        room.state.videoId = sanitizeString(msg.videoId, 256);
        room.state.videoTitle = sanitizeString(msg.videoTitle, 160) || 'Shared Entertainment Stream';
        room.state.durationSec = Math.max(0, msg.durationSec);
        room.state.anchorPosition = 0;
        room.state.anchorServerTime = now;
        room.state.paused = true;
        this.emitRoomEvent(room, 'VIDEO_UPDATE', 'video_update', { state: room.state });
        this.schedulePersistence(room, true);
        break;
      }

      case 'queue_add': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the host or moderators can modify the shared queue.',
          });
          return;
        }
        if (room.queue.length >= 40) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'QUEUE_FULL',
            message: 'Queue is limited to 40 videos.',
          });
          return;
        }
        const entry: QueueItemRecord = {
          id: crypto.randomUUID().slice(0, 10),
          title: sanitizeString(msg.item.title, 160) || 'Untitled Video',
          videoUrl: sanitizeString(msg.item.videoUrl, 2048),
          videoId: sanitizeString(msg.item.videoId, 256),
          durationSec: Math.max(0, msg.item.durationSec),
          ...(msg.item.thumbnailUrl
            ? { thumbnailUrl: sanitizeString(msg.item.thumbnailUrl, 2048) }
            : {}),
          sourceKind: msg.item.sourceKind,
          addedBy: member.name,
        };
        let insertIndex = room.queue.length;
        if (msg.playNext && room.activeQueueIndex >= 0 && room.activeQueueIndex < room.queue.length) {
          insertIndex = room.activeQueueIndex + 1;
          room.queue.splice(insertIndex, 0, entry);
        } else {
          room.queue.push(entry);
        }

        if (msg.playNow || room.queue.length === 1) {
          room.activeQueueIndex = insertIndex;
          room.state.version += 1;
          room.state.videoUrl = entry.videoUrl;
          room.state.videoId = entry.videoId;
          room.state.videoTitle = entry.title;
          room.state.durationSec = entry.durationSec;
          room.state.anchorPosition = 0;
          room.state.anchorServerTime = now + this.computeLeadTimeMs(room);
          room.state.paused = !msg.playNow;
          this.emitRoomEvent(room, 'VIDEO_UPDATE', 'video_update', { state: room.state });
        }
        this.emitRoomEvent(room, 'QUEUE_UPDATE', 'queue_update', {
          queue: room.queue,
          activeQueueIndex: room.activeQueueIndex,
          shuffle: room.settings.shuffle,
          repeatMode: room.settings.repeatMode,
        });
        this.schedulePersistence(room);
        break;
      }

      case 'queue_remove': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the host can remove queue items.',
          });
          return;
        }
        const idx = room.queue.findIndex((q) => q.id === msg.itemId);
        if (idx === -1) return;
        room.queue.splice(idx, 1);
        if (room.queue.length === 0) room.activeQueueIndex = -1;
        else if (idx < room.activeQueueIndex) room.activeQueueIndex -= 1;
        else if (idx === room.activeQueueIndex) {
          room.activeQueueIndex = Math.min(idx, room.queue.length - 1);
        }
        this.emitRoomEvent(room, 'QUEUE_UPDATE', 'queue_update', {
          queue: room.queue,
          activeQueueIndex: room.activeQueueIndex,
          shuffle: room.settings.shuffle,
          repeatMode: room.settings.repeatMode,
        });
        this.schedulePersistence(room);
        break;
      }

      case 'queue_reorder': {
        if (!this.hasControlPermission(room, member)) return;
        if (
          msg.fromIndex < 0 ||
          msg.toIndex < 0 ||
          msg.fromIndex >= room.queue.length ||
          msg.toIndex >= room.queue.length ||
          msg.fromIndex === msg.toIndex
        ) {
          return;
        }
        const activeId = room.queue[room.activeQueueIndex]?.id;
        const [moved] = room.queue.splice(msg.fromIndex, 1);
        room.queue.splice(msg.toIndex, 0, moved);
        if (activeId) {
          room.activeQueueIndex = room.queue.findIndex((q) => q.id === activeId);
        }
        this.emitRoomEvent(room, 'QUEUE_UPDATE', 'queue_update', {
          queue: room.queue,
          activeQueueIndex: room.activeQueueIndex,
          shuffle: room.settings.shuffle,
          repeatMode: room.settings.repeatMode,
        });
        this.schedulePersistence(room);
        break;
      }

      case 'queue_play_index': {
        if (!this.hasControlPermission(room, member)) {
          this.sendTo(transport, 'ERROR', 'error', {
            code: 'HOST_ONLY',
            message: 'Only the host can switch the active video.',
          });
          return;
        }
        const target = room.queue[msg.index];
        if (!target) return;
        room.activeQueueIndex = msg.index;
        room.state.version += 1;
        room.state.videoUrl = target.videoUrl;
        room.state.videoId = target.videoId;
        room.state.videoTitle = target.title;
        room.state.durationSec = target.durationSec;
        room.state.anchorPosition = 0;
        room.state.anchorServerTime = now + this.computeLeadTimeMs(room);
        room.state.paused = false;
        this.emitRoomEvent(room, 'VIDEO_UPDATE', 'video_update', { state: room.state });
        this.emitRoomEvent(room, 'QUEUE_UPDATE', 'queue_update', {
          queue: room.queue,
          activeQueueIndex: room.activeQueueIndex,
          shuffle: room.settings.shuffle,
          repeatMode: room.settings.repeatMode,
        });
        this.schedulePersistence(room);
        break;
      }

      case 'queue_settings': {
        if (!this.hasControlPermission(room, member)) return;
        if (typeof msg.shuffle === 'boolean') room.settings.shuffle = msg.shuffle;
        if (msg.repeatMode) room.settings.repeatMode = msg.repeatMode;
        this.emitRoomEvent(room, 'QUEUE_UPDATE', 'queue_update', {
          queue: room.queue,
          activeQueueIndex: room.activeQueueIndex,
          shuffle: room.settings.shuffle,
          repeatMode: room.settings.repeatMode,
        });
        this.schedulePersistence(room);
        break;
      }

      case 'request_summary': {
        void this.handleRequestSummary(transport, room, Boolean(msg.force));
        break;
      }
    }
  }

  private async admitWaitingGuest(room: RoomRecord, targetWaitingId: string): Promise<void> {
    const targets =
      targetWaitingId === 'all'
        ? Array.from(room.waitingRoom.values())
        : room.waitingRoom.has(targetWaitingId)
          ? [room.waitingRoom.get(targetWaitingId)!]
          : [];

    for (const guest of targets) {
      const promoted = await this.redis.promoteFromWaitlist(
        room.code,
        guest.sessionKey,
        guest.id,
        room.settings.maxCapacity
      );
      if (!promoted.ok) {
        this.emitToStaff(room, 'ERROR', 'error', {
          code: 'ROOM_FULL',
          message: `Room is full (${room.members.size}/${room.settings.maxCapacity}). Raise capacity before admitting more guests.`,
        });
        break;
      }
      room.waitingRoom.delete(guest.id);
      const guestMeta = this.connMeta.get(guest.transport);
      if (guestMeta) {
        guestMeta.waitingRoomCode = null;
        guestMeta.roomCode = room.code;
        guestMeta.memberId = guest.id;
      }
      await this.completeAdmittedMemberJoin(room, guest.transport, {
        id: guest.id,
        sessionKey: guest.sessionKey,
        name: guest.name,
        avatarAccent: guest.avatarAccent,
        statusText: guest.statusText,
        isHost: room.members.size === 0,
        role: room.members.size === 0 ? 'host' : 'participant',
        isReconnect: false,
      });
    }

    this.emitToStaff(room, 'WAITING_ROOM_UPDATE', 'waiting_room_update', {
      waitingMembers: this.serializeWaiting(room),
    });
  }

  private async rejectWaitingGuest(room: RoomRecord, targetWaitingId: string): Promise<void> {
    const guest = room.waitingRoom.get(targetWaitingId);
    if (!guest) return;
    room.waitingRoom.delete(targetWaitingId);
    await this.redis.removeWaiting(room.code, guest.sessionKey);
    const guestMeta = this.connMeta.get(guest.transport);
    if (guestMeta) guestMeta.waitingRoomCode = null;
    this.sendTo(guest.transport, 'WAITING_ROOM_REJECTED', 'waiting_room_rejected', {
      roomCode: room.code,
      message: 'Your request to join this watch party was declined.',
    });
    guest.transport.close('Rejected from waiting room');
    this.emitToStaff(room, 'WAITING_ROOM_UPDATE', 'waiting_room_update', {
      waitingMembers: this.serializeWaiting(room),
    });
  }

  private async handleRequestSummary(
    transport: ClientTransport,
    room: RoomRecord,
    force: boolean
  ): Promise<void> {
    if (room.summary && !room.summaryDirty && !force) {
      this.sendTo(transport, 'SUMMARY_READY', 'summary_ready', { summary: room.summary });
      return;
    }

    if (!isGeminiSummaryConfigured()) {
      logEvent('warn', 'ai_summary_unavailable', {
        roomCode: room.code,
        reason: 'GEMINI_API_KEY is not configured on the sync server.',
      });
      this.sendTo(transport, 'ERROR', 'error', {
        code: 'AI_ERROR',
        message: 'GEMINI_API_KEY is not configured on the sync server.',
      });
      return;
    }

    const now = Date.now();
    room.aiRequestTimestamps = room.aiRequestTimestamps.filter(
      (ts) => now - ts < AI_RATE_WINDOW_MS
    );
    if (room.aiRequestTimestamps.length >= MAX_AI_REQUESTS_PER_HOUR) {
      if (room.summary) {
        this.sendTo(transport, 'SUMMARY_READY', 'summary_ready', { summary: room.summary });
        return;
      }
      this.sendTo(transport, 'ERROR', 'error', {
        code: 'AI_RATE_LIMIT',
        message: 'Recap limit reached (5 requests/hour per room). Please try again later.',
      });
      return;
    }

    room.aiRequestTimestamps.push(now);
    this.emitRoomEvent(room, 'SUMMARY_LOADING', 'summary_loading', { loading: true });

    try {
      const summary = await generateStudySummary({
        videoTitle: room.state.videoTitle,
        videoUrl: room.state.videoUrl,
        notes: room.notes,
        flags: room.flags,
        chat: room.chat,
      });
      room.summary = summary;
      room.summaryDirty = false;
      this.emitRoomEvent(room, 'SUMMARY_READY', 'summary_ready', { summary });
      logEvent('info', 'ai_summary_generated', { roomCode: room.code });
    } catch (err) {
      room.aiRequestTimestamps.pop();
      const message = err instanceof Error ? err.message : 'Failed to generate party recap.';
      logEvent('warn', 'ai_summary_failed', { roomCode: room.code, error: message });
      this.emitRoomEvent(room, 'SUMMARY_LOADING', 'summary_loading', { loading: false });
      this.sendTo(transport, 'ERROR', 'error', { code: 'AI_ERROR', message });
    }
  }

  private async handleJoin(
    transport: ClientTransport,
    meta: ConnectionMeta,
    msg: Extract<ValidatedClientMessage, { type: 'join' }>
  ): Promise<void> {
    if (meta.roomCode || meta.waitingRoomCode) {
      await this.handleDisconnect(transport);
    }

    const cleanName = sanitizeString(msg.name, 32) || 'Guest';
    const cleanAccent = sanitizeString(msg.avatarAccent ?? '#3B82F6', 24) || '#3B82F6';
    const cleanStatus = sanitizeString(msg.statusText ?? 'Ready to watch 🍿', 64);

    let room: RoomRecord | undefined;
    let isNewRoom = false;

    if (msg.roomCode) {
      room = this.rooms.get(msg.roomCode);
      if (!room) {
        this.sendTo(transport, 'ERROR', 'error', {
          code: 'ROOM_NOT_FOUND',
          message: `Room "${msg.roomCode}" was not found or expired.`,
        });
        return;
      }
    } else {
      isNewRoom = true;
      const code = this.generateRoomCode();
      const now = Date.now();
      const category: PartyCategory = msg.category ?? 'movie';
      const initialUrl = sanitizeString(msg.videoUrl ?? '', 2048) || DEFAULT_VIDEO_URL;
      const initialId = sanitizeString(msg.videoId ?? '', 256) || 'big-buck-bunny';
      const initialTitle =
        sanitizeString(msg.videoTitle ?? 'Movie Night · Big Buck Bunny', 160) ||
        'Movie Night · Big Buck Bunny';
      const initialDuration = Math.max(0, msg.durationSec ?? 596);
      const isYoutubeInitial =
        initialUrl.includes('youtube.com') || initialUrl.includes('youtu.be');
      const maxCapacity = Math.max(
        2,
        Math.min(MAX_ROOM_CAPACITY, msg.maxCapacity ?? DEFAULT_ROOM_CAPACITY)
      );

      room = {
        code,
        createdAt: now,
        lastEmptyAt: null,
        lastPlaybackMutationAt: 0,
        state: {
          videoUrl: initialUrl,
          videoId: initialId,
          videoTitle: initialTitle,
          durationSec: initialDuration,
          anchorPosition: 0,
          anchorServerTime: now,
          paused: true,
          playbackRate: 1,
          version: 1,
        },
        settings: {
          controlMode: msg.controlMode ?? 'everyone',
          waitForEveryone: true,
          roomName:
            sanitizeString(msg.roomName ?? 'Midnight Watch Lounge', 80) ||
            'Midnight Watch Lounge',
          isPublic: msg.isPublic ?? false,
          locked: false,
          maxCapacity,
          waitingRoomEnabled: Boolean(msg.waitingRoomEnabled),
          shuffle: false,
          repeatMode: 'off',
          category,
        },
        party: {
          category,
          countdownEndAt: null,
          intermission: false,
          spoilerFree: false,
          movieRatings: {},
          sportType: 'football',
          teamA: 'Home Strikers',
          teamB: 'Away United',
          teamVotes: {},
          activePoll: null,
          activeGame: null,
        },
        queue: [
          {
            id: crypto.randomUUID().slice(0, 10),
            title: initialTitle,
            videoUrl: initialUrl,
            videoId: initialId,
            durationSec: initialDuration,
            sourceKind: isYoutubeInitial ? 'youtube' : 'mp4',
            addedBy: cleanName,
          },
        ],
        activeQueueIndex: 0,
        members: new Map(),
        waitingRoom: new Map(),
        pausedByBuffering: false,
        chat: [],
        totalChatCount: 0,
        notes: [],
        flags: [],
        summary: null,
        summaryDirty: false,
        aiRequestTimestamps: [],
      };
      this.rooms.set(code, room);
      await this.redis.syncRoomMeta(code, {
        maxCapacity: room.settings.maxCapacity,
        locked: room.settings.locked,
        waitingRoomEnabled: room.settings.waitingRoomEnabled,
      });
      this.schedulePersistence(room, true);
      logEvent('info', 'room_created', { roomCode: code, maxCapacity });
    }

    // Verify signed session token or invite token
    const verifiedSession = verifySessionToken(msg.sessionToken);
    const verifiedInvite = msg.inviteToken
      ? verifyInviteToken(msg.inviteToken, room.code)
      : null;

    let sessionKey = crypto.randomUUID().slice(0, 16);
    let existingMember: MemberRecord | undefined;

    if (verifiedSession && verifiedSession.roomCode === room.code) {
      sessionKey = verifiedSession.sub;
      for (const m of room.members.values()) {
        if (m.sessionKey === sessionKey) {
          existingMember = m;
          break;
        }
      }
    } else if (msg.sessionToken) {
      for (const m of room.members.values()) {
        if (m.sessionToken === msg.sessionToken) {
          existingMember = m;
          sessionKey = m.sessionKey;
          break;
        }
      }
    }

    const bypassWaitlist =
      isNewRoom || room.members.size === 0 || Boolean(existingMember) || Boolean(verifiedInvite);

    const admission = await this.redis.tryAdmitOrWaitlist(
      room.code,
      sessionKey,
      meta.memberId,
      {
        maxCapacity: room.settings.maxCapacity,
        locked: room.settings.locked,
        waitingRoomEnabled: room.settings.waitingRoomEnabled,
      },
      { bypassWaitlist }
    );

    if (admission.outcome === 'ROOM_LOCKED' && !existingMember) {
      this.sendTo(transport, 'ROOM_LOCKED', 'error', {
        code: 'ROOM_LOCKED',
        message: `Room "${room.code}" is locked by the host.`,
      });
      return;
    }

    if (admission.outcome === 'ROOM_FULL') {
      this.sendTo(transport, 'ROOM_FULL', 'error', {
        code: 'ROOM_FULL',
        message: `Room "${room.code}" is at capacity (${room.settings.maxCapacity}/${room.settings.maxCapacity}).`,
      });
      return;
    }

    if (admission.outcome === 'WAITLISTED') {
      const waitEntry: WaitingRecord = {
        id: meta.memberId,
        sessionKey,
        name: cleanName,
        avatarAccent: cleanAccent,
        statusText: cleanStatus,
        requestedAt: Date.now(),
        reason:
          room.members.size >= room.settings.maxCapacity ? 'room_full' : 'waiting_room',
        transport,
      };
      room.waitingRoom.set(waitEntry.id, waitEntry);
      meta.waitingRoomCode = room.code;
      this.sendTo(transport, 'WAITING_ROOM_ENTER', 'waiting_room_enter', {
        roomCode: room.code,
        roomName: room.settings.roomName,
        waitingId: waitEntry.id,
        position: room.waitingRoom.size,
        reason: waitEntry.reason,
      });
      this.emitToStaff(room, 'WAITING_ROOM_UPDATE', 'waiting_room_update', {
        waitingMembers: this.serializeWaiting(room),
      });
      return;
    }

    // Handle duplicate / reconnected session cleanly without leaking slot
    let resumedHost = false;
    let resumedRole: RoomRole = 'participant';
    let isReconnect = false;

    if (existingMember && existingMember.transport !== transport) {
      resumedHost = existingMember.isHost;
      resumedRole = existingMember.role;
      isReconnect = true;
      this.metrics.recordReconnect();

      const staleMeta = this.connMeta.get(existingMember.transport);
      if (staleMeta) staleMeta.roomCode = null;
      existingMember.transport.leaveChannel(room.code);
      room.members.delete(existingMember.id);
      existingMember.transport.close('Replaced by newer session');
    }

    const isHost = resumedHost || room.members.size === 0;
    const role: RoomRole = isHost ? 'host' : resumedRole;

    await this.completeAdmittedMemberJoin(room, transport, {
      id: meta.memberId,
      sessionKey,
      name: cleanName,
      avatarAccent: cleanAccent,
      statusText: cleanStatus,
      isHost,
      role,
      isReconnect,
      isNewRoom,
    });
  }

  private async completeAdmittedMemberJoin(
    room: RoomRecord,
    transport: ClientTransport,
    opts: {
      id: string;
      sessionKey: string;
      name: string;
      avatarAccent: string;
      statusText: string;
      isHost: boolean;
      role: RoomRole;
      isReconnect: boolean;
      isNewRoom?: boolean;
    }
  ): Promise<void> {
    room.lastEmptyAt = null;
    const meta = this.connMeta.get(transport);
    if (meta) {
      meta.roomCode = room.code;
      meta.waitingRoomCode = null;
    }
    transport.joinChannel(room.code);

    const sessionToken = issueSessionToken({
      sub: opts.sessionKey,
      roomCode: room.code,
      role: opts.role,
    });

    const member: MemberRecord = {
      id: opts.id,
      sessionKey: opts.sessionKey,
      sessionToken,
      name: opts.name,
      isHost: opts.isHost,
      role: opts.role,
      buffering: false,
      isTyping: false,
      muted: false,
      voiceJoined: false,
      voiceMuted: true,
      isSpeaking: false,
      camEnabled: false,
      avatarAccent: opts.avatarAccent,
      statusText: opts.statusText,
      rttMs: 0,
      joinedAt: Date.now(),
      transport,
    };

    room.members.set(member.id, member);
    void this.mongo.recordSession(sessionToken, {
      roomCode: room.code,
      memberId: member.id,
      sessionKey: opts.sessionKey,
      role: opts.role,
    });

    const initialChat = room.chat.slice(-INITIAL_CHAT_WINDOW);
    const hasMoreChat = room.totalChatCount > initialChat.length;

    const snapshotPayload = {
      roomCode: room.code,
      selfId: member.id,
      sessionToken,
      state: room.state,
      settings: room.settings,
      members: this.serializeMembers(room),
      ...(opts.isHost || opts.role === 'moderator'
        ? { waitingMembers: this.serializeWaiting(room) }
        : {}),
      hasMoreChat,
      voicePolicy: getVoiceRoutingPolicy(),
      notes: room.notes,
      flags: room.flags,
      chat: initialChat,
      summary: room.summary,
      queue: room.queue,
      activeQueueIndex: room.activeQueueIndex,
      party: this.serializePartyForMember(room, member.id),
    };

    if (opts.isNewRoom) {
      this.sendTo(transport, 'ROOM_CREATED', 'room_created', {
        roomCode: room.code,
        maxCapacity: room.settings.maxCapacity,
      });
    }

    this.sendTo(transport, 'SYNC_STATE', 'state_snapshot', { snapshot: snapshotPayload });

    const serializedMember = this.serializeMember(member);
    if (opts.isReconnect) {
      this.emitRoomEvent(
        room,
        'USER_RECONNECTED',
        'user_reconnected',
        { member: serializedMember, memberCount: room.members.size },
        member.id
      );
    } else {
      this.emitRoomEvent(
        room,
        'USER_JOINED',
        'user_joined',
        { member: serializedMember, memberCount: room.members.size },
        member.id
      );
      if (room.members.size > 1 && room.members.size <= 40) {
        this.appendSystemMessage(room, `${member.name} joined the watch party`);
      }
    }

    logEvent('info', 'member_joined', {
      roomCode: room.code,
      memberId: member.id,
      memberCount: room.members.size,
      maxCapacity: room.settings.maxCapacity,
    });
  }

  async handleDisconnect(transport: ClientTransport): Promise<void> {
    const meta = this.connMeta.get(transport);
    if (!meta) return;

    if (meta.waitingRoomCode) {
      const wRoom = this.rooms.get(meta.waitingRoomCode);
      meta.waitingRoomCode = null;
      if (wRoom && wRoom.waitingRoom.has(meta.memberId)) {
        const guest = wRoom.waitingRoom.get(meta.memberId)!;
        wRoom.waitingRoom.delete(meta.memberId);
        await this.redis.removeWaiting(wRoom.code, guest.sessionKey);
        this.emitToStaff(wRoom, 'WAITING_ROOM_UPDATE', 'waiting_room_update', {
          waitingMembers: this.serializeWaiting(wRoom),
        });
      }
    }

    if (!meta.roomCode) return;

    const room = this.rooms.get(meta.roomCode);
    meta.roomCode = null;
    if (!room) return;

    transport.leaveChannel(room.code);
    const departing = room.members.get(meta.memberId);
    if (!departing) return;

    room.members.delete(meta.memberId);
    await this.redis.releaseMemberSlot(room.code, departing.sessionKey);

    logEvent('info', 'member_left', {
      roomCode: room.code,
      memberId: meta.memberId,
      remaining: room.members.size,
    });

    if (room.members.size === 0) {
      room.lastEmptyAt = Date.now();
      this.schedulePersistence(room);
      return;
    }

    if (departing.isTyping) {
      this.emitRoomEvent(room, 'TYPING_STATUS', 'typing_status', {
        memberId: departing.id,
        name: departing.name,
        isTyping: false,
      });
    }

    let newHostId: string | undefined;
    if (departing.isHost) {
      // Prefer existing moderator, otherwise oldest participant
      const sorted = Array.from(room.members.values()).sort((a, b) => {
        if (a.role === 'moderator' && b.role !== 'moderator') return -1;
        if (b.role === 'moderator' && a.role !== 'moderator') return 1;
        return a.joinedAt - b.joinedAt;
      });
      const nextHost = sorted[0];
      if (nextHost) {
        nextHost.isHost = true;
        nextHost.role = 'host';
        newHostId = nextHost.id;
        this.emitRoomEvent(room, 'HOST_CHANGED', 'host_transfer', {
          newHostId: nextHost.id,
        });
        this.emitRoomEvent(room, 'ROLE_UPDATED', 'role_updated', {
          memberId: nextHost.id,
          role: 'host',
          isHost: true,
        });
      }
    }

    const anyBuffering = Array.from(room.members.values()).some((m) => m.buffering);
    if (!anyBuffering && room.pausedByBuffering) {
      const executeAt = Date.now() + this.computeLeadTimeMs(room);
      room.pausedByBuffering = false;
      room.state.version += 1;
      room.state.paused = false;
      room.state.anchorServerTime = executeAt;

      this.emitRoomEvent(room, 'buffering', 'buffering', {
        version: room.state.version,
        buffering: false,
        memberId: departing.id,
        pausedByBuffering: false,
        position: room.state.anchorPosition,
        executeAt,
      });
    }

    this.emitRoomEvent(room, 'USER_LEFT', 'user_left', {
      memberId: departing.id,
      memberCount: room.members.size,
      ...(newHostId ? { newHostId } : {}),
    });

    if (room.members.size <= 40) {
      this.appendSystemMessage(room, `${departing.name} left`);
    }
  }
}
