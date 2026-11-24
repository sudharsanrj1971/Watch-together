export interface ClockSample {
  t0: number;
  t1: number;
  t2: number;
  t3: number;
  offsetMs: number;
  rttMs: number;
}

/**
 * Computes NTP-style clock offset and round-trip time for one ping/pong exchange.
 *
 * offset = ((t1 - t0) + (t2 - t3)) / 2
 * rtt    = (t3 - t0) - (t2 - t1)
 */
export function computeClockSample(t0: number, t1: number, t2: number, t3: number): ClockSample {
  const offsetMs = ((t1 - t0) + (t2 - t3)) / 2;
  const rttMs = Math.max(0, (t3 - t0) - (t2 - t1));
  return { t0, t1, t2, t3, offsetMs, rttMs };
}

/**
 * Selects the `keepCount` samples with the lowest RTT and returns the median of their offsets.
 * This rejects asymmetric queuing spikes while remaining robust to outliers.
 */
export function computeMedianLowestRttOffset(
  samples: readonly ClockSample[],
  keepCount = 5
): { offsetMs: number; medianRttMs: number } {
  if (samples.length === 0) {
    return { offsetMs: 0, medianRttMs: 0 };
  }

  const byLowestRtt = [...samples]
    .sort((a, b) => a.rttMs - b.rttMs)
    .slice(0, Math.max(1, Math.min(keepCount, samples.length)));

  const sortedOffsets = byLowestRtt.map((s) => s.offsetMs).sort((a, b) => a - b);
  const mid = Math.floor(sortedOffsets.length / 2);
  const offsetMs =
    sortedOffsets.length % 2 === 1
      ? sortedOffsets[mid]
      : (sortedOffsets[mid - 1] + sortedOffsets[mid]) / 2;

  const sortedRtts = byLowestRtt.map((s) => s.rttMs).sort((a, b) => a - b);
  const rttMid = Math.floor(sortedRtts.length / 2);
  const medianRttMs =
    sortedRtts.length % 2 === 1
      ? sortedRtts[rttMid]
      : (sortedRtts[rttMid - 1] + sortedRtts[rttMid]) / 2;

  return { offsetMs, medianRttMs };
}

/**
 * Exponential moving average used during background re-syncs so clock offset
 * adjustments never cause abrupt playback jumps.
 */
export function smoothOffsetEma(
  previousOffsetMs: number,
  targetOffsetMs: number,
  alpha = 0.25
): number {
  return previousOffsetMs + alpha * (targetOffsetMs - previousOffsetMs);
}

export class ClockSyncManager {
  private readonly initialRounds: number;
  private readonly keepBestCount: number;
  private readonly emaAlpha: number;

  private samples: ClockSample[] = [];
  private offsetMs = 0;
  private latestRttMs: number | null = null;
  private calibrated = false;
  private lastSyncAt: number | null = null;

  constructor(options?: { initialRounds?: number; keepBestCount?: number; emaAlpha?: number }) {
    this.initialRounds = options?.initialRounds ?? 8;
    this.keepBestCount = options?.keepBestCount ?? 5;
    this.emaAlpha = options?.emaAlpha ?? 0.25;
  }

  reset(): void {
    this.samples = [];
    this.offsetMs = 0;
    this.latestRttMs = null;
    this.calibrated = false;
    this.lastSyncAt = null;
  }

  recordPong(t0: number, t1: number, t2: number, t3: number = Date.now()): {
    sample: ClockSample;
    justCalibrated: boolean;
  } {
    const sample = computeClockSample(t0, t1, t2, t3);
    this.samples.push(sample);
    if (this.samples.length > 16) {
      this.samples.shift();
    }
    this.latestRttMs = sample.rttMs;
    this.lastSyncAt = t3;

    let justCalibrated = false;

    if (!this.calibrated && this.samples.length >= this.initialRounds) {
      const { offsetMs } = computeMedianLowestRttOffset(
        this.samples.slice(-this.initialRounds),
        this.keepBestCount
      );
      this.offsetMs = offsetMs;
      this.calibrated = true;
      justCalibrated = true;
    } else if (!this.calibrated) {
      // Preliminary estimate during initial burst before 8 rounds complete
      const { offsetMs } = computeMedianLowestRttOffset(this.samples, this.keepBestCount);
      this.offsetMs = offsetMs;
    } else {
      // Background re-sync: compute median of lowest-RTT recent samples and smooth with EMA
      const windowSamples = this.samples.slice(-8);
      const { offsetMs: targetOffset } = computeMedianLowestRttOffset(
        windowSamples,
        this.keepBestCount
      );
      this.offsetMs = smoothOffsetEma(this.offsetMs, targetOffset, this.emaAlpha);
    }

    return { sample, justCalibrated };
  }

  serverNow(localNowMs: number = Date.now()): number {
    return localNowMs + this.offsetMs;
  }

  getOffsetMs(): number {
    return this.offsetMs;
  }

  getRttMs(): number | null {
    return this.latestRttMs;
  }

  isCalibrated(): boolean {
    return this.calibrated;
  }

  getLastSyncAt(): number | null {
    return this.lastSyncAt;
  }
}
