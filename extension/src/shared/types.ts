export type ControlMode = 'host-only' | 'everyone';

export type SyncHealthLevel = 'green' | 'yellow' | 'red';

export type ReactionEmoji = '👍' | '💡' | '❓' | '🔥';

export interface PlaybackState {
  videoUrl: string;
  videoId: string;
  videoTitle: string;
  durationSec: number;
  anchorPosition: number;
  anchorServerTime: number;
  paused: boolean;
  playbackRate: number;
  version: number;
}

export interface RoomMember {
  id: string;
  name: string;
  isHost: boolean;
  buffering: boolean;
  rttMs: number;
  joinedAt: number;
}

export interface RoomSettings {
  controlMode: ControlMode;
  waitForEveryone: boolean;
}

export interface SharedNote {
  id: string;
  authorId: string;
  authorName: string;
  timestampSec: number;
  text: string;
  thumbnailDataUrl?: string;
  createdAt: number;
}

export interface DoubtFlag {
  id: string;
  authorId: string;
  authorName: string;
  timestampSec: number;
  topic?: string;
  anonymous?: boolean;
  upvoterIds: string[];
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
  reactions: Record<string, string[]>;
}

export interface TypingUser {
  id: string;
  name: string;
}

export interface StruggleTopic {
  timestampSec: number;
  topic: string;
  reason: string;
  flagCount: number;
}

export interface StudySummary {
  generatedAt: number;
  model: string;
  keyPoints: string[];
  struggleTopics: StruggleTopic[];
  revisionChecklist: string[];
}

export interface RoomSnapshot {
  roomCode: string;
  selfId: string;
  sessionToken: string;
  state: PlaybackState;
  settings: RoomSettings;
  members: RoomMember[];
  notes: SharedNote[];
  flags: DoubtFlag[];
  chat: ChatMessage[];
  summary: StudySummary | null;
}

export interface SyncMetrics {
  rttMs: number | null;
  offsetMs: number;
  driftMs: number;
  health: SyncHealthLevel;
  healthLabel: string;
  calibrated: boolean;
  lastSyncAt: number | null;
  adjustingRate: boolean;
}

export interface UserPreferences {
  displayName: string;
  serverUrl: string;
  debugMode: boolean;
}

export interface LocalVideoInfo {
  found: boolean;
  url: string;
  videoId: string;
  title: string;
  durationSec: number;
  currentTimeSec: number;
  paused: boolean;
  playbackRate: number;
  isYouTube: boolean;
  sourceKind: 'youtube' | 'html5' | 'none';
}

// ============================================================================
// Wire Protocol Messages (WebSocket Client <-> Server)
// Sync events stay compact (<200 bytes JSON) for lowest latency.
// ============================================================================

export type ClientWireMessage =
  | {
      type: 'join';
      roomCode?: string;
      name: string;
      sessionToken?: string;
      videoUrl?: string;
      videoId?: string;
      videoTitle?: string;
      durationSec?: number;
    }
  | { type: 'leave' }
  | { type: 'play'; position: number; actionId: string; version: number }
  | { type: 'pause'; position: number; actionId: string; version: number }
  | { type: 'seek'; position: number; actionId: string; version: number }
  | { type: 'rate'; rate: number; position: number; actionId: string; version: number }
  | { type: 'resync'; position?: number; actionId: string }
  | { type: 'buffering'; buffering: boolean; position: number }
  | { type: 'ping'; t0: number; rtt?: number }
  | { type: 'chat'; text: string }
  | { type: 'chat_react'; messageId: string; emoji: ReactionEmoji }
  | { type: 'typing_status'; isTyping: boolean }
  | { type: 'note'; timestampSec: number; text: string; thumbnailDataUrl?: string }
  | { type: 'flag'; timestampSec: number; topic?: string; anonymous?: boolean }
  | { type: 'flag_upvote'; flagId: string }
  | { type: 'host_transfer'; targetMemberId: string }
  | { type: 'update_settings'; controlMode?: ControlMode; waitForEveryone?: boolean }
  | { type: 'update_video'; videoUrl: string; videoId: string; videoTitle: string; durationSec: number }
  | { type: 'request_summary'; force?: boolean };

export type ServerWireMessage =
  | { type: 'state_snapshot'; snapshot: RoomSnapshot }
  | {
      type: 'play';
      version: number;
      position: number;
      executeAt: number;
      actionId: string;
      actorId?: string;
    }
  | {
      type: 'pause';
      version: number;
      position: number;
      actionId: string;
      actorId?: string;
    }
  | {
      type: 'seek';
      version: number;
      position: number;
      executeAt: number;
      actionId: string;
      actorId?: string;
    }
  | {
      type: 'rate';
      version: number;
      rate: number;
      position: number;
      anchorTime: number;
      actionId: string;
    }
  | {
      type: 'buffering';
      version: number;
      buffering: boolean;
      memberId: string;
      pausedByBuffering: boolean;
      position: number;
      executeAt?: number;
    }
  | { type: 'pong'; t0: number; t1: number; t2: number }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'chat_react'; messageId: string; reactions: Record<string, string[]> }
  | { type: 'typing_status'; memberId: string; name: string; isTyping: boolean }
  | { type: 'note'; note: SharedNote }
  | { type: 'flag'; flag: DoubtFlag }
  | { type: 'flag_upvote'; flagId: string; upvoterIds: string[] }
  | { type: 'host_transfer'; newHostId: string; members: RoomMember[] }
  | { type: 'members_update'; members: RoomMember[] }
  | { type: 'settings_update'; settings: RoomSettings }
  | { type: 'video_update'; state: PlaybackState }
  | { type: 'summary_ready'; summary: StudySummary }
  | { type: 'summary_loading'; loading: boolean }
  | { type: 'error'; code: string; message: string };

// ============================================================================
// Extension Internal Port / Runtime Messages
// ============================================================================

export type ConnectionPhase =
  | 'disconnected'
  | 'connecting'
  | 'calibrating'
  | 'connected'
  | 'reconnecting';

export interface ExtensionStatus {
  phase: ConnectionPhase;
  roomCode: string | null;
  snapshot: RoomSnapshot | null;
  metrics: SyncMetrics;
  typingUsers: TypingUser[];
  summaryLoading: boolean;
  lastError: string | null;
  videoInfo: LocalVideoInfo | null;
}

export type SidePanelToOffscreenMessage =
  | { type: 'get_status' }
  | {
      type: 'connect_and_join';
      serverUrl: string;
      name: string;
      roomCode?: string;
      videoInfo?: LocalVideoInfo | null;
    }
  | { type: 'leave_room' }
  | { type: 'send_chat'; text: string }
  | { type: 'send_reaction'; messageId: string; emoji: ReactionEmoji }
  | { type: 'set_typing'; isTyping: boolean }
  | { type: 'add_note'; timestampSec: number; text: string; thumbnailDataUrl?: string }
  | { type: 'add_flag'; timestampSec: number; topic?: string; anonymous?: boolean }
  | { type: 'upvote_flag'; flagId: string }
  | { type: 'resync_room' }
  | { type: 'seek_to'; timestampSec: number; roomWide: boolean }
  | { type: 'transfer_host'; targetMemberId: string }
  | { type: 'update_settings'; controlMode?: ControlMode; waitForEveryone?: boolean }
  | { type: 'request_summary'; force?: boolean }
  | { type: 'set_debug'; debugMode: boolean }
  | { type: 'attach_active_tab' }
  | { type: 'refresh_video_info' }
  | { type: 'capture_frame' };

export type ContentToEngineMessage =
  | { type: 'content_ready'; videoInfo: LocalVideoInfo }
  | { type: 'video_state_changed'; videoInfo: LocalVideoInfo }
  | {
      type: 'local_video_event';
      event: 'play' | 'pause' | 'seeked' | 'ratechange' | 'waiting' | 'playing';
      position: number;
      rate: number;
      timestamp: number;
    }
  | { type: 'drift_sample'; actualPosition: number; paused: boolean; buffering: boolean; seeking: boolean; rate: number }
  | { type: 'frame_captured'; dataUrl?: string; timestampSec: number; error?: string };

export type EngineToContentMessage =
  | { type: 'request_video_info' }
  | { type: 'capture_frame' }
  | {
      type: 'apply_remote_command';
      command: 'play' | 'pause' | 'seek' | 'rate' | 'hard_seek' | 'adjust_rate' | 'restore_rate';
      position?: number;
      rate?: number;
      executeAt?: number;
      offsetMs: number;
      actionId: string;
    }
  | { type: 'set_debug'; debugMode: boolean };
