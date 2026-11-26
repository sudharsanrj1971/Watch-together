import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampNumber,
  computeBufferedAheadSec,
  computeBufferedRanges,
  computeProgressPct,
  formatPlayerClock,
  isValidDuration,
  pointerClientXToTimeSec,
} from '../timeline.ts';

test('isValidDuration rejects NaN, Infinity, negative, and zero', () => {
  assert.equal(isValidDuration(NaN), false);
  assert.equal(isValidDuration(Infinity), false);
  assert.equal(isValidDuration(-5), false);
  assert.equal(isValidDuration(0), false);
  assert.equal(isValidDuration(undefined), false);
  assert.equal(isValidDuration(596.47), true);
});

test('computeProgressPct calculates currentTime/duration*100, guards invalid duration, and hits 100% on ended', () => {
  assert.equal(computeProgressPct(50, 0), 0);
  assert.equal(computeProgressPct(50, NaN), 0);
  assert.equal(computeProgressPct(150, 600), 25);
  assert.equal(computeProgressPct(-10, 600), 0);
  assert.equal(computeProgressPct(650, 600), 100);
  assert.equal(computeProgressPct(595.2, 596, true), 100);
});

test('computeBufferedRanges and computeBufferedAheadSec handle multi-range TimeRanges accurately', () => {
  const ranges = [
    { start: 0, end: 40 },
    { start: 120, end: 180 },
  ];
  const mockBuffered = {
    get length() {
      return ranges.length;
    },
    start(i: number) {
      return ranges[i].start;
    },
    end(i: number) {
      return ranges[i].end;
    },
  };

  const segments = computeBufferedRanges(mockBuffered, 200);
  assert.deepEqual(segments, [
    { startPct: 0, widthPct: 20 },
    { startPct: 60, widthPct: 30 },
  ]);

  assert.equal(computeBufferedAheadSec(mockBuffered, 15, 200), 40);
  assert.equal(computeBufferedAheadSec(mockBuffered, 135, 200), 180);
  assert.equal(computeBufferedAheadSec(mockBuffered, 80, 200), 180);
  assert.equal(computeBufferedRanges(mockBuffered, 0).length, 0);
});

test('pointerClientXToTimeSec clamps pointer position inside [0, durationSec]', () => {
  const rect = { left: 100, width: 400 };
  assert.deepEqual(pointerClientXToTimeSec(50, rect, 600), { ratio: 0, targetSec: 0 });
  assert.deepEqual(pointerClientXToTimeSec(300, rect, 600), { ratio: 0.5, targetSec: 300 });
  assert.deepEqual(pointerClientXToTimeSec(700, rect, 600), { ratio: 1, targetSec: 600 });
  assert.deepEqual(pointerClientXToTimeSec(250, { left: 0, width: 0 }, 600), {
    ratio: 0,
    targetSec: 0,
  });
});

test('formatPlayerClock and clampNumber handle missing duration and bounds cleanly', () => {
  assert.equal(formatPlayerClock(155, true), '02:35');
  assert.equal(formatPlayerClock(645, true), '10:45');
  assert.equal(formatPlayerClock(0, false), '--:--');
  assert.equal(formatPlayerClock(NaN, true), '--:--');
  assert.equal(clampNumber(Infinity, 0, 100), 0);
  assert.equal(clampNumber(42, 0, 100), 42);
});
