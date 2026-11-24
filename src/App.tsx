import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  Check,
  CheckSquare,
  Copy,
  Download,
  Link2,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Square,
  Sun,
  X,
} from 'lucide-react';
import {
  buildMarkdownExport,
  formatTimestamp,
  formatTypingStatus,
  isSafeHttpUrl,
  isSafeThumbnailDataUrl,
} from '../extension/src/shared/sanitize.ts';
import { createActionId } from '../extension/src/shared/syncEngine.ts';
import type { ReactionEmoji } from '../extension/src/shared/types.ts';
import { LectureCanvasPlayer } from './components/LectureCanvasPlayer.tsx';
import { getDefaultWsUrl, useStudySyncClient } from './hooks/useStudySyncClient.ts';

type PanelTab = 'notes' | 'doubts' | 'chat' | 'summary';

const AVATAR_COLORS = ['#6d4aff', '#0ea5e9', '#ec4899', '#f59e0b', '#10b981', '#8b5cf6'];
const REACTIONS: ReactionEmoji[] = ['👍', '💡', '❓', '🔥'];

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [displayName, setDisplayName] = useState('You');
  const [joinCode, setJoinCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '';
  });
  const [customVideoUrl, setCustomVideoUrl] = useState('');
  const [customVideoTitle, setCustomVideoTitle] = useState('Lecture 7 · Binary Trees Explained');
  const [showVideoPicker, setShowVideoPicker] = useState(false);

  const [activeTab, setActiveTab] = useState<PanelTab>('notes');
  const [composeText, setComposeText] = useState('');
  const [pendingThumbnail, setPendingThumbnail] = useState<{
    dataUrl: string;
    timestampSec: number;
  } | null>(null);
  const [anonymousDoubt, setAnonymousDoubt] = useState(true);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [checkedChecklist, setCheckedChecklist] = useState<Record<number, boolean>>({});
  const [reactionBursts, setReactionBursts] = useState<Record<string, number>>({});

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lectureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const composeInputRef = useRef<HTMLTextAreaElement | null>(null);
  const isTypingRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevReactionCountsRef = useRef<Map<string, number>>(new Map());
  const reactionBurstTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const recentLocalReactionBurstsRef = useRef<Map<string, number>>(new Map());
  const [videoDurationSec, setVideoDurationSec] = useState(480);

  // Determine whether the active room uses a direct HTML5 video URL
  const [activeRoomVideoUrl, setActiveRoomVideoUrl] = useState('');
  const hasExternalVideo = Boolean(activeRoomVideoUrl && isSafeHttpUrl(activeRoomVideoUrl));

  const sync = useStudySyncClient({
    videoRef,
    hasExternalVideo,
    defaultDurationSec: videoDurationSec,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const url = sync.snapshot?.state.videoUrl ?? '';
    setActiveRoomVideoUrl(url);
    if (sync.snapshot?.state.durationSec && sync.snapshot.state.durationSec > 0) {
      setVideoDurationSec(sync.snapshot.state.durationSec);
    }
  }, [sync.snapshot?.state.videoUrl, sync.snapshot?.state.durationSec]);

  function clearLocalTyping() {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      sync.setTypingStatus(false);
    }
  }

  useEffect(() => {
    if (activeTab !== 'chat') {
      clearLocalTyping();
    }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      for (const timer of reactionBurstTimersRef.current.values()) {
        clearTimeout(timer);
      }
      reactionBurstTimersRef.current.clear();
    };
  }, []);

  function triggerReactionBurst(messageId: string, emoji: ReactionEmoji, isLocalClick = false) {
    const key = `${messageId}:${emoji}`;
    if (isLocalClick) {
      recentLocalReactionBurstsRef.current.set(key, Date.now());
    }
    setReactionBursts((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
    const existing = reactionBurstTimersRef.current.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      reactionBurstTimersRef.current.delete(key);
      setReactionBursts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 720);
    reactionBurstTimersRef.current.set(key, timer);
  }

  useEffect(() => {
    const chatMessages = sync.snapshot?.chat ?? [];
    const prevCounts = prevReactionCountsRef.current;
    const nextCounts = new Map<string, number>();
    const increased: Array<{ messageId: string; emoji: ReactionEmoji }> = [];

    for (const msg of chatMessages) {
      for (const emoji of REACTIONS) {
        const key = `${msg.id}:${emoji}`;
        const count = msg.reactions[emoji]?.length ?? 0;
        nextCounts.set(key, count);
        const prev = prevCounts.get(key);
        if (prev !== undefined && count > prev) {
          const localAt = recentLocalReactionBurstsRef.current.get(key);
          if (localAt && Date.now() - localAt < 600) {
            recentLocalReactionBurstsRef.current.delete(key);
          } else {
            increased.push({ messageId: msg.id, emoji });
          }
        }
      }
    }

    prevReactionCountsRef.current = nextCounts;
    for (const item of increased) {
      triggerReactionBurst(item.messageId, item.emoji);
    }
  }, [sync.snapshot?.chat]);

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  function handleCreateRoom() {
    setSessionEnded(false);
    sync.joinOrCreate({
      name: displayName,
      serverUrl: getDefaultWsUrl(),
      videoTitle: customVideoTitle.trim() || 'Lecture 7 · Binary Trees Explained',
      videoUrl: isSafeHttpUrl(customVideoUrl.trim()) ? customVideoUrl.trim() : '',
    });
  }

  function handleJoinRoom(e: FormEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 6) return;
    setSessionEnded(false);
    sync.joinOrCreate({
      name: displayName,
      roomCode: code,
      serverUrl: getDefaultWsUrl(),
    });
  }

  function handleCopyInvite() {
    if (!sync.snapshot) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', sync.snapshot.roomCode);
    navigator.clipboard?.writeText(sync.snapshot.roomCode).catch(() => {});
    window.history.replaceState({}, '', url.toString());
    setCopiedInvite(true);
    sync.showToast(`Room ${sync.snapshot.roomCode} copied`);
    setTimeout(() => setCopiedInvite(false), 1800);
  }

  function handleCaptureFrame() {
    if (!sync.snapshot) return;
    const sourceEl: HTMLVideoElement | HTMLCanvasElement | null = hasExternalVideo
      ? videoRef.current
      : lectureCanvasRef.current;

    if (!sourceEl) {
      sync.showToast('No active video frame available');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      ctx.drawImage(sourceEl, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
      const ts = Math.floor(sync.currentTimeSec);
      setPendingThumbnail({ dataUrl, timestampSec: ts });
      setActiveTab('notes');
      sync.showToast(`Captured frame at ${formatTimestamp(ts)}`);
      setTimeout(() => composeInputRef.current?.focus(), 0);
    } catch {
      sync.showToast('External video host blocks frame capture (CORS)');
    }
  }

  function handleSaveNote() {
    if (!sync.snapshot) return;
    const text = composeText.trim() || (pendingThumbnail ? 'Visual frame reference' : '');
    if (!text) {
      sync.showToast('Write a quick thought first');
      return;
    }
    if (activeTab === 'chat') {
      clearLocalTyping();
      sync.sendChat(text);
      setComposeText('');
      return;
    }
    const targetTs = pendingThumbnail ? pendingThumbnail.timestampSec : Math.floor(sync.currentTimeSec);
    sync.addNote(targetTs, text, pendingThumbnail?.dataUrl);
    setComposeText('');
    setPendingThumbnail(null);
    setActiveTab('notes');
    sync.showToast(`Note saved at ${formatTimestamp(targetTs)}`);
  }

  function handleFlagDoubt() {
    if (!sync.snapshot) return;
    const text = composeText.trim() || 'Lost me here, can we revisit?';
    sync.addFlag(Math.floor(sync.currentTimeSec), text, anonymousDoubt);
    setComposeText('');
    setActiveTab('doubts');
    sync.showToast(
      anonymousDoubt ? 'Doubt flagged anonymously' : `Doubt flagged at ${formatTimestamp(sync.currentTimeSec)}`
    );
  }

  function handleEndAndSummarize() {
    if (!sync.snapshot) return;
    setSessionEnded(true);
    sync.pauseRoom();
    setActiveTab('summary');
    sync.requestSummary(true);
  }

  function handleExportMarkdown() {
    if (!sync.snapshot) return;
    const md = buildMarkdownExport(sync.snapshot);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studysync-${sync.snapshot.roomCode.toLowerCase()}-notes.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    sync.showToast('Exported Markdown notes');
  }

  const snapshot = sync.snapshot;
  const durationSec = snapshot?.state.durationSec || videoDurationSec || 480;
  const selfMember = snapshot?.members.find((m) => m.id === snapshot.selfId);
  const isHost = Boolean(selfMember?.isHost);
  const canControl = Boolean(snapshot && (snapshot.settings.controlMode === 'everyone' || isHost));

  const sortedNotes = snapshot
    ? [...snapshot.notes].sort((a, b) => a.timestampSec - b.timestampSec)
    : [];
  const sortedFlags = snapshot
    ? [...snapshot.flags].sort((a, b) => a.timestampSec - b.timestampSec)
    : [];

  return (
    <div className="min-h-screen relative">
      <div className="aurora" />
      <div className="blob blob-1" />
      <div className="blob blob-2" />

      {/* Top Navigation when in lobby, or full workspace when connected */}
      {!snapshot ? (
        <div className="max-w-5xl mx-auto px-5 py-6 space-y-8">
          <header className="glass-surface px-5 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 font-bold tracking-tight">
              <span
                className="w-9 h-9 rounded-[11px] flex items-center justify-center text-white"
                style={{ background: 'linear-gradient(135deg, var(--acc), var(--acc2))' }}
                aria-hidden="true"
              >
                <RefreshCw className="w-4 h-4" />
              </span>
              <span>StudySync</span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="glass-btn glass-elevated rounded-full px-4 min-h-[44px] inline-flex items-center gap-2 text-sm font-medium cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </header>

          <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 glass-surface p-7 space-y-5">
              <div className="space-y-2">
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight [text-wrap:balance]">
                  Watch lectures together in sub-80ms sync
                </h1>
                <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--mute)' }}>
                  Join a room with classmates to synchronize playback over raw WebSockets with NTP
                  clock calibration, share timestamped notes, flag confusing moments anonymously,
                  and generate a Gemini AI revision summary at the end.
                </p>
              </div>

              {sync.lastError && (
                <div
                  role="alert"
                  className="rounded-2xl px-4 py-3 text-sm font-medium border border-rose-500/40 bg-rose-500/10 text-rose-500"
                >
                  {sync.lastError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="lobby-name" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                    Your Name
                  </label>
                  <input
                    id="lobby-name"
                    type="text"
                    maxLength={32}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Aarav"
                    className="glass-input glass-elevated w-full rounded-2xl px-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="lobby-title" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                    Session Title
                  </label>
                  <input
                    id="lobby-title"
                    type="text"
                    maxLength={120}
                    value={customVideoTitle}
                    onChange={(e) => setCustomVideoTitle(e.target.value)}
                    className="glass-input glass-elevated w-full rounded-2xl px-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="lobby-video-url" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                  Direct MP4 / WebM Video URL (optional — leave blank for built-in Binary Trees lecture)
                </label>
                <input
                  id="lobby-video-url"
                  type="url"
                  value={customVideoUrl}
                  onChange={(e) => setCustomVideoUrl(e.target.value)}
                  placeholder="https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4"
                  className="glass-input glass-elevated w-full rounded-2xl px-4 py-2.5 text-sm font-mono min-h-[44px]"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <button
                  type="button"
                  disabled={sync.phase === 'connecting' || !displayName.trim()}
                  onClick={handleCreateRoom}
                  className="glass-btn flex-1 rounded-2xl px-5 min-h-[48px] text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, var(--acc), #8d6bff)' }}
                >
                  {sync.phase === 'connecting' ? 'Connecting...' : 'Create Study Room'}
                </button>

                <form onSubmit={handleJoinRoom} className="flex gap-2 flex-1">
                  <input
                    type="text"
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) =>
                      setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                    }
                    placeholder="6-CHAR CODE"
                    aria-label="6-character room code"
                    className="glass-input glass-elevated flex-1 min-w-0 rounded-2xl px-4 text-sm font-mono tracking-widest uppercase min-h-[48px]"
                  />
                  <button
                    type="submit"
                    disabled={
                      sync.phase === 'connecting' ||
                      joinCode.trim().length !== 6 ||
                      !displayName.trim()
                    }
                    className="glass-btn glass-elevated rounded-2xl px-5 min-h-[48px] text-sm font-semibold cursor-pointer disabled:opacity-45"
                  >
                    Join
                  </button>
                </form>
              </div>
            </section>

            <aside className="lg:col-span-5 glass-surface p-6 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                What’s wired to the backend
              </h2>
              <ul className="space-y-3 text-sm">
                <li className="glass-elevated rounded-2xl p-3.5">
                  <strong className="block text-sm">8-Round NTP + Drift Hysteresis</strong>
                  <span className="text-xs" style={{ color: 'var(--mute)' }}>
                    Real WebSocket <code className="font-mono">/ws</code> with{' '}
                    <code className="font-mono">TCP_NODELAY</code>, scheduled{' '}
                    <code className="font-mono">executeAt</code>, and smooth rate correction.
                  </span>
                </li>
                <li className="glass-elevated rounded-2xl p-3.5">
                  <strong className="block text-sm">Shared Notes &amp; Anonymous Doubts</strong>
                  <span className="text-xs" style={{ color: 'var(--mute)' }}>
                    Timestamp markers appear live on the video track with &ldquo;Me too&rdquo;
                    doubt upvotes and Markdown export.
                  </span>
                </li>
                <li className="glass-elevated rounded-2xl p-3.5">
                  <strong className="block text-sm">Server-Side Gemini AI Summary</strong>
                  <span className="text-xs" style={{ color: 'var(--mute)' }}>
                    Click <strong>End</strong> inside any room to synthesize notes, doubt hotspots,
                    and a revision checklist.
                  </span>
                </li>
              </ul>
            </aside>
          </main>
        </div>
      ) : (
        <div className="max-w-[1200px] mx-auto p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-5 min-h-screen items-start">
          {/* Left Stage */}
          <main className="flex flex-col gap-4 min-w-0">
            <header className="glass-surface px-4 py-3 flex items-center justify-between gap-2.5 flex-wrap">
              <div className="flex items-center gap-2.5 font-bold tracking-tight">
                <span
                  className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center text-white shrink-0"
                  style={{ background: 'linear-gradient(135deg, var(--acc), var(--acc2))' }}
                  aria-hidden="true"
                >
                  <RefreshCw className="w-4 h-4" />
                </span>
                <span>StudySync</span>
                <span
                  className="text-xs font-medium ml-1 inline-flex items-center gap-1.5"
                  style={{ color: 'var(--mute)' }}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{
                      background:
                        sync.metrics.health === 'green'
                          ? 'var(--ok)'
                          : sync.metrics.health === 'yellow'
                            ? 'var(--warn)'
                            : '#e11d48',
                    }}
                    aria-hidden="true"
                  />
                  {sync.metrics.healthLabel}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  aria-label="Copy invite code"
                  className="glass-btn glass-elevated rounded-full px-3.5 min-h-[44px] inline-flex items-center gap-2 text-sm cursor-pointer"
                >
                  {copiedInvite ? (
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--ok)' }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Room <b>{snapshot.roomCode}</b>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowVideoPicker((v) => !v)}
                  className="glass-btn glass-elevated rounded-full px-3.5 min-h-[44px] inline-flex items-center gap-1.5 text-sm cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Video</span>
                </button>

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Toggle light or dark theme"
                  className="glass-btn glass-elevated rounded-full px-3.5 min-h-[44px] inline-flex items-center gap-1.5 text-sm cursor-pointer"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>Theme</span>
                </button>

                <button
                  type="button"
                  onClick={sync.leaveRoom}
                  aria-label="Leave room"
                  className="glass-btn glass-elevated rounded-full px-3.5 min-h-[44px] inline-flex items-center gap-1.5 text-sm cursor-pointer text-rose-500"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Leave</span>
                </button>
              </div>
            </header>

            {showVideoPicker && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleanUrl = customVideoUrl.trim();
                  if (cleanUrl && !isSafeHttpUrl(cleanUrl)) {
                    sync.showToast('Only http:// or https:// video URLs are allowed');
                    return;
                  }
                  sync.updateVideo(
                    cleanUrl,
                    customVideoTitle.trim() || 'Shared Lecture Video',
                    durationSec
                  );
                  setShowVideoPicker(false);
                  sync.showToast('Updated room video');
                }}
                className="glass-surface p-4 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center"
              >
                <input
                  type="text"
                  value={customVideoTitle}
                  onChange={(e) => setCustomVideoTitle(e.target.value)}
                  placeholder="Lecture title"
                  className="glass-input glass-elevated rounded-xl px-3 py-2 text-xs min-h-[40px] sm:w-48"
                />
                <input
                  type="url"
                  value={customVideoUrl}
                  onChange={(e) => setCustomVideoUrl(e.target.value)}
                  placeholder="Optional MP4/WebM URL (blank = interactive lecture)"
                  className="glass-input glass-elevated flex-1 rounded-xl px-3 py-2 text-xs font-mono min-h-[40px]"
                />
                <button
                  type="submit"
                  className="glass-btn rounded-xl px-4 min-h-[40px] text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, var(--acc), #8d6bff)' }}
                >
                  Apply
                </button>
              </form>
            )}

            {/* Shared Lecture Video Stage */}
            <section
              aria-label="Shared lecture video"
              className="relative aspect-video rounded-[24px] overflow-hidden grid place-items-center text-white"
              style={{
                border: '1px solid var(--line)',
                boxShadow: 'var(--sh)',
                background: 'linear-gradient(135deg,#2b1b6b,#0e3a5a 60%,#6b1f4a)',
              }}
            >
              {hasExternalVideo ? (
                <video
                  ref={videoRef}
                  src={activeRoomVideoUrl}
                  playsInline
                  className="absolute inset-0 h-full w-full object-cover bg-black"
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) setVideoDurationSec(dur);
                  }}
                  onPlay={() => {
                    if (sync.echoGuard.isApplyingRemote() || !canControl) return;
                    sync.sendWs({
                      type: 'play',
                      position: videoRef.current?.currentTime ?? 0,
                      actionId: createActionId(),
                      version: snapshot.state.version,
                    });
                  }}
                  onPause={() => {
                    if (sync.echoGuard.isApplyingRemote() || !canControl) return;
                    sync.sendWs({
                      type: 'pause',
                      position: videoRef.current?.currentTime ?? 0,
                      actionId: createActionId(),
                      version: snapshot.state.version,
                    });
                  }}
                  onWaiting={() => {
                    sync.sendWs({
                      type: 'buffering',
                      buffering: true,
                      position: videoRef.current?.currentTime ?? 0,
                    });
                  }}
                  onPlaying={() => {
                    sync.sendWs({
                      type: 'buffering',
                      buffering: false,
                      position: videoRef.current?.currentTime ?? 0,
                    });
                  }}
                />
              ) : (
                <LectureCanvasPlayer
                  currentTimeSec={sync.currentTimeSec}
                  durationSec={durationSec}
                  paused={snapshot.state.paused}
                  title={snapshot.state.videoTitle}
                  canvasRef={lectureCanvasRef}
                />
              )}

              <div className="absolute top-3.5 left-4 z-10 text-sm opacity-90 font-medium drop-shadow">
                {snapshot.state.videoTitle}
              </div>

              <button
                type="button"
                disabled={!canControl || sessionEnded}
                onClick={sync.togglePlayPause}
                aria-label="Play or pause for everyone"
                className="glass-btn z-10 w-[76px] h-[76px] rounded-full flex items-center justify-center text-white cursor-pointer disabled:opacity-50"
                style={{
                  background: 'rgba(255,255,255,0.22)',
                  backdropFilter: 'blur(12px)',
                  border: '1px solid rgba(255,255,255,0.5)',
                }}
              >
                {snapshot.state.paused ? (
                  <Play className="w-7 h-7 fill-current ml-0.5" />
                ) : (
                  <Pause className="w-7 h-7 fill-current" />
                )}
              </button>

              {/* Bottom glass track bar with note & doubt markers */}
              <div
                className="absolute left-3.5 right-3.5 bottom-3.5 z-10 px-3.5 py-2 rounded-2xl flex items-center gap-3 text-[13px] tabular-nums"
                style={{
                  background: 'rgba(0,0,0,0.42)',
                  backdropFilter: 'blur(14px)',
                }}
              >
                <span>{formatTimestamp(sync.currentTimeSec)}</span>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Seek lecture timeline"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(durationSec)}
                  aria-valuenow={Math.round(sync.currentTimeSec)}
                  onClick={(e) => {
                    if (!canControl) {
                      sync.showToast('Only the host can seek right now');
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                    const target = Math.floor(ratio * durationSec);
                    sync.seekRoom(target);
                    sync.showToast(`Jumped to ${formatTimestamp(target)} for all`);
                  }}
                  onKeyDown={(e) => {
                    if (!canControl) return;
                    if (e.key === 'ArrowRight') sync.seekRoom(sync.currentTimeSec + 5);
                    if (e.key === 'ArrowLeft') sync.seekRoom(sync.currentTimeSec - 5);
                  }}
                  className="flex-1 h-2 rounded-full relative cursor-pointer"
                  style={{ background: 'rgba(255,255,255,0.25)' }}
                >
                  <div
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{
                      width: `${Math.min(100, (sync.currentTimeSec / durationSec) * 100)}%`,
                      background: 'linear-gradient(90deg, var(--acc), var(--acc2))',
                    }}
                  />
                  {sortedNotes.map((n) => (
                    <span
                      key={n.id}
                      title={`Note at ${formatTimestamp(n.timestampSec)}`}
                      className="absolute -top-1 w-1 h-4 rounded-sm bg-white pointer-events-none"
                      style={{ left: `${Math.min(99, (n.timestampSec / durationSec) * 100)}%` }}
                    />
                  ))}
                  {sortedFlags.map((f) => (
                    <span
                      key={f.id}
                      title={`Doubt at ${formatTimestamp(f.timestampSec)}`}
                      className="absolute -top-1 w-1 h-4 rounded-sm pointer-events-none"
                      style={{
                        left: `${Math.min(99, (f.timestampSec / durationSec) * 100)}%`,
                        background: '#ffd166',
                      }}
                    />
                  ))}
                </div>
                <span>{formatTimestamp(durationSec)}</span>
                <button
                  type="button"
                  onClick={handleCaptureFrame}
                  title="Capture current frame for note"
                  aria-label="Capture current frame as thumbnail for note"
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold text-white/95 hover:bg-white/20 transition-colors cursor-pointer min-h-[32px] shrink-0"
                  style={{ background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.25)' }}
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Snap frame</span>
                </button>
              </div>
            </section>

            {/* Sync quality & Room Members cards */}
            <div className="flex flex-wrap gap-3">
              <div className="glass-surface p-4 flex-1 min-w-[230px] space-y-2">
                <h3
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--mute)' }}
                >
                  Sync quality
                </h3>
                <div className="text-[32px] font-bold leading-tight tabular-nums">
                  ±{Math.abs(sync.metrics.driftMs)} ms
                </div>
                <p className="text-sm" style={{ color: 'var(--mute)' }}>
                  {sessionEnded
                    ? 'Session ended.'
                    : snapshot.state.paused
                      ? 'Paused for everyone.'
                      : Math.abs(sync.metrics.driftMs) > 120
                        ? 'Someone’s drifting. Tap resync.'
                        : 'Everyone’s in step. Nice.'}
                </p>
                <div className="text-xs font-mono tabular-nums" style={{ color: 'var(--mute)' }}>
                  RTT {sync.metrics.rttMs !== null ? `${Math.round(sync.metrics.rttMs)}ms` : '—'} ·
                  Offset {sync.metrics.offsetMs >= 0 ? `+${sync.metrics.offsetMs}` : sync.metrics.offsetMs}ms
                </div>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={sync.resyncRoom}
                  className="glass-btn glass-elevated w-full rounded-[14px] px-3.5 min-h-[44px] text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  Resync everyone
                </button>
              </div>

              <div className="glass-surface p-4 flex-1 min-w-[250px] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3
                    className="text-xs font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--mute)' }}
                  >
                    In this room ({snapshot.members.length})
                  </h3>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() =>
                        sync.updateSettings({
                          controlMode:
                            snapshot.settings.controlMode === 'everyone' ? 'host-only' : 'everyone',
                        })
                      }
                      className="text-xs font-medium underline cursor-pointer min-h-0"
                      style={{ color: 'var(--acc)' }}
                    >
                      {snapshot.settings.controlMode === 'everyone'
                        ? 'Control: Everyone'
                        : 'Control: Host only'}
                    </button>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                  {snapshot.members.map((member, idx) => {
                    const isSelf = member.id === snapshot.selfId;
                    const bg = AVATAR_COLORS[idx % AVATAR_COLORS.length];
                    return (
                      <div
                        key={member.id}
                        className="flex items-center gap-2.5 px-2 py-1.5 rounded-[14px] hover:bg-white/10 transition-colors"
                      >
                        <span
                          className="w-9 h-9 rounded-full grid place-items-center font-bold text-sm text-white shrink-0"
                          style={{ background: bg }}
                        >
                          {member.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="text-sm font-medium truncate">
                          {member.name}
                          {isSelf ? ' (You)' : ''}
                        </span>
                        <small
                          className="ml-auto text-[13px] tabular-nums shrink-0"
                          style={{ color: 'var(--mute)' }}
                        >
                          {member.buffering
                            ? 'buffering'
                            : member.isHost
                              ? 'host'
                              : member.rttMs > 0
                                ? `±${member.rttMs} ms`
                                : 'ready'}
                        </small>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </main>

          {/* Right Glass Study Panel */}
          <aside
            aria-label="Study panel"
            className="glass-surface flex flex-col overflow-hidden lg:sticky lg:top-5 lg:max-h-[calc(100vh-40px)] min-h-[540px]"
          >
            {/* Tabs */}
            <div
              role="tablist"
              className="flex gap-1 p-2"
              style={{
                background: 'var(--glass)',
                borderBottom: '1px solid var(--line)',
              }}
            >
              {(
                [
                  { id: 'notes', label: 'Notes', count: sortedNotes.length },
                  { id: 'doubts', label: 'Doubts', count: sortedFlags.length },
                  { id: 'chat', label: 'Chat', count: snapshot.chat.length },
                  { id: 'summary', label: 'Summary' },
                ] as const
              ).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`glass-btn flex-1 rounded-[14px] text-[13px] font-semibold min-h-[44px] cursor-pointer px-1 ${
                      selected ? 'glass-elevated' : ''
                    }`}
                    style={{ color: selected ? 'var(--ink)' : 'var(--mute)' }}
                  >
                    {tab.label}
                    {'count' in tab && typeof tab.count === 'number' && (
                      <span
                        className="ml-1 rounded-full text-[11px] px-1.5 py-0.5 text-white tabular-nums"
                        style={{ background: 'var(--acc)' }}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Active Tab Content */}
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {activeTab === 'notes' && (
                <>
                  {sortedNotes.length > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleExportMarkdown}
                        className="glass-btn glass-elevated rounded-full px-3 min-h-[34px] inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export .md
                      </button>
                    </div>
                  )}
                  {sortedNotes.length === 0 ? (
                    <div className="text-center py-8 px-3 text-sm" style={{ color: 'var(--mute)' }}>
                      No notes yet.
                      <br />
                      Pause on something interesting and jot it down.
                    </div>
                  ) : (
                    sortedNotes.map((note) => (
                      <div key={note.id} className="glass-elevated rounded-2xl p-3.5 space-y-2">
                        <div className="flex items-start gap-2.5">
                          {isSafeThumbnailDataUrl(note.thumbnailDataUrl) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (canControl) {
                                  sync.seekRoom(note.timestampSec);
                                  sync.showToast(`Everyone jumped to ${formatTimestamp(note.timestampSec)}`);
                                }
                              }}
                              title={`Jump to ${formatTimestamp(note.timestampSec)}`}
                              className="shrink-0 rounded-xl overflow-hidden border border-white/20 cursor-pointer min-h-0"
                            >
                              <img
                                src={note.thumbnailDataUrl}
                                alt={`Captured frame at ${formatTimestamp(note.timestampSec)}`}
                                className="w-20 h-[45px] object-cover block"
                              />
                            </button>
                          )}
                          <div className="text-sm leading-relaxed min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (canControl) {
                                  sync.seekRoom(note.timestampSec);
                                  sync.showToast(`Everyone jumped to ${formatTimestamp(note.timestampSec)}`);
                                }
                              }}
                              className="font-bold text-xs rounded-lg px-2 py-0.5 mr-1.5 min-h-0 cursor-pointer tabular-nums"
                              style={{
                                color: 'var(--acc)',
                                background: 'rgba(109, 74, 255, 0.14)',
                              }}
                            >
                              {formatTimestamp(note.timestampSec)}
                            </button>
                            <span className="break-words">{note.text}</span>
                          </div>
                        </div>
                        <div className="text-xs" style={{ color: 'var(--mute)' }}>
                          {note.authorName}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}

              {activeTab === 'doubts' && (
                <>
                  {sortedFlags.length === 0 ? (
                    <div className="text-center py-8 px-3 text-sm" style={{ color: 'var(--mute)' }}>
                      No doubts flagged.
                      <br />
                      Confused? Flag it, no one has to know who.
                    </div>
                  ) : (
                    sortedFlags.map((flag) => {
                      const meToo = flag.upvoterIds.includes(snapshot.selfId);
                      return (
                        <div
                          key={flag.id}
                          className="glass-elevated rounded-2xl p-3.5 space-y-2"
                          style={{ borderLeft: '4px solid var(--warn)' }}
                        >
                          <div className="text-sm leading-relaxed">
                            <button
                              type="button"
                              onClick={() => {
                                if (canControl) {
                                  sync.seekRoom(flag.timestampSec);
                                  sync.showToast(`Everyone jumped to ${formatTimestamp(flag.timestampSec)}`);
                                }
                              }}
                              className="font-bold text-xs rounded-lg px-2 py-0.5 mr-1.5 min-h-0 cursor-pointer tabular-nums"
                              style={{
                                color: 'var(--acc)',
                                background: 'rgba(109, 74, 255, 0.14)',
                              }}
                            >
                              {formatTimestamp(flag.timestampSec)}
                            </button>
                            <span>{flag.topic || 'Lost me here, can we revisit?'}</span>
                          </div>
                          <div
                            className="flex items-center gap-2.5 text-xs"
                            style={{ color: 'var(--mute)' }}
                          >
                            <span>{flag.authorName}</span>
                            <button
                              type="button"
                              aria-pressed={meToo}
                              onClick={() => sync.upvoteFlag(flag.id)}
                              className="glass-btn rounded-full px-2.5 min-h-[32px] text-xs font-medium cursor-pointer tabular-nums"
                              style={{
                                background: meToo ? 'var(--acc)' : 'var(--glass)',
                                color: meToo ? '#fff' : 'var(--ink)',
                                border: '1px solid var(--line)',
                              }}
                            >
                              Me too · {Math.max(1, flag.upvoterIds.length)}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {activeTab === 'chat' && (
                <>
                  {snapshot.chat.length === 0 ? (
                    <div className="text-center py-8 px-3 text-sm" style={{ color: 'var(--mute)' }}>
                      No messages yet. Say hello to your study group.
                    </div>
                  ) : (
                    snapshot.chat.map((msg) => (
                      <div key={msg.id} className="glass-elevated rounded-2xl p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-xs" style={{ color: 'var(--mute)' }}>
                          <strong style={{ color: 'var(--ink)' }}>{msg.authorName}</strong>
                          <span className="tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed">{msg.text}</p>
                        <div className="flex flex-wrap gap-1">
                          {REACTIONS.map((emoji) => {
                            const list = msg.reactions[emoji] ?? [];
                            const active = list.includes(snapshot.selfId);
                            const burstSeq = reactionBursts[`${msg.id}:${emoji}`];
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  if (!active) {
                                    triggerReactionBurst(msg.id, emoji, true);
                                  }
                                  sync.toggleReaction(msg.id, emoji);
                                }}
                                className="relative overflow-visible rounded-full px-2 min-h-[28px] text-xs cursor-pointer inline-flex items-center gap-1"
                                style={{
                                  background: active ? 'var(--acc)' : 'var(--glass)',
                                  color: active ? '#fff' : 'var(--ink)',
                                  border: '1px solid var(--line)',
                                }}
                              >
                                {burstSeq !== undefined && (
                                  <span
                                    key={burstSeq}
                                    aria-hidden="true"
                                    className="pointer-events-none select-none absolute -top-2 left-1/2 text-base leading-none animate-reaction-float z-10"
                                  >
                                    {emoji}
                                  </span>
                                )}
                                <span
                                  key={burstSeq !== undefined ? `pop-${burstSeq}` : 'idle'}
                                  className={
                                    burstSeq !== undefined
                                      ? 'inline-block animate-reaction-pop'
                                      : 'inline-block'
                                  }
                                >
                                  {emoji}
                                </span>
                                {list.length > 0 && <span className="tabular-nums">{list.length}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}

              {activeTab === 'summary' && (
                <div className="space-y-4">
                  {sync.summaryLoading ? (
                    <div className="text-center py-8 text-sm" style={{ color: 'var(--mute)' }}>
                      <span
                        className="inline-block w-4 h-4 rounded-full border-2 border-t-transparent animate-spin mr-2 align-middle"
                        style={{ borderColor: 'var(--acc)', borderTopColor: 'transparent' }}
                      />
                      Writing your Gemini AI study summary...
                    </div>
                  ) : snapshot.summary ? (
                    <div className="space-y-4 text-sm">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold">AI Study Summary</h4>
                        <button
                          type="button"
                          onClick={handleExportMarkdown}
                          className="glass-btn glass-elevated rounded-full px-3 min-h-[34px] inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export .md
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <h5 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                          Key Points
                        </h5>
                        <ul className="list-disc pl-5 space-y-1 text-sm" style={{ color: 'var(--ink)' }}>
                          {snapshot.summary.keyPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      </div>

                      {snapshot.summary.struggleTopics.length > 0 && (
                        <div className="space-y-2">
                          <h5 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                            Worth Revisiting
                          </h5>
                          {snapshot.summary.struggleTopics.map((item, i) => (
                            <div key={i} className="glass-elevated rounded-2xl p-3 space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <button
                                  type="button"
                                  onClick={() => canControl && sync.seekRoom(item.timestampSec)}
                                  className="font-bold rounded-lg px-2 py-0.5 min-h-0 cursor-pointer tabular-nums"
                                  style={{
                                    color: 'var(--acc)',
                                    background: 'rgba(109, 74, 255, 0.14)',
                                  }}
                                >
                                  {formatTimestamp(item.timestampSec)}
                                </button>
                                <span style={{ color: 'var(--mute)' }}>
                                  {item.flagCount} people unsure
                                </span>
                              </div>
                              <div className="font-semibold text-sm">{item.topic}</div>
                              <p className="text-xs" style={{ color: 'var(--mute)' }}>
                                {item.reason}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-2">
                        <h5 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--mute)' }}>
                          Revision Checklist
                        </h5>
                        {snapshot.summary.revisionChecklist.map((item, i) => {
                          const checked = Boolean(checkedChecklist[i]);
                          return (
                            <button
                              key={i}
                              type="button"
                              onClick={() =>
                                setCheckedChecklist((prev) => ({ ...prev, [i]: !prev[i] }))
                              }
                              className="w-full flex items-start gap-2 text-left text-sm min-h-[28px] cursor-pointer"
                            >
                              {checked ? (
                                <CheckSquare
                                  className="w-4 h-4 shrink-0 mt-0.5"
                                  style={{ color: 'var(--ok)' }}
                                />
                              ) : (
                                <Square
                                  className="w-4 h-4 shrink-0 mt-0.5"
                                  style={{ color: 'var(--mute)' }}
                                />
                              )}
                              <span className={checked ? 'line-through opacity-60' : ''}>{item}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-6 px-3 space-y-3">
                      <p className="text-sm" style={{ color: 'var(--mute)' }}>
                        Your AI summary appears when the session ends or when you request one
                        below.
                      </p>
                      {sync.lastError && (
                        <p className="text-xs text-rose-500 font-medium">{sync.lastError}</p>
                      )}
                      <button
                        type="button"
                        onClick={() => sync.requestSummary(true)}
                        className="glass-btn rounded-2xl px-4 min-h-[44px] text-sm font-semibold text-white cursor-pointer"
                        style={{ background: 'linear-gradient(135deg, var(--acc), #8d6bff)' }}
                      >
                        Generate AI Summary
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compose Footer */}
            <div
              className="p-3 flex flex-col gap-2"
              style={{
                background: 'var(--glass)',
                borderTop: '1px solid var(--line)',
              }}
            >
              {activeTab === 'chat' && formatTypingStatus(sync.typingUsers) && (
                <div
                  aria-live="polite"
                  className="flex items-center gap-1.5 text-xs px-1"
                  style={{ color: 'var(--mute)' }}
                >
                  <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                    <span className="w-1 h-1 rounded-full bg-current animate-pulse" />
                    <span
                      className="w-1 h-1 rounded-full bg-current animate-pulse"
                      style={{ animationDelay: '150ms' }}
                    />
                    <span
                      className="w-1 h-1 rounded-full bg-current animate-pulse"
                      style={{ animationDelay: '300ms' }}
                    />
                  </span>
                  <span className="truncate">{formatTypingStatus(sync.typingUsers)}</span>
                </div>
              )}

              <div className="flex items-center justify-between text-[13px]" style={{ color: 'var(--mute)' }}>
                <label htmlFor="compose-input">
                  {activeTab === 'chat' ? (
                    <span>Message room</span>
                  ) : (
                    <span>
                      Add at{' '}
                      <b className="tabular-nums">
                        {formatTimestamp(
                          pendingThumbnail ? pendingThumbnail.timestampSec : sync.currentTimeSec
                        )}
                      </b>
                    </span>
                  )}
                </label>

                {activeTab !== 'chat' && (
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={anonymousDoubt}
                      onChange={(e) => setAnonymousDoubt(e.target.checked)}
                      className="accent-violet-600"
                    />
                    Anonymous doubt
                  </label>
                )}
              </div>

              {pendingThumbnail && activeTab !== 'chat' && (
                <div className="glass-elevated rounded-2xl p-2 flex items-center gap-2.5">
                  <img
                    src={pendingThumbnail.dataUrl}
                    alt={`Attached frame at ${formatTimestamp(pendingThumbnail.timestampSec)}`}
                    className="w-16 h-9 rounded-lg object-cover shrink-0 border border-white/20"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold">Frame attached</div>
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--mute)' }}>
                      Captured at {formatTimestamp(pendingThumbnail.timestampSec)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingThumbnail(null)}
                    aria-label="Remove attached frame"
                    className="rounded-full p-1.5 hover:bg-white/10 cursor-pointer min-h-0"
                    style={{ color: 'var(--mute)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <textarea
                ref={composeInputRef}
                id="compose-input"
                rows={2}
                value={composeText}
                onChange={(e) => {
                  const val = e.target.value;
                  setComposeText(val);
                  if (activeTab !== 'chat') return;
                  if (!val.trim()) {
                    clearLocalTyping();
                    return;
                  }
                  const now = Date.now();
                  if (!isTypingRef.current || now - lastTypingSentAtRef.current >= 2000) {
                    isTypingRef.current = true;
                    lastTypingSentAtRef.current = now;
                    sync.setTypingStatus(true);
                  }
                  if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
                  typingStopTimerRef.current = setTimeout(() => {
                    typingStopTimerRef.current = null;
                    if (isTypingRef.current) {
                      isTypingRef.current = false;
                      sync.setTypingStatus(false);
                    }
                  }, 2500);
                }}
                onBlur={() => {
                  if (activeTab === 'chat') clearLocalTyping();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleSaveNote();
                  }
                }}
                placeholder={
                  activeTab === 'chat' ? 'Message your study group...' : 'What clicked for you?'
                }
                className="glass-input glass-elevated w-full resize-none rounded-[14px] px-3 py-2.5 text-sm min-h-[48px]"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="glass-btn flex-1 rounded-[14px] px-3 min-h-[44px] text-sm font-semibold text-white cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, var(--acc), #8d6bff)' }}
                >
                  {activeTab === 'chat' ? 'Send' : 'Save note'}
                </button>
                <button
                  type="button"
                  onClick={handleFlagDoubt}
                  className="glass-btn flex-1 rounded-[14px] px-3 min-h-[44px] text-sm font-semibold cursor-pointer"
                  style={{
                    background: 'rgba(217, 119, 6, 0.16)',
                    color: 'var(--warn)',
                    border: '1px solid var(--line)',
                  }}
                >
                  Flag doubt
                </button>
                <button
                  type="button"
                  onClick={handleEndAndSummarize}
                  className="glass-btn rounded-[14px] px-3.5 min-h-[44px] text-sm font-semibold cursor-pointer"
                  style={{
                    color: '#e11d48',
                    background: 'rgba(225, 29, 72, 0.12)',
                    border: '1px solid var(--line)',
                  }}
                >
                  End
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Glass Toast */}
      <div
        role="status"
        aria-live="polite"
        className={`glass-surface fixed left-1/2 bottom-6 z-20 px-4 py-2.5 rounded-2xl text-sm font-medium pointer-events-none transition-all duration-300 ${
          sync.toastMessage
            ? 'opacity-100 -translate-x-1/2 translate-y-0'
            : 'opacity-0 -translate-x-1/2 translate-y-8'
        }`}
      >
        {sync.toastMessage}
      </div>
    </div>
  );
}
