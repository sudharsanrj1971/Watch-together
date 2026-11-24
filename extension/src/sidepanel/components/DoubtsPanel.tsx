import { HelpCircle } from 'lucide-react';
import { formatTimestamp } from '../../shared/sanitize.ts';
import type { DoubtFlag } from '../../shared/types.ts';

interface DoubtsPanelProps {
  flags: DoubtFlag[];
  selfId: string;
  canControlRoom: boolean;
  onUpvoteFlag: (flagId: string) => void;
  onSeekTo: (timestampSec: number) => void;
}

export function DoubtsPanel({
  flags,
  selfId,
  canControlRoom,
  onUpvoteFlag,
  onSeekTo,
}: DoubtsPanelProps) {
  const sorted = [...flags].sort((a, b) => a.timestampSec - b.timestampSec);

  return (
    <div className="p-3 space-y-2 overflow-y-auto h-full">
      {sorted.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400 space-y-1">
          <HelpCircle className="h-4 w-4 mx-auto text-amber-400" aria-hidden="true" />
          <p>No doubts flagged yet.</p>
          <p className="text-[11px] text-slate-500">
            Click &ldquo;I&apos;m confused here&rdquo; above to flag a timestamp anonymously.
          </p>
        </div>
      ) : (
        sorted.map((flag) => {
          const meToo = (flag.upvoterIds ?? []).includes(selfId);
          const count = Math.max(1, flag.upvoterIds?.length ?? 1);
          return (
            <div
              key={flag.id}
              className="rounded-lg border border-amber-500/30 bg-slate-900/70 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onSeekTo(flag.timestampSec)}
                  title={canControlRoom ? 'Seek room to timestamp' : 'Seek locally'}
                  className="font-mono font-semibold tabular-nums text-amber-400 hover:underline cursor-pointer"
                >
                  {formatTimestamp(flag.timestampSec)}
                </button>
                <span className="text-[11px] text-slate-400">{flag.authorName}</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">
                {flag.topic || 'Lost me here, can we revisit?'}
              </p>
              <button
                type="button"
                aria-pressed={meToo}
                onClick={() => onUpvoteFlag(flag.id)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer tabular-nums ${
                  meToo
                    ? 'border-sky-500 bg-sky-600 text-white'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
                }`}
              >
                Me too · {count}
              </button>
            </div>
          );
        })
      )}
    </div>
  );
}
