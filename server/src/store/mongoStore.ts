import { MongoClient, type Collection, type Db } from 'mongodb';
import { hashToken } from '../auth.js';
import { logEvent } from '../logger.js';

export interface PersistedChatMessage {
  id: string;
  roomCode: string;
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

export interface PersistedRoomDoc {
  roomCode: string;
  roomName: string;
  category: string;
  isPublic: boolean;
  locked: boolean;
  maxCapacity: number;
  waitingRoomEnabled: boolean;
  controlMode: 'host-only' | 'everyone';
  waitForEveryone: boolean;
  playbackState: Record<string, unknown>;
  queue: unknown[];
  activeQueueIndex: number;
  createdAt: number;
  updatedAt: number;
  lastEmptyAt: number | null;
}

export interface PersistedSessionDoc {
  tokenHash: string;
  roomCode: string;
  memberId: string;
  sessionKey: string;
  role: 'host' | 'moderator' | 'participant';
  expiresAt: Date;
}

const MAX_MEMORY_CHAT_PER_ROOM = 1000;

export class MongoPersistenceStore {
  private client: MongoClient | null = null;
  private db: Db | null = null;
  private roomsCol: Collection<PersistedRoomDoc> | null = null;
  private chatCol: Collection<PersistedChatMessage> | null = null;
  private sessionsCol: Collection<PersistedSessionDoc> | null = null;

  private mode: 'mongodb' | 'memory' = 'memory';
  private lastLatencyMs: number | null = null;

  // Debounced write-behind timers for high-frequency state changes
  private readonly pendingStateTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly memChatArchive = new Map<string, PersistedChatMessage[]>();

  async init(
    mongoUri = process.env.MONGODB_URI?.trim(),
    dbName = process.env.MONGODB_DB_NAME?.trim() || 'watch_together'
  ): Promise<'mongodb' | 'memory'> {
    if (!mongoUri) {
      this.mode = 'memory';
      logEvent('info', 'mongo_persistence_fallback', {
        mode: 'memory',
        reason: 'MONGODB_URI not configured',
      });
      return 'memory';
    }

    try {
      this.client = new MongoClient(mongoUri, {
        maxPoolSize: 20,
        minPoolSize: 2,
        serverSelectionTimeoutMS: 1500,
        connectTimeoutMS: 1500,
      });
      await this.client.connect();
      this.db = this.client.db(dbName);

      const start = performance.now();
      await this.db.command({ ping: 1 });
      this.lastLatencyMs = Number((performance.now() - start).toFixed(2));

      this.roomsCol = this.db.collection<PersistedRoomDoc>('rooms');
      this.chatCol = this.db.collection<PersistedChatMessage>('chat_messages');
      this.sessionsCol = this.db.collection<PersistedSessionDoc>('sessions');

      // Ensure compound indexes for fast query & cursor pagination
      await Promise.all([
        this.roomsCol.createIndex({ roomCode: 1 }, { unique: true }),
        this.roomsCol.createIndex({ isPublic: 1, updatedAt: -1 }),
        this.roomsCol.createIndex({ lastEmptyAt: 1 }),
        this.chatCol.createIndex({ roomCode: 1, createdAt: -1 }),
        this.sessionsCol.createIndex({ tokenHash: 1 }, { unique: true }),
        this.sessionsCol.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      ]);

      this.mode = 'mongodb';
      logEvent('info', 'mongo_persistence_connected', {
        mode: 'mongodb',
        dbName,
        latencyMs: this.lastLatencyMs,
      });
      return 'mongodb';
    } catch (err) {
      await this.closeClientOnly();
      this.mode = 'memory';
      logEvent('info', 'mongo_persistence_fallback', {
        mode: 'memory',
        reason: err instanceof Error ? err.message : String(err),
      });
      return 'memory';
    }
  }

  getMode(): 'mongodb' | 'memory' {
    return this.mode;
  }

  getLatencyMs(): number | null {
    return this.lastLatencyMs;
  }

  async refreshPing(): Promise<number | null> {
    if (this.mode !== 'mongodb' || !this.db) {
      this.lastLatencyMs = null;
      return null;
    }
    try {
      const start = performance.now();
      await this.db.command({ ping: 1 });
      this.lastLatencyMs = Number((performance.now() - start).toFixed(2));
      return this.lastLatencyMs;
    } catch {
      return null;
    }
  }

  scheduleRoomUpsert(docProvider: () => PersistedRoomDoc | null, roomCode: string, delayMs = 1500): void {
    const code = roomCode.toUpperCase();
    const existing = this.pendingStateTimers.get(code);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.pendingStateTimers.delete(code);
      const doc = docProvider();
      if (doc) {
        void this.upsertRoomNow(doc);
      }
    }, delayMs);
    this.pendingStateTimers.set(code, timer);
  }

  async upsertRoomNow(doc: PersistedRoomDoc): Promise<void> {
    if (this.mode !== 'mongodb' || !this.roomsCol) return;
    try {
      await this.roomsCol.updateOne(
        { roomCode: doc.roomCode },
        { $set: doc },
        { upsert: true }
      );
    } catch (err) {
      logEvent('warn', 'mongo_room_upsert_failed', {
        roomCode: doc.roomCode,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async deleteRoom(roomCode: string): Promise<void> {
    const code = roomCode.toUpperCase();
    const pending = this.pendingStateTimers.get(code);
    if (pending) {
      clearTimeout(pending);
      this.pendingStateTimers.delete(code);
    }
    this.memChatArchive.delete(code);
    if (this.mode === 'mongodb' && this.roomsCol && this.chatCol) {
      await Promise.all([
        this.roomsCol.deleteOne({ roomCode: code }),
        this.chatCol.deleteMany({ roomCode: code }),
      ]).catch(() => {});
    }
  }

  async appendChatMessage(msg: PersistedChatMessage): Promise<void> {
    const code = msg.roomCode.toUpperCase();
    let list = this.memChatArchive.get(code);
    if (!list) {
      list = [];
      this.memChatArchive.set(code, list);
    }
    list.push(msg);
    if (list.length > MAX_MEMORY_CHAT_PER_ROOM) {
      list.shift();
    }

    if (this.mode === 'mongodb' && this.chatCol) {
      void this.chatCol.insertOne({ ...msg, roomCode: code }).catch((err) => {
        logEvent('warn', 'mongo_chat_insert_failed', {
          roomCode: code,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  }

  async updateChatReactions(
    roomCode: string,
    messageId: string,
    reactions: Record<string, string[]>
  ): Promise<void> {
    const code = roomCode.toUpperCase();
    const list = this.memChatArchive.get(code);
    const localMsg = list?.find((m) => m.id === messageId);
    if (localMsg) {
      localMsg.reactions = reactions;
    }
    if (this.mode === 'mongodb' && this.chatCol) {
      void this.chatCol.updateOne({ roomCode: code, id: messageId }, { $set: { reactions } }).catch(() => {});
    }
  }

  async fetchChatHistory(
    roomCode: string,
    beforeTs?: number,
    limit = 50
  ): Promise<{ messages: PersistedChatMessage[]; hasMore: boolean }> {
    const code = roomCode.toUpperCase();
    const safeLimit = Math.max(1, Math.min(100, limit));

    if (this.mode === 'mongodb' && this.chatCol) {
      try {
        const query: Record<string, unknown> = { roomCode: code };
        if (typeof beforeTs === 'number' && Number.isFinite(beforeTs)) {
          query.createdAt = { $lt: beforeTs };
        }
        const docs = await this.chatCol
          .find(query)
          .sort({ createdAt: -1 })
          .limit(safeLimit + 1)
          .toArray();

        const hasMore = docs.length > safeLimit;
        const page = (hasMore ? docs.slice(0, safeLimit) : docs).reverse();
        return { messages: page, hasMore };
      } catch {
        // fall through to memory archive
      }
    }

    const list = this.memChatArchive.get(code) ?? [];
    const eligible =
      typeof beforeTs === 'number' && Number.isFinite(beforeTs)
        ? list.filter((m) => m.createdAt < beforeTs)
        : list;
    const startIdx = Math.max(0, eligible.length - safeLimit);
    return {
      messages: eligible.slice(startIdx),
      hasMore: startIdx > 0,
    };
  }

  async recordSession(
    token: string,
    data: Omit<PersistedSessionDoc, 'tokenHash' | 'expiresAt'>
  ): Promise<void> {
    if (this.mode !== 'mongodb' || !this.sessionsCol) return;
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 12 * 3600 * 1000);
    void this.sessionsCol
      .updateOne(
        { tokenHash },
        { $set: { ...data, tokenHash, expiresAt } },
        { upsert: true }
      )
      .catch(() => {});
  }

  private async closeClientOnly(): Promise<void> {
    if (this.client) {
      try {
        await this.client.close();
      } catch {
        // ignore
      }
      this.client = null;
      this.db = null;
      this.roomsCol = null;
      this.chatCol = null;
      this.sessionsCol = null;
    }
  }

  async close(): Promise<void> {
    for (const timer of this.pendingStateTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingStateTimers.clear();
    await this.closeClientOnly();
    this.memChatArchive.clear();
  }
}
