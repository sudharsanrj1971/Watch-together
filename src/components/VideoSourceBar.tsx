import { useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ClipboardPaste,
  Dices,
  Film,
  FolderOpen,
  Link2,
  ListPlus,
  Music,
  Play,
  Plus,
  X,
  Youtube,
} from 'lucide-react';
import { formatTimestamp } from '../../extension/src/shared/sanitize.ts';
import type { VideoSourceKind } from '../../extension/src/shared/types.ts';
import { CURATED_STREAMS } from '../utils/entertainmentCatalog.ts';
import { validateVideoSourceUrl, type ParsedVideoSource } from '../utils/videoSource.ts';

interface VideoSourceBarProps {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  canControl: boolean;
  onPlayNow: (source: {
    title: string;
    videoUrl: string;
    videoId: string;
    durationSec: number;
    thumbnailUrl?: string;
    sourceKind: VideoSourceKind;
    localObjectUrl?: string;
  }) => void;
  onAddToQueue: (
    source: {
      title: string;
      videoUrl: string;
      videoId: string;
      durationSec: number;
      thumbnailUrl?: string;
      sourceKind: VideoSourceKind;
    },
    opts?: { playNext?: boolean }
  ) => void;
  onToast: (msg: string) => void;
}

export function VideoSourceBar({
  inputRef,
  canControl,
  onPlayNow,
  onAddToQueue,
  onToast,
}: VideoSourceBarProps) {
  const [urlInput, setUrlInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ParsedVideoSource | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function evaluateInput(nextVal: string) {
    setUrlInput(nextVal);
    if (!nextVal.trim()) {
      setValidationError(null);
      setPreview(null);
      return;
    }
    const parsed = validateVideoSourceUrl(nextVal);
    if (parsed.valid) {
      setValidationError(null);
      setPreview(parsed);
    } else {
      setPreview(null);
      setValidationError(parsed.error ?? null);
    }
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        evaluateInput(text);
        onToast('Pasted link from clipboard');
      }
    } catch {
      onToast('Clipboard access blocked — press Ctrl/Cmd+V in the box');
      inputRef?.current?.focus();
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = validateVideoSourceUrl(urlInput);
    if (!parsed.valid || !parsed.sourceKind) {
      setPreview(null);
      setValidationError(
        parsed.error ?? "This source isn't supported — try a direct MP4 or YouTube link"
      );
      return;
    }
    if (!canControl) {
      onToast('Only the host can add videos right now');
      return;
    }
    onAddToQueue({
      title: parsed.title,
      videoUrl: parsed.videoUrl,
      videoId: parsed.videoId,
      durationSec: parsed.durationSec,
      thumbnailUrl: parsed.thumbnailUrl,
      sourceKind: parsed.sourceKind,
    });
    setUrlInput('');
    setPreview(null);
    setValidationError(null);
    onToast(`Added "${parsed.title}" to shared queue`);
  }

  function handleLocalFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setValidationError("This source isn't supported — try a direct MP4 or YouTube link");
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const cleanTitle = file.name.replace(/\.[^.]+$/, '') || 'Local Video File';
    onPlayNow({
      title: cleanTitle,
      videoUrl: '',
      videoId: `local-${file.name}`,
      durationSec: 0,
      sourceKind: 'local',
      localObjectUrl: objectUrl,
    });
    onToast(`Playing local file "${cleanTitle}" (device playback only)`);
  }

  function handleSurprisePick() {
    if (!canControl) {
      onToast('Only the host can load a random pick right now');
      return;
    }
    const pick = CURATED_STREAMS[Math.floor(Math.random() * CURATED_STREAMS.length)];
    onPlayNow({
      title: pick.title,
      videoUrl: pick.videoUrl,
      videoId: pick.videoId,
      durationSec: pick.durationSec,
      thumbnailUrl: pick.thumbnailUrl,
      sourceKind: pick.sourceKind,
    });
    onToast(`Surprise pick: ${pick.title}`);
  }

  const sampleYt = CURATED_STREAMS.find((c) => c.id === 'yt-trailer-bbb')!;
  const sampleMp4 = CURATED_STREAMS.find((c) => c.id === 'bbb-movie')!;
  const sampleMusic = CURATED_STREAMS.find((c) => c.id === 'lofi-party')!;

  return (
    <section aria-label="Video source loader" className="wp-surface p-3 sm:p-4 space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1 min-w-0 flex items-center">
          <Link2
            className="w-4 h-4 absolute left-3.5 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={urlInput}
            onChange={(e) => evaluateInput(e.target.value)}
            placeholder="Paste YouTube, live stream, or direct MP4 / WebM URL..."
            aria-label="Video source URL"
            aria-invalid={Boolean(validationError)}
            className="w-full min-h-[44px] sm:min-h-[40px] rounded-[12px] border pl-10 pr-24 text-[14px] transition-colors"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: validationError ? 'var(--status-error)' : 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
          <div className="absolute right-1.5 flex items-center gap-1">
            {urlInput && (
              <button
                type="button"
                onClick={() => evaluateInput('')}
                aria-label="Clear URL"
                className="p-1.5 rounded-[8px] text-[#9AA3B5] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={handlePaste}
              title="Paste from clipboard"
              className="inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[12px] font-medium border transition-colors cursor-pointer hover:border-[#313B54]"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
              Paste
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={!canControl}
          title={canControl ? 'Add video to shared queue' : 'Host-only controls enabled'}
          className="inline-flex items-center justify-center gap-1.5 rounded-[12px] px-4 min-h-[44px] sm:min-h-[40px] text-[14px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Add Video
        </button>
      </form>

      {/* Supported sources & Entertainment quick-picks */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            Quick load:
          </span>
          <button
            type="button"
            onClick={() => evaluateInput(sampleYt.videoUrl)}
            title="Preview YouTube entertainment video"
            className="inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer hover:border-[#3B82F6]/60"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Youtube className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
            YouTube
          </button>

          <button
            type="button"
            onClick={() => evaluateInput(sampleMp4.videoUrl)}
            title="Preview open-source MP4 movie"
            className="inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer hover:border-[#3B82F6]/60"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Film className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
            Movie MP4
          </button>

          <button
            type="button"
            onClick={() => evaluateInput(sampleMusic.videoUrl)}
            title="Preview Music Party stream"
            className="inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer hover:border-[#3B82F6]/60"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Music className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
            Music Mix
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Select a local video file from your device"
            className="inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer hover:border-[#8B5CF6]/60"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#8B5CF6]" aria-hidden="true" />
            Local file
          </button>

          <button
            type="button"
            disabled={!canControl}
            onClick={handleSurprisePick}
            title="Load a random movie or clip from featured catalog"
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 px-2.5 py-1 text-[12px] font-medium text-[#C4B5FD] transition-colors cursor-pointer disabled:opacity-45"
          >
            <Dices className="w-3.5 h-3.5" aria-hidden="true" />
            Surprise me
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            onChange={handleLocalFileChange}
            className="hidden"
          />
        </div>

        <span
          className="text-[11px]"
          style={{ color: 'var(--text-muted)' }}
          title="DRM-protected third-party services require using the Watch Together browser extension on an authorized tab."
        >
          Supports YouTube, HTML5 MP4/WebM & local files
        </span>
      </div>

      {/* Error State */}
      {validationError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[12px] border px-3 py-2 text-[12px] font-medium"
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            borderColor: 'rgba(239, 68, 68, 0.35)',
            color: '#FCA5A5',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Validated Thumbnail Preview */}
      {preview?.valid && preview.sourceKind && (
        <div className="wp-elevated p-2.5 flex flex-wrap sm:flex-nowrap items-center gap-3">
          <div className="w-24 aspect-video rounded-[8px] overflow-hidden bg-[#0B0E17] border border-[#232A3D] shrink-0 flex items-center justify-center">
            {preview.thumbnailUrl ? (
              <img
                src={preview.thumbnailUrl}
                alt={preview.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <Film className="w-6 h-6 text-[#3B82F6]" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold truncate">{preview.title}</div>
            <div className="text-[12px] flex items-center gap-2 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              <span className="uppercase">{preview.sourceKind}</span>
              <span aria-hidden="true">·</span>
              <span>{formatTimestamp(preview.durationSec)}</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#10B981]">Ready to sync</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!canControl}
              onClick={() => {
                onAddToQueue(
                  {
                    title: preview.title,
                    videoUrl: preview.videoUrl,
                    videoId: preview.videoId,
                    durationSec: preview.durationSec,
                    thumbnailUrl: preview.thumbnailUrl,
                    sourceKind: preview.sourceKind!,
                  },
                  { playNext: true }
                );
                setUrlInput('');
                setPreview(null);
                onToast(`Queued "${preview.title}" to play next`);
              }}
              className="inline-flex items-center gap-1 rounded-[10px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/60 px-2.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-45 cursor-pointer"
            >
              <ListPlus className="w-3.5 h-3.5 text-[#8B5CF6]" aria-hidden="true" />
              Play next
            </button>
            <button
              type="button"
              disabled={!canControl}
              onClick={() => {
                onPlayNow({
                  title: preview.title,
                  videoUrl: preview.videoUrl,
                  videoId: preview.videoId,
                  durationSec: preview.durationSec,
                  thumbnailUrl: preview.thumbnailUrl,
                  sourceKind: preview.sourceKind!,
                });
                setUrlInput('');
                setPreview(null);
              }}
              className="inline-flex items-center gap-1 rounded-[10px] px-3 py-1.5 text-[12px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              Play now
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
