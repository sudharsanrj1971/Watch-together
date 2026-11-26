import type { PlaybackState, SyncHealthLevel } from './types.ts';

export const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;
export const PLAYER_SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type AllowedPlaybackRate = (typeof PLAYBACK_RATES)[number];

export function normalizePlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(4, Math.max(0.25, Number(rate.toFixed(2))));
}

export const DRIFT_IGNORE_MS = 60;
export const DRIFT_RESTORE_MS = 30;
export const DRIFT_HARD_SEEK_MS = 1500;
export const MAX_RATE_DELTA = 0.08;
export const REMOTE_IGNORE_WINDOW_MS = 350;
export const LOCAL_SEEK_DEBOUNCE_MS = 150;

export interface DriftDecisionInput {
  actualPositionSec: number;
  expectedPositionSec: number;
  targetPlaybackRate: number;
  currentPlaybackRate: number;
  isPaused: boolean;
  isBuffering: boolean;
  isSeeking: boolean;
  isAdjustingRate: boolean;
}

export type DriftDecision =
  | {
      action: 'none';
      driftMs: number;
      nextAdjustingRate: boolean;
    }
  | {
      action: 'adjust_rate';
      driftMs: number;
      playbackRate: number;
      nextAdjustingRate: true;
    }
  | {
      action: 'restore_rate';
      driftMs: number;
      playbackRate: number;
      nextAdjustingRate: false;
    }
  | {
      action: 'hard_seek';
      driftMs: number;
      targetPositionSec: number;
      playbackRate: number;
      nextAdjustingRate: false;
    };

/**
 * Computes authoritative expected playback position (in seconds) at `serverNowMs`.
 */
export function computeExpectedPositionSec(
  state: Pick<PlaybackState, 'paused' | 'anchorPosition' | 'anchorServerTime' | 'playbackRate'>,
  serverNowMs: number
): number {
  if (state.paused) {
    return Math.max(0, state.anchorPosition);
  }
  const elapsedSec = Math.max(0, (serverNowMs - state.anchorServerTime) / 1000);
  return Math.max(0, state.anchorPosition + elapsedSec * state.playbackRate);
}

/**
 * Pure decision function for continuous drift correction with hysteresis.
 *
 * - drift = (actualPosition - expectedPosition) * 1000 (ms)
 * - Never corrects while paused, buffering, or seeking
 * - |drift| < 60ms: do nothing (unless already adjusting rate and |drift| < 30ms -> restore)
 * - 60ms..1500ms: smooth correction via playbackRate = targetRate * (1 ± min(0.08, |drift|/10000))
 * - > 1500ms: hard seek to expected position
 */
export function decideDriftCorrection(input: DriftDecisionInput): DriftDecision {
  const driftMs = (input.actualPositionSec - input.expectedPositionSec) * 1000;
  const absDriftMs = Math.abs(driftMs);
  const targetRate = input.targetPlaybackRate > 0 ? input.targetPlaybackRate : 1;

  if (input.isPaused || input.isBuffering || input.isSeeking) {
    return {
      action: 'none',
      driftMs,
      nextAdjustingRate: input.isAdjustingRate,
    };
  }

  if (absDriftMs > DRIFT_HARD_SEEK_MS) {
    return {
      action: 'hard_seek',
      driftMs,
      targetPositionSec: Math.max(0, input.expectedPositionSec),
      playbackRate: targetRate,
      nextAdjustingRate: false,
    };
  }

  // Hysteresis: once actively rate-correcting, keep adjusting until |drift| drops below 30ms
  if (input.isAdjustingRate) {
    if (absDriftMs < DRIFT_RESTORE_MS) {
      return {
        action: 'restore_rate',
        driftMs,
        playbackRate: targetRate,
        nextAdjustingRate: false,
      };
    }

    const delta = Math.min(MAX_RATE_DELTA, absDriftMs / 10000);
    // If driftMs > 0 (ahead), slow down; if driftMs < 0 (behind), speed up
    const factor = driftMs > 0 ? 1 - delta : 1 + delta;
    const adjustedRate = Number(Math.max(0.25, Math.min(4, targetRate * factor)).toFixed(4));

    return {
      action: 'adjust_rate',
      driftMs,
      playbackRate: adjustedRate,
      nextAdjustingRate: true,
    };
  }

  if (absDriftMs < DRIFT_IGNORE_MS) {
    return {
      action: 'none',
      driftMs,
      nextAdjustingRate: false,
    };
  }

  const delta = Math.min(MAX_RATE_DELTA, absDriftMs / 10000);
  const factor = driftMs > 0 ? 1 - delta : 1 + delta;
  const adjustedRate = Number(Math.max(0.25, Math.min(4, targetRate * factor)).toFixed(4));

  return {
    action: 'adjust_rate',
    driftMs,
    playbackRate: adjustedRate,
    nextAdjustingRate: true,
  };
}

export function getSyncHealthStatus(
  driftMs: number,
  connected: boolean
): { health: SyncHealthLevel; label: string } {
  if (!connected) {
    return { health: 'red', label: 'Offline' };
  }
  const abs = Math.abs(driftMs);
  if (abs < 80) {
    return { health: 'green', label: 'Synced' };
  }
  if (abs <= 200) {
    return { health: 'yellow', label: 'Adjusting' };
  }
  return { health: 'red', label: 'Drifting' };
}

/**
 * Schedules a callback to execute at `executeAtServerMs` using coarse `setTimeout`
 * followed by a `requestAnimationFrame` + `performance.now()` precision spin for the
 * final ~10ms. Returns a cancel function.
 */
export function scheduleAtServerTime(
  executeAtServerMs: number,
  getServerNowMs: () => number,
  callback: () => void
): () => void {
  let cancelled = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;

  const finish = () => {
    if (cancelled) return;
    cancelled = true;
    callback();
  };

  const spinWait = () => {
    if (cancelled) return;
    if (getServerNowMs() >= executeAtServerMs) {
      finish();
      return;
    }
    if (
      typeof requestAnimationFrame === 'function' &&
      (typeof document === 'undefined' || !document.hidden)
    ) {
      rafId = requestAnimationFrame(spinWait);
    } else {
      const remaining = Math.max(0, executeAtServerMs - getServerNowMs());
      if (remaining <= 1) {
        finish();
      } else {
        timeoutId = setTimeout(spinWait, Math.min(4, remaining));
      }
    }
  };

  const initialDelay = executeAtServerMs - getServerNowMs();
  if (initialDelay <= 0) {
    finish();
  } else if (initialDelay <= 12) {
    spinWait();
  } else {
    timeoutId = setTimeout(() => {
      spinWait();
    }, initialDelay - 10);
  }

  return () => {
    cancelled = true;
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
  };
}

/**
 * Prevents echo loops when applying remote commands to the local HTML5/YouTube player.
 */
export class EchoGuard {
  private applyingRemoteUntil = 0;
  private readonly recentActionIds = new Map<string, number>();

  markRemoteAction(actionId?: string, windowMs = REMOTE_IGNORE_WINDOW_MS): void {
    const now = Date.now();
    this.applyingRemoteUntil = Math.max(this.applyingRemoteUntil, now + windowMs);
    if (actionId) {
      this.recentActionIds.set(actionId, now + 2500);
    }
    this.pruneExpired(now);
  }

  isApplyingRemote(now = Date.now()): boolean {
    return now < this.applyingRemoteUntil;
  }

  hasSeenActionId(actionId: string, now = Date.now()): boolean {
    this.pruneExpired(now);
    return this.recentActionIds.has(actionId);
  }

  private pruneExpired(now: number): void {
    for (const [id, expiresAt] of this.recentActionIds.entries()) {
      if (expiresAt <= now) {
        this.recentActionIds.delete(id);
      }
    }
  }
}

export function createActionId(): string {
  return Math.random().toString(36).slice(2, 8);
}
