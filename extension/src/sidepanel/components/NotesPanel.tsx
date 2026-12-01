import { useState, type FormEvent } from 'react';
import { Download, Plus, X } from 'lucide-react';
import {
  buildMarkdownExport,
  formatTimestamp,
  isSafeThumbnailDataUrl,
} from '../../shared/sanitize.ts';
import type { RoomSnapshot, SharedNote } from '../../shared/types.ts';

interface PendingThumbnail {
  dataUrl: string;
  timestampSec: number;
}

interface NotesPanelProps {
  snapshot: RoomSnapshot;
  currentTimeSec: number;
  canControlRoom: boolean;
  pendingThumbnail: PendingThumbnail | null;
  onClearPendingThumbnail: () => void;
  onAddNote: (timestampSec: number, text: string, thumbnailDataUrl?: string) => void;
  onSeekTo: (timestampSec: number) => void;
}

export function NotesPanel({
  snapshot,
  currentTimeSec,
  canControlRoom,
  pendingThumbnail,
  onClearPendingThumbnail,
  onAddNote,
  onSeekTo,
}: NotesPanelProps) {
  const [text, setText] = useState('');
  const [pinnedTimestamp, setPinnedTimestamp] = useState<number | null>(null);

  const effectiveTimestamp = pendingThumbnail
    ? pendingThumbnail.timestampSec
    : (pinnedTimestamp ?? currentTimeSec);

  const sortedNotes: SharedNote[] = [...snapshot.notes].sort(
    (a, b) => a.timestampSec - b.timestampSec
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim() || (pendingThumbnail ? 'Visual frame reference' : '');
    if (!trimmed) return;
    onAddNote(Math.max(0, effectiveTimestamp), trimmed, pendingThumbnail?.dataUrl);
    setText('');
    setPinnedTimestamp(null);
    onClearPendingThumbnail();
  }

  function handleExportMarkdown() {
    const markdown = buildMarkdownExport(snapshot);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `watchtogether-${snapshot.roomCode.toLowerCase()}-notes.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800/80">
        <span className="text-xs font-medium text-slate-300">
          Shared Timestamped Notes ({sortedNotes.length})
        </span>
        <button
          type="button"
          onClick={handleExportMarkdown}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Export .md
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
        {sortedNotes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
            No shared notes yet. Capture a takeaway below or snap a video frame from the timeline
            strip.
          </div>
        ) : (
          sortedNotes.map((note) => (
            <div
              key={note.id}
              className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onSeekTo(note.timestampSec)}
                  title={
                    canControlRoom
                      ? 'Seek whole room to this timestamp'
                      : 'Seek your player to this timestamp'
                  }
                  className="font-mono font-semibold tabular-nums text-sky-400 hover:text-sky-300 hover:underline cursor-pointer"
                >
                  {formatTimestamp(note.timestampSec)}
                </button>
                <span className="text-slate-400 truncate">{note.authorName}</span>
              </div>
              <div className="flex items-start gap-2">
                {isSafeThumbnailDataUrl(note.thumbnailDataUrl) && (
                  <button
                    type="button"
                    onClick={() => onSeekTo(note.timestampSec)}
                    title={`Jump to ${formatTimestamp(note.timestampSec)}`}
                    className="shrink-0 rounded border border-slate-700 overflow-hidden cursor-pointer"
                  >
                    <img
                      src={note.thumbnailDataUrl}
                      alt={`Frame at ${formatTimestamp(note.timestampSec)}`}
                      className="w-16 h-9 object-cover block"
                    />
                  </button>
                )}
                <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap break-words min-w-0 flex-1">
                  {note.text}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-slate-800 p-3 space-y-2 bg-slate-950">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Timestamp:{' '}
            <strong className="font-mono tabular-nums text-sky-400">
              {formatTimestamp(effectiveTimestamp)}
            </strong>
          </span>
          {pendingThumbnail ? (
            <span className="text-sky-300">Frame pinned</span>
          ) : pinnedTimestamp === null ? (
            <button
              type="button"
              onClick={() => setPinnedTimestamp(currentTimeSec)}
              className="text-slate-300 hover:text-white underline cursor-pointer"
            >
              Pin current time
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPinnedTimestamp(null)}
              className="text-amber-300 hover:text-amber-200 underline cursor-pointer"
            >
              Use live time
            </button>
          )}
        </div>

        {pendingThumbnail && (
          <div className="flex items-center gap-2 rounded-md border border-slate-800 bg-slate-900 p-1.5">
            <img
              src={pendingThumbnail.dataUrl}
              alt={`Attached frame at ${formatTimestamp(pendingThumbnail.timestampSec)}`}
              className="w-14 h-8 rounded object-cover shrink-0 border border-slate-700"
            />
            <div className="min-w-0 flex-1 text-[11px] text-slate-300">
              Frame attached ({formatTimestamp(pendingThumbnail.timestampSec)})
            </div>
            <button
              type="button"
              onClick={onClearPendingThumbnail}
              aria-label="Remove attached frame"
              className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            placeholder="Add a shared note at this timestamp..."
            className="flex-1 min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!text.trim() && !pendingThumbnail}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
