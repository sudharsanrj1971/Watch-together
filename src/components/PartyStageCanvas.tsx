import { useEffect, useRef } from 'react';
import { Film, Music, Play, Sparkles, Trophy, Tv } from 'lucide-react';
import { formatTimestamp } from '../../extension/src/shared/sanitize.ts';
import type { PartyCategory } from '../../extension/src/shared/types.ts';
import { CATEGORY_META, CURATED_STREAMS, type CuratedStreamItem } from '../utils/entertainmentCatalog.ts';

interface PartyStageCanvasProps {
  currentTimeSec: number;
  durationSec: number;
  paused: boolean;
  title: string;
  category: PartyCategory;
  canControl: boolean;
  onLoadFeatured: (item: CuratedStreamItem) => void;
}

export function PartyStageCanvas({
  currentTimeSec,
  durationSec,
  paused,
  title,
  category,
  canControl,
  onLoadFeatured,
}: PartyStageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meta = CATEGORY_META[category];
  const featured = CURATED_STREAMS.find((c) => c.category === category) ?? CURATED_STREAMS[0];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      const t = paused ? currentTimeSec : currentTimeSec + (performance.now() % 1000) / 1000;

      // Deep midnight gradient backdrop
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.5, w * 0.72);
      bg.addColorStop(0, category === 'sports' ? '#0f2720' : category === 'music' ? '#131d3b' : '#181432');
      bg.addColorStop(1, '#070911');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Ambient cinema / stage horizon glow
      ctx.save();
      ctx.globalAlpha = 0.28;
      const orbColor = meta.accent;
      const orb = ctx.createRadialGradient(
        w * (0.35 + Math.sin(t * 0.5) * 0.08),
        h * 0.35,
        10,
        w * 0.4,
        h * 0.4,
        w * 0.42
      );
      orb.addColorStop(0, orbColor);
      orb.addColorStop(1, 'transparent');
      ctx.fillStyle = orb;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      // Category-specific subtle animated stage graphic
      if (category === 'music') {
        const bars = 36;
        const barW = 10;
        const gap = 8;
        const startX = (w - bars * (barW + gap)) / 2;
        const baseY = h * 0.76;
        for (let i = 0; i < bars; i++) {
          const wave = Math.abs(Math.sin(t * 3.1 + i * 0.42)) * 0.7 + Math.abs(Math.cos(t * 1.9 - i * 0.2)) * 0.3;
          const barH = paused ? 18 + (i % 4) * 8 : 16 + wave * 110;
          const grad = ctx.createLinearGradient(0, baseY - barH, 0, baseY);
          grad.addColorStop(0, '#8B5CF6');
          grad.addColorStop(1, '#3B82F6');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(startX + i * (barW + gap), baseY - barH, barW, barH, 5);
          ctx.fill();
        }
      } else {
        // Subtle cinema pulse rings
        const ringCount = 3;
        for (let i = 0; i < ringCount; i++) {
          const r = 110 + i * 68 + (paused ? 0 : Math.sin(t * 1.4 + i) * 10);
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(59, 130, 246, 0.16)' : 'rgba(139, 92, 246, 0.14)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [category, currentTimeSec, meta.accent, paused]);

  const CategoryIcon =
    category === 'sports'
      ? Trophy
      : category === 'music'
        ? Music
        : category === 'youtube'
          ? Tv
          : Film;

  return (
    <div className="relative w-full h-full overflow-hidden">
      <canvas
        ref={canvasRef}
        width={1280}
        height={720}
        className="w-full h-full object-cover block"
        aria-label={`${meta.label} synchronized stage: ${title}`}
      />

      {/* Centered Cinema Marquee Card */}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-6 pb-12 text-center pointer-events-none">
        <div className="max-w-lg space-y-3 pointer-events-auto">
          <div className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-semibold border border-white/15 bg-black/45 backdrop-blur-md text-white">
            <CategoryIcon className="w-3.5 h-3.5" style={{ color: meta.accent }} aria-hidden="true" />
            <span>{meta.label}</span>
            <span className="opacity-50" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-white/80">
              {formatTimestamp(currentTimeSec)} / {formatTimestamp(durationSec)}
            </span>
          </div>

          <h3 className="text-[20px] sm:text-[26px] font-bold tracking-tight text-white drop-shadow">
            {title}
          </h3>
          <p className="text-[13px] text-[#9AA3B5] max-w-md mx-auto">
            {meta.tagline}. Paste a YouTube / MP4 link below or launch a featured stream in one click.
          </p>

          <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={!canControl}
              onClick={() => onLoadFeatured(featured)}
              className="inline-flex items-center gap-2 rounded-[12px] px-4 py-2 text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] shadow-lg transition-colors cursor-pointer disabled:opacity-45"
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              Watch &ldquo;{featured.title.split('(')[0].trim()}&rdquo;
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-[12px] px-3 py-2 text-[12px] font-medium border border-white/10 bg-[#141826]/80 text-[#9AA3B5]">
              <Sparkles className="w-3.5 h-3.5 text-[#8B5CF6]" aria-hidden="true" />
              Synced across all friends
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
