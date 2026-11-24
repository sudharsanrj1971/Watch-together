import { useState } from 'react';
import { BookOpen, CheckSquare, Loader2, RefreshCw, Square } from 'lucide-react';
import { formatTimestamp } from '../../shared/sanitize.ts';
import type { RoomSnapshot } from '../../shared/types.ts';

interface SummaryPanelProps {
  snapshot: RoomSnapshot;
  loading: boolean;
  onRequestSummary: (force?: boolean) => void;
  onSeekTo: (timestampSec: number) => void;
}

export function SummaryPanel({
  snapshot,
  loading,
  onRequestSummary,
  onSeekTo,
}: SummaryPanelProps) {
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const summary = snapshot.summary;

  function toggleChecklist(idx: number) {
    setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }));
  }

  return (
    <div className="p-3 space-y-3 overflow-y-auto h-full">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold text-slate-100">AI Session Summary</h2>
          <p className="text-[11px] text-slate-400">
            Synthesizes notes, doubt flags &amp; chat (max 5/hr)
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => onRequestSummary(Boolean(summary))}
          className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Summarizing...
            </>
          ) : summary ? (
            <>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </>
          ) : (
            <>
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Summary
            </>
          )}
        </button>
      </div>

      {!summary && !loading && (
        <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center space-y-1.5">
          <p className="text-xs text-slate-300 font-medium">No summary generated yet</p>
          <p className="text-[11px] text-slate-400">
            Add timestamped notes or flag confusing moments while watching, then generate a
            revision summary at the end.
          </p>
        </div>
      )}

      {summary && (
        <div className="space-y-3">
          <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2">
            <h3 className="text-xs font-semibold text-slate-100">Key Points</h3>
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {summary.keyPoints.map((pt, i) => (
                <li key={i} className="leading-relaxed">
                  {pt}
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2">
            <h3 className="text-xs font-semibold text-slate-100">Topics People Struggled With</h3>
            {summary.struggleTopics.length === 0 ? (
              <p className="text-xs text-slate-400">No doubt hotspots identified.</p>
            ) : (
              <div className="space-y-2">
                {summary.struggleTopics.map((item, i) => (
                  <div
                    key={i}
                    className="rounded border border-slate-800 bg-slate-950/70 p-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => onSeekTo(item.timestampSec)}
                        className="font-mono font-semibold tabular-nums text-amber-400 hover:underline cursor-pointer"
                      >
                        {formatTimestamp(item.timestampSec)}
                      </button>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {item.flagCount} flag{item.flagCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-200">{item.topic}</p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">{item.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2">
            <h3 className="text-xs font-semibold text-slate-100">Revision Checklist</h3>
            <div className="space-y-1.5">
              {summary.revisionChecklist.map((task, idx) => {
                const checked = Boolean(checkedItems[idx]);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => toggleChecklist(idx)}
                    className="w-full flex items-start gap-2 text-left text-xs text-slate-200 hover:text-white cursor-pointer"
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <span className={checked ? 'line-through text-slate-500' : 'leading-relaxed'}>
                      {task}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
