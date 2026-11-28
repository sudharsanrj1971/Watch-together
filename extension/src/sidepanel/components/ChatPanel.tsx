import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowDown, Eye, Send } from 'lucide-react';
import { formatTypingStatus } from '../../shared/sanitize.ts';
import type { ChatMessage, ReactionEmoji, TypingUser } from '../../shared/types.ts';

interface ChatPanelProps {
  messages: ChatMessage[];
  selfId: string;
  selfDisplayName?: string;
  typingUsers: TypingUser[];
  onSendChat: (text: string) => void;
  onToggleReaction: (messageId: string, emoji: ReactionEmoji) => void;
  onTypingChange: (isTyping: boolean) => void;
}

const REACTION_OPTIONS: ReactionEmoji[] = ['❤️', '😂', '🔥', '👏', '😮', '👍'];
const TYPING_HEARTBEAT_MS = 2000;
const TYPING_IDLE_STOP_MS = 2500;
const NEAR_BOTTOM_THRESHOLD_PX = 64;

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_THRESHOLD_PX;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function splitMessageByDisplayName(
  text: string,
  displayName: string
): Array<{ text: string; highlighted: boolean }> {
  const trimmed = displayName.trim();
  if (!trimmed || !text) {
    return [{ text, highlighted: false }];
  }

  const patterns: string[] = [];
  const compact = trimmed.replace(/\s+/g, '');
  if (compact && compact !== trimmed) {
    patterns.push(`@${escapeRegExp(compact)}`);
  }
  patterns.push(trimmed.length >= 2 ? `@?${escapeRegExp(trimmed)}` : `@${escapeRegExp(trimmed)}`);

  // Deduplicate and match longer forms before shorter ones (e.g., "@Sam Lee" before "Sam Lee").
  const uniquePatterns = Array.from(new Set(patterns)).sort((a, b) => b.length - a.length);
  const regex = new RegExp(
    `(?<![A-Za-z0-9_])(?:${uniquePatterns.join('|')})(?![A-Za-z0-9_])`,
    'gi'
  );

  const segments: Array<{ text: string; highlighted: boolean }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), highlighted: false });
    }
    segments.push({ text: match[0], highlighted: true });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), highlighted: false });
  }

  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}

export function ChatPanel({
  messages,
  selfId,
  selfDisplayName,
  typingUsers,
  onSendChat,
  onToggleReaction,
  onTypingChange,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [reactionBursts, setReactionBursts] = useState<Record<string, number>>({});
  const [showScrollLatest, setShowScrollLatest] = useState(false);
  const [unseenCount, setUnseenCount] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const hasInitializedScrollRef = useRef(false);
  const prevMessageCountRef = useRef(messages.length);
  const prevCountsRef = useRef<Map<string, number>>(new Map());
  const burstTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const recentLocalBurstsRef = useRef<Map<string, number>>(new Map());
  const isTypingRef = useRef(false);
  const lastSentAtRef = useRef(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;

  const typingLabel = formatTypingStatus(typingUsers);

  const resolvedDisplayName = useMemo(() => {
    const explicit = selfDisplayName?.trim();
    if (explicit) return explicit;
    const ownMessage = messages.find((m) => m.authorId === selfId && m.authorName.trim());
    return ownMessage?.authorName.trim() ?? '';
  }, [selfDisplayName, messages, selfId]);

  function triggerReactionBurst(messageId: string, emoji: ReactionEmoji, isLocalClick = false) {
    const key = `${messageId}:${emoji}`;
    if (isLocalClick) {
      recentLocalBurstsRef.current.set(key, Date.now());
    }
    setReactionBursts((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
    const existing = burstTimersRef.current.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      burstTimersRef.current.delete(key);
      setReactionBursts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 720);
    burstTimersRef.current.set(key, timer);
  }

  useEffect(() => {
    const prevCounts = prevCountsRef.current;
    const nextCounts = new Map<string, number>();
    const newlyIncreased: Array<{ messageId: string; emoji: ReactionEmoji }> = [];

    for (const msg of messages) {
      for (const emoji of REACTION_OPTIONS) {
        const key = `${msg.id}:${emoji}`;
        const count = msg.reactions[emoji]?.length ?? 0;
        nextCounts.set(key, count);
        const prev = prevCounts.get(key);
        if (prev !== undefined && count > prev) {
          const localAt = recentLocalBurstsRef.current.get(key);
          if (localAt && Date.now() - localAt < 600) {
            recentLocalBurstsRef.current.delete(key);
          } else {
            newlyIncreased.push({ messageId: msg.id, emoji });
          }
        }
      }
    }

    prevCountsRef.current = nextCounts;
    for (const item of newlyIncreased) {
      triggerReactionBurst(item.messageId, item.emoji);
    }
  }, [messages]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    const prevCount = prevMessageCountRef.current;
    prevMessageCountRef.current = messages.length;

    if (!el) return;

    if (!hasInitializedScrollRef.current) {
      hasInitializedScrollRef.current = true;
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      return;
    }

    const addedCount = messages.length - prevCount;
    if (addedCount <= 0) {
      if (isNearBottomRef.current) {
        setShowScrollLatest(false);
        setUnseenCount(0);
      }
      return;
    }

    const latestMsg = messages[messages.length - 1];
    const sentBySelf = latestMsg?.authorId === selfId;

    if (isNearBottomRef.current || sentBySelf) {
      isNearBottomRef.current = true;
      setShowScrollLatest(false);
      setUnseenCount(0);
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else {
      setShowScrollLatest(true);
      setUnseenCount((prev) => prev + addedCount);
    }
  }, [messages, selfId]);

  useEffect(() => {
    return () => {
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      for (const timer of burstTimersRef.current.values()) {
        clearTimeout(timer);
      }
      burstTimersRef.current.clear();
      if (isTypingRef.current) {
        isTypingRef.current = false;
        onTypingChangeRef.current(false);
      }
    };
  }, []);

  function handleContainerScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nearBottom = isNearBottom(el);
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowScrollLatest(false);
      setUnseenCount(0);
    }
  }

  function scrollToLatest() {
    isNearBottomRef.current = true;
    setShowScrollLatest(false);
    setUnseenCount(0);
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  function clearTypingState() {
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange(false);
    }
  }

  function handleInputChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    setText(next);

    if (!next.trim()) {
      clearTypingState();
      return;
    }

    const now = Date.now();
    if (!isTypingRef.current || now - lastSentAtRef.current >= TYPING_HEARTBEAT_MS) {
      isTypingRef.current = true;
      lastSentAtRef.current = now;
      onTypingChange(true);
    }

    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    stopTimerRef.current = setTimeout(() => {
      stopTimerRef.current = null;
      if (isTypingRef.current) {
        isTypingRef.current = false;
        onTypingChange(false);
      }
    }, TYPING_IDLE_STOP_MS);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    clearTypingState();
    isNearBottomRef.current = true;
    setShowScrollLatest(false);
    setUnseenCount(0);
    onSendChat(trimmed);
    setText('');
  }

  return (
    <div className="flex flex-col h-full">
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollContainerRef}
          onScroll={handleContainerScroll}
          className="h-full overflow-y-auto px-3 py-2.5 space-y-2.5"
        >
          {messages.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
              No messages yet. Say hello or drop a quick reaction to your watch party.
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.kind === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="rounded-md border border-slate-800/70 bg-slate-900/40 px-2.5 py-1.5 text-center text-[11px] text-slate-400"
                  >
                    {splitMessageByDisplayName(msg.text, resolvedDisplayName).map((part, idx) =>
                      part.highlighted ? (
                        <mark
                          key={idx}
                          className="rounded px-1 py-0.5 bg-amber-400/20 text-amber-200 font-semibold"
                        >
                          {part.text}
                        </mark>
                      ) : (
                        <span key={idx}>{part.text}</span>
                      )
                    )}
                  </div>
                );
              }

              const isSelf = msg.authorId === selfId;
              const isHiddenSpoiler = Boolean(msg.spoiler) && !revealedSpoilers[msg.id];
              return (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-2.5 space-y-1.5 ${
                    isSelf
                      ? 'border-sky-500/30 bg-sky-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-200 truncate">{msg.authorName}</span>
                    <span className="tabular-nums shrink-0">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  {msg.replyTo && (
                    <div className="rounded border-l-2 border-sky-500/70 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-400 truncate">
                      <span className="font-medium text-slate-300">{msg.replyTo.authorName}:</span>{' '}
                      {msg.replyTo.text}
                    </div>
                  )}
                  {msg.sticker && (
                    <div className="inline-block rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-xs font-medium text-sky-200">
                      {msg.sticker}
                    </div>
                  )}
                  {isHiddenSpoiler ? (
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedSpoilers((prev) => ({ ...prev, [msg.id]: true }))
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 transition-colors cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Spoiler hidden · Click to reveal
                    </button>
                  ) : (
                    <p className="text-xs leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                      {splitMessageByDisplayName(msg.text, resolvedDisplayName).map((part, idx) =>
                        part.highlighted ? (
                          <mark
                            key={idx}
                            className="rounded px-1 py-0.5 bg-amber-400/20 text-amber-200 font-semibold"
                          >
                            {part.text}
                          </mark>
                        ) : (
                          <span key={idx}>{part.text}</span>
                        )
                      )}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {REACTION_OPTIONS.map((emoji) => {
                      const users = msg.reactions[emoji] ?? [];
                      const active = users.includes(selfId);
                      const burstSeq = reactionBursts[`${msg.id}:${emoji}`];
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            if (!active) {
                              triggerReactionBurst(msg.id, emoji, true);
                            }
                            onToggleReaction(msg.id, emoji);
                          }}
                          className={`relative overflow-visible inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] border transition-colors cursor-pointer ${
                            active
                              ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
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
                          {users.length > 0 && <span className="tabular-nums">{users.length}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {showScrollLatest && (
          <button
            type="button"
            onClick={scrollToLatest}
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-slate-900/95 px-2.5 py-1 text-[11px] font-semibold text-sky-200 shadow-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
            <span>
              {unseenCount > 0
                ? `${unseenCount} new ${unseenCount === 1 ? 'message' : 'messages'}`
                : 'Jump to latest'}
            </span>
          </button>
        )}
      </div>

      {typingLabel && (
        <div
          aria-live="polite"
          className="px-3 py-1 border-t border-slate-800/60 bg-slate-950/90 flex items-center gap-1.5 text-[11px] text-slate-400"
        >
          <span className="inline-flex items-center gap-0.5" aria-hidden="true">
            <span className="h-1 w-1 rounded-full bg-slate-400 animate-pulse" />
            <span
              className="h-1 w-1 rounded-full bg-slate-400 animate-pulse"
              style={{ animationDelay: '150ms' }}
            />
            <span
              className="h-1 w-1 rounded-full bg-slate-400 animate-pulse"
              style={{ animationDelay: '300ms' }}
            />
          </span>
          <span className="truncate">{typingLabel}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="border-t border-slate-800 p-3 flex gap-2 bg-slate-950">
        <input
          type="text"
          value={text}
          onChange={handleInputChange}
          onBlur={clearTypingState}
          maxLength={500}
          placeholder="Message your watch party..."
          className="flex-1 min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          aria-label="Send message"
          className="inline-flex items-center justify-center rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40 transition-colors cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
