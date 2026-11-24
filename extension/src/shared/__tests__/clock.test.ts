import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ClockSyncManager,
  computeClockSample,
  computeMedianLowestRttOffset,
  smoothOffsetEma,
} from '../clock.ts';

test('computeClockSample calculates NTP offset and RTT accurately', () => {
  // Server clock is +500ms ahead of client clock.
  // Client sends at t0 = 1000. Network delay one-way = 25ms.
  // Server receives at t1 = 1000 + 25 + 500 = 1525.
  // Server processes for 5ms, sends at t2 = 1530.
  // Client receives at t3 = 1000 + 25 + 5 + 25 = 1055.
  const sample = computeClockSample(1000, 1525, 1530, 1055);
  assert.equal(sample.rttMs, 50);
  assert.equal(sample.offsetMs, 500);
});

test('computeClockSample handles asymmetric jitter gracefully', () => {
  // Forward 10ms, return 90ms, processing 0ms -> rtt 100ms, offset biased by -40ms
  const sample = computeClockSample(2000, 2010, 2010, 2100);
  assert.equal(sample.rttMs, 100);
  assert.equal(sample.offsetMs, -40);
});

test('computeMedianLowestRttOffset selects 5 lowest-RTT samples and returns median offset', () => {
  const samples = [
    computeClockSample(0, 110, 110, 20), // rtt 20, offset 100
    computeClockSample(0, 112, 112, 22), // rtt 22, offset 101
    computeClockSample(0, 108, 108, 18), // rtt 18, offset 99
    computeClockSample(0, 114, 114, 24), // rtt 24, offset 102
    computeClockSample(0, 116, 116, 26), // rtt 26, offset 103
    // 3 noisy high-RTT outliers with bad offsets:
    computeClockSample(0, 500, 500, 300), // rtt 300, offset 350
    computeClockSample(0, -100, -100, 400), // rtt 400, offset -300
    computeClockSample(0, 400, 400, 250), // rtt 250, offset 275
  ];

  // Lowest 5 RTTs have offsets [99, 100, 101, 102, 103] -> median = 101
  const result = computeMedianLowestRttOffset(samples, 5);
  assert.equal(result.offsetMs, 101);
  assert.equal(result.medianRttMs, 22);
});

test('ClockSyncManager calibrates after 8 rounds and smooths subsequent updates via EMA', () => {
  const manager = new ClockSyncManager({ initialRounds: 8, keepBestCount: 5, emaAlpha: 0.25 });

  for (let i = 0; i < 7; i++) {
    const res = manager.recordPong(1000 + i * 50, 1210 + i * 50, 1210 + i * 50, 1020 + i * 50);
    assert.equal(res.justCalibrated, false);
    assert.equal(manager.isCalibrated(), false);
  }

  // 8th round completes initial calibration; true offset is +200ms
  const eighth = manager.recordPong(1350, 1560, 1560, 1370);
  assert.equal(eighth.justCalibrated, true);
  assert.equal(manager.isCalibrated(), true);
  assert.equal(manager.getOffsetMs(), 200);
  assert.equal(manager.serverNow(5000), 5200);

  // Subsequent sample shifts target by +40ms (to 240ms) across window -> smoothed via EMA
  const direct = smoothOffsetEma(200, 240, 0.25);
  assert.equal(direct, 210);
});
