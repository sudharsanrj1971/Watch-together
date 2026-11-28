import assert from 'node:assert/strict';
import test from 'node:test';
import { getConfiguredGeminiApiKey, isGeminiSummaryConfigured } from '../ai.js';
import { MetricsCollector } from '../metrics.js';
import { RoomManager, type ClientTransport } from '../rooms.js';
import { MongoPersistenceStore } from '../store/mongoStore.js';
import { RedisCoordinator } from '../store/redisStore.js';

function createMockTransport(id: string) {
  const sent: Array<{ canonicalEvent: string; legacyType: string; payload: Record<string, unknown> }> = [];
  const transport: ClientTransport = {
    id,
    kind: 'ws',
    isOpen: () => true,
    send: (canonicalEvent, legacyType, payload) => {
      sent.push({ canonicalEvent, legacyType, payload });
    },
    joinChannel: () => {},
    leaveChannel: () => {},
    close: () => {},
  };
  return { transport, sent };
}

test('isGeminiSummaryConfigured rejects empty and placeholder keys', () => {
  const prev = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    assert.equal(isGeminiSummaryConfigured(), false);
    assert.equal(getConfiguredGeminiApiKey(), null);

    process.env.GEMINI_API_KEY = '   ';
    assert.equal(isGeminiSummaryConfigured(), false);

    process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
    assert.equal(isGeminiSummaryConfigured(), false);

    process.env.GEMINI_API_KEY = 'your_gemini_api_key_here';
    assert.equal(isGeminiSummaryConfigured(), false);

    process.env.GEMINI_API_KEY = 'test-configured-key-value';
    assert.equal(isGeminiSummaryConfigured(), true);
    assert.equal(getConfiguredGeminiApiKey(), 'test-configured-key-value');
  } finally {
    if (prev === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prev;
    }
  }
});

test('RoomManager handles request_summary gracefully without GEMINI_API_KEY', async () => {
  const prev = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const redis = new RedisCoordinator();
  const mongo = new MongoPersistenceStore();
  await redis.init('');
  await mongo.init('');
  const rooms = new RoomManager({ redis, mongo, metrics: new MetricsCollector() });

  const origConsoleError = console.error;
  const origConsoleWarn = console.warn;
  const errorLogs: string[] = [];
  const warnLogs: string[] = [];
  console.error = (...args: unknown[]) => errorLogs.push(args.map(String).join(' '));
  console.warn = (...args: unknown[]) => warnLogs.push(args.map(String).join(' '));

  try {
    const client = createMockTransport('host-1');
    rooms.initConnection(client.transport);
    await rooms.handleMessage(client.transport, {
      type: 'join',
      name: 'Host',
      videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      videoTitle: 'Big Buck Bunny',
      durationSec: 120,
    });

    client.sent.length = 0;
    await rooms.handleMessage(client.transport, { type: 'request_summary', force: true });

    // Should notify client cleanly without throwing error-level logs or flashing SUMMARY_LOADING
    assert.equal(errorLogs.length, 0);
    assert.equal(
      warnLogs.some((line) => line.includes('ai_summary_unavailable')),
      true
    );
    assert.equal(
      client.sent.some((m) => m.canonicalEvent === 'SUMMARY_LOADING'),
      false
    );
    const errMsg = client.sent.find((m) => m.canonicalEvent === 'ERROR');
    assert.ok(errMsg);
    assert.equal(errMsg.payload.code, 'AI_ERROR');
  } finally {
    console.error = origConsoleError;
    console.warn = origConsoleWarn;
    await redis.close();
    await mongo.close();
    if (prev !== undefined) {
      process.env.GEMINI_API_KEY = prev;
    }
  }
});
