import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSeekHtml5Video,
  playHtml5WithAutoplayFallback,
  resolvePlayerMode,
  shouldSeekVideo,
  type Html5PlayVideoLike,
} from '../playbackController.ts';

function makeMockVideo(
  overrides: Partial<Html5PlayVideoLike> = {}
): Html5PlayVideoLike {
  return {
    paused: true,
    ended: false,
    muted: false,
    readyState: 4,
    currentTime: 0,
    playbackRate: 1,
    duration: 596,
    play: async () => {},
    pause: () => {},
    ...overrides,
  };
}

test('resolvePlayerMode selects youtube, html5, or virtual dynamically', () => {
  assert.equal(resolvePlayerMode({ isYouTube: false, hasExternalVideo: false }), 'virtual');
  assert.equal(resolvePlayerMode({ isYouTube: false, hasExternalVideo: true }), 'html5');
  assert.equal(resolvePlayerMode({ isYouTube: true, hasExternalVideo: false }), 'youtube');
  assert.equal(resolvePlayerMode({ isYouTube: true, hasExternalVideo: true }), 'youtube');
});

test('canSeekHtml5Video requires metadata (readyState >= 1) and shouldSeekVideo respects threshold', () => {
  assert.equal(canSeekHtml5Video({ readyState: 0 }), false);
  assert.equal(canSeekHtml5Video({ readyState: 1 }), true);
  assert.equal(canSeekHtml5Video({ readyState: 4 }), true);

  assert.equal(shouldSeekVideo(10, 10.1, 0.25), false);
  assert.equal(shouldSeekVideo(10, 10.5, 0.25), true);
  assert.equal(shouldSeekVideo(0, -1, 0.25), false);
  assert.equal(shouldSeekVideo(Number.NaN, 12, 0.25), true);
});

test('playHtml5WithAutoplayFallback succeeds unmuted when allowed', async () => {
  const video = makeMockVideo();
  let started = false;
  const result = await playHtml5WithAutoplayFallback(video, {
    onUnmutedPlayStarted: () => {
      started = true;
    },
  });

  assert.equal(result, 'playing');
  assert.equal(started, true);
  assert.equal(video.muted, false);
});

test('playHtml5WithAutoplayFallback retries muted when browser blocks unmuted autoplay', async () => {
  let attempts = 0;
  const video = makeMockVideo({
    play: async () => {
      attempts += 1;
      if (!video.muted) {
        throw new Error('NotAllowedError');
      }
    },
  });

  let mutedFallbackCalled = false;
  const result = await playHtml5WithAutoplayFallback(video, {
    onMutedFallbackStarted: () => {
      mutedFallbackCalled = true;
    },
  });

  assert.equal(attempts, 2);
  assert.equal(result, 'muted_fallback');
  assert.equal(mutedFallbackCalled, true);
  assert.equal(video.muted, true);
});

test('playHtml5WithAutoplayFallback reports blocked when both unmuted and muted play reject', async () => {
  const video = makeMockVideo({
    play: async () => {
      throw new Error('NotAllowedError');
    },
  });

  let blockedCalled = false;
  const result = await playHtml5WithAutoplayFallback(video, {
    onAutoplayBlocked: () => {
      blockedCalled = true;
    },
  });

  assert.equal(result, 'blocked');
  assert.equal(blockedCalled, true);
  assert.equal(video.muted, false);
});
