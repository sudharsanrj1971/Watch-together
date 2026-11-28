import { Crown, Loader2, Shield } from 'lucide-react';
import type { RoomMember } from '../../shared/types.ts';

interface MembersPanelProps {
  members: RoomMember[];
  maxCapacity?: number;
  selfId: string;
  onTransferHost: (targetMemberId: string) => void;
}

export function MembersPanel({
  members,
  maxCapacity = 100,
  selfId,
  onTransferHost,
}: MembersPanelProps) {
  const selfIsHost = Boolean(members.find((m) => m.id === selfId)?.isHost);

  return (
    <div className="p-3 space-y-2 overflow-y-auto h-full">
      <div className="flex items-center justify-between text-xs text-slate-400 pb-1">
        <span>
          Participants ({members.length} / {maxCapacity})
        </span>
        <span>Live RTT</span>
      </div>

      {members.map((member) => {
        const isSelf = member.id === selfId;
        const isModerator = !member.isHost && member.role === 'moderator';
        return (
          <div
            key={member.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {member.isHost && (
                  <Crown className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-label="Host" />
                )}
                {isModerator && (
                  <Shield className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-label="Moderator" />
                )}
                <span className="text-xs font-semibold text-slate-100 truncate">
                  {member.name}
                  {isSelf ? ' (You)' : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-0.5">
                <span>{member.isHost ? 'Host' : isModerator ? 'Moderator' : 'Member'}</span>
                <span aria-hidden="true">·</span>
                {member.buffering ? (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Buffering
                  </span>
                ) : (
                  <span className="text-emerald-400">Ready</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {member.rttMs > 0 ? `${member.rttMs}ms` : '—'}
              </span>
              {selfIsHost && !isSelf && (
                <button
                  type="button"
                  onClick={() => onTransferHost(member.id)}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-amber-500/50 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Make Host
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
