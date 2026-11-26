export type ControlMode = 'host-only' | 'everyone';

export type SyncHealthLevel = 'green' | 'yellow' | 'red';

export type ReactionEmoji = '❤️' | '😂' | '🔥' | '😭' | '😮' | '👏' | '💀' | '👍' | '💡' | '❓';

export type RepeatMode = 'off' | 'all' | 'one';

export type VideoSourceKind = 'youtube' | 'mp4' | 'local' | 'demo';

export type PartyCategory = 'movie' | 'sports' | 'youtube' | 'music' | 'gaming';

export type SportKind = 'cricket' | 'football' | 'basketball';

export type PartyGameKind =
  | 'truth_dare'
  | 'would_rather'
  | 'movie_trivia'
  | 'guess_movie'
  | 'quick_poll'
  | 'guess_song'
  | 'charades';

export interface QueueItem {
  id: string;
  title: string;
  videoUrl: string;
  videoId: string;
  durationSec: number;
  thumbnailUrl?: string;
  sourceKind: VideoSourceKind;
  addedBy: string;
}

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

export type RoomRole = 'host' | 'moderator' | 'participant';

export interface WaitingMember {
  id: string;
  name: string;
  avatarAccent?: string;
  statusText?: string;
  requestedAt: number;
}

export interface RoomMember {
  id: string;
  name: string;
  isHost: boolean;
  role?: RoomRole;
  buffering: boolean;
  rttMs: number;
  joinedAt: number;
  muted?: boolean;
  voiceJoined?: boolean;
  voiceMuted?: boolean;
  isSpeaking?: boolean;
  camEnabled?: boolean;
  avatarAccent?: string;
  statusText?: string;
  teamSide?: 'A' | 'B';
}

export interface RoomSettings {
  controlMode: ControlMode;
  waitForEveryone: boolean;
  roomName?: string;
  isPublic?: boolean;
  locked?: boolean;
  maxCapacity?: number;
  waitingRoomEnabled?: boolean;
  shuffle?: boolean;
  repeatMode?: RepeatMode;
  category?: PartyCategory;
}

export interface PartyPollOption {
  id: string;
  label: string;
  voterIds: string[];
}

export interface PartyPoll {
  id: string;
  question: string;
  options: PartyPollOption[];
  createdBy: string;
  createdAt: number;
  closed: boolean;
}

export interface PartyGameState {
  id: string;
  kind: PartyGameKind;
  round: number;
  prompt: string;
  subPrompt?: string;
  options?: string[];
  optionVotes?: Record<string, string[]>;
  correctIndex?: number;
  revealed?: boolean;
  activeActorId?: string;
  activeActorName?: string;
  scores: Record<string, number>;
  winnerName?: string;
  roundStartedAt: number;
}

export interface EntertainmentState {
  category: PartyCategory;
  countdownEndAt: number | null;
  intermission: boolean;
  spoilerFree: boolean;
  movieRatings: Record<string, number>;
  sportType: SportKind;
  teamA: string;
  teamB: string;
  teamVotes: Record<string, 'A' | 'B'>;
  activePoll: PartyPoll | null;
  activeGame: PartyGameState | null;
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

export interface ChatReplyRef {
  id: string;
  authorName: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
  reactions: Record<string, string[]>;
  kind?: 'user' | 'system';
  replyTo?: ChatReplyRef;
  spoiler?: boolean;
  sticker?: string;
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
  waitingMembers?: WaitingMember[];
  hasMoreChat?: boolean;
  notes: SharedNote[];
  flags: DoubtFlag[];
  chat: ChatMessage[];
  summary: StudySummary | null;
  queue?: QueueItem[];
  activeQueueIndex?: number;
  party?: EntertainmentState;
}

export interface PublicRoomListing {
  roomCode: string;
  roomName: string;
  category: PartyCategory;
  videoTitle: string;
  memberCount: number;
  maxCapacity?: number;
  locked: boolean;
  createdAt: number;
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

export type RtcSignalPayload =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };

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
      inviteToken?: string;
      roomName?: string;
      isPublic?: boolean;
      controlMode?: ControlMode;
      category?: PartyCategory;
      maxCapacity?: number;
      waitingRoomEnabled?: boolean;
      avatarAccent?: string;
      statusText?: string;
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
  | { type: 'sync_request' }
  | { type: 'buffering'; buffering: boolean; position: number }
  | { type: 'ping'; t0: number; rtt?: number }
  | { type: 'chat'; text: string; replyTo?: ChatReplyRef; spoiler?: boolean; sticker?: string }
  | { type: 'chat_react'; messageId: string; emoji: ReactionEmoji }
  | { type: 'player_react'; emoji: ReactionEmoji }
  | { type: 'typing_status'; isTyping: boolean }
  | {
      type: 'voice_state';
      voiceJoined: boolean;
      voiceMuted: boolean;
      isSpeaking: boolean;
      camEnabled?: boolean;
    }
  | { type: 'profile_update'; name?: string; avatarAccent?: string; statusText?: string }
  | { type: 'rtc_signal'; targetMemberId: string; signal: RtcSignalPayload }
  | {
      type: 'party_mode_update';
      category?: PartyCategory;
      intermission?: boolean;
      spoilerFree?: boolean;
      countdownSec?: number;
      sportType?: SportKind;
      teamA?: string;
      teamB?: string;
    }
  | { type: 'movie_rate'; rating: number }
  | { type: 'team_vote'; side: 'A' | 'B' }
  | { type: 'celebration_trigger'; label: string; emoji: ReactionEmoji }
  | { type: 'poll_create'; question: string; options: string[] }
  | { type: 'poll_vote'; pollId: string; optionId: string }
  | { type: 'poll_close' }
  | {
      type: 'game_action';
      action: 'start' | 'next' | 'vote' | 'guess' | 'reveal' | 'end';
      kind?: PartyGameKind;
      optionIndex?: number;
      guessText?: string;
    }
  | { type: 'note'; timestampSec: number; text: string; thumbnailDataUrl?: string }
  | { type: 'flag'; timestampSec: number; topic?: string; anonymous?: boolean }
  | { type: 'flag_upvote'; flagId: string }
  | { type: 'host_transfer'; targetMemberId: string }
  | { type: 'mute_member'; targetMemberId: string; muted: boolean }
  | { type: 'remove_member'; targetMemberId: string }
  | { type: 'end_room' }
  | {
      type: 'update_settings';
      controlMode?: ControlMode;
      waitForEveryone?: boolean;
      roomName?: string;
      isPublic?: boolean;
      locked?: boolean;
      maxCapacity?: number;
      waitingRoomEnabled?: boolean;
      category?: PartyCategory;
    }
  | { type: 'role_update'; targetMemberId: string; role: 'moderator' | 'participant' }
  | { type: 'waiting_admit'; targetWaitingId: string }
  | { type: 'waiting_reject'; targetWaitingId: string }
  | { type: 'sync_telemetry'; driftMs: number; rttMs?: number }
  | { type: 'update_video'; videoUrl: string; videoId: string; videoTitle: string; durationSec: number }
  | {
      type: 'queue_add';
      item: {
        title: string;
        videoUrl: string;
        videoId: string;
        durationSec: number;
        thumbnailUrl?: string;
        sourceKind: VideoSourceKind;
      };
      playNow?: boolean;
      playNext?: boolean;
    }
  | { type: 'queue_remove'; itemId: string }
  | { type: 'queue_reorder'; fromIndex: number; toIndex: number }
  | { type: 'queue_play_index'; index: number }
  | { type: 'queue_settings'; shuffle?: boolean; repeatMode?: RepeatMode }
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
      actorName?: string;
    }
  | {
      type: 'pause';
      version: number;
      position: number;
      actionId: string;
      actorId?: string;
      actorName?: string;
    }
  | {
      type: 'seek';
      version: number;
      position: number;
      executeAt: number;
      actionId: string;
      actorId?: string;
      actorName?: string;
    }
  | {
      type: 'rate';
      version: number;
      rate: number;
      position: number;
      anchorTime: number;
      actionId: string;
      actorName?: string;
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
  | { type: 'sync_response'; state: PlaybackState; expectedPosition: number; serverTime: number }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'chat_react'; messageId: string; reactions: Record<string, string[]> }
  | { type: 'player_react'; id: string; emoji: ReactionEmoji; memberId: string; memberName: string }
  | { type: 'typing_status'; memberId: string; name: string; isTyping: boolean }
  | { type: 'rtc_signal'; fromMemberId: string; signal: RtcSignalPayload }
  | { type: 'party_update'; party: EntertainmentState }
  | { type: 'celebration'; id: string; label: string; emoji: ReactionEmoji; memberName: string }
  | { type: 'note'; note: SharedNote }
  | { type: 'flag'; flag: DoubtFlag }
  | { type: 'flag_upvote'; flagId: string; upvoterIds: string[] }
  | { type: 'host_transfer'; newHostId: string; members?: RoomMember[] }
  | { type: 'members_update'; members: RoomMember[] }
  | { type: 'user_joined'; member: RoomMember; memberCount: number }
  | { type: 'user_left'; memberId: string; memberCount: number; newHostId?: string }
  | { type: 'user_reconnected'; member: RoomMember; memberCount: number }
  | {
      type: 'presence_update';
      patch: Partial<RoomMember> & { id: string };
    }
  | { type: 'role_updated'; memberId: string; role: RoomRole; isHost: boolean }
  | {
      type: 'waiting_room_enter';
      roomCode: string;
      roomName: string;
      waitingId: string;
      position: number;
      reason: 'waiting_room' | 'room_full';
    }
  | { type: 'waiting_room_update'; waitingMembers: WaitingMember[] }
  | { type: 'waiting_room_rejected'; roomCode: string; message: string }
  | { type: 'settings_update'; settings: RoomSettings }
  | { type: 'video_update'; state: PlaybackState }
  | {
      type: 'queue_update';
      queue: QueueItem[];
      activeQueueIndex: number;
      shuffle: boolean;
      repeatMode: RepeatMode;
    }
  | { type: 'room_ended'; message: string }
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
  | 'waiting'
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
  | { type: 'send_player_reaction'; emoji: ReactionEmoji }
  | { type: 'set_typing'; isTyping: boolean }
  | { type: 'add_note'; timestampSec: number; text: string; thumbnailDataUrl?: string }
  | { type: 'add_flag'; timestampSec: number; topic?: string; anonymous?: boolean }
  | { type: 'upvote_flag'; flagId: string }
  | { type: 'resync_room' }
  | { type: 'seek_to'; timestampSec: number; roomWide: boolean }
  | { type: 'set_rate'; rate: number }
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
