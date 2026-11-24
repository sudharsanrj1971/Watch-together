import assert from 'node:assert/strict';
import test from 'node:test';
import { ClientMessageSchema, createOriginChecker, sanitizeString } from '../protocol.ts';

test('ClientMessageSchema validates compact sync events under 200 bytes', () => {
  const playMsg = {
    type: 'play' as const,
    position: 123.456,
    actionId: 'ab12cd',
    version: 4,
  };
  const parsed = ClientMessageSchema.safeParse(playMsg);
  assert.equal(parsed.success, true);
  assert.ok(Buffer.byteLength(JSON.stringify(playMsg), 'utf8') < 200);
});

test('ClientMessageSchema rejects unsafe javascript: video URLs', () => {
  const maliciousJoin = {
    type: 'join',
    name: 'Alice',
    videoUrl: 'javascript:alert(1)',
  };
  const parsed = ClientMessageSchema.safeParse(maliciousJoin);
  assert.equal(parsed.success, false);
});

test('ClientMessageSchema rejects invalid room codes and out-of-range rates', () => {
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'join', name: 'Bob', roomCode: 'BAD' }).success,
    false
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'rate',
      rate: 10,
      position: 0,
      actionId: 'a1',
      version: 1,
    }).success,
    false
  );
});

test('sanitizeString strips control characters and clamps length', () => {
  const dirty = '  Hello\u0000\u0007 World  ';
  assert.equal(sanitizeString(dirty, 10), 'Hello Worl');
});

test('NoteMessageSchema accepts small JPEG thumbnails and rejects SVG data URLs', () => {
  const valid = ClientMessageSchema.safeParse({
    type: 'note',
    timestampSec: 42,
    text: 'Key formula',
    thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  });
  assert.equal(valid.success, true);

  const svgRejected = ClientMessageSchema.safeParse({
    type: 'note',
    timestampSec: 42,
    text: 'Bad payload',
    thumbnailDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  });
  assert.equal(svgRejected.success, false);
});

test('TypingStatusMessageSchema validates boolean typing_status payloads', () => {
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'typing_status', isTyping: true }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'typing_status', isTyping: false }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'typing_status', isTyping: 'yes' }).success,
    false
  );
});

test('createOriginChecker allows Cloud Run, forwarded host, loopback, extension, and blocks untrusted origins', () => {
  const isAllowed = createOriginChecker(true);
  assert.equal(
    isAllowed('https://ais-dev-eh6572nixnualww2taitl7-244048517052.asia-southeast1.run.app', {
      host: '127.0.0.1:3000',
    }),
    true
  );
  assert.equal(
    isAllowed('https://studysync.example.com', {
      host: '127.0.0.1:3000',
      'x-forwarded-host': 'studysync.example.com',
    }),
    true
  );
  assert.equal(
    isAllowed('http://localhost:3000', { host: '127.0.0.1:3000' }),
    true
  );
  assert.equal(isAllowed('chrome-extension://abcdefghijklmnop', { host: 'localhost:8080' }), true);
  assert.equal(isAllowed('https://evil.example.org', { host: '127.0.0.1:3000' }), false);
});
