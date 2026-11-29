import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Lock, LogIn, Plus, RefreshCw, Users, WifiOff, X } from 'lucide-react';
import { createActionId } from '../extension/src/shared/syncEngine.ts';
import type {
  ControlMode,
  EntertainmentState,
  PartyCategory,
  QueueItem,
  ReactionEmoji,
  RepeatMode,
  VideoSourceKind,
} from '../extension/src/shared/types.ts';
import { NavigationOverlays, type NavSection } from './components/NavigationOverlays.tsx';
import { QueueShelf } from './components/QueueShelf.tsx';
import { RightSidebar, type SidebarTab } from './components/RightSidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VideoPlayerStage } from './components/VideoPlayerStage.tsx';
import { VideoSourceBar } from './components/VideoSourceBar.tsx';
import {
  WatchPartyModals,
  type ActiveModalType,
  type DestructiveConfirmState,
  type WatchPartySettingsState,
} from './components/WatchPartyModals.tsx';
import {
  getDefaultWsUrl,
  useStudySyncClient,
  type ExternalPlayerBridge,
} from './hooks/useStudySyncClient.ts';
import { useWebRTCHangout } from './hooks/useWebRTCHangout.ts';
import {
  DEFAULT_BIG_BUCK_BUNNY_URL,
  type CuratedStreamItem,
  type RecentRoomEntry,
  type SavedFriend,
  type SavedPlaylist,
} from './utils/entertainmentCatalog.ts';
import { extractYouTubeVideoId } from './utils/videoSource.ts';

const DEFAULT_SETTINGS: WatchPartySettingsState = {
  theme: 'dark',
  defaultVolume: 0.85,
  defaultSpeed: 1,
  waitForBuffering: true,
  showActionToasts: true,
  soundAlerts: true,
  joinLeaveAlerts: true,
  hideActivityStatus: false,
  micDeviceId: 'default',
  speakerDeviceId: 'default',
};

const DEFAULT_PARTY: EntertainmentState = {
  category: 'movie',
  countdownEndAt: null,
  intermission: false,
  spoilerFree: false,
  movieRatings: {},
  sportType: 'football',
  teamA: 'Home FC',
  teamB: 'Away United',
  teamVotes: {},
  activePoll: null,
  activeGame: null,
};

function readStoredJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const [userName, setUserName] = useState(() => {
    if (typeof window === 'undefined') return 'Arjun';
    return localStorage.getItem('studysync_name') || 'Arjun';
  });
  const [avatarAccent, setAvatarAccent] = useState(() => {
    if (typeof window === 'undefined') return '#3B82F6';
    return localStorage.getItem('wt_avatar_accent') || '#3B82F6';
  });
  const [statusText, setStatusText] = useState(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem('wt_status_text') || '';
  });

  const [settings, setSettings] = useState<WatchPartySettingsState>(() => ({
    ...DEFAULT_SETTINGS,
    ...readStoredJson<Partial<WatchPartySettingsState>>('studysync_wp_settings', {}),
  }));

  const [recentlyPlayed, setRecentlyPlayed] = useState<QueueItem[]>(() =>
    readStoredJson<QueueItem[]>('wt_recently_played', [])
  );
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>(() =>
    readStoredJson<SavedPlaylist[]>('wt_saved_playlists', [])
  );
  const [recentRooms, setRecentRooms] = useState<RecentRoomEntry[]>(() =>
    readStoredJson<RecentRoomEntry[]>('wt_recent_rooms', [])
  );
  const [friends, setFriends] = useState<SavedFriend[]>(() =>
    readStoredJson<SavedFriend[]>('wt_friends', [
      { id: 'f-priya', name: 'Priya', code: 'WT-PR92', status: 'Loves sci-fi nights', accent: '#8B5CF6' },
      { id: 'f-rohan', name: 'Rohan', code: 'WT-RO41', status: 'Matchday regular', accent: '#10B981' },
    ])
  );
  const myFriendCode = useMemo(() => {
    if (typeof window === 'undefined') return 'WT-ARJN';
    const existing = localStorage.getItem('wt_friend_code');
    if (existing) return existing;
    const created = `WT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    try {
      localStorage.setItem('wt_friend_code', created);
    } catch {
      // ignore
    }
    return created;
  }, []);

  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);
  const [destructiveConfirm, setDestructiveConfirm] = useState<DestructiveConfirmState | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [theaterMode, setTheaterMode] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [localFileUrl, setLocalFileUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState(596);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const youtubeBridgeRef = useRef<ExternalPlayerBridge | null>(null);
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const autoJoinedRef = useRef(false);
  const prevUnreadRoomCodeRef = useRef<string | null>(null);
  const prevLastChatIdRef = useRef<string | null>(null);
  const prevRoomVideoUrlRef = useRef('');
  const localFileUrlRef = useRef<string | null>(null);
  localFileUrlRef.current = localFileUrl;

  const [activeRoomVideoUrl, setActiveRoomVideoUrl] = useState('');
  const effectiveVideoUrl = localFileUrl || activeRoomVideoUrl;
  const isYouTube = Boolean(effectiveVideoUrl && extractYouTubeVideoId(effectiveVideoUrl));
  const hasExternalVideo = Boolean(effectiveVideoUrl && !isYouTube);

  const sync = useStudySyncClient({
    videoRef,
    youtubeBridgeRef,
    isYouTube,
    hasExternalVideo,
    defaultDurationSec: videoDurationSec,
  });

  const snapshot = sync.snapshot;
  const selfMember = snapshot?.members.find((m) => m.id === snapshot.selfId);
  const isHost = Boolean(selfMember?.isHost);
  const canControl = Boolean(
    snapshot && (snapshot.settings.controlMode === 'everyone' || isHost || selfMember?.role === 'moderator')
  );

  const hangout = useWebRTCHangout({
    roomCode: snapshot?.roomCode ?? null,
    sessionToken: snapshot?.sessionToken ?? null,
    selfId: snapshot?.selfId ?? '',
    members: snapshot?.members ?? [],
    isSelfMutedByHost: Boolean(selfMember?.muted),
    micDeviceId: settings.micDeviceId,
    sendVoiceState: sync.sendVoiceState,
    sendRtcSignal: sync.sendRtcSignal,
    setRtcSignalHandler: sync.setRtcSignalHandler,
    onToast: sync.showToast,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  function updateLocalSettings(patch: Partial<WatchPartySettingsState>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      writeStoredJson('studysync_wp_settings', next);
      return next;
    });
  }

  function handleUpdateUserName(nextName: string) {
    setUserName(nextName);
    try {
      localStorage.setItem('studysync_name', nextName);
    } catch {
      // ignore
    }
    if (snapshot && nextName.trim()) {
      sync.updateProfile({ name: nextName.trim() });
    }
  }

  // Auto-join room from URL ?room=XXXXXX&invite=... or create live Watch Together party immediately
  useEffect(() => {
    if (autoJoinedRef.current) return;
    autoJoinedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room')?.trim().toUpperCase();
    const inviteToken = params.get('invite')?.trim() || undefined;
    sync.joinOrCreate({
      name: userName.trim() || 'Arjun',
      roomCode: roomParam && /^[A-Z0-9]{6}$/.test(roomParam) ? roomParam : undefined,
      inviteToken,
      serverUrl: getDefaultWsUrl(),
      roomName: 'Midnight Watch Lounge',
      category: 'movie',
      avatarAccent,
      statusText,
      videoTitle: 'Movie Night · Big Buck Bunny',
      videoUrl: roomParam ? undefined : DEFAULT_BIG_BUCK_BUNNY_URL,
      defaultSpeed: roomParam ? undefined : settings.defaultSpeed,
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Track active video URL, duration, and Recently Played list
  useEffect(() => {
    const url = sync.snapshot?.state.videoUrl ?? '';
    const title = sync.snapshot?.state.videoTitle ?? '';
    const dur = sync.snapshot?.state.durationSec ?? 0;
    const prevUrl = prevRoomVideoUrlRef.current;
    prevRoomVideoUrlRef.current = url;
    setActiveRoomVideoUrl(url);
    if (url && url !== prevUrl && localFileUrlRef.current) {
      URL.revokeObjectURL(localFileUrlRef.current);
      setLocalFileUrl(null);
    }
    if (dur > 0) {
      setVideoDurationSec(dur);
    }
    if (url && title) {
      const kind: VideoSourceKind = extractYouTubeVideoId(url) ? 'youtube' : 'mp4';
      setRecentlyPlayed((prev) => {
        const filtered = prev.filter((item) => item.videoUrl !== url);
        const next: QueueItem[] = [
          {
            id: `hist-${Date.now()}`,
            title,
            videoUrl: url,
            videoId: sync.snapshot?.state.videoId || url,
            durationSec: dur || 596,
            sourceKind: kind,
            addedBy: 'History',
          },
          ...filtered,
        ].slice(0, 12);
        writeStoredJson('wt_recently_played', next);
        return next;
      });
    }
  }, [sync.snapshot?.state.videoUrl, sync.snapshot?.state.videoTitle, sync.snapshot?.state.durationSec, sync.snapshot?.state.videoId]);

  // Persist URL query param & My Rooms history
  useEffect(() => {
    if (!sync.snapshot?.roomCode) return;
    const code = sync.snapshot.roomCode;
    const url = new URL(window.location.href);
    if (url.searchParams.get('room') !== code) {
      url.searchParams.set('room', code);
      window.history.replaceState({}, '', url.toString());
    }
    const entry: RecentRoomEntry = {
      roomCode: code,
      roomName: sync.snapshot.settings.roomName || 'Watch Together Party',
      category: sync.snapshot.party?.category ?? sync.snapshot.settings.category ?? 'movie',
      lastVisitedAt: Date.now(),
    };
    setRecentRooms((prev) => {
      const next = [entry, ...prev.filter((r) => r.roomCode !== code)].slice(0, 12);
      writeStoredJson('wt_recent_rooms', next);
      return next;
    });
  }, [sync.snapshot?.roomCode, sync.snapshot?.settings.roomName, sync.snapshot?.party?.category, sync.snapshot?.settings.category]);

  // Track unread chat messages when chat tab isn't focused (ignoring initial join history & older pagination)
  useEffect(() => {
    const roomCode = sync.snapshot?.roomCode ?? null;
    const messages = sync.snapshot?.chat ?? [];
    const latestId = messages.length > 0 ? messages[messages.length - 1].id : null;

    if (roomCode !== prevUnreadRoomCodeRef.current) {
      prevUnreadRoomCodeRef.current = roomCode;
      prevLastChatIdRef.current = latestId;
      setUnreadChatCount(0);
      return;
    }

    if (!latestId || latestId === prevLastChatIdRef.current) {
      return;
    }

    const prevIdx = prevLastChatIdRef.current
      ? messages.findIndex((m) => m.id === prevLastChatIdRef.current)
      : -1;
    const newlyArrived = prevIdx >= 0 ? messages.slice(prevIdx + 1) : messages;
    prevLastChatIdRef.current = latestId;

    if ((sidebarTab !== 'chat' || sidebarCollapsed) && newlyArrived.length > 0) {
      const selfId = sync.snapshot?.selfId;
      const incomingCount = newlyArrived.filter((m) => m.authorId !== selfId).length;
      if (incomingCount > 0) {
        setUnreadChatCount((c) => c + incomingCount);
      }
    }
  }, [sidebarCollapsed, sidebarTab, sync.snapshot?.roomCode, sync.snapshot?.selfId, sync.snapshot?.chat]);

  useEffect(() => {
    if (sidebarTab === 'chat' && !sidebarCollapsed) {
      setUnreadChatCount(0);
    }
  }, [sidebarCollapsed, sidebarTab]);

  const activeDurationSec = sync.durationValid
    ? sync.durationSec
    : snapshot?.state.durationSec || videoDurationSec || 596;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (activeModal || destructiveConfirm || activeNav !== 'home') return;

      const key = e.key.toLowerCase();
      if (key === ' ' || key === 'k') {
        e.preventDefault();
        if (canControl) sync.togglePlayPause();
      } else if (key === 'j' || e.key === 'ArrowLeft') {
        e.preventDefault();
        if (snapshot) sync.seekRoom(Math.max(0, sync.currentTimeSec - 10));
      } else if (key === 'l' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (snapshot) sync.seekRoom(Math.min(activeDurationSec, sync.currentTimeSec + 10));
      } else if (key === 't') {
        setTheaterMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDurationSec, activeModal, activeNav, canControl, destructiveConfirm, snapshot, sync]);

  useEffect(() => {
    return () => {
      if (localFileUrlRef.current) URL.revokeObjectURL(localFileUrlRef.current);
    };
  }, []);

  async function handleCopyInviteLink() {
    if (!snapshot) return;
    const fallbackUrl = `${window.location.origin}${window.location.pathname}?room=${snapshot.roomCode}`;
    const signedUrl = (await sync.createSignedInviteLink()) || fallbackUrl;
    navigator.clipboard?.writeText(signedUrl).catch(() => {});
    sync.showToast(`Copied invite link for #${snapshot.roomCode}`);
  }

  function handleCycleRepeat() {
    const cur: RepeatMode = snapshot?.settings.repeatMode ?? 'off';
    const next: RepeatMode = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
    sync.updateQueueSettings({ repeatMode: next });
  }

  function handleTogglePlayPause() {
    if (snapshot) {
      sync.togglePlayPause();
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }

  function handleVideoEnded() {
    if (!snapshot || !canControl) return;
    const q = snapshot.queue ?? [];
    const curIdx = snapshot.activeQueueIndex ?? 0;
    const repeat = snapshot.settings.repeatMode ?? 'off';
    const shuffle = Boolean(snapshot.settings.shuffle);

    if (repeat === 'one' || loopPlayback) {
      sync.restartRoom();
      return;
    }
    if (q.length <= 1) {
      if (repeat === 'all') sync.restartRoom();
      return;
    }
    if (shuffle) {
      const candidates = q.map((_, idx) => idx).filter((i) => i !== curIdx);
      const nextIdx = candidates[Math.floor(Math.random() * candidates.length)];
      sync.playQueueIndex(nextIdx);
      return;
    }
    const nextIdx = curIdx + 1;
    if (nextIdx < q.length) {
      sync.playQueueIndex(nextIdx);
    } else if (repeat === 'all') {
      sync.playQueueIndex(0);
    }
  }

  function handleLoadCuratedItem(item: CuratedStreamItem) {
    if (!snapshot) return;
    if (localFileUrl) {
      URL.revokeObjectURL(localFileUrl);
      setLocalFileUrl(null);
    }
    sync.addQueueItem(
      {
        title: item.title,
        videoUrl: item.videoUrl,
        videoId: item.videoId,
        durationSec: item.durationSec,
        thumbnailUrl: item.thumbnailUrl,
        sourceKind: item.sourceKind,
      },
      true
    );
    sync.showToast(`Now streaming: ${item.title}`);
  }

  const roomName = snapshot?.settings.roomName || 'Midnight Watch Lounge';
  const party = snapshot?.party ?? DEFAULT_PARTY;
  const durationSec = sync.durationValid
    ? sync.durationSec
    : snapshot?.state.durationSec || videoDurationSec || 596;
  const queue = snapshot?.queue ?? [];
  const activeQueueIndex = snapshot?.activeQueueIndex ?? 0;

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Top Bar */}
      <TopBar
        roomName={roomName}
        roomCode={snapshot?.roomCode ?? null}
        category={party.category}
        locked={Boolean(snapshot?.settings.locked)}
        phase={sync.phase}
        rttMs={sync.metrics.rttMs}
        memberCount={snapshot?.members.length ?? 0}
        maxCapacity={snapshot?.settings.maxCapacity ?? 100}
        waitingCount={snapshot?.waitingMembers?.length ?? 0}
        userName={userName}
        avatarAccent={avatarAccent}
        isHost={isHost}
        notifications={sync.notifications}
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        onMarkAllRead={sync.markAllNotificationsRead}
        onOpenInvite={() => setActiveModal(snapshot ? 'invite' : 'create')}
        onOpenCreateRoom={() => setActiveModal('create')}
        onOpenJoinRoom={() => setActiveModal('join')}
        onOpenSettings={() => setActiveModal('settings')}
        onOpenExtension={() => setActiveModal('extension')}
        onOpenRoomManagement={() => setActiveModal('manage')}
        onLeaveRoom={() => {
          hangout.stopHardware();
          sync.leaveRoom();
        }}
      />

      {/* Room Full Notice Banner */}
      {sync.roomFullNotice && (
        <div
          role="alert"
          className="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 text-[13px] bg-rose-500/15"
          style={{ borderColor: 'rgba(239, 68, 68, 0.35)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium text-rose-100">{sync.roomFullNotice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveModal('create')}
              className="rounded-[10px] px-3 py-1 text-[12px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
            >
              Start Your Own Party
            </button>
            <button
              type="button"
              onClick={sync.dismissRoomFullNotice}
              aria-label="Dismiss room full notice"
              className="p-1 rounded-[8px] text-rose-200 hover:bg-rose-500/20 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Waiting Room Lobby Card */}
      {sync.phase === 'waiting' && sync.waitingRoomState && (
        <div
          role="status"
          className="px-4 sm:px-6 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-[13px] bg-amber-500/10"
          style={{ borderColor: 'rgba(245, 158, 11, 0.3)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Clock className="w-4 h-4 text-amber-400 animate-pulse shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <span className="font-semibold text-amber-100">
                Waiting to join {sync.waitingRoomState.roomName} (#{sync.waitingRoomState.roomCode})
              </span>
              <span className="ml-2 text-[12px] text-amber-200/80">
                {sync.waitingRoomState.reason === 'room_full'
                  ? `Room is currently full — queue position #${sync.waitingRoomState.position}`
                  : `Host approval required — queue position #${sync.waitingRoomState.position}`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              hangout.stopHardware();
              sync.leaveRoom();
            }}
            className="rounded-[10px] border border-amber-400/35 bg-[#141826] px-3 py-1.5 text-[12px] font-medium text-amber-100 hover:bg-amber-500/20 cursor-pointer shrink-0"
          >
            Leave Waiting Room
          </button>
        </div>
      )}

      {/* Disconnected / Error Banner */}
      {((!snapshot && sync.phase === 'disconnected') || sync.lastError) && sync.phase !== 'waiting' ? (
        <div
          role="status"
          className="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 text-[13px]"
          style={{
            backgroundColor: sync.lastError ? 'rgba(239, 68, 68, 0.12)' : 'rgba(59, 130, 246, 0.1)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {snapshot?.settings.locked ? (
              <Lock className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="w-4 h-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
            )}
            <span className="truncate font-medium">
              {sync.lastError || 'Disconnected from watch party room.'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                sync.joinOrCreate({
                  name: userName.trim() || 'Arjun',
                  serverUrl: getDefaultWsUrl(),
                  roomName: 'Midnight Watch Lounge',
                  category: 'movie',
                  avatarAccent,
                  statusText,
                  videoTitle: 'Movie Night · Big Buck Bunny',
                  videoUrl: DEFAULT_BIG_BUCK_BUNNY_URL,
                  defaultSpeed: settings.defaultSpeed,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New Party
            </button>
            <button
              type="button"
              onClick={() => setActiveModal('join')}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#141826] px-3 py-1.5 text-[12px] font-medium cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              Join Code
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Single-Page Entertainment Workspace */}
      <main className="flex-1 w-full max-w-[1640px] mx-auto p-3 sm:p-4 lg:p-5 flex flex-col lg:flex-row gap-4 items-stretch">
        {/* Center Column: Video Player + Source Bar + Queue */}
        <div className="flex-1 min-w-0 flex flex-col gap-4">
          <VideoPlayerStage
            snapshot={snapshot}
            phase={sync.phase}
            metrics={sync.metrics}
            currentTimeSec={sync.currentTimeSec}
            bufferedSec={sync.bufferedSec}
            bufferedRanges={sync.bufferedRanges}
            durationSec={durationSec}
            durationValid={sync.durationValid}
            mediaEnded={sync.mediaEnded}
            mediaError={sync.mediaError}
            autoplayMuted={sync.autoplayMuted}
            autoplayBlocked={sync.autoplayBlocked}
            canControl={canControl}
            localFileUrl={localFileUrl}
            theaterMode={theaterMode}
            defaultVolume={settings.defaultVolume}
            speakerDeviceId={settings.speakerDeviceId}
            shortcutsEnabled={!activeModal && !destructiveConfirm && activeNav === 'home'}
            reactionSfxEnabled={settings.soundAlerts}
            loopPlayback={loopPlayback}
            floatingReactions={sync.floatingReactions}
            activeCelebration={sync.activeCelebration}
            playerToast={settings.showActionToasts ? sync.toastMessage : null}
            videoRef={videoRef}
            youtubeBridgeRef={youtubeBridgeRef}
            serverNow={sync.serverNow}
            onTogglePlayPause={handleTogglePlayPause}
            onResumeBlockedPlayback={sync.resumeBlockedPlayback}
            onClearAutoplayMuted={sync.clearAutoplayMuted}
            onSeek={sync.seekRoom}
            onDragSeekStart={sync.beginTimelineDrag}
            onDragSeekMove={sync.updateTimelineDrag}
            onDragSeekEnd={sync.endTimelineDrag}
            onMediaLoadedMetadata={sync.handleMediaLoadedMetadata}
            onMediaCanPlay={sync.handleMediaCanPlay}
            onMediaDurationChange={sync.handleMediaDurationChange}
            onMediaTimeUpdate={sync.handleMediaTimeUpdate}
            onMediaProgress={sync.handleMediaProgress}
            onMediaPlay={sync.handleMediaPlay}
            onMediaPause={sync.handleMediaPause}
            onMediaSeeking={sync.handleMediaSeeking}
            onMediaSeeked={sync.handleMediaSeeked}
            onMediaEnded={sync.handleMediaEnded}
            onMediaError={sync.handleMediaError}
            onChangeRate={(rate) => {
              sync.setPlaybackRateRoom(rate);
              sync.showToast(`Speed set to ${rate}x`);
            }}
            onToggleLoop={() => setLoopPlayback((v) => !v)}
            onToggleTheater={() => setTheaterMode((v) => !v)}
            onToggleReactionSfx={() => updateLocalSettings({ soundAlerts: !settings.soundAlerts })}
            onSendFloatingReaction={(emoji: ReactionEmoji) => sync.sendPlayerReaction(emoji)}
            onLoadFeatured={handleLoadCuratedItem}
            onVideoDurationLoaded={(dur) => setVideoDurationSec(dur)}
            onSendWsPlay={(pos) => {
              if (!snapshot) return;
              sync.sendWs({
                type: 'play',
                position: pos,
                actionId: createActionId(),
                version: snapshot.state.version,
              });
            }}
            onSendWsPause={(pos) => {
              if (!snapshot) return;
              sync.sendWs({
                type: 'pause',
                position: pos,
                actionId: createActionId(),
                version: snapshot.state.version,
              });
            }}
            onSendWsBuffering={(buffering, pos) => {
              sync.sendWs({ type: 'buffering', buffering, position: pos });
            }}
            onRateChangeExternal={(rate) => sync.setPlaybackRateRoom(rate)}
            isApplyingRemote={() => sync.isApplyingRemoteAction()}
            onToast={sync.showToast}
            onEnded={handleVideoEnded}
          />

          {/* Video Title & Sync Controls Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <h2 className="text-[18px] sm:text-[20px] font-semibold tracking-tight truncate">
                {localFileUrl
                  ? 'Local File Watch Party'
                  : snapshot?.state.videoTitle || 'Movie Night · Big Buck Bunny'}
              </h2>
              <div
                className="text-[12px] flex flex-wrap items-center gap-2 tabular-nums"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>
                  {snapshot?.settings.controlMode === 'host-only'
                    ? 'Host-only playback'
                    : 'Shared room controls'}
                </span>
                <span aria-hidden="true">·</span>
                <span>Drift ±{Math.abs(sync.metrics.driftMs)} ms</span>
                {snapshot && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{snapshot.members.length} watching</span>
                  </>
                )}
              </div>
            </div>

            {canControl && snapshot && (
              <button
                type="button"
                onClick={sync.resyncRoom}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/60 px-3 min-h-[36px] text-[12px] font-medium cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                Resync room
              </button>
            )}
          </div>

          {/* Video Source Bar */}
          <VideoSourceBar
            inputRef={sourceInputRef}
            canControl={canControl || Boolean(!snapshot)}
            onPlayNow={(source) => {
              if (source.sourceKind === 'local' && source.localObjectUrl) {
                if (localFileUrl) URL.revokeObjectURL(localFileUrl);
                setLocalFileUrl(source.localObjectUrl);
                return;
              }
              if (localFileUrl) {
                URL.revokeObjectURL(localFileUrl);
                setLocalFileUrl(null);
              }
              if (snapshot) {
                sync.addQueueItem(
                  {
                    title: source.title,
                    videoUrl: source.videoUrl,
                    videoId: source.videoId,
                    durationSec: source.durationSec,
                    thumbnailUrl: source.thumbnailUrl,
                    sourceKind: source.sourceKind,
                  },
                  true
                );
              }
            }}
            onAddToQueue={(source, opts) => {
              if (!snapshot) return;
              sync.addQueueItem(source, false, Boolean(opts?.playNext));
            }}
            onToast={sync.showToast}
          />

          {/* Shared Queue / Recent / Saved Playlists Bottom Shelf */}
          <QueueShelf
            queue={queue}
            activeIndex={activeQueueIndex}
            shuffle={Boolean(snapshot?.settings.shuffle)}
            repeatMode={snapshot?.settings.repeatMode ?? 'off'}
            canControl={canControl}
            recentlyPlayed={recentlyPlayed}
            savedPlaylists={savedPlaylists}
            onPlayIndex={sync.playQueueIndex}
            onRemoveItem={sync.removeQueueItem}
            onReorder={sync.reorderQueue}
            onToggleShuffle={() =>
              sync.updateQueueSettings({ shuffle: !snapshot?.settings.shuffle })
            }
            onCycleRepeat={handleCycleRepeat}
            onSavePlaylist={(name) => {
              if (queue.length === 0) return;
              const pl: SavedPlaylist = {
                id: `pl-${Date.now()}`,
                name,
                createdAt: Date.now(),
                items: queue.map((q) => ({
                  title: q.title,
                  videoUrl: q.videoUrl,
                  videoId: q.videoId,
                  durationSec: q.durationSec,
                  thumbnailUrl: q.thumbnailUrl,
                  sourceKind: q.sourceKind,
                })),
              };
              setSavedPlaylists((prev) => {
                const next = [pl, ...prev].slice(0, 12);
                writeStoredJson('wt_saved_playlists', next);
                return next;
              });
              sync.showToast(`Saved playlist "${name}"`);
            }}
            onLoadPlaylist={(pl) => {
              if (!snapshot || pl.items.length === 0) return;
              pl.items.forEach((item, idx) => {
                sync.addQueueItem(item, idx === 0);
              });
              sync.showToast(`Loaded "${pl.name}" into queue`);
            }}
            onReplayHistoryItem={(item) => {
              if (!snapshot) return;
              sync.addQueueItem(
                {
                  title: item.title,
                  videoUrl: item.videoUrl,
                  videoId: item.videoId,
                  durationSec: item.durationSec,
                  thumbnailUrl: item.thumbnailUrl,
                  sourceKind: item.sourceKind,
                },
                true
              );
            }}
            onFocusAddVideo={() => {
              sourceInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              sourceInputRef.current?.focus();
            }}
          />
        </div>

        {/* Right Sidebar (Chat | People + WebRTC | Games & Polls | Party Mode) */}
        {!theaterMode && (
          <RightSidebar
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            activeTab={sidebarTab}
            onTabChange={setSidebarTab}
            members={snapshot?.members ?? []}
            maxCapacity={snapshot?.settings.maxCapacity ?? 100}
            waitingMembers={snapshot?.waitingMembers ?? []}
            selfId={snapshot?.selfId ?? ''}
            isHost={isHost}
            canControl={canControl}
            messages={snapshot?.chat ?? []}
            hasMoreChat={Boolean(snapshot?.hasMoreChat)}
            loadingOlderChat={sync.loadingOlderChat}
            typingUsers={settings.hideActivityStatus ? [] : sync.typingUsers}
            unreadChatCount={unreadChatCount}
            joinLeaveAlerts={settings.joinLeaveAlerts}
            speakerDeviceId={settings.speakerDeviceId}
            party={party}
            voiceJoined={hangout.voiceJoined}
            voiceMuted={hangout.voiceMuted}
            camEnabled={hangout.camEnabled}
            pushToTalk={hangout.pushToTalk}
            isSpeaking={hangout.isSpeaking}
            localStream={hangout.localStream}
            remoteStreams={hangout.remoteStreams}
            onCopyInviteLink={handleCopyInviteLink}
            onTransferHost={(id) => {
              sync.transferHost(id);
              sync.showToast('Host privileges transferred');
            }}
            onUpdateMemberRole={(id, role) => {
              sync.updateMemberRole(id, role);
              sync.showToast(role === 'moderator' ? 'Assigned moderator role' : 'Updated role to participant');
            }}
            onAdmitWaiting={sync.admitWaitingGuest}
            onRejectWaiting={sync.rejectWaitingGuest}
            onMuteMember={(id, muted) => sync.muteMember(id, muted)}
            onRequestRemoveMember={(member) =>
              setDestructiveConfirm({
                title: `Remove ${member.name}?`,
                description: `${member.name} will be disconnected from the watch party immediately.`,
                confirmLabel: 'Remove participant',
                onConfirm: () => sync.removeMember(member.id),
              })
            }
            onLoadOlderChat={sync.loadOlderChat}
            onSendChat={sync.sendChat}
            onToggleChatReaction={sync.toggleReaction}
            onSendPlayerReaction={sync.sendPlayerReaction}
            onTypingChange={(typing) => {
              if (!settings.hideActivityStatus) sync.setTypingStatus(typing);
            }}
            onToggleVoiceJoin={hangout.toggleVoiceJoin}
            onToggleVoiceMute={hangout.toggleVoiceMute}
            onToggleCamera={hangout.toggleCamera}
            onTogglePushToTalk={() => hangout.setPushToTalk((p) => !p)}
            onPushToTalkHold={hangout.handlePushToTalkHold}
            onUpdatePartyMode={sync.updatePartyMode}
            onRateMovie={sync.rateMovie}
            onVoteTeam={sync.voteTeam}
            onTriggerCelebration={sync.triggerCelebration}
            onCreatePoll={sync.createPoll}
            onVotePoll={sync.votePoll}
            onClosePoll={sync.closePoll}
            onGameAction={sync.gameAction}
          />
        )}
      </main>

      {/* Top Navigation Single-Page Overlays (Explore, My Rooms, Friends, Profile) */}
      <NavigationOverlays
        activeSection={activeNav}
        onClose={() => setActiveNav('home')}
        currentRoomCode={snapshot?.roomCode ?? null}
        recentRooms={recentRooms}
        friends={friends}
        myFriendCode={myFriendCode}
        userName={userName}
        avatarAccent={avatarAccent}
        statusText={statusText}
        hideActivityStatus={settings.hideActivityStatus}
        fetchPublicRooms={sync.fetchPublicRooms}
        onJoinRoom={(code) => {
          hangout.stopHardware();
          sync.joinOrCreate({
            name: userName.trim() || 'Arjun',
            roomCode: code,
            serverUrl: getDefaultWsUrl(),
            avatarAccent,
            statusText,
          });
        }}
        onCreatePartyWithStream={(item) => {
          hangout.stopHardware();
          sync.joinOrCreate({
            name: userName.trim() || 'Arjun',
            serverUrl: getDefaultWsUrl(),
            roomName: item.title,
            category: item.category,
            isPublic: true,
            avatarAccent,
            statusText,
            videoTitle: item.title,
            videoUrl: item.videoUrl,
            defaultSpeed: settings.defaultSpeed,
          });
          sync.showToast(`Started party: ${item.title}`);
        }}
        onPlayStreamInCurrentRoom={handleLoadCuratedItem}
        onAddFriend={(f) => {
          const added: SavedFriend = {
            id: `f-${Date.now()}`,
            name: f.name,
            code: f.code,
            status: 'Watch Together friend',
            accent: '#3B82F6',
          };
          setFriends((prev) => {
            const next = [added, ...prev];
            writeStoredJson('wt_friends', next);
            return next;
          });
          sync.showToast(`Added ${f.name} to Friends`);
        }}
        onRemoveFriend={(id) => {
          setFriends((prev) => {
            const next = prev.filter((f) => f.id !== id);
            writeStoredJson('wt_friends', next);
            return next;
          });
        }}
        onInviteFriend={async (friend) => {
          if (snapshot) {
            const fallbackUrl = `${window.location.origin}${window.location.pathname}?room=${snapshot.roomCode}`;
            const signedUrl = (await sync.createSignedInviteLink()) || fallbackUrl;
            navigator.clipboard?.writeText(signedUrl).catch(() => {});
            sync.showToast(`Invite link copied for ${friend.name}`);
          } else {
            sync.showToast('Join or create a room first to invite friends');
          }
        }}
        onSaveProfile={(profile) => {
          handleUpdateUserName(profile.name);
          setAvatarAccent(profile.avatarAccent);
          setStatusText(profile.statusText);
          updateLocalSettings({ hideActivityStatus: profile.hideActivityStatus });
          try {
            localStorage.setItem('wt_avatar_accent', profile.avatarAccent);
            localStorage.setItem('wt_status_text', profile.statusText);
          } catch {
            // ignore
          }
          if (snapshot) {
            sync.updateProfile({
              name: profile.name,
              avatarAccent: profile.avatarAccent,
              statusText: profile.statusText,
            });
          }
          sync.showToast('Profile updated');
        }}
      />

      {/* Modals & Confirmation Dialogs */}
      <WatchPartyModals
        activeModal={activeModal}
        onClose={() => setActiveModal(null)}
        roomCode={snapshot?.roomCode ?? null}
        roomSettings={snapshot?.settings}
        members={snapshot?.members ?? []}
        selfId={snapshot?.selfId ?? ''}
        isHost={isHost}
        userName={userName}
        onUpdateUserName={handleUpdateUserName}
        settings={settings}
        onUpdateLocalSettings={updateLocalSettings}
        onCreateRoom={(opts: {
          roomName: string;
          isPublic: boolean;
          controlMode: ControlMode;
          category: PartyCategory;
          maxCapacity: number;
          waitingRoomEnabled: boolean;
        }) => {
          hangout.stopHardware();
          sync.joinOrCreate({
            name: userName.trim() || 'Arjun',
            serverUrl: getDefaultWsUrl(),
            roomName: opts.roomName,
            isPublic: opts.isPublic,
            controlMode: opts.controlMode,
            category: opts.category,
            maxCapacity: opts.maxCapacity,
            waitingRoomEnabled: opts.waitingRoomEnabled,
            avatarAccent,
            statusText,
            videoTitle: 'Movie Night · Big Buck Bunny',
            videoUrl: DEFAULT_BIG_BUCK_BUNNY_URL,
            defaultSpeed: settings.defaultSpeed,
          });
          sync.showToast(`Created "${opts.roomName}" (${opts.maxCapacity} max)`);
        }}
        onCreateInviteLink={sync.createSignedInviteLink}
        onJoinRoom={(code, inviteToken) => {
          hangout.stopHardware();
          sync.joinOrCreate({
            name: userName.trim() || 'Arjun',
            roomCode: code,
            inviteToken,
            serverUrl: getDefaultWsUrl(),
            avatarAccent,
            statusText,
          });
        }}
        onUpdateRoomSettings={sync.updateSettings}
        onTransferHost={sync.transferHost}
        onRequestEndRoom={() =>
          setDestructiveConfirm({
            title: 'End watch party for everyone?',
            description:
              'This permanently closes the room, clears the shared queue, and disconnects all participants.',
            confirmLabel: 'End room',
            onConfirm: () => {
              hangout.stopHardware();
              sync.endRoom();
              setActiveModal(null);
            },
          })
        }
        destructiveConfirm={destructiveConfirm}
        onCloseDestructive={() => setDestructiveConfirm(null)}
        onToast={sync.showToast}
      />
    </div>
  );
}
