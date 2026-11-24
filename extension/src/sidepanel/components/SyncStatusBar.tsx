import { Activity, AlertTriangle, CheckCircle2, WifiOff } from 'lucide-react';
import type { SyncMetrics } from '../../shared/types.ts';

interface SyncStatusBarProps {
  metrics: SyncMetrics;
  roomCode: string | null;
  onCopyCode?: () => void;
  copied?: boolean;
}

export function SyncStatusBar({ metrics, roomCode, onCopyCode, copied }: SyncStatusBarProps) {
  const statusStyles =
    metrics.health === 'green'
      ? {
          text: 'text-emerald-400',
          dot: 'bg-emerald-400',
          Icon: CheckCircle2,
        }
      : metrics.health === 'yellow'
        ? {
            text: 'text-amber-400',
            dot: 'bg-amber-400',
            Icon: Activity,
          }
        : {
            text: 'text-rose-400',
            dot: 'bg-rose-400',
            Icon: metrics.healthLabel === 'Offline' ? WifiOff : AlertTriangle,
          };

  const StatusIcon = statusStyles.Icon;

  return (
    <div className="border-b border-slate-800 bg-slate-900/90 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <StatusIcon className={`h-3.5 w-3.5 shrink-0 ${statusStyles.text}`} aria-hidden="true" />
          <span className={`text-xs font-semibold whitespace-nowrap ${statusStyles.text}`}>
            {metrics.healthLabel}
          </span>
          {roomCode && (
            <>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={onCopyCode}
                title="Copy room code"
                className="font-mono text-xs font-semibold tracking-wider text-slate-200 hover:text-sky-400 transition-colors whitespace-nowrap"
              >
                {copied ? 'Copied!' : roomCode}
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
          <span title="Round-trip time">
            RTT {metrics.rttMs !== null ? `${Math.round(metrics.rttMs)}ms` : '—'}
          </span>
          <span className="text-slate-700" aria-hidden="true">
            /
          </span>
          <span title="Estimated clock offset">
            Off {metrics.offsetMs >= 0 ? `+${metrics.offsetMs}` : metrics.offsetMs}ms
          </span>
          <span className="text-slate-700" aria-hidden="true">
            /
          </span>
          <span title="Playback drift" className={statusStyles.text}>
            {metrics.driftMs >= 0 ? `+${metrics.driftMs}` : metrics.driftMs}ms
          </span>
        </div>
      </div>
    </div>
  );
}
