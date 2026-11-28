import { useEffect, useState } from 'react';
import {
  Coffee,
  EyeOff,
  Film,
  Gamepad2,
  Music,
  Sparkles,
  Star,
  Timer,
  Trophy,
  Tv,
} from 'lucide-react';
import type {
  EntertainmentState,
  PartyCategory,
  ReactionEmoji,
  SportKind,
} from '../../extension/src/shared/types.ts';
import { CATEGORY_META } from '../utils/entertainmentCatalog.ts';

interface ModeStudioPanelProps {
  selfId: string;
  canControl: boolean;
  party: EntertainmentState;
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
}

const MODE_OPTIONS: Array<{ id: PartyCategory; label: string; Icon: typeof Film }> = [
  { id: 'movie', label: 'Movie Night', Icon: Film },
  { id: 'sports', label: 'Live Sports', Icon: Trophy },
  { id: 'youtube', label: 'YouTube & Viral', Icon: Tv },
  { id: 'music', label: 'Music Party', Icon: Music },
  { id: 'gaming', label: 'Gaming', Icon: Gamepad2 },
];

export function ModeStudioPanel({
  selfId,
  canControl,
  party,
  onUpdatePartyMode,
  onRateMovie,
  onVoteTeam,
  onTriggerCelebration,
}: ModeStudioPanelProps) {
  const [teamAInput, setTeamAInput] = useState(party.teamA);
  const [teamBInput, setTeamBInput] = useState(party.teamB);

  useEffect(() => {
    setTeamAInput(party.teamA);
  }, [party.teamA]);

  useEffect(() => {
    setTeamBInput(party.teamB);
  }, [party.teamB]);

  const ratingEntries = Object.values(party.movieRatings);
  const avgRating =
    ratingEntries.length > 0
      ? (ratingEntries.reduce((a, b) => a + b, 0) / ratingEntries.length).toFixed(1)
      : null;
  const selfRating = party.movieRatings[selfId] ?? 0;

  const teamAVotes = Object.values(party.teamVotes).filter((v) => v === 'A').length;
  const teamBVotes = Object.values(party.teamVotes).filter((v) => v === 'B').length;
  const selfTeam = party.teamVotes[selfId];

  const meta = CATEGORY_META[party.category];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto wp-scrollbar p-3 space-y-3.5">
      {/* Entertainment Mode Selector */}
      <div className="space-y-1.5">
        <div className="text-[12px] font-semibold">Party Experience Mode</div>
        <div className="grid grid-cols-2 gap-1.5">
          {MODE_OPTIONS.map(({ id, label, Icon }) => {
            const active = party.category === id;
            const accent = CATEGORY_META[id].accent;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onUpdatePartyMode({ category: id })}
                className={`rounded-[10px] border px-2.5 py-2 text-[12px] font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-white'
                    : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: accent }} aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          {meta.tagline}
        </p>
      </div>

      {/* Movie Night Tools */}
      {party.category === 'movie' && (
        <div className="wp-elevated p-3 space-y-3">
          <div className="text-[13px] font-semibold flex items-center gap-1.5">
            <Film className="w-4 h-4 text-[#8B5CF6]" aria-hidden="true" />
            Cinema Controls
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!canControl}
              onClick={() => onUpdatePartyMode({ countdownSec: 5 })}
              className="rounded-[10px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/60 px-2.5 py-2 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Timer className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
              5s Countdown
            </button>

            <button
              type="button"
              disabled={!canControl}
              onClick={() => onUpdatePartyMode({ intermission: !party.intermission })}
              className={`rounded-[10px] border px-2.5 py-2 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                party.intermission
                  ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                  : 'border-[#232A3D] bg-[#141826] text-[#9AA3B5] hover:text-white'
              }`}
            >
              <Coffee className="w-3.5 h-3.5 text-[#C4B5FD]" aria-hidden="true" />
              {party.intermission ? 'End Break' : 'Intermission'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onUpdatePartyMode({ spoilerFree: !party.spoilerFree })}
            className="w-full rounded-[10px] border border-[#232A3D] bg-[#141826] px-3 py-2 flex items-center justify-between gap-2 text-[12px] cursor-pointer"
          >
            <span className="flex items-center gap-2 font-medium">
              <EyeOff className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              Spoiler-safe chat mode
            </span>
            <span className={party.spoilerFree ? 'text-[#10B981] font-semibold' : 'text-[#9AA3B5]'}>
              {party.spoilerFree ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Movie Star Rating */}
          <div className="pt-2 border-t border-[#232A3D] space-y-1.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium">Rate this screening</span>
              <span className="tabular-nums text-amber-300 font-semibold">
                {avgRating ? `${avgRating} ★ (${ratingEntries.length})` : 'No ratings yet'}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => onRateMovie(star)}
                  aria-label={`Rate ${star} stars`}
                  className="p-1 rounded hover:bg-white/10 cursor-pointer"
                >
                  <Star
                    className={`w-5 h-5 ${
                      star <= selfRating ? 'text-amber-400 fill-amber-400' : 'text-[#6F788C]'
                    }`}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Live Sports Watch Mode */}
      {party.category === 'sports' && (
        <div className="wp-elevated p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
              Matchday Arena
            </span>
            <select
              value={party.sportType}
              onChange={(e) => onUpdatePartyMode({ sportType: e.target.value as SportKind })}
              className="rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2 py-1 text-[11px] text-white"
            >
              <option value="football">Football</option>
              <option value="cricket">Cricket</option>
              <option value="basketball">Basketball</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={teamAInput}
              onChange={(e) => setTeamAInput(e.target.value)}
              onBlur={() => teamAInput.trim() && onUpdatePartyMode({ teamA: teamAInput.trim() })}
              className="rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2 py-1 text-[12px] text-white"
              placeholder="Home team"
            />
            <input
              type="text"
              value={teamBInput}
              onChange={(e) => setTeamBInput(e.target.value)}
              onBlur={() => teamBInput.trim() && onUpdatePartyMode({ teamB: teamBInput.trim() })}
              className="rounded-[8px] border border-[#232A3D] bg-[#0B0E17] px-2 py-1 text-[12px] text-white"
              placeholder="Away team"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onVoteTeam('A')}
              className={`rounded-[10px] border p-2 text-left transition-colors cursor-pointer ${
                selfTeam === 'A'
                  ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-white'
                  : 'border-[#232A3D] bg-[#141826] text-[#9AA3B5]'
              }`}
            >
              <div className="text-[12px] font-semibold truncate">{party.teamA}</div>
              <div className="text-[11px] tabular-nums">{teamAVotes} supporters</div>
            </button>
            <button
              type="button"
              onClick={() => onVoteTeam('B')}
              className={`rounded-[10px] border p-2 text-left transition-colors cursor-pointer ${
                selfTeam === 'B'
                  ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-white'
                  : 'border-[#232A3D] bg-[#141826] text-[#9AA3B5]'
              }`}
            >
              <div className="text-[12px] font-semibold truncate">{party.teamB}</div>
              <div className="text-[11px] tabular-nums">{teamBVotes} supporters</div>
            </button>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Trigger live stadium celebration
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(party.sportType === 'cricket'
                ? [
                    { label: 'SIX!', emoji: '🔥' as const },
                    { label: 'WICKET!', emoji: '👏' as const },
                    { label: 'WHAT A CATCH!', emoji: '😮' as const },
                  ]
                : party.sportType === 'basketball'
                  ? [
                      { label: '3-POINTER!', emoji: '🔥' as const },
                      { label: 'SLAM DUNK!', emoji: '😮' as const },
                      { label: 'CLUTCH!', emoji: '👏' as const },
                    ]
                  : [
                      { label: 'GOAL!', emoji: '🔥' as const },
                      { label: 'BIG SAVE!', emoji: '😮' as const },
                      { label: 'PENALTY!', emoji: '👏' as const },
                    ]
              ).map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => onTriggerCelebration(c.label, c.emoji)}
                  className="rounded-[8px] border border-[#10B981]/35 bg-[#10B981]/15 hover:bg-[#10B981]/25 px-2 py-1.5 text-[11px] font-semibold text-[#10B981] cursor-pointer"
                >
                  {c.emoji} {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Music / YouTube / Gaming Tips */}
      {(party.category === 'music' || party.category === 'youtube' || party.category === 'gaming') && (
        <div className="wp-elevated p-3 space-y-2">
          <div className="text-[13px] font-semibold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
            {meta.label} Highlights
          </div>
          <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {party.category === 'music'
              ? 'Queue music videos or live sets below, toggle Shuffle for DJ rotation, and celebrate drops with live screen reactions.'
              : party.category === 'gaming'
                ? 'Watch speedruns, tournaments, and funny clips together. Hop into the Games tab for Trivia or Charades between matches.'
                : 'Drop funny clips into the shared queue, use Play Next to queue viral follow-ups, and react with 💀 😭 🔥.'}
          </p>
          <button
            type="button"
            onClick={() => onTriggerCelebration('HYPE DROP!', '🔥')}
            className="w-full rounded-[10px] bg-[#3B82F6]/15 border border-[#3B82F6]/40 hover:bg-[#3B82F6]/25 py-2 text-[12px] font-semibold text-[#60A5FA] cursor-pointer"
          >
            🔥 Send Room Hype Burst
          </button>
        </div>
      )}
    </div>
  );
}
