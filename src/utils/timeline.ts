import { formatTimestamp } from '../../extension/src/shared/sanitize.ts';

export interface BufferedSegmentPct {
  startPct: number;
  widthPct: number;
}

export interface SimpleTimeRanges {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

export function isValidDuration(durationSec: number | null | undefined): durationSec is number {
  return typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
}

export function computeProgressPct(
  currentTimeSec: number,
  durationSec: number,
  ended = false
): number {
  if (!isValidDuration(durationSec)) return 0;
  if (ended) return 100;
  const safeCurrent = Number.isFinite(currentTimeSec) ? Math.max(0, currentTimeSec) : 0;
  return clampNumber((safeCurrent / durationSec) * 100, 0, 100);
}

export function computeBufferedRanges(
  buffered: SimpleTimeRanges | null | undefined,
  durationSec: number
): BufferedSegmentPct[] {
  if (!buffered || !isValidDuration(durationSec) || buffered.length <= 0) {
    return [];
  }
  const segments: BufferedSegmentPct[] = [];
  for (let i = 0; i < buffered.length; i += 1) {
    try {
      const start = clampNumber(buffered.start(i), 0, durationSec);
      const end = clampNumber(buffered.end(i), 0, durationSec);
      if (end > start) {
        segments.push({
          startPct: (start / durationSec) * 100,
          widthPct: ((end - start) / durationSec) * 100,
        });
      }
    } catch {
      // Ignore transient TimeRanges index errors while media resets
    }
  }
  return segments;
}

export function computeBufferedAheadSec(
  buffered: SimpleTimeRanges | null | undefined,
  currentTimeSec: number,
  durationSec: number
): number {
  if (!buffered || !isValidDuration(durationSec) || buffered.length <= 0) {
    return 0;
  }
  const safeCurrent = clampNumber(currentTimeSec, 0, durationSec);
  let furthestEnd = 0;
  for (let i = 0; i < buffered.length; i += 1) {
    try {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      if (safeCurrent >= start - 0.1 && safeCurrent <= end) {
        return clampNumber(end, 0, durationSec);
      }
      if (end > furthestEnd) {
        furthestEnd = end;
      }
    } catch {
      // ignore
    }
  }
  return clampNumber(furthestEnd, 0, durationSec);
}

export function pointerClientXToTimeSec(
  clientX: number,
  rect: { left: number; width: number },
  durationSec: number
): { targetSec: number; ratio: number } {
  if (!isValidDuration(durationSec) || !Number.isFinite(rect.width) || rect.width <= 0) {
    return { targetSec: 0, ratio: 0 };
  }
  const ratio = clampNumber((clientX - rect.left) / rect.width, 0, 1);
  return {
    ratio,
    targetSec: clampNumber(ratio * durationSec, 0, durationSec),
  };
}

export function formatPlayerClock(seconds: number, valid = true): string {
  if (!valid || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  return formatTimestamp(seconds);
}
