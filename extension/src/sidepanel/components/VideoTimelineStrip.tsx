import { Camera, Flag, HelpCircle } from 'lucide-react';
import { formatTimestamp } from '../../shared/sanitize.ts';
import { PLAYBACK_RATES } from '../../shared/syncEngine.ts';
import type { DoubtFlag, SharedNote } from '../../shared/types.ts';

interface VideoTimelineStripProps {
  durationSec: number;
  currentTimeSec: number;
  playbackRate: number;
  flags: DoubtFlag[];
  notes: SharedNote[];
  canControlRoom: boolean;
  onSeekTo: (timestampSec: number) => void;
  onChangeRate?: (rate: number) => void;
  onFlagDoubt: () => void;
  onCaptureFrame?: () => void;
}

const BUCKET_COUNT = 32;

export function VideoTimelineStrip({
  durationSec,
  currentTimeSec,
  playbackRate,
  flags,
  notes,
  canControlRoom,
  onSeekTo,
  onChangeRate,
  onFlagDoubt,
  onCaptureFrame,
}: VideoTimelineStripProps) {
  const maxObservedTs = Math.max(
    durationSec || 0,
    currentTimeSec || 0,
    ...flags.map((f) => f.timestampSec),
    ...notes.map((n) => n.timestampSec),
    60
  );

  const buckets = new Array<number>(BUCKET_COUNT).fill(0);
  for (const flag of flags) {
    const idx = Math.min(
      BUCKET_COUNT - 1,
      Math.max(0, Math.floor((flag.timestampSec / maxObservedTs) * BUCKET_COUNT))
    );
    buckets[idx] += 1;
  }
  const maxBucket = Math.max(1, ...buckets);
  const progressPct = Math.min(100, Math.max(0, (currentTimeSec / maxObservedTs) * 100));

  return (
    <div className="border-b border-slate-800 bg-slate-950 px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-slate-300 truncate">
            Doubt Heat-Strip
          </span>
          <span className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
            {formatTimestamp(currentTimeSec)} / {formatTimestamp(maxObservedTs)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onCaptureFrame && (
            <button
              type="button"
              onClick={onCaptureFrame}
              title="Capture current frame as note thumbnail"
              className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 border border-sky-500/40 px-2 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              Snap
            </button>
          )}
          <button
            type="button"
            onClick={onFlagDoubt}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-500/15 border border-amber-500/40 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            I&apos;m confused here
          </button>
        </div>
      </div>

      {/* Heat-strip timeline */}
      <div
        className="relative h-7 rounded-md bg-slate-900 border border-slate-800 overflow-hidden flex items-end cursor-pointer"
        title={
          canControlRoom
            ? 'Click any segment to seek the room to that timestamp'
            : 'Click any segment to seek your player locally'
        }
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          onSeekTo(Math.round(ratio * maxObservedTs));
        }}
      >
        {buckets.map((count, i) => {
          const intensity = count / maxBucket;
          const heightPct = count === 0 ? 14 : Math.round(28 + intensity * 72);
          const barColor =
            count === 0
              ? 'bg-slate-800/70'
              : intensity >= 0.66
                ? 'bg-rose-500/80'
                : intensity >= 0.33
                  ? 'bg-amber-500/80'
                  : 'bg-amber-400/50';
          return (
            <div
              key={i}
              className="flex-1 h-full flex items-end px-[0.5px]"
              title={
                count > 0
                  ? `${count} doubt flag${count > 1 ? 's' : ''} near ${formatTimestamp((i / BUCKET_COUNT) * maxObservedTs)}`
                  : undefined
              }
            >
              <div
                className={`w-full rounded-t-[1px] transition-all ${barColor}`}
                style={{ height: `${heightPct}%` }}
              />
            </div>
          );
        })}

        {/* Note markers */}
        {notes.map((note) => {
          const leftPct = Math.min(99, Math.max(1, (note.timestampSec / maxObservedTs) * 100));
          return (
            <div
              key={note.id}
              className="absolute top-0.5 w-1 h-2 bg-sky-400 rounded-full pointer-events-none"
              style={{ left: `${leftPct}%` }}
            />
          );
        })}

        {/* Current playhead */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-sm pointer-events-none"
          style={{ left: `${progressPct}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1 truncate">
          <Flag className="h-3 w-3 text-amber-400 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{flags.length}</span> doubts
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{notes.length}</span> notes
        </span>
        {onChangeRate && (
          <div
            role="group"
            aria-label="Playback speed"
            className="inline-flex items-center gap-0.5 rounded bg-slate-900 border border-slate-800 p-0.5 shrink-0"
          >
            {PLAYBACK_RATES.map((rate) => {
              const selected = Math.abs(playbackRate - rate) < 0.01;
              return (
                <button
                  key={rate}
                  type="button"
                  aria-pressed={selected}
                  disabled={!canControlRoom}
                  onClick={() => onChangeRate(rate)}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-50 ${
                    selected
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                  }`}
                >
                  {rate}x
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
