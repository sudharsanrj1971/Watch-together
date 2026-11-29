import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGameRound, matchesGuess, serializeGameForMember } from '../partyGames.ts';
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

test('Entertainment protocol schemas validate party mode, polls, games, ratings, celebrations, spoilers, and WebRTC signaling', () => {
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'party_mode_update',
      category: 'sports',
      sportType: 'cricket',
      teamA: 'India',
      teamB: 'Australia',
      spoilerFree: true,
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'poll_create',
      question: 'Who wins tonight?',
      options: ['Home FC', 'Away United'],
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'poll_vote',
      pollId: 'p1',
      optionId: 'opt0',
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'game_action',
      action: 'start',
      kind: 'movie_trivia',
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'movie_rate', rating: 5 }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({ type: 'movie_rate', rating: 9 }).success,
    false
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'celebration_trigger',
      label: 'GOAL!',
      emoji: '🔥',
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'chat',
      text: 'The villain returns at the end!',
      spoiler: true,
      sticker: 'plot-twist',
    }).success,
    true
  );
  assert.equal(
    ClientMessageSchema.safeParse({
      type: 'rtc_signal',
      targetMemberId: 'm2',
      signal: { kind: 'offer', sdp: 'v=0\r\n...' },
    }).success,
    true
  );
});

test('PartyGames engine hides Charades answer from non-actors and matches fuzzy guesses', () => {
  const round = buildGameRound('charades', 1, {}, [
    { id: 'actor1', name: 'Arjun' },
    { id: 'guesser2', name: 'Priya' },
  ]);

  const forActor = serializeGameForMember(round, 'actor1');
  const forGuesser = serializeGameForMember(round, 'guesser2');

  assert.ok(forActor?.prompt.includes('Act this out:'));
  assert.ok(!forGuesser?.prompt.includes('Act this out:'));
  assert.equal(matchesGuess('The Lion King', 'The Lion King'), true);
  assert.equal(matchesGuess('lion king', 'The Lion King'), true);
  assert.equal(matchesGuess('unrelated title', 'The Lion King'), false);
});

test('createOriginChecker rejects wildcard chrome-extension and external preview domains while allowing configured extension IDs, APP_URL, forwarded host, and loopback', () => {
  const isAllowed = createOriginChecker(true, {
    allowedExtensionIds: ['abcdefghijklmnopqrstuvwxyzabcdef'],
    appUrl: 'https://ais-dev-eh6572nixnualww2taitl7-244048517052.asia-southeast1.run.app',
  });
  // Exact APP_URL or matching same-host preview domain allowed
  assert.equal(
    isAllowed('https://ais-dev-eh6572nixnualww2taitl7-244048517052.asia-southeast1.run.app', {
      host: '127.0.0.1:3000',
    }),
    true
  );
  // Different untrusted *.run.app origin is BLOCKED
  assert.equal(
    isAllowed('https://attacker-service-12345.asia-southeast1.run.app', {
      host: '127.0.0.1:3000',
    }),
    false
  );
  // Same forwarded host allowed
  assert.equal(
    isAllowed('https://watchtogether.example.com', {
      host: '127.0.0.1:3000',
      'x-forwarded-host': 'watchtogether.example.com',
    }),
    true
  );
  assert.equal(
    isAllowed('http://localhost:3000', { host: '127.0.0.1:3000' }),
    true
  );
  // Configured extension ID allowed, unknown extension ID REJECTED
  assert.equal(
    isAllowed('chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef', { host: 'localhost:8080' }),
    true
  );
  assert.equal(
    isAllowed('chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', { host: 'localhost:8080' }),
    false
  );
  assert.equal(isAllowed('https://evil.example.org', { host: '127.0.0.1:3000' }), false);
});
