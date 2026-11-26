export interface LatencySummary {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  avgMs: number;
}

export interface SystemMetricsSnapshot {
  timestamp: string;
  uptimeSec: number;
  rooms: {
    activeRooms: number;
    totalParticipants: number;
    totalWaiting: number;
    maxRoomOccupancy: number;
  };
  connections: {
    socketIo: number;
    rawWs: number;
    totalActive: number;
    totalReconnects: number;
    totalErrors: number;
    errorRatePercent: number;
  };
  traffic: {
    totalMessagesIn: number;
    totalBroadcastsOut: number;
    messagesPerSec: number;
    broadcastsPerSec: number;
  };
  sync: {
    averageDriftMs: number;
    driftSampleCount: number;
    eventHandlingLatency: LatencySummary;
  };
  datastores: {
    redisMode: 'redis' | 'memory';
    redisLatencyMs: number | null;
    mongoMode: 'mongodb' | 'memory';
    mongoLatencyMs: number | null;
    sfuMode: 'sfu' | 'p2p-capped';
  };
  process: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    cpuPercent: number;
  };
}

const RESERVOIR_SIZE = 2000;

export class MetricsCollector {
  private readonly latencySamples: number[] = [];
  private latencyWriteIdx = 0;

  private readonly driftSamples: number[] = [];
  private driftWriteIdx = 0;

  private totalMessagesIn = 0;
  private totalBroadcastsOut = 0;
  private totalReconnects = 0;
  private totalErrors = 0;

  private recentInTimestamps: number[] = [];
  private recentOutTimestamps: number[] = [];

  private lastCpuUsage = process.cpuUsage();
  private lastCpuSampleAt = Date.now();
  private lastCpuPercent = 0;

  recordMessageIn(count = 1): void {
    this.totalMessagesIn += count;
    const now = Date.now();
    this.recentInTimestamps.push(now);
    if (this.recentInTimestamps.length > 5000) {
      this.pruneWindow(this.recentInTimestamps, now);
    }
  }

  recordBroadcastOut(recipientCount = 1): void {
    this.totalBroadcastsOut += recipientCount;
    const now = Date.now();
    for (let i = 0; i < Math.min(recipientCount, 200); i++) {
      this.recentOutTimestamps.push(now);
    }
    if (this.recentOutTimestamps.length > 10000) {
      this.pruneWindow(this.recentOutTimestamps, now);
    }
  }

  recordLatencyMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    if (this.latencySamples.length < RESERVOIR_SIZE) {
      this.latencySamples.push(ms);
    } else {
      this.latencySamples[this.latencyWriteIdx] = ms;
      this.latencyWriteIdx = (this.latencyWriteIdx + 1) % RESERVOIR_SIZE;
    }
  }

  recordDriftMs(ms: number): void {
    if (!Number.isFinite(ms)) return;
    const abs = Math.abs(ms);
    if (this.driftSamples.length < 1000) {
      this.driftSamples.push(abs);
    } else {
      this.driftSamples[this.driftWriteIdx] = abs;
      this.driftWriteIdx = (this.driftWriteIdx + 1) % 1000;
    }
  }

  recordReconnect(): void {
    this.totalReconnects += 1;
  }

  recordError(): void {
    this.totalErrors += 1;
  }

  private pruneWindow(arr: number[], now: number, windowMs = 5000): void {
    const cutoff = now - windowMs;
    let firstValid = 0;
    while (firstValid < arr.length && arr[firstValid] < cutoff) {
      firstValid += 1;
    }
    if (firstValid > 0) arr.splice(0, firstValid);
  }

  private computeLatencySummary(): LatencySummary {
    if (this.latencySamples.length === 0) {
      return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0 };
    }
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
    return {
      count: sorted.length,
      p50Ms: Number(pick(0.5).toFixed(2)),
      p95Ms: Number(pick(0.95).toFixed(2)),
      p99Ms: Number(pick(0.99).toFixed(2)),
      avgMs: Number((sum / sorted.length).toFixed(2)),
    };
  }

  private sampleCpuPercent(): number {
    const now = Date.now();
    const elapsedMs = now - this.lastCpuSampleAt;
    if (elapsedMs >= 500) {
      const current = process.cpuUsage(this.lastCpuUsage);
      this.lastCpuUsage = process.cpuUsage();
      this.lastCpuSampleAt = now;
      const totalCpuMs = (current.user + current.system) / 1000;
      this.lastCpuPercent = Number(Math.min(100, (totalCpuMs / elapsedMs) * 100).toFixed(1));
    }
    return this.lastCpuPercent;
  }

  snapshot(ctx: {
    activeRooms: number;
    totalParticipants: number;
    totalWaiting: number;
    maxRoomOccupancy: number;
    socketIoConnections: number;
    rawWsConnections: number;
    redisMode: 'redis' | 'memory';
    redisLatencyMs: number | null;
    mongoMode: 'mongodb' | 'memory';
    mongoLatencyMs: number | null;
    sfuMode: 'sfu' | 'p2p-capped';
  }): SystemMetricsSnapshot {
    const now = Date.now();
    this.pruneWindow(this.recentInTimestamps, now, 5000);
    this.pruneWindow(this.recentOutTimestamps, now, 5000);
    const mem = process.memoryUsage();
    const avgDrift =
      this.driftSamples.length > 0
        ? this.driftSamples.reduce((a, b) => a + b, 0) / this.driftSamples.length
        : 0;

    return {
      timestamp: new Date(now).toISOString(),
      uptimeSec: Math.round(process.uptime()),
      rooms: {
        activeRooms: ctx.activeRooms,
        totalParticipants: ctx.totalParticipants,
        totalWaiting: ctx.totalWaiting,
        maxRoomOccupancy: ctx.maxRoomOccupancy,
      },
      connections: {
        socketIo: ctx.socketIoConnections,
        rawWs: ctx.rawWsConnections,
        totalActive: ctx.socketIoConnections + ctx.rawWsConnections,
        totalReconnects: this.totalReconnects,
        totalErrors: this.totalErrors,
        errorRatePercent:
          this.totalMessagesIn > 0
            ? Number(((this.totalErrors / this.totalMessagesIn) * 100).toFixed(3))
            : 0,
      },
      traffic: {
        totalMessagesIn: this.totalMessagesIn,
        totalBroadcastsOut: this.totalBroadcastsOut,
        messagesPerSec: Number((this.recentInTimestamps.length / 5).toFixed(1)),
        broadcastsPerSec: Number((this.recentOutTimestamps.length / 5).toFixed(1)),
      },
      sync: {
        averageDriftMs: Number(avgDrift.toFixed(1)),
        driftSampleCount: this.driftSamples.length,
        eventHandlingLatency: this.computeLatencySummary(),
      },
      datastores: {
        redisMode: ctx.redisMode,
        redisLatencyMs: ctx.redisLatencyMs,
        mongoMode: ctx.mongoMode,
        mongoLatencyMs: ctx.mongoLatencyMs,
        sfuMode: ctx.sfuMode,
      },
      process: {
        rssMb: Number((mem.rss / 1048576).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / 1048576).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / 1048576).toFixed(1)),
        cpuPercent: this.sampleCpuPercent(),
      },
    };
  }

  toPrometheus(snap: SystemMetricsSnapshot): string {
    return [
      `# HELP watchtogether_active_rooms Current active rooms`,
      `# TYPE watchtogether_active_rooms gauge`,
      `watchtogether_active_rooms ${snap.rooms.activeRooms}`,
      `# HELP watchtogether_participants Current active participants`,
      `# TYPE watchtogether_participants gauge`,
      `watchtogether_participants ${snap.rooms.totalParticipants}`,
      `# HELP watchtogether_waiting_participants Current waiting room participants`,
      `# TYPE watchtogether_waiting_participants gauge`,
      `watchtogether_waiting_participants ${snap.rooms.totalWaiting}`,
      `# HELP watchtogether_connections_active Current open socket connections`,
      `# TYPE watchtogether_connections_active gauge`,
      `watchtogether_connections_active ${snap.connections.totalActive}`,
      `# HELP watchtogether_messages_per_sec Incoming message throughput`,
      `# TYPE watchtogether_messages_per_sec gauge`,
      `watchtogether_messages_per_sec ${snap.traffic.messagesPerSec}`,
      `# HELP watchtogether_latency_p95_ms 95th percentile event handling latency`,
      `# TYPE watchtogether_latency_p95_ms gauge`,
      `watchtogether_latency_p95_ms ${snap.sync.eventHandlingLatency.p95Ms}`,
      `# HELP watchtogether_avg_drift_ms Average reported sync drift in ms`,
      `# TYPE watchtogether_avg_drift_ms gauge`,
      `watchtogether_avg_drift_ms ${snap.sync.averageDriftMs}`,
      `# HELP watchtogether_rss_mb Process resident set size in MB`,
      `# TYPE watchtogether_rss_mb gauge`,
      `watchtogether_rss_mb ${snap.process.rssMb}`,
    ].join('\n');
  }
}
