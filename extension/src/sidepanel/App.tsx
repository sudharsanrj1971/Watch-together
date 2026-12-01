import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  HelpCircle,
  LogOut,
  MessageSquare,
  RefreshCw,
  Settings,
  StickyNote,
  Users,
} from 'lucide-react';
import { sanitizeDisplayName } from '../shared/sanitize.ts';
import { computeExpectedPositionSec } from '../shared/syncEngine.ts';
import type {
  ControlMode,
  ExtensionStatus,
  ReactionEmoji,
  SidePanelToOffscreenMessage,
  UserPreferences,
} from '../shared/types.ts';
import { ChatPanel } from './components/ChatPanel.tsx';
import { DoubtsPanel } from './components/DoubtsPanel.tsx';
import { MembersPanel } from './components/MembersPanel.tsx';
import { NotesPanel } from './components/NotesPanel.tsx';
import { RoomLobby } from './components/RoomLobby.tsx';
import { SettingsPanel } from './components/SettingsPanel.tsx';
import { SummaryPanel } from './components/SummaryPanel.tsx';
import { SyncStatusBar } from './components/SyncStatusBar.tsx';
import { VideoTimelineStrip } from './components/VideoTimelineStrip.tsx';

type ActiveTab = 'notes' | 'doubts' | 'chat' | 'members' | 'summary' | 'settings';

const isDev = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
);
const BUILD_DEFAULT_WS_URL =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_EXTENSION_WS_URL || (isDev ? 'ws://localhost:3000/ws' : '');

const DEFAULT_PREFS: UserPreferences = {
  displayName: 'Guest',
  serverUrl: BUILD_DEFAULT_WS_URL,
  debugMode: false,
};

const INITIAL_STATUS: ExtensionStatus = {
  phase: 'disconnected',
  roomCode: null,
  snapshot: null,
  metrics: {
    rttMs: null,
    offsetMs: 0,
    driftMs: 0,
    health: 'red',
    healthLabel: 'Offline',
    calibrated: false,
    lastSyncAt: null,
    adjustingRate: false,
  },
  typingUsers: [],
  summaryLoading: false,
  lastError: null,
  videoInfo: null,
};

export default function App() {
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFS);
  const [status, setStatus] = useState<ExtensionStatus>(INITIAL_STATUS);
  const [activeTab, setActiveTab] = useState<ActiveTab>('notes');
  const [copiedCode, setCopiedCode] = useState(false);
  const [liveTimeSec, setLiveTimeSec] = useState(0);
  const [pendingThumbnail, setPendingThumbnail] = useState<{
    dataUrl: string;
    timestampSec: number;
  } | null>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);

  function sendToOffscreen(msg: SidePanelToOffscreenMessage) {
    portRef.current?.postMessage(msg);
  }

  useEffect(() => {
    let active = true;
    async function loadInitialPrefs() {
      let configDefaultUrl = BUILD_DEFAULT_WS_URL;
      try {
        const res = await fetch('./config.json');
        if (res.ok) {
          const cfg = (await res.json()) as { defaultServerUrl?: string };
          if (typeof cfg.defaultServerUrl === 'string' && cfg.defaultServerUrl.trim()) {
            configDefaultUrl = cfg.defaultServerUrl.trim();
          }
        }
      } catch {
        // fallback to build default
      }
      chrome.storage.local.get(['studysync_prefs'], (result) => {
        if (!active) return;
        const saved = result.studysync_prefs as Partial<UserPreferences> | undefined;
        const merged: UserPreferences = {
          ...DEFAULT_PREFS,
          ...(saved ?? {}),
          serverUrl: saved?.serverUrl?.trim() ? saved.serverUrl : configDefaultUrl,
        };
        setPrefs(merged);
        sendToOffscreen({ type: 'set_debug', debugMode: merged.debugMode });
      });
    }
    void loadInitialPrefs();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let disposed = false;

    function connect() {
      if (disposed) return;
      const port = chrome.runtime.connect({ name: 'studysync-sidepanel' });
      portRef.current = port;

      port.onMessage.addListener((msg) => {
        if (msg?.type === 'status_update' && msg.status) {
          setStatus(msg.status as ExtensionStatus);
        } else if (msg?.type === 'attach_result' && !msg.ok && msg.error) {
          setStatus((prev) => ({ ...prev, lastError: msg.error as string }));
        } else if (msg?.type === 'frame_captured') {
          if (msg.error) {
            setStatus((prev) => ({ ...prev, lastError: msg.error as string }));
          } else if (typeof msg.dataUrl === 'string') {
            setPendingThumbnail({
              dataUrl: msg.dataUrl,
              timestampSec: typeof msg.timestampSec === 'number' ? msg.timestampSec : 0,
            });
            setActiveTab('notes');
          }
        }
      });

      port.onDisconnect.addListener(() => {
        if (portRef.current === port) portRef.current = null;
        if (!disposed) {
          setTimeout(connect, 500);
        }
      });

      port.postMessage({ type: 'get_status' });
      port.postMessage({ type: 'refresh_video_info' });
    }

    connect();
    return () => {
      disposed = true;
      portRef.current?.disconnect();
    };
  }, []);

  // Update live playback timestamp every 500ms while inside a room
  useEffect(() => {
    if (!status.snapshot) {
      setLiveTimeSec(status.videoInfo?.currentTimeSec ?? 0);
      return;
    }
    const update = () => {
      if (!status.snapshot) return;
      const serverNow = Date.now() + status.metrics.offsetMs;
      setLiveTimeSec(computeExpectedPositionSec(status.snapshot.state, serverNow));
    };
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [status.snapshot, status.metrics.offsetMs, status.videoInfo?.currentTimeSec]);

  function savePrefs(next: UserPreferences) {
    setPrefs(next);
    chrome.storage.local.set({ studysync_prefs: next });
    sendToOffscreen({ type: 'set_debug', debugMode: next.debugMode });
  }

  function handleCreateRoom() {
    sendToOffscreen({
      type: 'connect_and_join',
      serverUrl: prefs.serverUrl,
      name: sanitizeDisplayName(prefs.displayName),
      videoInfo: status.videoInfo,
    });
  }

  function handleJoinRoom(roomCode: string) {
    sendToOffscreen({
      type: 'connect_and_join',
      serverUrl: prefs.serverUrl,
      name: sanitizeDisplayName(prefs.displayName),
      roomCode,
      videoInfo: status.videoInfo,
    });
  }

  function handleCopyCode() {
    if (!status.roomCode) return;
    navigator.clipboard.writeText(status.roomCode).then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    });
  }

  const snapshot = status.snapshot;
  const selfMember = snapshot?.members.find((m) => m.id === snapshot.selfId);
  const isHost = Boolean(selfMember?.isHost);
  const canControlRoom = Boolean(
    snapshot && (snapshot.settings.controlMode === 'everyone' || isHost || selfMember?.role === 'moderator')
  );

  if (!snapshot) {
    return (
      <div className="h-screen flex flex-col bg-slate-950 text-slate-100">
        <RoomLobby
          prefs={prefs}
          videoInfo={status.videoInfo}
          connecting={status.phase === 'connecting' || status.phase === 'calibrating'}
          lastError={status.lastError}
          onSavePrefs={savePrefs}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onAttachActiveTab={async () => {
            if (typeof chrome !== 'undefined' && chrome.tabs && chrome.permissions) {
              try {
                const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
                const tab = tabs[0];
                if (tab?.url) {
                  const urlObj = new URL(tab.url);
                  if (urlObj.protocol === 'http:' || urlObj.protocol === 'https:') {
                    const origin = `${urlObj.protocol}//${urlObj.host}/*`;
                    const hasPerm = await chrome.permissions.contains({ origins: [origin] });
                    if (!hasPerm) {
                      const granted = await chrome.permissions.request({ origins: [origin] });
                      if (!granted) {
                        setStatus((prev) => ({
                          ...prev,
                          lastError: 'Permission to access this website was declined.',
                        }));
                        return;
                      }
                    }
                  } else {
                    setStatus((prev) => ({
                      ...prev,
                      lastError: `Cannot attach to internal or system page (${urlObj.protocol})`,
                    }));
                    return;
                  }
                }
              } catch (err) {
                setStatus((prev) => ({
                  ...prev,
                  lastError: err instanceof Error ? err.message : 'Unable to request permission.',
                }));
                return;
              }
            }
            sendToOffscreen({ type: 'attach_active_tab' });
          }}
        />
      </div>
    );
  }

  const tabs: Array<{ id: ActiveTab; label: string; Icon: typeof StickyNote }> = [
    { id: 'notes', label: 'Notes', Icon: StickyNote },
    { id: 'doubts', label: `Doubts (${snapshot.flags.length})`, Icon: HelpCircle },
    { id: 'chat', label: 'Chat', Icon: MessageSquare },
    { id: 'members', label: `Group (${snapshot.members.length})`, Icon: Users },
    { id: 'summary', label: 'AI', Icon: BookOpen },
    { id: 'settings', label: 'Settings', Icon: Settings },
  ];

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-950">
        <div className="min-w-0">
          <div className="text-xs font-bold tracking-tight text-slate-100 truncate">
            {snapshot.state.videoTitle || 'Watch Together Room'}
          </div>
          <div className="text-[11px] text-slate-400">
            {snapshot.settings.controlMode === 'everyone' ? 'Shared control' : 'Host control'}
            <span className="mx-1" aria-hidden="true">
              ·
            </span>
            {snapshot.settings.waitForEveryone ? 'Wait on buffer' : 'Independent buffer'}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canControlRoom && (
            <button
              type="button"
              onClick={() => sendToOffscreen({ type: 'resync_room' })}
              title="Resync everyone"
              className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-xs font-medium text-sky-300 hover:border-sky-500/40 transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Resync
            </button>
          )}
          <button
            type="button"
            onClick={() => sendToOffscreen({ type: 'leave_room' })}
            title="Leave room"
            className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Leave
          </button>
        </div>
      </header>

      <SyncStatusBar
        metrics={status.metrics}
        roomCode={snapshot.roomCode}
        onCopyCode={handleCopyCode}
        copied={copiedCode}
      />

      {status.lastError && (
        <div
          role="alert"
          className="border-b border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-[11px] text-rose-200"
        >
          {status.lastError}
        </div>
      )}

      <VideoTimelineStrip
        durationSec={snapshot.state.durationSec || status.videoInfo?.durationSec || 0}
        currentTimeSec={liveTimeSec}
        playbackRate={snapshot.state.playbackRate}
        flags={snapshot.flags}
        notes={snapshot.notes}
        canControlRoom={canControlRoom}
        onSeekTo={(ts) => sendToOffscreen({ type: 'seek_to', timestampSec: ts, roomWide: canControlRoom })}
        onChangeRate={(rate) => sendToOffscreen({ type: 'set_rate', rate })}
        onFlagDoubt={() =>
          sendToOffscreen({ type: 'add_flag', timestampSec: liveTimeSec, anonymous: true })
        }
        onCaptureFrame={() => sendToOffscreen({ type: 'capture_frame' })}
      />

      {/* Segmented Navigation Tabs */}
      <nav className="grid grid-cols-6 border-b border-slate-800 bg-slate-900/60">
        {tabs.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex items-center justify-center gap-1 py-2 text-[10px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap px-0.5 ${
                active
                  ? 'border-sky-500 text-sky-300 bg-slate-900'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Workspace Tab */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'notes' && (
          <NotesPanel
            snapshot={snapshot}
            currentTimeSec={liveTimeSec}
            canControlRoom={canControlRoom}
            pendingThumbnail={pendingThumbnail}
            onClearPendingThumbnail={() => setPendingThumbnail(null)}
            onAddNote={(ts, text, thumbnailDataUrl) =>
              sendToOffscreen({ type: 'add_note', timestampSec: ts, text, thumbnailDataUrl })
            }
            onSeekTo={(ts) =>
              sendToOffscreen({ type: 'seek_to', timestampSec: ts, roomWide: canControlRoom })
            }
          />
        )}
        {activeTab === 'doubts' && (
          <DoubtsPanel
            flags={snapshot.flags}
            selfId={snapshot.selfId}
            canControlRoom={canControlRoom}
            onUpvoteFlag={(flagId) => sendToOffscreen({ type: 'upvote_flag', flagId })}
            onSeekTo={(ts) =>
              sendToOffscreen({ type: 'seek_to', timestampSec: ts, roomWide: canControlRoom })
            }
          />
        )}
        {activeTab === 'chat' && (
          <ChatPanel
            messages={snapshot.chat}
            selfId={snapshot.selfId}
            selfDisplayName={selfMember?.name || sanitizeDisplayName(prefs.displayName)}
            typingUsers={status.typingUsers ?? []}
            onSendChat={(text) => sendToOffscreen({ type: 'send_chat', text })}
            onToggleReaction={(messageId: string, emoji: ReactionEmoji) =>
              sendToOffscreen({ type: 'send_reaction', messageId, emoji })
            }
            onTypingChange={(isTyping) => sendToOffscreen({ type: 'set_typing', isTyping })}
          />
        )}
        {activeTab === 'members' && (
          <MembersPanel
            members={snapshot.members}
            maxCapacity={snapshot.settings.maxCapacity ?? 100}
            selfId={snapshot.selfId}
            onTransferHost={(targetMemberId) =>
              sendToOffscreen({ type: 'transfer_host', targetMemberId })
            }
          />
        )}
        {activeTab === 'summary' && (
          <SummaryPanel
            snapshot={snapshot}
            loading={status.summaryLoading}
            onRequestSummary={(force) => sendToOffscreen({ type: 'request_summary', force })}
            onSeekTo={(ts) =>
              sendToOffscreen({ type: 'seek_to', timestampSec: ts, roomWide: canControlRoom })
            }
          />
        )}
        {activeTab === 'settings' && (
          <SettingsPanel
            settings={snapshot.settings}
            isHost={isHost}
            canModerate={isHost || selfMember?.role === 'moderator'}
            prefs={prefs}
            onUpdateRoomSettings={(update: { controlMode?: ControlMode; waitForEveryone?: boolean }) =>
              sendToOffscreen({ type: 'update_settings', ...update })
            }
            onUpdatePrefs={savePrefs}
          />
        )}
      </main>
    </div>
  );
}
