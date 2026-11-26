import { useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Dices,
  Film,
  GripVertical,
  History,
  ListVideo,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { formatTimestamp } from '../../extension/src/shared/sanitize.ts';
import type { QueueItem, RepeatMode } from '../../extension/src/shared/types.ts';
import type { SavedPlaylist } from '../utils/entertainmentCatalog.ts';

interface QueueShelfProps {
  queue: QueueItem[];
  activeIndex: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  canControl: boolean;
  recentlyPlayed: QueueItem[];
  savedPlaylists: SavedPlaylist[];
  onPlayIndex: (index: number) => void;
  onRemoveItem: (itemId: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSavePlaylist: (name: string) => void;
  onLoadPlaylist: (playlist: SavedPlaylist) => void;
  onReplayHistoryItem: (item: QueueItem) => void;
  onFocusAddVideo: () => void;
}

export function QueueShelf({
  queue,
  activeIndex,
  shuffle,
  repeatMode,
  canControl,
  recentlyPlayed,
  savedPlaylists,
  onPlayIndex,
  onRemoveItem,
  onReorder,
  onToggleShuffle,
  onCycleRepeat,
  onSavePlaylist,
  onLoadPlaylist,
  onReplayHistoryItem,
  onFocusAddVideo,
}: QueueShelfProps) {
  const [collapsedMobile, setCollapsedMobile] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [shelfMode, setShelfMode] = useState<'queue' | 'history' | 'saved'>('queue');

  function handleRandomQueuePick() {
    if (!canControl || queue.length <= 1) return;
    const candidates = queue.map((_, i) => i).filter((i) => i !== activeIndex);
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (typeof pick === 'number') onPlayIndex(pick);
  }

  return (
    <section aria-label="Shared playlist queue" className="wp-surface p-3 sm:p-4 space-y-3">
      {/* Queue Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-0.5 rounded-[10px] border border-[#232A3D]" style={{ backgroundColor: 'var(--bg-canvas)' }}>
            <button
              type="button"
              onClick={() => setShelfMode('queue')}
              className={`inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                shelfMode === 'queue' ? 'bg-[#141826] text-white' : 'text-[#9AA3B5] hover:text-white'
              }`}
            >
              <ListVideo className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
              Queue ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setShelfMode('history')}
              className={`inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                shelfMode === 'history' ? 'bg-[#141826] text-white' : 'text-[#9AA3B5] hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5 text-[#8B5CF6]" aria-hidden="true" />
              Recent ({recentlyPlayed.length})
            </button>
            <button
              type="button"
              onClick={() => setShelfMode('saved')}
              className={`inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                shelfMode === 'saved' ? 'bg-[#141826] text-white' : 'text-[#9AA3B5] hover:text-white'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
              Saved ({savedPlaylists.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!canControl || queue.length <= 1}
            onClick={handleRandomQueuePick}
            title="Play random item from queue"
            className="inline-flex items-center gap-1 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#8B5CF6]/60 px-2.5 min-h-[34px] text-[12px] font-medium text-[#9AA3B5] hover:text-white cursor-pointer disabled:opacity-40"
          >
            <Dices className="w-3.5 h-3.5 text-[#8B5CF6]" aria-hidden="true" />
            <span className="hidden sm:inline">Random</span>
          </button>

          <button
            type="button"
            disabled={!canControl}
            onClick={onToggleShuffle}
            aria-pressed={shuffle}
            title={canControl ? 'Shuffle queue' : 'Host controls queue'}
            className={`inline-flex items-center gap-1 rounded-[10px] border px-2.5 min-h-[34px] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 ${
              shuffle
                ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#60A5FA]'
                : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Shuffle</span>
          </button>

          <button
            type="button"
            disabled={!canControl}
            onClick={onCycleRepeat}
            aria-pressed={repeatMode !== 'off'}
            title={canControl ? `Repeat: ${repeatMode}` : 'Host controls queue'}
            className={`inline-flex items-center gap-1 rounded-[10px] border px-2.5 min-h-[34px] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 ${
              repeatMode !== 'off'
                ? 'border-[#8B5CF6] bg-[#8B5CF6]/15 text-[#C4B5FD]'
                : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
            }`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Repeat className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {repeatMode === 'off' ? 'Repeat' : repeatMode === 'all' ? 'Repeat all' : 'Repeat one'}
            </span>
          </button>

          {queue.length > 0 && (
            <button
              type="button"
              onClick={() => onSavePlaylist(`Party Mix #${savedPlaylists.length + 1}`)}
              title="Save current queue as a local playlist"
              className="inline-flex items-center gap-1 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#10B981]/60 px-2.5 min-h-[34px] text-[12px] font-medium text-[#9AA3B5] hover:text-white cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
              <span className="hidden md:inline">Save list</span>
            </button>
          )}

          <button
            type="button"
            onClick={onFocusAddVideo}
            className="inline-flex items-center gap-1 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#3B82F6]/60 px-2.5 min-h-[34px] text-[12px] font-medium text-white transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
            <span>Add</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsedMobile((v) => !v)}
            aria-label={collapsedMobile ? 'Expand queue' : 'Collapse queue'}
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-[10px] border border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] cursor-pointer"
          >
            {collapsedMobile ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Shelf Content */}
      <div className={collapsedMobile ? 'hidden lg:block' : 'block'}>
        {shelfMode === 'queue' &&
          (queue.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#232A3D] py-6 px-4 text-center space-y-2">
              <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                Your shared queue is empty. Paste a YouTube or MP4 link above to line up entertainment.
              </p>
              <button
                type="button"
                onClick={onFocusAddVideo}
                className="inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add first video
              </button>
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto wp-scrollbar pb-1">
              {queue.map((item, idx) => {
                const isPlaying = idx === activeIndex;
                const isDropTarget = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                return (
                  <div
                    key={item.id}
                    draggable={canControl}
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => {
                      if (!canControl) return;
                      e.preventDefault();
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIndex === idx) setDragOverIndex(null);
                    }}
                    onDrop={() => {
                      if (canControl && dragIndex !== null && dragIndex !== idx) {
                        onReorder(dragIndex, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    className={`group relative w-64 shrink-0 rounded-[12px] border p-2.5 flex items-center gap-2.5 transition-colors ${
                      isPlaying
                        ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                        : isDropTarget
                          ? 'border-[#8B5CF6] bg-[#8B5CF6]/10'
                          : 'border-[#232A3D] bg-[#1B2133] hover:border-[#313B54]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canControl}
                      aria-label="Drag to reorder"
                      title={canControl ? 'Drag to reorder' : 'Host controls queue'}
                      className="text-[#6F788C] hover:text-white cursor-grab active:cursor-grabbing shrink-0 disabled:opacity-35"
                    >
                      <GripVertical className="w-4 h-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => onPlayIndex(idx)}
                      className="relative w-16 aspect-video rounded-[8px] overflow-hidden bg-[#0B0E17] border border-[#232A3D] shrink-0 flex items-center justify-center cursor-pointer disabled:cursor-default"
                    >
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-5 h-5 text-[#3B82F6]" aria-hidden="true" />
                      )}
                      {!isPlaying && canControl && (
                        <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <Play className="w-4 h-4 text-white fill-current" aria-hidden="true" />
                        </span>
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() => onPlayIndex(idx)}
                        className="block w-full text-left text-[13px] font-medium truncate hover:text-[#60A5FA] cursor-pointer disabled:cursor-default"
                        title={item.title}
                      >
                        {item.title}
                      </button>
                      <div className="flex items-center gap-1.5 text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {isPlaying ? (
                          <span className="text-[#10B981] font-semibold">Now playing</span>
                        ) : (
                          <span>{formatTimestamp(item.durationSec)}</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{item.addedBy}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`Remove ${item.title} from queue`}
                      title={canControl ? 'Remove from queue' : 'Host controls queue'}
                      className="p-1.5 rounded-[8px] text-[#6F788C] hover:text-[#EF4444] hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-35 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}

        {shelfMode === 'history' &&
          (recentlyPlayed.length === 0 ? (
            <p className="text-[12px] py-4 text-center" style={{ color: 'var(--text-secondary)' }}>
              Videos you play in Watch Together will show up here for instant replay.
            </p>
          ) : (
            <div className="flex gap-3 overflow-x-auto wp-scrollbar pb-1">
              {recentlyPlayed.map((item) => (
                <button
                  key={`${item.id}-${item.videoId}`}
                  type="button"
                  disabled={!canControl}
                  onClick={() => onReplayHistoryItem(item)}
                  className="w-56 shrink-0 wp-elevated p-2.5 flex items-center gap-2.5 text-left hover:border-[#3B82F6]/60 cursor-pointer disabled:opacity-45"
                >
                  <Film className="w-5 h-5 text-[#8B5CF6] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold truncate">{item.title}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      Click to play again
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ))}

        {shelfMode === 'saved' &&
          (savedPlaylists.length === 0 ? (
            <p className="text-[12px] py-4 text-center" style={{ color: 'var(--text-secondary)' }}>
              Click &ldquo;Save list&rdquo; when your queue is ready to store reusable party playlists.
            </p>
          ) : (
            <div className="flex gap-3 overflow-x-auto wp-scrollbar pb-1">
              {savedPlaylists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  disabled={!canControl}
                  onClick={() => onLoadPlaylist(pl)}
                  className="w-56 shrink-0 wp-elevated p-2.5 flex items-center justify-between gap-2 text-left hover:border-[#10B981]/60 cursor-pointer disabled:opacity-45"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold truncate">{pl.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {pl.items.length} videos · Click to load
                    </div>
                  </div>
                  <Play className="w-4 h-4 text-[#10B981] shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          ))}
      </div>
    </section>
  );
}
