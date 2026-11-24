import { extractYouTubeVideoId, sanitizeText } from '../shared/sanitize.ts';
import {
  EchoGuard,
  LOCAL_SEEK_DEBOUNCE_MS,
  scheduleAtServerTime,
} from '../shared/syncEngine.ts';
import type {
  ContentToEngineMessage,
  EngineToContentMessage,
  LocalVideoInfo,
} from '../shared/types.ts';

declare global {
  interface Window {
    __STUDYSYNC_CONTENT_INITIALIZED__?: boolean;
  }
}

if (!window.__STUDYSYNC_CONTENT_INITIALIZED__) {
  window.__STUDYSYNC_CONTENT_INITIALIZED__ = true;

  let debugMode = false;
  let port: chrome.runtime.Port | null = null;
  let currentVideo: HTMLVideoElement | null = null;
  let isBuffering = false;
  let isSeeking = false;
  let lastUrl = location.href;
  let seekDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let seekTransientSuppressUntil = 0;
  let cancelScheduledAction: (() => void) | null = null;
  let driftTimer: ReturnType<typeof setInterval> | null = null;
  let videoPollTimer: ReturnType<typeof setInterval> | null = null;

  const echoGuard = new EchoGuard();

  function logDebug(...args: unknown[]): void {
    if (debugMode) {
      console.debug('[StudySync Content]', ...args);
    }
  }

  function postToEngine(msg: ContentToEngineMessage): void {
    try {
      port?.postMessage(msg);
    } catch {
      connectPort();
    }
  }

  function findPrimaryVideo(): HTMLVideoElement | null {
    const ytMain = document.querySelector<HTMLVideoElement>('video.html5-main-video');
    if (ytMain) return ytMain;

    const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'));
    if (videos.length === 0) return null;

    let best: HTMLVideoElement | null = null;
    let bestArea = -1;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best ?? videos[0];
  }

  function getVideoTitle(): string {
    const ytTitleEl = document.querySelector(
      'h1.ytd-watch-metadata yt-formatted-string, #title h1 yt-formatted-string'
    );
    const raw =
      (ytTitleEl?.textContent && ytTitleEl.textContent.trim()) ||
      document.title.replace(/\s*-\s*YouTube$/i, '').trim() ||
      'Shared Video';
    return sanitizeText(raw, 140);
  }

  function getLocalVideoInfo(video: HTMLVideoElement | null = currentVideo): LocalVideoInfo {
    const url = location.href;
    const ytId = extractYouTubeVideoId(url);
    const isYouTube = Boolean(ytId) || location.hostname.toLowerCase().includes('youtube.com');

    if (!video) {
      return {
        found: false,
        url,
        videoId: ytId ?? url,
        title: getVideoTitle(),
        durationSec: 0,
        currentTimeSec: 0,
        paused: true,
        playbackRate: 1,
        isYouTube,
        sourceKind: 'none',
      };
    }

    return {
      found: true,
      url,
      videoId: ytId ?? url,
      title: getVideoTitle(),
      durationSec: Number.isFinite(video.duration) ? video.duration : 0,
      currentTimeSec: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      paused: video.paused,
      playbackRate: video.playbackRate || 1,
      isYouTube,
      sourceKind: isYouTube ? 'youtube' : 'html5',
    };
  }

  function sendDriftSample(): void {
    if (!currentVideo) return;
    postToEngine({
      type: 'drift_sample',
      actualPosition: Number.isFinite(currentVideo.currentTime) ? currentVideo.currentTime : 0,
      paused: currentVideo.paused,
      buffering: isBuffering || currentVideo.readyState < 3,
      seeking: isSeeking || currentVideo.seeking,
      rate: currentVideo.playbackRate || 1,
    });
  }

  function handleVideoPlay(): void {
    if (!currentVideo) return;
    isBuffering = false;
    const now = Date.now();
    if (echoGuard.isApplyingRemote(now) || now < seekTransientSuppressUntil || currentVideo.seeking) {
      return;
    }
    logDebug('local play', currentVideo.currentTime);
    postToEngine({
      type: 'local_video_event',
      event: 'play',
      position: currentVideo.currentTime,
      rate: currentVideo.playbackRate || 1,
      timestamp: now,
    });
  }

  function handleVideoPause(): void {
    if (!currentVideo) return;
    const now = Date.now();
    if (echoGuard.isApplyingRemote(now) || now < seekTransientSuppressUntil || currentVideo.seeking) {
      return;
    }
    logDebug('local pause', currentVideo.currentTime);
    postToEngine({
      type: 'local_video_event',
      event: 'pause',
      position: currentVideo.currentTime,
      rate: currentVideo.playbackRate || 1,
      timestamp: now,
    });
  }

  function handleVideoSeeking(): void {
    isSeeking = true;
    seekTransientSuppressUntil = Date.now() + 250;
  }

  function handleVideoSeeked(): void {
    if (!currentVideo) return;
    isSeeking = false;
    seekTransientSuppressUntil = Date.now() + 200;

    if (echoGuard.isApplyingRemote()) {
      return;
    }

    if (seekDebounceTimer) clearTimeout(seekDebounceTimer);
    seekDebounceTimer = setTimeout(() => {
      if (!currentVideo || echoGuard.isApplyingRemote()) return;
      logDebug('local seeked', currentVideo.currentTime);
      postToEngine({
        type: 'local_video_event',
        event: 'seeked',
        position: currentVideo.currentTime,
        rate: currentVideo.playbackRate || 1,
        timestamp: Date.now(),
      });
    }, LOCAL_SEEK_DEBOUNCE_MS);
  }

  function handleVideoRateChange(): void {
    if (!currentVideo || echoGuard.isApplyingRemote()) return;
    logDebug('local ratechange', currentVideo.playbackRate);
    postToEngine({
      type: 'local_video_event',
      event: 'ratechange',
      position: currentVideo.currentTime,
      rate: currentVideo.playbackRate || 1,
      timestamp: Date.now(),
    });
  }

  function handleVideoWaiting(): void {
    if (!currentVideo) return;
    isBuffering = true;
    if (echoGuard.isApplyingRemote()) return;
    logDebug('local waiting/buffering', currentVideo.currentTime);
    postToEngine({
      type: 'local_video_event',
      event: 'waiting',
      position: currentVideo.currentTime,
      rate: currentVideo.playbackRate || 1,
      timestamp: Date.now(),
    });
  }

  function handleVideoPlaying(): void {
    if (!currentVideo) return;
    isBuffering = false;
    isSeeking = false;
    sendDriftSample();
    if (echoGuard.isApplyingRemote()) return;
    postToEngine({
      type: 'local_video_event',
      event: 'playing',
      position: currentVideo.currentTime,
      rate: currentVideo.playbackRate || 1,
      timestamp: Date.now(),
    });
  }

  function handleVideoCanPlay(): void {
    if (!currentVideo) return;
    if (isBuffering) {
      isBuffering = false;
      if (!echoGuard.isApplyingRemote()) {
        postToEngine({
          type: 'local_video_event',
          event: 'playing',
          position: currentVideo.currentTime,
          rate: currentVideo.playbackRate || 1,
          timestamp: Date.now(),
        });
      }
    }
  }

  function handleLoadedMetadata(): void {
    postToEngine({ type: 'video_state_changed', videoInfo: getLocalVideoInfo(currentVideo) });
  }

  function attachVideo(video: HTMLVideoElement): void {
    if (currentVideo === video) return;
    detachVideo();
    currentVideo = video;
    isBuffering = video.readyState < 3 && !video.paused;
    isSeeking = video.seeking;

    video.addEventListener('play', handleVideoPlay);
    video.addEventListener('pause', handleVideoPause);
    video.addEventListener('seeking', handleVideoSeeking);
    video.addEventListener('seeked', handleVideoSeeked);
    video.addEventListener('ratechange', handleVideoRateChange);
    video.addEventListener('waiting', handleVideoWaiting);
    video.addEventListener('playing', handleVideoPlaying);
    video.addEventListener('canplay', handleVideoCanPlay);
    video.addEventListener('loadedmetadata', handleLoadedMetadata);

    logDebug('Attached to video element', getLocalVideoInfo(video));
    postToEngine({ type: 'content_ready', videoInfo: getLocalVideoInfo(video) });
  }

  function detachVideo(): void {
    if (!currentVideo) return;
    currentVideo.removeEventListener('play', handleVideoPlay);
    currentVideo.removeEventListener('pause', handleVideoPause);
    currentVideo.removeEventListener('seeking', handleVideoSeeking);
    currentVideo.removeEventListener('seeked', handleVideoSeeked);
    currentVideo.removeEventListener('ratechange', handleVideoRateChange);
    currentVideo.removeEventListener('waiting', handleVideoWaiting);
    currentVideo.removeEventListener('playing', handleVideoPlaying);
    currentVideo.removeEventListener('canplay', handleVideoCanPlay);
    currentVideo.removeEventListener('loadedmetadata', handleLoadedMetadata);
    currentVideo = null;
  }

  function applyRemoteCommand(msg: Extract<EngineToContentMessage, { type: 'apply_remote_command' }>): void {
    const video = currentVideo ?? findPrimaryVideo();
    if (!video) return;
    if (currentVideo !== video) attachVideo(video);

    if (msg.command === 'adjust_rate' || msg.command === 'restore_rate') {
      if (typeof msg.rate === 'number' && Math.abs(video.playbackRate - msg.rate) > 0.001) {
        echoGuard.markRemoteAction(msg.actionId, 250);
        video.playbackRate = msg.rate;
      }
      return;
    }

    if (msg.command === 'hard_seek') {
      if (typeof msg.position === 'number') {
        echoGuard.markRemoteAction(msg.actionId);
        video.currentTime = msg.position;
      }
      if (typeof msg.rate === 'number') {
        echoGuard.markRemoteAction(msg.actionId);
        video.playbackRate = msg.rate;
      }
      return;
    }

    if (msg.command === 'pause') {
      cancelScheduledAction?.();
      cancelScheduledAction = null;
      echoGuard.markRemoteAction(msg.actionId);
      if (!video.paused) {
        video.pause();
      }
      if (typeof msg.position === 'number' && Math.abs(video.currentTime - msg.position) > 0.05) {
        video.currentTime = msg.position;
      }
      return;
    }

    if (msg.command === 'rate') {
      echoGuard.markRemoteAction(msg.actionId);
      if (typeof msg.rate === 'number') {
        video.playbackRate = msg.rate;
      }
      return;
    }

    if (msg.command === 'play' || msg.command === 'seek') {
      cancelScheduledAction?.();
      const targetPos = msg.position ?? video.currentTime;
      const executeAt = msg.executeAt ?? Date.now() + msg.offsetMs;
      const getServerNow = () => Date.now() + msg.offsetMs;

      // Pre-seek slightly ahead if paused or far away so playback starts cleanly at executeAt
      if (Math.abs(video.currentTime - targetPos) > 0.12) {
        echoGuard.markRemoteAction(msg.actionId);
        video.currentTime = targetPos;
      }

      cancelScheduledAction = scheduleAtServerTime(executeAt, getServerNow, () => {
        if (!currentVideo) return;
        echoGuard.markRemoteAction(msg.actionId);
        const lateSec = Math.max(0, (getServerNow() - executeAt) / 1000);
        const compensatedPos = targetPos + lateSec * (currentVideo.playbackRate || 1);
        if (Math.abs(currentVideo.currentTime - compensatedPos) > 0.08) {
          currentVideo.currentTime = compensatedPos;
        }
        if (msg.command === 'play' && currentVideo.paused) {
          currentVideo.play().catch((err) => {
            logDebug('Autoplay blocked; waiting for user interaction', err);
          });
        }
      });
    }
  }

  function handleEngineMessage(msg: EngineToContentMessage): void {
    if (msg.type === 'request_video_info') {
      const video = findPrimaryVideo();
      if (video && video !== currentVideo) attachVideo(video);
      postToEngine({ type: 'video_state_changed', videoInfo: getLocalVideoInfo(video) });
      return;
    }
    if (msg.type === 'capture_frame') {
      const video = currentVideo ?? findPrimaryVideo();
      if (!video) {
        postToEngine({ type: 'frame_captured', timestampSec: 0, error: 'No video element found on this page.' });
        return;
      }
      const ts = Math.floor(Number.isFinite(video.currentTime) ? video.currentTime : 0);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          postToEngine({ type: 'frame_captured', timestampSec: ts, error: 'Canvas unavailable.' });
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        postToEngine({ type: 'frame_captured', dataUrl, timestampSec: ts });
      } catch {
        postToEngine({
          type: 'frame_captured',
          timestampSec: ts,
          error: 'Video host blocks frame capture (CORS).',
        });
      }
      return;
    }
    if (msg.type === 'set_debug') {
      debugMode = msg.debugMode;
      return;
    }
    if (msg.type === 'apply_remote_command') {
      applyRemoteCommand(msg);
    }
  }

  function connectPort(): void {
    try {
      port = chrome.runtime.connect({ name: 'studysync-content' });
      port.onMessage.addListener(handleEngineMessage);
      port.onDisconnect.addListener(() => {
        port = null;
        setTimeout(connectPort, 1000);
      });
      postToEngine({ type: 'content_ready', videoInfo: getLocalVideoInfo(findPrimaryVideo()) });
    } catch {
      setTimeout(connectPort, 1500);
    }
  }

  function scanForVideo(): void {
    const found = findPrimaryVideo();
    if (found && found !== currentVideo) {
      attachVideo(found);
    } else if (location.href !== lastUrl) {
      lastUrl = location.href;
      postToEngine({ type: 'video_state_changed', videoInfo: getLocalVideoInfo(currentVideo) });
    }
  }

  const observer = new MutationObserver(() => {
    scanForVideo();
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('yt-navigate-finish', () => {
    setTimeout(scanForVideo, 250);
  });
  window.addEventListener('popstate', () => {
    setTimeout(scanForVideo, 250);
  });

  connectPort();
  scanForVideo();

  driftTimer = setInterval(sendDriftSample, 1000);
  videoPollTimer = setInterval(scanForVideo, 2500);

  window.addEventListener('beforeunload', () => {
    if (driftTimer) clearInterval(driftTimer);
    if (videoPollTimer) clearInterval(videoPollTimer);
    observer.disconnect();
    detachVideo();
  });
}
