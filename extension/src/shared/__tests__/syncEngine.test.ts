import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeExpectedPositionSec,
  decideDriftCorrection,
  getSyncHealthStatus,
  PLAYBACK_RATES,
} from '../syncEngine.ts';

test('computeExpectedPositionSec freezes when paused and advances when playing', () => {
  const pausedState = {
    paused: true,
    anchorPosition: 42.5,
    anchorServerTime: 10_000,
    playbackRate: 1.5,
  };
  assert.equal(computeExpectedPositionSec(pausedState, 15_000), 42.5);

  const playingState = { ...pausedState, paused: false };
  // 4 seconds elapsed at 1.5x = +6s -> 48.5s
  assert.equal(computeExpectedPositionSec(playingState, 14_000), 48.5);
});

test('decideDriftCorrection does nothing inside +/-60ms deadband', () => {
  const decision = decideDriftCorrection({
    actualPositionSec: 10.045,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1,
    currentPlaybackRate: 1,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(decision.action, 'none');
  assert.equal(decision.nextAdjustingRate, false);
});

test('decideDriftCorrection adjusts playback rate smoothly for 60ms..1500ms drift', () => {
  // Client is 400ms behind (-400ms) -> speed up by min(0.08, 400/10000 = 0.04) = 1.04x
  const behind = decideDriftCorrection({
    actualPositionSec: 9.6,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1,
    currentPlaybackRate: 1,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(behind.action, 'adjust_rate');
  if (behind.action === 'adjust_rate') {
    assert.equal(behind.playbackRate, 1.04);
  }

  // Client is 1200ms ahead (+1200ms) -> slow down by min(0.08, 0.12) = 0.08 -> 0.92x
  const ahead = decideDriftCorrection({
    actualPositionSec: 11.2,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1,
    currentPlaybackRate: 1,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(ahead.action, 'adjust_rate');
  if (ahead.action === 'adjust_rate') {
    assert.equal(ahead.playbackRate, 0.92);
  }
});

test('decideDriftCorrection enforces hysteresis before restoring target rate (<30ms)', () => {
  // Still 45ms behind while adjusting -> keep adjusting instead of oscillating
  const keepAdjusting = decideDriftCorrection({
    actualPositionSec: 9.955,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1.25,
    currentPlaybackRate: 1.26,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: true,
  });
  assert.equal(keepAdjusting.action, 'adjust_rate');
  assert.equal(keepAdjusting.nextAdjustingRate, true);

  // Within 30ms (20ms) while adjusting -> restore targetPlaybackRate cleanly
  const restore = decideDriftCorrection({
    actualPositionSec: 9.98,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1.25,
    currentPlaybackRate: 1.26,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: true,
  });
  assert.equal(restore.action, 'restore_rate');
  if (restore.action === 'restore_rate') {
    assert.equal(restore.playbackRate, 1.25);
    assert.equal(restore.nextAdjustingRate, false);
  }
});

test('decideDriftCorrection triggers hard seek above 1500ms and ignores while buffering/seeking', () => {
  const hardSeek = decideDriftCorrection({
    actualPositionSec: 12.0,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1,
    currentPlaybackRate: 1,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: true,
  });
  assert.equal(hardSeek.action, 'hard_seek');
  if (hardSeek.action === 'hard_seek') {
    assert.equal(hardSeek.targetPositionSec, 10.0);
    assert.equal(hardSeek.nextAdjustingRate, false);
  }

  const suppressed = decideDriftCorrection({
    actualPositionSec: 14.0,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 1,
    currentPlaybackRate: 1,
    isPaused: false,
    isBuffering: true,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(suppressed.action, 'none');
});

test('getSyncHealthStatus maps drift thresholds to green/yellow/red', () => {
  assert.deepEqual(getSyncHealthStatus(45, true), { health: 'green', label: 'Synced' });
  assert.deepEqual(getSyncHealthStatus(-140, true), { health: 'yellow', label: 'Adjusting' });
  assert.deepEqual(getSyncHealthStatus(260, true), { health: 'red', label: 'Drifting' });
  assert.deepEqual(getSyncHealthStatus(10, false), { health: 'red', label: 'Offline' });
});

test('PLAYBACK_RATES includes 0.5x..2x and drift adjustment supports 0.5x and 2x targets', () => {
  assert.deepEqual([...PLAYBACK_RATES], [0.5, 1, 1.5, 2]);

  const halfAhead = decideDriftCorrection({
    actualPositionSec: 10.8,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 0.5,
    currentPlaybackRate: 0.5,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(halfAhead.action, 'adjust_rate');
  if (halfAhead.action === 'adjust_rate') {
    assert.ok(halfAhead.playbackRate < 0.5 && halfAhead.playbackRate >= 0.25);
  }

  const doubleBehind = decideDriftCorrection({
    actualPositionSec: 9.2,
    expectedPositionSec: 10.0,
    targetPlaybackRate: 2,
    currentPlaybackRate: 2,
    isPaused: false,
    isBuffering: false,
    isSeeking: false,
    isAdjustingRate: false,
  });
  assert.equal(doubleBehind.action, 'adjust_rate');
  if (doubleBehind.action === 'adjust_rate') {
    assert.ok(doubleBehind.playbackRate > 2);
  }
});
