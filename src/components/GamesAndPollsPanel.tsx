import { useState, type FormEvent } from 'react';
import {
  Award,
  BarChart3,
  CheckCircle2,
  Eye,
  Flame,
  Gamepad2,
  HelpCircle,
  Music,
  Play,
  Plus,
  Send,
  SkipForward,
  Sparkles,
  Square,
} from 'lucide-react';
import type {
  PartyGameKind,
  PartyGameState,
  PartyPoll,
} from '../../extension/src/shared/types.ts';

interface GamesAndPollsPanelProps {
  selfId: string;
  activePoll: PartyPoll | null;
  activeGame: PartyGameState | null;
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

const GAME_CARDS: Array<{
  kind: PartyGameKind;
  title: string;
  desc: string;
  icon: typeof Gamepad2;
  accent: string;
}> = [
  {
    kind: 'movie_trivia',
    title: 'Movie Trivia',
    desc: 'Timed quiz with +100 pts per right pick',
    icon: HelpCircle,
    accent: '#3B82F6',
  },
  {
    kind: 'guess_movie',
    title: 'Guess the Movie',
    desc: 'Decode emoji clues faster than friends',
    icon: Sparkles,
    accent: '#8B5CF6',
  },
  {
    kind: 'would_rather',
    title: 'Would You Rather?',
    desc: 'Split-room dilemmas & instant tally',
    icon: Flame,
    accent: '#F59E0B',
  },
  {
    kind: 'truth_dare',
    title: 'Truth or Dare',
    desc: 'Spotlight prompts for watch-party chaos',
    icon: Award,
    accent: '#EC4899',
  },
  {
    kind: 'guess_song',
    title: 'Guess the Song',
    desc: 'Spot the hit track from lyric clues',
    icon: Music,
    accent: '#10B981',
  },
  {
    kind: 'charades',
    title: 'Charades',
    desc: 'Secret prompt for actor, live guesses for room',
    icon: Gamepad2,
    accent: '#06B6D4',
  },
];

export function GamesAndPollsPanel({
  selfId,
  activePoll,
  activeGame,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onGameAction,
}: GamesAndPollsPanelProps) {
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOpt1, setPollOpt1] = useState('');
  const [pollOpt2, setPollOpt2] = useState('');
  const [pollOpt3, setPollOpt3] = useState('');
  const [guessText, setGuessText] = useState('');

  function handlePollSubmit(e: FormEvent) {
    e.preventDefault();
    const opts = [pollOpt1, pollOpt2, pollOpt3].map((s) => s.trim()).filter(Boolean);
    if (!pollQuestion.trim() || opts.length < 2) return;
    onCreatePoll(pollQuestion.trim(), opts);
    setPollQuestion('');
    setPollOpt1('');
    setPollOpt2('');
    setPollOpt3('');
    setShowPollForm(false);
  }

  function handleGuessSubmit(e: FormEvent) {
    e.preventDefault();
    if (!guessText.trim()) return;
    onGameAction({ action: 'guess', guessText: guessText.trim() });
    setGuessText('');
  }

  const totalPollVotes = activePoll
    ? activePoll.options.reduce((acc, o) => acc + o.voterIds.length, 0)
    : 0;

  const leaderboard = activeGame
    ? Object.entries(activeGame.scores).sort((a, b) => b[1] - a[1])
    : [];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto wp-scrollbar p-3 space-y-4">
      {/* Live Quick Poll Section */}
      <div className="wp-elevated p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold">
            <BarChart3 className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
            <span>Quick Polls & Predictions</span>
          </div>
          <button
            type="button"
            onClick={() => setShowPollForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-[8px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/60 px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
          >
            <Plus className="w-3 h-3 text-[#3B82F6]" aria-hidden="true" />
            New Poll
          </button>
        </div>

        {showPollForm && (
          <form onSubmit={handlePollSubmit} className="space-y-2 pt-1 border-t border-[#232A3D]">
            <input
              type="text"
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="Ask the room (e.g. Who scores next?)"
              className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1.5 text-[12px] text-white"
            />
            <div className="grid grid-cols-1 gap-1.5">
              <input
                type="text"
                value={pollOpt1}
                onChange={(e) => setPollOpt1(e.target.value)}
                placeholder="Option 1"
                className="w-full rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1 text-[12px] text-white"
              />
              <input
                type="text"
                value={pollOpt2}
                onChange={(e) => setPollOpt2(e.target.value)}
                placeholder="Option 2"
                className="w-full rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1 text-[12px] text-white"
              />
              <input
                type="text"
                value={pollOpt3}
                onChange={(e) => setPollOpt3(e.target.value)}
                placeholder="Option 3 (optional)"
                className="w-full rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1 text-[12px] text-white"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowPollForm(false)}
                className="rounded-[8px] px-2.5 py-1 text-[11px] text-[#9AA3B5] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!pollQuestion.trim() || !pollOpt1.trim() || !pollOpt2.trim()}
                className="rounded-[8px] bg-[#3B82F6] hover:bg-[#2563EB] px-3 py-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
              >
                Launch Poll
              </button>
            </div>
          </form>
        )}

        {activePoll ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-medium text-white leading-snug">
                {activePoll.question}
              </p>
              {!activePoll.closed && (
                <button
                  type="button"
                  onClick={onClosePoll}
                  className="text-[11px] text-[#9AA3B5] hover:text-rose-400 shrink-0 cursor-pointer"
                >
                  Close
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {activePoll.options.map((opt) => {
                const pct =
                  totalPollVotes > 0 ? Math.round((opt.voterIds.length / totalPollVotes) * 100) : 0;
                const voted = opt.voterIds.includes(selfId);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={activePoll.closed}
                    onClick={() => onVotePoll(activePoll.id, opt.id)}
                    className={`relative w-full overflow-hidden rounded-[8px] border px-2.5 py-1.5 text-left text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:cursor-default ${
                      voted
                        ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-white'
                        : 'border-[#232A3D] bg-[#0B0E17] text-[#9AA3B5] hover:text-white'
                    }`}
                  >
                    <span
                      className="absolute inset-y-0 left-0 bg-[#3B82F6]/20 pointer-events-none transition-all"
                      style={{ width: `${pct}%` }}
                    />
                    <span className="relative z-10 truncate font-medium">{opt.label}</span>
                    <span className="relative z-10 tabular-nums text-[11px] font-semibold shrink-0">
                      {pct}% ({opt.voterIds.length})
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              By {activePoll.createdBy} · {totalPollVotes} {totalPollVotes === 1 ? 'vote' : 'votes'}
              {activePoll.closed ? ' · Closed' : ''}
            </div>
          </div>
        ) : (
          !showPollForm && (
            <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
              Launch a prediction or vote on what to watch next.
            </p>
          )
        )}
      </div>

      {/* Active Party Game Stage */}
      {activeGame ? (
        <div className="wp-elevated p-3.5 space-y-3 border-[#8B5CF6]/45">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#C4B5FD]">
              <Gamepad2 className="w-4 h-4" aria-hidden="true" />
              Round {activeGame.round} · {GAME_CARDS.find((g) => g.kind === activeGame.kind)?.title ?? 'Party Game'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onGameAction({ action: 'next' })}
                title="Next prompt"
                className="inline-flex items-center gap-1 rounded-[8px] bg-[#3B82F6] hover:bg-[#2563EB] px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
              >
                <SkipForward className="w-3 h-3" aria-hidden="true" />
                Next
              </button>
              <button
                type="button"
                onClick={() => onGameAction({ action: 'end' })}
                title="End game"
                className="inline-flex items-center gap-1 rounded-[8px] border border-[#232A3D] bg-[#141826] hover:text-rose-400 px-2 py-1 text-[11px] text-[#9AA3B5] cursor-pointer"
              >
                <Square className="w-3 h-3" aria-hidden="true" />
                End
              </button>
            </div>
          </div>

          <div className="rounded-[10px] bg-[#0B0E17] border border-[#232A3D] p-3 space-y-1.5">
            <div className="text-[15px] font-semibold text-white leading-snug">
              {activeGame.prompt}
            </div>
            {activeGame.subPrompt && (
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                {activeGame.subPrompt}
              </div>
            )}
          </div>

          {/* Multiple-choice options (Movie Trivia / Would You Rather / Quick Poll) */}
          {activeGame.options && (
            <div className="space-y-1.5">
              {activeGame.options.map((opt, idx) => {
                const voters = activeGame.optionVotes?.[String(idx)] ?? [];
                const voted = voters.includes(selfId);
                const isCorrect =
                  activeGame.revealed && activeGame.correctIndex === idx;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => onGameAction({ action: 'vote', optionIndex: idx })}
                    className={`w-full rounded-[8px] border px-3 py-2 text-left text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isCorrect
                        ? 'border-[#10B981] bg-[#10B981]/20 text-white'
                        : voted
                          ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-white'
                          : 'border-[#232A3D] bg-[#141826] text-[#9AA3B5] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-medium">
                      {isCorrect && <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />}
                      {opt}
                    </span>
                    <span className="tabular-nums text-[11px] font-semibold">
                      {voters.length}
                    </span>
                  </button>
                );
              })}
              {activeGame.kind === 'movie_trivia' && !activeGame.revealed && (
                <button
                  type="button"
                  onClick={() => onGameAction({ action: 'reveal' })}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#60A5FA] hover:underline cursor-pointer pt-1"
                >
                  <Eye className="w-3 h-3" aria-hidden="true" />
                  Reveal correct answer
                </button>
              )}
            </div>
          )}

          {/* Text-guess games (Guess the Movie / Guess the Song / Charades) */}
          {(activeGame.kind === 'guess_movie' ||
            activeGame.kind === 'guess_song' ||
            activeGame.kind === 'charades') && (
            <div className="space-y-2">
              {activeGame.revealed && activeGame.winnerName && (
                <div className="rounded-[8px] bg-[#10B981]/15 border border-[#10B981]/40 px-2.5 py-1.5 text-[12px] text-[#10B981] font-medium">
                  🏆 {activeGame.winnerName} nailed it! (+100 pts)
                </div>
              )}
              {!activeGame.revealed && activeGame.activeActorId !== selfId && (
                <form onSubmit={handleGuessSubmit} className="flex gap-1.5">
                  <input
                    type="text"
                    value={guessText}
                    onChange={(e) => setGuessText(e.target.value)}
                    placeholder="Type your guess..."
                    className="flex-1 min-w-0 rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1.5 text-[12px] text-white"
                  />
                  <button
                    type="submit"
                    disabled={!guessText.trim()}
                    aria-label="Submit guess"
                    className="rounded-[8px] bg-[#8B5CF6] hover:bg-[#7C3AED] px-2.5 text-white cursor-pointer disabled:opacity-45"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </form>
              )}
              {!activeGame.revealed && (
                <button
                  type="button"
                  onClick={() => onGameAction({ action: 'reveal' })}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9AA3B5] hover:text-white cursor-pointer"
                >
                  <Eye className="w-3 h-3" aria-hidden="true" />
                  Reveal answer
                </button>
              )}
            </div>
          )}

          {/* Mini Leaderboard */}
          {leaderboard.length > 0 && (
            <div className="pt-2 border-t border-[#232A3D] space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9AA3B5]">
                Scoreboard
              </div>
              <div className="flex flex-wrap gap-1.5">
                {leaderboard.map(([name, pts]) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#141826] border border-[#232A3D] px-2 py-0.5 text-[11px] tabular-nums"
                  >
                    <span className="font-medium text-white">{name}</span>
                    <span className="text-[#10B981] font-semibold">{pts}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-[12px] font-semibold px-0.5">Interactive Party Games</div>
          <div className="grid grid-cols-1 gap-2">
            {GAME_CARDS.map(({ kind, title, desc, icon: Icon, accent }) => (
              <button
                key={kind}
                type="button"
                onClick={() => onGameAction({ action: 'start', kind })}
                className="wp-elevated p-2.5 flex items-center justify-between gap-3 text-left hover:border-[#3B82F6]/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${accent}20`, color: accent }}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold truncate">{title}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {desc}
                    </div>
                  </div>
                </div>
                <Play className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
