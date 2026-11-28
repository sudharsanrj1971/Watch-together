import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  Check,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Gamepad2,
  Headphones,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  PhoneOff,
  Radio,
  Reply,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Smile,
  Sparkles,
  Sticker,
  UserCheck,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatTypingStatus } from '../../extension/src/shared/sanitize.ts';
import type {
  ChatMessage,
  ChatReplyRef,
  EntertainmentState,
  PartyCategory,
  PartyGameKind,
  ReactionEmoji,
  RoomMember,
  SportKind,
  TypingUser,
  WaitingMember,
} from '../../extension/src/shared/types.ts';
import { CHAT_STICKERS, PARTY_REACTIONS } from '../utils/entertainmentCatalog.ts';
import { GamesAndPollsPanel } from './GamesAndPollsPanel.tsx';
import { HangoutTiles } from './HangoutTiles.tsx';
import { ModeStudioPanel } from './ModeStudioPanel.tsx';

export type SidebarTab = 'chat' | 'people' | 'games' | 'mode';

interface RightSidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  members: RoomMember[];
  maxCapacity: number;
  waitingMembers?: WaitingMember[];
  selfId: string;
  isHost: boolean;
  canControl: boolean;
  messages: ChatMessage[];
  hasMoreChat?: boolean;
  loadingOlderChat?: boolean;
  typingUsers: TypingUser[];
  unreadChatCount: number;
  party: EntertainmentState;
  voiceJoined: boolean;
  voiceMuted: boolean;
  camEnabled: boolean;
  pushToTalk: boolean;
  isSpeaking: boolean;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  joinLeaveAlerts?: boolean;
  speakerDeviceId?: string;
  onCopyInviteLink: () => void;
  onTransferHost: (memberId: string) => void;
  onUpdateMemberRole?: (memberId: string, role: 'moderator' | 'participant') => void;
  onAdmitWaiting?: (waitingId: string) => void;
  onRejectWaiting?: (waitingId: string) => void;
  onMuteMember: (memberId: string, muted: boolean) => void;
  onRequestRemoveMember: (member: RoomMember) => void;
  onLoadOlderChat?: () => void;
  onSendChat: (
    text: string,
    replyTo?: ChatReplyRef,
    opts?: { spoiler?: boolean; sticker?: string }
  ) => void;
  onToggleChatReaction: (messageId: string, emoji: ReactionEmoji) => void;
  onSendPlayerReaction: (emoji: ReactionEmoji) => void;
  onTypingChange: (isTyping: boolean) => void;
  onToggleVoiceJoin: () => void;
  onToggleVoiceMute: () => void;
  onToggleCamera: () => void;
  onTogglePushToTalk: () => void;
  onPushToTalkHold: (active: boolean) => void;
  onUpdatePartyMode: (opts: {
    category?: PartyCategory;
    intermission?: boolean;
    spoilerFree?: boolean;
    countdownSec?: number;
    sportType?: SportKind;
    teamA?: string;
    teamB?: string;
  }) => void;
  onRateMovie: (rating: number) => void;
  onVoteTeam: (side: 'A' | 'B') => void;
  onTriggerCelebration: (label: string, emoji: ReactionEmoji) => void;
  onCreatePoll: (question: string, options: string[]) => void;
  onVotePoll: (pollId: string, optionId: string) => void;
  onClosePoll: () => void;
  onGameAction: (opts: {
    action: 'start' | 'next' | 'vote' | 'guess' | 'reveal' | 'end';
    kind?: PartyGameKind;
    optionIndex?: number;
    guessText?: string;
  }) => void;
}

const AVATAR_GRADIENTS = [
  'from-[#3B82F6] to-[#6366F1]',
  'from-[#8B5CF6] to-[#EC4899]',
  'from-[#10B981] to-[#06B6D4]',
  'from-[#F59E0B] to-[#EF4444]',
  'from-[#0EA5E9] to-[#3B82F6]',
];

function renderHighlightedChatText(text: string, members: RoomMember[]) {
  const memberNames = new Set(members.map((m) => m.name.toLowerCase()));
  const parts = text.split(/(@[A-Za-z0-9_.-]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('@') && part.length > 1) {
      const handle = part.slice(1).toLowerCase();
      const matched = memberNames.has(handle) || handle === 'everyone';
      if (matched) {
        return (
          <span
            key={idx}
            className="inline-block rounded-[6px] px-1 py-0.5 bg-[#3B82F6]/20 text-[#93C5FD] font-semibold"
          >
            {part}
          </span>
        );
      }
    }
    return <span key={idx}>{part}</span>;
  });
}

const PARTICIPANT_ROW_HEIGHT = 68;
const PARTICIPANT_OVERSCAN = 4;

export function RightSidebar({
  collapsed,
  onToggleCollapse,
  activeTab,
  onTabChange,
  members,
  maxCapacity,
  waitingMembers = [],
  selfId,
  isHost,
  canControl,
  messages,
  hasMoreChat = false,
  loadingOlderChat = false,
  typingUsers,
  unreadChatCount,
  party,
  voiceJoined,
  voiceMuted,
  camEnabled,
  pushToTalk,
  isSpeaking,
  localStream,
  remoteStreams,
  joinLeaveAlerts = true,
  speakerDeviceId,
  onCopyInviteLink,
  onTransferHost,
  onUpdateMemberRole,
  onAdmitWaiting,
  onRejectWaiting,
  onMuteMember,
  onRequestRemoveMember,
  onLoadOlderChat,
  onSendChat,
  onToggleChatReaction,
  onSendPlayerReaction,
  onTypingChange,
  onToggleVoiceJoin,
  onToggleVoiceMute,
  onToggleCamera,
  onTogglePushToTalk,
  onPushToTalkHold,
  onUpdatePartyMode,
  onRateMovie,
  onVoteTeam,
  onTriggerCelebration,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onGameAction,
}: RightSidebarProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [openMenuMemberId, setOpenMenuMemberId] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [peopleScrollTop, setPeopleScrollTop] = useState(0);
  const [peopleViewportHeight, setPeopleViewportHeight] = useState(380);
  const [chatText, setChatText] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatReplyRef | null>(null);
  const [markSpoiler, setMarkSpoiler] = useState(false);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [showScrollLatest, setShowScrollLatest] = useState(false);
  const [reactionBursts, setReactionBursts] = useState<Record<string, number>>({});

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const peopleScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const isTypingRef = useRef(false);
  const lastTypingSentRef = useRef(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevReactionCountsRef = useRef<Map<string, number>>(new Map());
  const localBurstTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const recentLocalBurstRef = useRef<Map<string, number>>(new Map());

  const selfMember = members.find((m) => m.id === selfId);
  const isModerator = isHost || selfMember?.role === 'moderator';
  const isSelfMutedByHost = Boolean(selfMember?.muted);
  const typingLabel = formatTypingStatus(typingUsers);

  const visibleMessages = useMemo(() => {
    if (joinLeaveAlerts) return messages;
    return messages.filter(
      (m) =>
        !(
          m.kind === 'system' &&
          (m.text.endsWith(' joined the watch party') || m.text.endsWith(' left'))
        )
    );
  }, [joinLeaveAlerts, messages]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => m.name.toLowerCase().includes(q));
  }, [memberSearch, members]);

  useEffect(() => {
    if (activeTab !== 'people') return;
    const el = peopleScrollRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientHeight > 0) setPeopleViewportHeight(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [activeTab, collapsed]);

  const totalMembersHeight = filteredMembers.length * PARTICIPANT_ROW_HEIGHT;
  const visibleStartIdx = Math.max(
    0,
    Math.floor(peopleScrollTop / PARTICIPANT_ROW_HEIGHT) - PARTICIPANT_OVERSCAN
  );
  const visibleEndIdx = Math.min(
    filteredMembers.length,
    Math.ceil((peopleScrollTop + peopleViewportHeight) / PARTICIPANT_ROW_HEIGHT) +
      PARTICIPANT_OVERSCAN
  );
  const visibleMembers = filteredMembers.slice(visibleStartIdx, visibleEndIdx);
  const capacityPct = Math.min(100, Math.round((members.length / Math.max(1, maxCapacity)) * 100));

  const mentionMatch = chatText.match(/(?:^|\s)@([A-Za-z0-9_.-]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates =
    mentionQuery !== null
      ? members
          .filter(
            (m) => m.id !== selfId && m.name.toLowerCase().includes(mentionQuery)
          )
          .slice(0, 4)
      : [];

  useEffect(() => {
    const closeMenus = () => {
      setOpenMenuMemberId(null);
      setShowEmojiPicker(false);
      setShowStickerPicker(false);
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      for (const timer of localBurstTimersRef.current.values()) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowScrollLatest(false);
    } else if (messages.length > 0) {
      setShowScrollLatest(true);
    }
  }, [messages.length, activeTab]);

  function triggerReactionBurst(messageId: string, emoji: ReactionEmoji, isLocal = false) {
    const key = `${messageId}:${emoji}`;
    if (isLocal) recentLocalBurstRef.current.set(key, Date.now());
    setReactionBursts((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
    const prevTimer = localBurstTimersRef.current.get(key);
    if (prevTimer) clearTimeout(prevTimer);
    const t = setTimeout(() => {
      localBurstTimersRef.current.delete(key);
      setReactionBursts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 700);
    localBurstTimersRef.current.set(key, t);
  }

  useEffect(() => {
    const prev = prevReactionCountsRef.current;
    const next = new Map<string, number>();
    const hits: Array<{ id: string; emoji: ReactionEmoji }> = [];
    for (const m of messages) {
      for (const emoji of PARTY_REACTIONS) {
        const k = `${m.id}:${emoji}`;
        const count = m.reactions[emoji]?.length ?? 0;
        next.set(k, count);
        const p = prev.get(k);
        if (p !== undefined && count > p) {
          const localTs = recentLocalBurstRef.current.get(k);
          if (localTs && Date.now() - localTs < 600) {
            recentLocalBurstRef.current.delete(k);
          } else {
            hits.push({ id: m.id, emoji });
          }
        }
      }
    }
    prevReactionCountsRef.current = next;
    for (const h of hits) triggerReactionBurst(h.id, h.emoji);
  }, [messages]);

  function clearTyping() {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange(false);
    }
  }

  function handleChatInputChange(val: string) {
    setChatText(val);
    if (!val.trim()) {
      clearTyping();
      return;
    }
    const now = Date.now();
    if (!isTypingRef.current || now - lastTypingSentRef.current >= 2000) {
      isTypingRef.current = true;
      lastTypingSentRef.current = now;
      onTypingChange(true);
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      typingTimerRef.current = null;
      if (isTypingRef.current) {
        isTypingRef.current = false;
        onTypingChange(false);
      }
    }, 2500);
  }

  function handleSelectMention(memberName: string) {
    const updated = chatText.replace(/@[A-Za-z0-9_.-]*$/, `@${memberName.replace(/\s+/g, '')} `);
    handleChatInputChange(updated);
  }

  function handleSubmitChat(e: FormEvent) {
    e.preventDefault();
    const clean = chatText.trim();
    if (!clean || isSelfMutedByHost) return;
    clearTyping();
    onSendChat(clean, replyingTo ?? undefined, {
      spoiler: markSpoiler || undefined,
    });
    setChatText('');
    setReplyingTo(null);
    setMarkSpoiler(false);
    isNearBottomRef.current = true;
  }

  function handleSendSticker(sticker: (typeof CHAT_STICKERS)[number]) {
    if (isSelfMutedByHost) return;
    clearTyping();
    onSendChat(`${sticker.emoji} ${sticker.label}`, replyingTo ?? undefined, {
      sticker: sticker.id,
      spoiler: markSpoiler || undefined,
    });
    setShowStickerPicker(false);
    setReplyingTo(null);
    setMarkSpoiler(false);
    isNearBottomRef.current = true;
  }

  function scrollToLatest() {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setShowScrollLatest(false);
    isNearBottomRef.current = true;
  }

  if (collapsed) {
    return (
      <aside
        aria-label="Collapsed room sidebar"
        className="hidden lg:flex flex-col items-center py-3 gap-3 w-14 wp-surface shrink-0 h-full"
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="w-10 h-10 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#3B82F6] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
        >
          <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            onTabChange('chat');
            onToggleCollapse();
          }}
          aria-label="Open chat"
          title="Chat"
          className="relative w-10 h-10 rounded-[10px] hover:bg-[#1B2133] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
        >
          <MessageSquare className="w-4 h-4" aria-hidden="true" />
          {unreadChatCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#3B82F6] text-[10px] font-semibold text-white flex items-center justify-center tabular-nums">
              {unreadChatCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            onTabChange('people');
            onToggleCollapse();
          }}
          aria-label={`Participants (${members.length})`}
          title={`People (${members.length})`}
          className="relative w-10 h-10 rounded-[10px] hover:bg-[#1B2133] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
        >
          <Users className="w-4 h-4" aria-hidden="true" />
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#10B981] text-[10px] font-semibold text-white flex items-center justify-center tabular-nums">
            {members.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            onTabChange('games');
            onToggleCollapse();
          }}
          aria-label="Party Games & Polls"
          title="Games & Polls"
          className="w-10 h-10 rounded-[10px] hover:bg-[#1B2133] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
        >
          <Gamepad2 className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            onTabChange('mode');
            onToggleCollapse();
          }}
          aria-label="Party Experience Mode"
          title="Party Mode"
          className="w-10 h-10 rounded-[10px] hover:bg-[#1B2133] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Room social hub"
      className="wp-surface flex flex-col w-full lg:w-[376px] xl:w-[396px] shrink-0 overflow-hidden h-[560px] lg:h-[calc(100vh-88px)] lg:sticky lg:top-4"
    >
      {/* Tab Header */}
      <div
        className="flex items-center justify-between gap-1.5 p-2 border-b shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          role="tablist"
          aria-label="Sidebar panels"
          className="grid grid-cols-4 flex-1 gap-1 p-1 rounded-[10px]"
          style={{ backgroundColor: 'var(--bg-canvas)' }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => onTabChange('chat')}
            className={`relative min-h-[36px] rounded-[8px] px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'chat'
                ? 'bg-[#141826] text-white shadow-sm border border-[#232A3D]'
                : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Chat</span>
            {unreadChatCount > 0 && activeTab !== 'chat' && (
              <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-[#3B82F6] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                {unreadChatCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'people'}
            onClick={() => onTabChange('people')}
            className={`min-h-[36px] rounded-[8px] px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'people'
                ? 'bg-[#141826] text-white shadow-sm border border-[#232A3D]'
                : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>People</span>
            <span className="text-[10px] tabular-nums opacity-75">{members.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'games'}
            onClick={() => onTabChange('games')}
            className={`relative min-h-[36px] rounded-[8px] px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'games'
                ? 'bg-[#141826] text-white shadow-sm border border-[#232A3D]'
                : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Games</span>
            {(party.activeGame || (party.activePoll && !party.activePoll.closed)) && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#8B5CF6]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mode'}
            onClick={() => onTabChange('mode')}
            className={`min-h-[36px] rounded-[8px] px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'mode'
                ? 'bg-[#141826] text-white shadow-sm border border-[#232A3D]'
                : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Mode</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="hidden lg:inline-flex w-9 h-9 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#313B54] items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer shrink-0"
        >
          <PanelRightClose className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* People + WebRTC Hangout Video Stage */}
      {activeTab === 'people' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <HangoutTiles
            members={members}
            selfId={selfId}
            localStream={localStream}
            remoteStreams={remoteStreams}
            speakerDeviceId={speakerDeviceId}
          />

          <div className="px-4 py-2.5 border-b border-[#232A3D]/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[12px] font-semibold tabular-nums">
                  {members.length} / {maxCapacity} watching
                </span>
                {waitingMembers.length > 0 && (
                  <span className="ml-2 text-[11px] font-medium text-amber-300">
                    · {waitingMembers.length} waiting
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onCopyInviteLink();
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#3B82F6]/60 px-2.5 py-1.5 text-[12px] font-medium text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                )}
                <span>{copiedLink ? 'Copied!' : 'Copy invite'}</span>
              </button>
            </div>

            <div className="h-1.5 w-full rounded-full bg-[#1B2133] overflow-hidden" aria-hidden="true">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${capacityPct}%`,
                  backgroundColor:
                    capacityPct >= 95 ? '#EF4444' : capacityPct >= 80 ? '#F59E0B' : '#3B82F6',
                }}
              />
            </div>

            {members.length > 8 && (
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#6F788C] absolute left-2.5 pointer-events-none" aria-hidden="true" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => {
                    setMemberSearch(e.target.value);
                    setPeopleScrollTop(0);
                    if (peopleScrollRef.current) peopleScrollRef.current.scrollTop = 0;
                  }}
                  placeholder={`Search ${members.length} participants...`}
                  aria-label="Search participants"
                  className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] pl-8 pr-7 py-1.5 text-[12px] text-white placeholder-[#6F788C]"
                />
                {memberSearch && (
                  <button
                    type="button"
                    onClick={() => setMemberSearch('')}
                    aria-label="Clear participant search"
                    className="absolute right-2 text-[#9AA3B5] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>

          {isModerator && waitingMembers.length > 0 && (
            <div className="mx-3 mt-2.5 rounded-[12px] border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-amber-200">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  Waiting Room ({waitingMembers.length})
                </span>
                {onAdmitWaiting && waitingMembers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      waitingMembers.forEach((w) => onAdmitWaiting(w.id));
                    }}
                    className="text-[11px] font-semibold text-[#10B981] hover:underline cursor-pointer"
                  >
                    Admit all
                  </button>
                )}
              </div>
              <div className="max-h-32 overflow-y-auto wp-scrollbar space-y-1.5">
                {waitingMembers.map((guest) => (
                  <div
                    key={guest.id}
                    className="flex items-center justify-between gap-2 rounded-[8px] bg-[#0B0E17]/60 px-2.5 py-1.5 text-[12px]"
                  >
                    <span className="font-medium truncate text-white">{guest.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onAdmitWaiting?.(guest.id)}
                        aria-label={`Admit ${guest.name}`}
                        className="inline-flex items-center gap-1 rounded-[6px] bg-[#10B981]/20 border border-[#10B981]/40 px-2 py-0.5 text-[11px] font-semibold text-[#10B981] hover:bg-[#10B981]/30 cursor-pointer"
                      >
                        <UserCheck className="w-3 h-3" aria-hidden="true" />
                        Admit
                      </button>
                      <button
                        type="button"
                        onClick={() => onRejectWaiting?.(guest.id)}
                        aria-label={`Decline ${guest.name}`}
                        className="rounded-[6px] bg-rose-500/15 border border-rose-500/35 px-1.5 py-0.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div
            ref={peopleScrollRef}
            onScroll={(e) => setPeopleScrollTop(e.currentTarget.scrollTop)}
            className="flex-1 overflow-y-auto wp-scrollbar p-3"
          >
            {filteredMembers.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[#232A3D] p-5 text-center text-[12px] text-[#9AA3B5]">
                No participants match &ldquo;{memberSearch}&rdquo;.
              </div>
            ) : (
              <div style={{ height: `${totalMembersHeight}px`, position: 'relative' }}>
                <div
                  style={{
                    transform: `translateY(${visibleStartIdx * PARTICIPANT_ROW_HEIGHT}px)`,
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                  }}
                >
                  {visibleMembers.map((member, localIdx) => {
                    const idx = visibleStartIdx + localIdx;
                    const isSelf = member.id === selfId;
                    const grad = AVATAR_GRADIENTS[idx % AVATAR_GRADIENTS.length];
                    const canModerateMember = !isSelf && (isHost || (isModerator && !member.isHost));
                    const syncState = member.buffering
                      ? { label: 'Resyncing', color: '#F59E0B' }
                      : member.rttMs > 180
                        ? { label: 'Minor delay', color: '#F59E0B' }
                        : { label: 'Synced', color: '#10B981' };

                    return (
                      <div
                        key={member.id}
                        style={{ height: `${PARTICIPANT_ROW_HEIGHT - 8}px`, marginBottom: '8px' }}
                        className="wp-elevated px-3 flex items-center gap-3 relative"
                      >
                        <div className="relative shrink-0">
                          <div
                            className={`w-9 h-9 rounded-full ${
                              member.avatarAccent ? '' : `bg-gradient-to-br ${grad}`
                            } text-white text-[13px] font-semibold flex items-center justify-center ${
                              member.isSpeaking ? 'ring-2 ring-[#10B981] ring-offset-2 ring-offset-[#1B2133]' : ''
                            }`}
                            style={
                              member.avatarAccent
                                ? { backgroundColor: member.avatarAccent }
                                : undefined
                            }
                          >
                            {member.name.slice(0, 1).toUpperCase()}
                          </div>
                          <span
                            title="Online"
                            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#10B981] border-2 border-[#1B2133]"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-semibold truncate">
                              {member.name}
                              {isSelf ? ' (You)' : ''}
                            </span>
                            {member.isHost && (
                              <span className="inline-flex items-center gap-1 rounded-[6px] bg-amber-500/15 border border-amber-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                                <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                                Host
                              </span>
                            )}
                            {!member.isHost && member.role === 'moderator' && (
                              <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#3B82F6]/15 border border-[#3B82F6]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#93C5FD] shrink-0">
                                <Shield className="w-2.5 h-2.5" aria-hidden="true" />
                                Mod
                              </span>
                            )}
                            {member.teamSide && party.category === 'sports' && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[6px] bg-[#3B82F6]/15 text-[#93C5FD] truncate max-w-[78px]">
                                {member.teamSide === 'A' ? party.teamA : party.teamB}
                              </span>
                            )}
                            {member.muted && (
                              <span className="text-[10px] font-medium text-rose-400 shrink-0">
                                Muted
                              </span>
                            )}
                          </div>
                          <div
                            className="flex items-center gap-1.5 text-[12px] tabular-nums truncate"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <span style={{ color: syncState.color }}>{syncState.label}</span>
                            {member.rttMs > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{member.rttMs}ms</span>
                              </>
                            )}
                            {member.statusText && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate">{member.statusText}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {member.camEnabled && (
                            <span
                              title="Camera active"
                              className="w-7 h-7 rounded-[8px] bg-[#3B82F6]/15 text-[#60A5FA] flex items-center justify-center"
                            >
                              <Video className="w-3.5 h-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <span
                            title={
                              member.voiceJoined
                                ? member.voiceMuted
                                  ? 'Voice muted'
                                  : member.isSpeaking
                                    ? 'Speaking'
                                    : 'Voice active'
                                : 'Voice off'
                            }
                            className={`w-7 h-7 rounded-[8px] flex items-center justify-center ${
                              member.isSpeaking
                                ? 'bg-[#10B981]/20 text-[#10B981]'
                                : member.voiceJoined && !member.voiceMuted
                                  ? 'text-[#10B981]'
                                  : 'text-[#6F788C]'
                            }`}
                          >
                            {member.voiceJoined && !member.voiceMuted ? (
                              <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </span>

                          {canModerateMember && (
                            <div className="relative" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenMenuMemberId((cur) => (cur === member.id ? null : member.id))
                                }
                                aria-label={`Manage ${member.name}`}
                                title="Moderation actions"
                                className="w-8 h-8 rounded-[8px] hover:bg-[#141826] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer"
                              >
                                <MoreVertical className="w-4 h-4" aria-hidden="true" />
                              </button>

                              {openMenuMemberId === member.id && (
                                <div
                                  role="menu"
                                  className="absolute right-0 mt-1 w-44 wp-surface p-1 z-30 space-y-0.5"
                                >
                                  {isHost && (
                                    <>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenMenuMemberId(null);
                                          onTransferHost(member.id);
                                        }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] hover:bg-[#1B2133] cursor-pointer text-left"
                                      >
                                        <Crown className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                                        Make host
                                      </button>
                                      {onUpdateMemberRole && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuMemberId(null);
                                            onUpdateMemberRole(
                                              member.id,
                                              member.role === 'moderator' ? 'participant' : 'moderator'
                                            );
                                          }}
                                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] hover:bg-[#1B2133] cursor-pointer text-left"
                                        >
                                          <Shield className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                                          {member.role === 'moderator' ? 'Remove moderator' : 'Make moderator'}
                                        </button>
                                      )}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuMemberId(null);
                                      onMuteMember(member.id, !member.muted);
                                    }}
                                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] hover:bg-[#1B2133] cursor-pointer text-left"
                                  >
                                    {member.muted ? (
                                      <>
                                        <Volume2 className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
                                        Unmute
                                      </>
                                    ) : (
                                      <>
                                        <VolumeX className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                                        Mute
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuMemberId(null);
                                      onRequestRemoveMember(member);
                                    }}
                                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] text-rose-400 hover:bg-rose-500/10 cursor-pointer text-left"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                    Remove
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Party Games & Live Polls Tab */}
      {activeTab === 'games' && (
        <GamesAndPollsPanel
          selfId={selfId}
          activePoll={party.activePoll}
          activeGame={party.activeGame}
          onCreatePoll={onCreatePoll}
          onVotePoll={onVotePoll}
          onClosePoll={onClosePoll}
          onGameAction={onGameAction}
        />
      )}

      {/* Entertainment Mode Studio Tab */}
      {activeTab === 'mode' && (
        <ModeStudioPanel
          selfId={selfId}
          canControl={canControl}
          party={party}
          onUpdatePartyMode={onUpdatePartyMode}
          onRateMovie={onRateMovie}
          onVoteTeam={onVoteTeam}
          onTriggerCelebration={onTriggerCelebration}
        />
      )}

      {/* Real-Time Chat Tab */}
      {activeTab === 'chat' && (
        <div className="flex-1 min-h-0 flex flex-col relative">
          {party.spoilerFree && (
            <div className="px-3 py-1.5 border-b border-amber-500/25 bg-amber-500/10 flex items-center justify-between text-[11px] text-amber-200">
              <span className="flex items-center gap-1.5 font-medium">
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                Spoiler-safe chat active
              </span>
              <span className="opacity-80">Tap blurred tags to reveal</span>
            </div>
          )}

          <div
            ref={chatScrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              const near = distFromBottom < 48;
              isNearBottomRef.current = near;
              if (near) setShowScrollLatest(false);
            }}
            className="flex-1 overflow-y-auto wp-scrollbar p-3 space-y-2.5"
          >
            {hasMoreChat && onLoadOlderChat && (
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  disabled={loadingOlderChat}
                  onClick={onLoadOlderChat}
                  className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#3B82F6]/60 px-3 py-1.5 text-[11px] font-semibold text-[#9AA3B5] hover:text-white cursor-pointer disabled:opacity-50"
                >
                  {loadingOlderChat && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                  <span>{loadingOlderChat ? 'Loading history...' : 'Load older messages'}</span>
                </button>
              </div>
            )}
            {visibleMessages.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[#232A3D] p-6 text-center space-y-1 my-4">
                <p className="text-[13px] font-medium">Party chat is open</p>
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Drop a message, sticker, or @mention a friend while you watch.
                </p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                if (msg.kind === 'system') {
                  return (
                    <div
                      key={msg.id}
                      className="text-center py-1 text-[12px]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span>{msg.text}</span>
                      <span className="ml-1.5 opacity-60 tabular-nums text-[11px]">
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  );
                }

                const isSelf = msg.authorId === selfId;
                const isBlurred = Boolean(msg.spoiler && !revealedSpoilers[msg.id]);
                const stickerMeta = msg.sticker
                  ? CHAT_STICKERS.find((s) => s.id === msg.sticker)
                  : null;

                return (
                  <div
                    key={msg.id}
                    className={`group rounded-[12px] border p-2.5 space-y-1.5 ${
                      isSelf
                        ? 'border-[#3B82F6]/35 bg-[#3B82F6]/10'
                        : 'border-[#232A3D] bg-[#1B2133]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold truncate">{msg.authorName}</span>
                        {msg.spoiler && (
                          <span className="rounded-[6px] bg-amber-500/15 border border-amber-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                            Spoiler
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setReplyingTo({
                              id: msg.id,
                              authorName: msg.authorName,
                              text: msg.spoiler ? 'Spoiler message' : msg.text.slice(0, 80),
                            })
                          }
                          aria-label={`Reply to ${msg.authorName}`}
                          title="Reply"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[#9AA3B5] hover:text-white transition-opacity cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>

                    {msg.replyTo && (
                      <div
                        className="rounded-[8px] px-2.5 py-1 text-[11px] bg-black/25 border border-[#232A3D] truncate"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span className="font-semibold text-[#60A5FA]">{msg.replyTo.authorName}:</span>{' '}
                        {msg.replyTo.text}
                      </div>
                    )}

                    {isBlurred ? (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedSpoilers((prev) => ({ ...prev, [msg.id]: true }))
                        }
                        className="w-full rounded-[8px] border border-amber-500/30 bg-black/35 px-2.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer hover:bg-black/50"
                      >
                        <span className="text-[12px] blur-[4px] select-none truncate">
                          {msg.text}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 shrink-0">
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          Reveal
                        </span>
                      </button>
                    ) : stickerMeta ? (
                      <div className="rounded-[10px] border border-[#8B5CF6]/40 bg-gradient-to-r from-[#3B82F6]/15 to-[#8B5CF6]/20 px-3 py-2 flex items-center gap-2.5">
                        <span className="text-2xl leading-none">{stickerMeta.emoji}</span>
                        <span className="text-[13px] font-semibold text-white">
                          {stickerMeta.label}
                        </span>
                      </div>
                    ) : (
                      <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {renderHighlightedChatText(msg.text, members)}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {PARTY_REACTIONS.map((emoji) => {
                        const list = msg.reactions[emoji] ?? [];
                        const active = list.includes(selfId);
                        const burstSeq = reactionBursts[`${msg.id}:${emoji}`];
                        if (list.length === 0 && !active) {
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                triggerReactionBurst(msg.id, emoji, true);
                                onToggleChatReaction(msg.id, emoji);
                              }}
                              aria-label={`React ${emoji}`}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded-[8px] px-1.5 py-0.5 text-[11px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/60 transition-opacity cursor-pointer"
                            >
                              {emoji}
                            </button>
                          );
                        }
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              if (!active) triggerReactionBurst(msg.id, emoji, true);
                              onToggleChatReaction(msg.id, emoji);
                            }}
                            className={`relative overflow-visible inline-flex items-center gap-1 rounded-[8px] px-1.5 py-0.5 text-[11px] border transition-colors cursor-pointer ${
                              active
                                ? 'border-[#3B82F6]/60 bg-[#3B82F6]/20 text-white'
                                : 'border-[#232A3D] bg-[#141826] text-[#9AA3B5] hover:text-white'
                            }`}
                          >
                            {burstSeq !== undefined && (
                              <span
                                key={burstSeq}
                                aria-hidden="true"
                                className="pointer-events-none select-none absolute -top-2 left-1/2 text-sm leading-none animate-reaction-float z-10"
                              >
                                {emoji}
                              </span>
                            )}
                            <span
                              key={burstSeq !== undefined ? `pop-${burstSeq}` : 'idle'}
                              className={burstSeq !== undefined ? 'inline-block animate-reaction-pop' : 'inline-block'}
                            >
                              {emoji}
                            </span>
                            <span className="tabular-nums">{list.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {showScrollLatest && (
            <button
              type="button"
              onClick={scrollToLatest}
              className="absolute bottom-40 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] shadow-lg cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
              Scroll to latest
            </button>
          )}

          {typingLabel && (
            <div
              aria-live="polite"
              className="px-3 py-1.5 border-t border-[#232A3D]/60 flex items-center gap-2 text-[12px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                <span className="w-1 h-1 rounded-full bg-current animate-pulse" />
                <span className="w-1 h-1 rounded-full bg-current animate-pulse" style={{ animationDelay: '150ms' }} />
                <span className="w-1 h-1 rounded-full bg-current animate-pulse" style={{ animationDelay: '300ms' }} />
              </span>
              <span className="truncate">{typingLabel}</span>
            </div>
          )}

          {/* Live Player Emoji Burst Bar */}
          <div className="px-3 py-1.5 border-t border-[#232A3D] flex items-center justify-between gap-1 bg-[#111522]">
            <span className="text-[11px] font-medium shrink-0" style={{ color: 'var(--text-muted)' }}>
              Screen react
            </span>
            <div className="flex items-center gap-0.5 overflow-x-auto wp-scrollbar">
              {PARTY_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onSendPlayerReaction(emoji)}
                  title={`Float ${emoji} on video`}
                  aria-label={`Send ${emoji} reaction to video`}
                  className="w-7 h-7 rounded-[8px] hover:bg-[#1B2133] flex items-center justify-center text-sm transition-transform active:scale-125 cursor-pointer shrink-0"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          {/* Chat Input Area */}
          <form
            onSubmit={handleSubmitChat}
            className="p-3 border-t border-[#232A3D] space-y-2 relative"
            style={{ backgroundColor: 'var(--bg-surface)' }}
          >
            {mentionCandidates.length > 0 && (
              <div className="absolute bottom-full left-3 right-3 mb-1 wp-surface p-1.5 z-30 space-y-0.5">
                {mentionCandidates.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMention(m.name)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] text-[12px] hover:bg-[#1B2133] text-left cursor-pointer"
                  >
                    <span className="font-semibold text-[#60A5FA]">@{m.name}</span>
                    {m.isHost && <span className="text-[10px] text-amber-300">Host</span>}
                  </button>
                ))}
              </div>
            )}

            {replyingTo && (
              <div className="flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-[12px] bg-[#1B2133] border border-[#232A3D]">
                <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                  Replying to <strong className="text-[#60A5FA]">{replyingTo.authorName}</strong>:{' '}
                  {replyingTo.text}
                </span>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="text-[#9AA3B5] hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {isSelfMutedByHost ? (
              <div className="flex items-center gap-2 rounded-[10px] border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>You were muted by the room host.</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 relative">
                  <div className="relative flex-1 min-w-0 flex items-center">
                    <input
                      type="text"
                      maxLength={500}
                      value={chatText}
                      onChange={(e) => handleChatInputChange(e.target.value)}
                      onBlur={clearTyping}
                      placeholder="Message room or @mention..."
                      aria-label="Chat message"
                      className="w-full min-h-[42px] sm:min-h-[38px] rounded-[12px] border pl-3 pr-24 text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    />

                    <div className="absolute right-1.5 flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setMarkSpoiler((v) => !v)}
                        aria-pressed={markSpoiler}
                        title={markSpoiler ? 'Spoiler tag ON' : 'Mark as spoiler'}
                        aria-label="Toggle spoiler tag"
                        className={`p-1.5 rounded-[8px] cursor-pointer ${
                          markSpoiler
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-[#9AA3B5] hover:text-white'
                        }`}
                      >
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowEmojiPicker(false);
                          setShowStickerPicker((v) => !v);
                        }}
                        title="Send sticker card"
                        aria-label="Send sticker card"
                        className="p-1.5 rounded-[8px] text-[#9AA3B5] hover:text-white cursor-pointer"
                      >
                        <Sticker className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowStickerPicker(false);
                          setShowEmojiPicker((v) => !v);
                        }}
                        aria-label="Insert emoji"
                        title="Emoji picker"
                        className="p-1.5 rounded-[8px] text-[#9AA3B5] hover:text-white cursor-pointer"
                      >
                        <Smile className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {showEmojiPicker && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute bottom-12 right-0 wp-surface p-2 grid grid-cols-6 gap-1 z-30"
                      >
                        {['❤️', '😂', '🔥', '😭', '😮', '👏', '💀', '👍', '🍿', '🎬', '🏆', '🎉'].map(
                          (em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                handleChatInputChange(`${chatText}${em}`);
                                setShowEmojiPicker(false);
                              }}
                              className="w-8 h-8 rounded-[8px] hover:bg-[#1B2133] flex items-center justify-center text-base cursor-pointer"
                            >
                              {em}
                            </button>
                          )
                        )}
                      </div>
                    )}

                    {showStickerPicker && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute bottom-12 right-0 w-60 wp-surface p-2 grid grid-cols-2 gap-1.5 z-30"
                      >
                        {CHAT_STICKERS.map((sticker) => (
                          <button
                            key={sticker.id}
                            type="button"
                            onClick={() => handleSendSticker(sticker)}
                            className="rounded-[8px] border border-[#232A3D] bg-[#1B2133] hover:border-[#8B5CF6] px-2 py-1.5 flex items-center gap-1.5 text-left text-[11px] font-medium cursor-pointer"
                          >
                            <span className="text-base">{sticker.emoji}</span>
                            <span className="truncate">{sticker.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={!chatText.trim()}
                    aria-label="Send message"
                    title="Send"
                    className="w-10 h-[42px] sm:h-[38px] rounded-[12px] bg-[#3B82F6] hover:bg-[#2563EB] text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </form>
        </div>
      )}

      {/* Voice & Camera Hangout Bar */}
      <div
        className="px-3 py-2.5 border-t flex items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onToggleVoiceJoin}
            className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 min-h-[34px] text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              voiceJoined
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25'
                : 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/35 hover:bg-[#10B981]/25'
            }`}
          >
            {voiceJoined ? (
              <>
                <PhoneOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Leave</span>
              </>
            ) : (
              <>
                <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Voice</span>
              </>
            )}
          </button>

          {voiceJoined && (
            <button
              type="button"
              disabled={isSelfMutedByHost}
              onClick={onToggleVoiceMute}
              aria-label={voiceMuted ? 'Unmute microphone' : 'Mute microphone'}
              title={isSelfMutedByHost ? 'Muted by host' : voiceMuted ? 'Unmute mic' : 'Mute mic'}
              className={`w-8 h-8 rounded-[8px] border flex items-center justify-center cursor-pointer disabled:opacity-40 ${
                voiceMuted
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                  : isSpeaking
                    ? 'border-[#10B981] bg-[#10B981]/20 text-[#10B981]'
                    : 'border-[#232A3D] bg-[#1B2133] text-white'
              }`}
            >
              {voiceMuted ? (
                <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Mic className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={camEnabled ? 'Turn off camera' : 'Turn on camera'}
            title={camEnabled ? 'Turn off webcam' : 'Share webcam in Hangout'}
            className={`w-8 h-8 rounded-[8px] border flex items-center justify-center cursor-pointer ${
              camEnabled
                ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#60A5FA]'
                : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
            }`}
          >
            {camEnabled ? (
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <VideoOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {voiceJoined && pushToTalk && (
            <button
              type="button"
              disabled={isSelfMutedByHost}
              onMouseDown={() => onPushToTalkHold(true)}
              onMouseUp={() => onPushToTalkHold(false)}
              onMouseLeave={() => onPushToTalkHold(false)}
              onTouchStart={() => onPushToTalkHold(true)}
              onTouchEnd={() => onPushToTalkHold(false)}
              className={`rounded-[8px] px-2.5 py-1 text-[11px] font-semibold border cursor-pointer ${
                isSpeaking
                  ? 'bg-[#10B981] border-[#10B981] text-white'
                  : 'bg-[#1B2133] border-[#232A3D] text-[#9AA3B5] hover:text-white'
              }`}
            >
              Hold PTT
            </button>
          )}

          <button
            type="button"
            onClick={onTogglePushToTalk}
            title="Toggle Push-to-Talk mode"
            aria-pressed={pushToTalk}
            className={`inline-flex items-center gap-1 rounded-[8px] border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              pushToTalk
                ? 'border-[#8B5CF6] bg-[#8B5CF6]/15 text-[#C4B5FD]'
                : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Radio className="w-3 h-3" aria-hidden="true" />
            PTT
          </button>
        </div>
      </div>
    </aside>
  );
}
