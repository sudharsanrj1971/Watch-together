import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { generateStudySummary, type GeneratedStudySummary } from './ai.js';
import { logEvent } from './logger.js';
import { sanitizeString, type ValidatedClientMessage } from './protocol.js';

const MAX_MEMBERS_PER_ROOM = 20;
const ROOM_TTL_AFTER_EMPTY_MS = 30 * 60 * 1000; // 30 minutes
const MAX_MESSAGES_PER_SECOND = 20;
const MAX_AI_REQUESTS_PER_HOUR = 5;
const AI_RATE_WINDOW_MS = 60 * 60 * 1000;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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

export interface MemberRecord {
  id: string;
  sessionToken: string;
  name: string;
  isHost: boolean;
  buffering: boolean;
  isTyping: boolean;
  rttMs: number;
  joinedAt: number;
  ws: WebSocket;
}

export interface ChatRecord {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
  reactions: Record<string, string[]>;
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

export interface RoomRecord {
  code: string;
  createdAt: number;
  lastEmptyAt: number | null;
  state: PlaybackState;
  settings: {
    controlMode: 'host-only' | 'everyone';
    waitForEveryone: boolean;
  };
  members: Map<string, MemberRecord>;
  pausedByBuffering: boolean;
  chat: ChatRecord[];
  notes: NoteRecord[];
  flags: FlagRecord[];
  summary: GeneratedStudySummary | null;
  summaryDirty: boolean;
  aiRequestTimestamps: number[];
}

export interface ConnectionMeta {
  memberId: string;
  roomCode: string | null;
  msgTimestamps: number[];
  isAlive: boolean;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly connMeta = new WeakMap<WebSocket, ConnectionMeta>();

  initConnection(ws: WebSocket): ConnectionMeta {
    const meta: ConnectionMeta = {
      memberId: crypto.randomUUID().slice(0, 12),
      roomCode: null,
      msgTimestamps: [],
      isAlive: true,
    };
    this.connMeta.set(ws, meta);
    return meta;
  }

  getMeta(ws: WebSocket): ConnectionMeta | undefined {
    return this.connMeta.get(ws);
  }

  checkRateLimit(ws: WebSocket): boolean {
    const meta = this.connMeta.get(ws);
    if (!meta) return false;
    const now = Date.now();
    meta.msgTimestamps = meta.msgTimestamps.filter((ts) => now - ts < 1000);
    if (meta.msgTimestamps.length >= MAX_MESSAGES_PER_SECOND) {
      return false;
    }
    meta.msgTimestamps.push(now);
    return true;
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  getRoomSummaryData(roomCode: string): GeneratedStudySummary | null {
    return this.rooms.get(roomCode.toUpperCase())?.summary ?? null;
  }

  sweepExpiredRooms(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (
        room.members.size === 0 &&
        room.lastEmptyAt !== null &&
        now - room.lastEmptyAt >= ROOM_TTL_AFTER_EMPTY_MS
      ) {
        this.rooms.delete(code);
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

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  }

  private broadcast(room: RoomRecord, payload: unknown, excludeMemberId?: string): void {
    const raw = JSON.stringify(payload);
    for (const member of room.members.values()) {
      if (excludeMemberId && member.id === excludeMemberId) continue;
      if (member.ws.readyState === 1) {
        member.ws.send(raw);
      }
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

  private serializeMembers(room: RoomRecord) {
    return Array.from(room.members.values()).map((m) => ({
      id: m.id,
      name: m.name,
      isHost: m.isHost,
      buffering: m.buffering,
      rttMs: Math.round(m.rttMs),
      joinedAt: m.joinedAt,
    }));
  }

  private hasControlPermission(room: RoomRecord, member: MemberRecord): boolean {
    return room.settings.controlMode === 'everyone' || member.isHost;
  }

  handleMessage(ws: WebSocket, msg: ValidatedClientMessage): void {
    const meta = this.connMeta.get(ws);
    if (!meta) return;

    if (msg.type === 'ping') {
      const t1 = Date.now();
      if (typeof msg.rtt === 'number' && meta.roomCode) {
        const room = this.rooms.get(meta.roomCode);
        const member = room?.members.get(meta.memberId);
        if (member) member.rttMs = msg.rtt;
      }
      const t2 = Date.now();
      this.sendJson(ws, { type: 'pong', t0: msg.t0, t1, t2 });
      return;
    }

    if (msg.type === 'join') {
      this.handleJoin(ws, meta, msg);
      return;
    }

    if (msg.type === 'leave') {
      this.handleDisconnect(ws);
      return;
    }

    if (!meta.roomCode) {
      this.sendJson(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join a room first.' });
      return;
    }

    const room = this.rooms.get(meta.roomCode);
    if (!room) {
      this.sendJson(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room no longer exists.' });
      return;
    }

    const member = room.members.get(meta.memberId);
    if (!member) return;

    switch (msg.type) {
      case 'play': {
        if (!this.hasControlPermission(room, member)) {
          this.sendJson(ws, {
            type: 'error',
            code: 'HOST_ONLY',
            message: 'Only the room host can control playback.',
          });
          return;
        }
        const leadTime = this.computeLeadTimeMs(room);
        const executeAt = Date.now() + leadTime;
        room.pausedByBuffering = false;
        room.state.version += 1;
        room.state.paused = false;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = executeAt;

        this.broadcast(room, {
          type: 'play',
          version: room.state.version,
          position: msg.position,
          executeAt,
          actionId: msg.actionId,
          actorId: member.id,
        });
        break;
      }

      case 'pause': {
        if (!this.hasControlPermission(room, member)) {
          this.sendJson(ws, {
            type: 'error',
            code: 'HOST_ONLY',
            message: 'Only the room host can control playback.',
          });
          return;
        }
        room.pausedByBuffering = false;
        room.state.version += 1;
        room.state.paused = true;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = Date.now();

        this.broadcast(room, {
          type: 'pause',
          version: room.state.version,
          position: msg.position,
          actionId: msg.actionId,
          actorId: member.id,
        });
        break;
      }

      case 'seek': {
        if (!this.hasControlPermission(room, member)) {
          this.sendJson(ws, {
            type: 'error',
            code: 'HOST_ONLY',
            message: 'Only the room host can seek for the room.',
          });
          return;
        }
        const leadTime = this.computeLeadTimeMs(room);
        const executeAt = Date.now() + leadTime;
        room.state.version += 1;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = executeAt;

        this.broadcast(room, {
          type: 'seek',
          version: room.state.version,
          position: msg.position,
          executeAt,
          actionId: msg.actionId,
          actorId: member.id,
        });
        break;
      }

      case 'rate': {
        if (!this.hasControlPermission(room, member)) return;
        const now = Date.now();
        room.state.version += 1;
        room.state.playbackRate = msg.rate;
        room.state.anchorPosition = msg.position;
        room.state.anchorServerTime = now;

        this.broadcast(room, {
          type: 'rate',
          version: room.state.version,
          rate: msg.rate,
          position: msg.position,
          anchorTime: now,
          actionId: msg.actionId,
        });
        break;
      }

      case 'resync': {
        if (!this.hasControlPermission(room, member)) {
          this.sendJson(ws, {
            type: 'error',
            code: 'HOST_ONLY',
            message: 'Only the room host can resync everyone.',
          });
          return;
        }
        const now = Date.now();
        const pos =
          typeof msg.position === 'number' ? msg.position : this.computeExpectedPos(room.state, now);
        room.state.version += 1;
        room.state.anchorPosition = pos;
        if (room.state.paused) {
          room.state.anchorServerTime = now;
          this.broadcast(room, {
            type: 'pause',
            version: room.state.version,
            position: pos,
            actionId: msg.actionId,
            actorId: member.id,
          });
        } else {
          const executeAt = now + this.computeLeadTimeMs(room);
          room.state.anchorServerTime = executeAt;
          this.broadcast(room, {
            type: 'seek',
            version: room.state.version,
            position: pos,
            executeAt,
            actionId: msg.actionId,
            actorId: member.id,
          });
        }
        break;
      }

      case 'buffering': {
        member.buffering = msg.buffering;
        if (!room.settings.waitForEveryone) {
          this.broadcast(room, { type: 'members_update', members: this.serializeMembers(room) });
          return;
        }

        const anyBuffering = Array.from(room.members.values()).some((m) => m.buffering);
        if (msg.buffering && !room.state.paused) {
          const pos = this.computeExpectedPos(room.state);
          room.pausedByBuffering = true;
          room.state.version += 1;
          room.state.paused = true;
          room.state.anchorPosition = pos;
          room.state.anchorServerTime = Date.now();

          this.broadcast(room, {
            type: 'buffering',
            version: room.state.version,
            buffering: true,
            memberId: member.id,
            pausedByBuffering: true,
            position: pos,
          });
        } else if (!anyBuffering && room.pausedByBuffering) {
          const executeAt = Date.now() + this.computeLeadTimeMs(room);
          room.pausedByBuffering = false;
          room.state.version += 1;
          room.state.paused = false;
          room.state.anchorServerTime = executeAt;

          this.broadcast(room, {
            type: 'buffering',
            version: room.state.version,
            buffering: false,
            memberId: member.id,
            pausedByBuffering: false,
            position: room.state.anchorPosition,
            executeAt,
          });
        }

        this.broadcast(room, { type: 'members_update', members: this.serializeMembers(room) });
        break;
      }

      case 'chat': {
        const text = sanitizeString(msg.text, 500);
        if (!text) return;
        if (member.isTyping) {
          member.isTyping = false;
          this.broadcast(
            room,
            { type: 'typing_status', memberId: member.id, name: member.name, isTyping: false },
            member.id
          );
        }
        const chatMsg: ChatRecord = {
          id: crypto.randomUUID().slice(0, 10),
          authorId: member.id,
          authorName: member.name,
          text,
          createdAt: Date.now(),
          reactions: {},
        };
        room.chat.push(chatMsg);
        if (room.chat.length > 200) room.chat.shift();
        room.summaryDirty = true;
        this.broadcast(room, { type: 'chat', message: chatMsg });
        break;
      }

      case 'typing_status': {
        member.isTyping = msg.isTyping;
        this.broadcast(
          room,
          { type: 'typing_status', memberId: member.id, name: member.name, isTyping: msg.isTyping },
          member.id
        );
        break;
      }

      case 'chat_react': {
        const target = room.chat.find((c) => c.id === msg.messageId);
        if (!target) return;
        const list = target.reactions[msg.emoji] ?? [];
        const existingIdx = list.indexOf(member.id);
        if (existingIdx >= 0) {
          list.splice(existingIdx, 1);
          if (list.length === 0) {
            delete target.reactions[msg.emoji];
          }
        } else {
          target.reactions[msg.emoji] = [...list, member.id];
        }
        this.broadcast(room, {
          type: 'chat_react',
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
          createdAt: Date.now(),
        };
        room.notes.push(note);
        if (room.notes.length > 300) room.notes.shift();
        room.summaryDirty = true;
        this.broadcast(room, { type: 'note', note });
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
          createdAt: Date.now(),
        };
        room.flags.push(flag);
        if (room.flags.length > 500) room.flags.shift();
        room.summaryDirty = true;
        this.broadcast(room, { type: 'flag', flag });
        break;
      }

      case 'flag_upvote': {
        const target = room.flags.find((f) => f.id === msg.flagId);
        if (!target) return;
        const idx = target.upvoterIds.indexOf(member.id);
        if (idx >= 0) {
          target.upvoterIds.splice(idx, 1);
        } else {
          target.upvoterIds.push(member.id);
        }
        room.summaryDirty = true;
        this.broadcast(room, {
          type: 'flag_upvote',
          flagId: target.id,
          upvoterIds: target.upvoterIds,
        });
        break;
      }

      case 'host_transfer': {
        if (!member.isHost) {
          this.sendJson(ws, {
            type: 'error',
            code: 'FORBIDDEN',
            message: 'Only the current host can transfer host privileges.',
          });
          return;
        }
        const target = room.members.get(msg.targetMemberId);
        if (!target) return;
        member.isHost = false;
        target.isHost = true;
        this.broadcast(room, {
          type: 'host_transfer',
          newHostId: target.id,
          members: this.serializeMembers(room),
        });
        break;
      }

      case 'update_settings': {
        if (!member.isHost) {
          this.sendJson(ws, {
            type: 'error',
            code: 'FORBIDDEN',
            message: 'Only the host can change room settings.',
          });
          return;
        }
        if (msg.controlMode) room.settings.controlMode = msg.controlMode;
        if (typeof msg.waitForEveryone === 'boolean') {
          room.settings.waitForEveryone = msg.waitForEveryone;
        }
        this.broadcast(room, { type: 'settings_update', settings: room.settings });
        break;
      }

      case 'update_video': {
        if (!this.hasControlPermission(room, member)) return;
        room.state.version += 1;
        room.state.videoUrl = sanitizeString(msg.videoUrl, 2048);
        room.state.videoId = sanitizeString(msg.videoId, 256);
        room.state.videoTitle = sanitizeString(msg.videoTitle, 160) || 'Shared Video';
        room.state.durationSec = Math.max(0, msg.durationSec);
        room.state.anchorPosition = 0;
        room.state.anchorServerTime = Date.now();
        room.state.paused = true;
        this.broadcast(room, { type: 'video_update', state: room.state });
        break;
      }

      case 'request_summary': {
        void this.handleRequestSummary(ws, room, Boolean(msg.force));
        break;
      }
    }
  }

  private async handleRequestSummary(ws: WebSocket, room: RoomRecord, force: boolean): Promise<void> {
    if (room.summary && !room.summaryDirty && !force) {
      this.sendJson(ws, { type: 'summary_ready', summary: room.summary });
      return;
    }

    const now = Date.now();
    room.aiRequestTimestamps = room.aiRequestTimestamps.filter((ts) => now - ts < AI_RATE_WINDOW_MS);
    if (room.aiRequestTimestamps.length >= MAX_AI_REQUESTS_PER_HOUR) {
      if (room.summary) {
        this.sendJson(ws, { type: 'summary_ready', summary: room.summary });
        return;
      }
      this.sendJson(ws, {
        type: 'error',
        code: 'AI_RATE_LIMIT',
        message: 'AI summary limit reached (5 requests/hour per room). Please try again later.',
      });
      return;
    }

    room.aiRequestTimestamps.push(now);
    this.broadcast(room, { type: 'summary_loading', loading: true });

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
      this.broadcast(room, { type: 'summary_ready', summary });
      logEvent('info', 'ai_summary_generated', { roomCode: room.code });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI summary.';
      logEvent('error', 'ai_summary_failed', { roomCode: room.code, error: message });
      this.broadcast(room, { type: 'summary_loading', loading: false });
      this.sendJson(ws, { type: 'error', code: 'AI_ERROR', message });
    }
  }

  private handleJoin(
    ws: WebSocket,
    meta: ConnectionMeta,
    msg: Extract<ValidatedClientMessage, { type: 'join' }>
  ): void {
    // Clean up any previous room membership for this socket
    if (meta.roomCode) {
      this.handleDisconnect(ws);
    }

    const cleanName = sanitizeString(msg.name, 32) || 'Student';
    let room: RoomRecord | undefined;

    if (msg.roomCode) {
      room = this.rooms.get(msg.roomCode);
      if (!room) {
        this.sendJson(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: `Room "${msg.roomCode}" was not found or expired.`,
        });
        return;
      }
      if (room.members.size >= MAX_MEMBERS_PER_ROOM) {
        this.sendJson(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `Room "${msg.roomCode}" is at the 20-member limit.`,
        });
        return;
      }
    } else {
      const code = this.generateRoomCode();
      const now = Date.now();
      room = {
        code,
        createdAt: now,
        lastEmptyAt: null,
        state: {
          videoUrl: sanitizeString(msg.videoUrl ?? '', 2048),
          videoId: sanitizeString(msg.videoId ?? '', 256),
          videoTitle: sanitizeString(msg.videoTitle ?? 'Study Session', 160) || 'Study Session',
          durationSec: Math.max(0, msg.durationSec ?? 0),
          anchorPosition: 0,
          anchorServerTime: now,
          paused: true,
          playbackRate: 1,
          version: 1,
        },
        settings: {
          controlMode: 'everyone',
          waitForEveryone: true,
        },
        members: new Map(),
        pausedByBuffering: false,
        chat: [],
        notes: [],
        flags: [],
        summary: null,
        summaryDirty: false,
        aiRequestTimestamps: [],
      };
      this.rooms.set(code, room);
      logEvent('info', 'room_created', { roomCode: code });
    }

    room.lastEmptyAt = null;
    const sessionToken = msg.sessionToken || crypto.randomUUID();
    let resumedHost = false;

    if (msg.sessionToken) {
      for (const existing of room.members.values()) {
        if (existing.sessionToken === msg.sessionToken && existing.ws !== ws) {
          resumedHost = existing.isHost;
          const staleMeta = this.connMeta.get(existing.ws);
          if (staleMeta) staleMeta.roomCode = null;
          room.members.delete(existing.id);
          try {
            existing.ws.terminate();
          } catch {
            // ignore stale socket termination errors
          }
          break;
        }
      }
    }

    const isHost = resumedHost || room.members.size === 0;
    const member: MemberRecord = {
      id: meta.memberId,
      sessionToken,
      name: cleanName,
      isHost,
      buffering: false,
      isTyping: false,
      rttMs: 0,
      joinedAt: Date.now(),
      ws,
    };

    room.members.set(member.id, member);
    meta.roomCode = room.code;

    logEvent('info', 'member_joined', {
      roomCode: room.code,
      memberId: member.id,
      memberCount: room.members.size,
    });

    this.sendJson(ws, {
      type: 'state_snapshot',
      snapshot: {
        roomCode: room.code,
        selfId: member.id,
        sessionToken,
        state: room.state,
        settings: room.settings,
        members: this.serializeMembers(room),
        notes: room.notes,
        flags: room.flags,
        chat: room.chat,
        summary: room.summary,
      },
    });

    this.broadcast(
      room,
      { type: 'members_update', members: this.serializeMembers(room) },
      member.id
    );
  }

  handleDisconnect(ws: WebSocket): void {
    const meta = this.connMeta.get(ws);
    if (!meta || !meta.roomCode) return;

    const room = this.rooms.get(meta.roomCode);
    meta.roomCode = null;
    if (!room) return;

    const departing = room.members.get(meta.memberId);
    if (!departing) return;

    room.members.delete(meta.memberId);
    logEvent('info', 'member_left', {
      roomCode: room.code,
      memberId: meta.memberId,
      remaining: room.members.size,
    });

    if (room.members.size === 0) {
      room.lastEmptyAt = Date.now();
      return;
    }

    if (departing.isTyping) {
      this.broadcast(room, {
        type: 'typing_status',
        memberId: departing.id,
        name: departing.name,
        isTyping: false,
      });
    }

    if (departing.isHost) {
      // Transfer host to earliest joined remaining member
      const nextHost = Array.from(room.members.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (nextHost) {
        nextHost.isHost = true;
        this.broadcast(room, {
          type: 'host_transfer',
          newHostId: nextHost.id,
          members: this.serializeMembers(room),
        });
        return;
      }
    }

    // If waitForEveryone was paused waiting on this departing user, check resume
    const anyBuffering = Array.from(room.members.values()).some((m) => m.buffering);
    if (!anyBuffering && room.pausedByBuffering) {
      const executeAt = Date.now() + this.computeLeadTimeMs(room);
      room.pausedByBuffering = false;
      room.state.version += 1;
      room.state.paused = false;
      room.state.anchorServerTime = executeAt;

      this.broadcast(room, {
        type: 'buffering',
        version: room.state.version,
        buffering: false,
        memberId: departing.id,
        pausedByBuffering: false,
        position: room.state.anchorPosition,
        executeAt,
      });
    }

    this.broadcast(room, { type: 'members_update', members: this.serializeMembers(room) });
  }
}
