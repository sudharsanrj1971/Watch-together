import { useEffect, useRef, useState } from 'react';
import { LayoutGrid, Maximize2, Mic, MicOff, Pin, PinOff, Video } from 'lucide-react';
import type { RoomMember } from '../../extension/src/shared/types.ts';

interface HangoutTilesProps {
  members: RoomMember[];
  selfId: string;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  speakerDeviceId?: string;
}

function StreamVideo({
  stream,
  muted,
  speakerDeviceId,
}: {
  stream: MediaStream;
  muted?: boolean;
  speakerDeviceId?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);
  useEffect(() => {
    const el = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || muted || !speakerDeviceId || typeof el.setSinkId !== 'function') return;
    const sinkId = speakerDeviceId === 'default' ? '' : speakerDeviceId;
    el.setSinkId(sinkId).catch(() => {});
  }, [muted, speakerDeviceId]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className="w-full h-full object-cover"
    />
  );
}

const MAX_VISIBLE_TILES = 12;

export function HangoutTiles({
  members,
  selfId,
  localStream,
  remoteStreams,
  speakerDeviceId,
}: HangoutTilesProps) {
  const [layout, setLayout] = useState<'grid' | 'speaker'>('grid');
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  const activeHangoutMembers = members.filter((m) => m.voiceJoined || m.camEnabled);
  if (activeHangoutMembers.length === 0) return null;

  const speakerTarget =
    activeHangoutMembers.find((m) => m.id === pinnedId) ??
    activeHangoutMembers.find((m) => m.isSpeaking) ??
    activeHangoutMembers[0];

  const prioritized = [...activeHangoutMembers].sort((a, b) => {
    if (a.id === pinnedId) return -1;
    if (b.id === pinnedId) return 1;
    if (a.isSpeaking && !b.isSpeaking) return -1;
    if (!a.isSpeaking && b.isSpeaking) return 1;
    if (a.camEnabled && !b.camEnabled) return -1;
    if (!a.camEnabled && b.camEnabled) return 1;
    if (a.id === selfId) return -1;
    if (b.id === selfId) return 1;
    return 0;
  });

  const visibleMembers = prioritized.slice(0, MAX_VISIBLE_TILES);

  const ordered =
    layout === 'speaker' && speakerTarget
      ? [speakerTarget, ...visibleMembers.filter((m) => m.id !== speakerTarget.id)]
      : visibleMembers;

  return (
    <div className="p-3 border-b border-[#232A3D]/80 space-y-2 bg-[#111522]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9AA3B5] flex items-center gap-1.5">
          <Video className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
          Hangout Stage ({activeHangoutMembers.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setLayout('grid')}
            title="Grid layout"
            aria-label="Grid layout"
            className={`p-1 rounded-[6px] cursor-pointer ${
              layout === 'grid' ? 'bg-[#3B82F6]/20 text-[#60A5FA]' : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setLayout('speaker')}
            title="Speaker spotlight layout"
            aria-label="Speaker layout"
            className={`p-1 rounded-[6px] cursor-pointer ${
              layout === 'speaker' ? 'bg-[#3B82F6]/20 text-[#60A5FA]' : 'text-[#9AA3B5] hover:text-white'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={layout === 'speaker' ? 'space-y-2' : 'grid grid-cols-2 gap-2'}>
        {ordered.map((m, idx) => {
          const isSelf = m.id === selfId;
          const stream = isSelf ? localStream : remoteStreams[m.id] ?? null;
          const hasVideoTrack = Boolean(stream && stream.getVideoTracks().some((t) => t.enabled));
          const isPinned = pinnedId === m.id;
          const isFeatured = layout === 'speaker' && idx === 0;

          return (
            <div
              key={m.id}
              className={`relative rounded-[10px] overflow-hidden border bg-[#0B0E17] ${
                isFeatured ? 'aspect-video w-full' : 'aspect-video'
              } ${
                m.isSpeaking
                  ? 'border-[#10B981] ring-1 ring-[#10B981]/60'
                  : 'border-[#232A3D]'
              }`}
            >
              {hasVideoTrack && stream ? (
                <StreamVideo stream={stream} muted={isSelf} speakerDeviceId={speakerDeviceId} />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-gradient-to-b from-[#141826] to-[#0B0E17]">
                  <span
                    className="w-9 h-9 rounded-full text-white text-[13px] font-semibold flex items-center justify-center"
                    style={{ backgroundColor: m.avatarAccent || '#3B82F6' }}
                  >
                    {m.name.slice(0, 1).toUpperCase()}
                  </span>
                </div>
              )}

              {/* Audio playback for remote audio-only streams */}
              {!isSelf && stream && !hasVideoTrack && (
                <StreamVideo stream={stream} muted={false} speakerDeviceId={speakerDeviceId} />
              )}

              <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                <span className="rounded-[6px] bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white truncate max-w-[80%]">
                  {m.name}
                  {isSelf ? ' (You)' : ''}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPinnedId((cur) => (cur === m.id ? null : m.id))}
                    title={isPinned ? 'Unpin' : 'Pin tile'}
                    aria-label={isPinned ? 'Unpin tile' : 'Pin tile'}
                    className="w-5 h-5 rounded bg-black/70 text-white/80 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                  </button>
                  <span className="w-5 h-5 rounded bg-black/70 flex items-center justify-center">
                    {m.voiceMuted ? (
                      <MicOff className="w-3 h-3 text-rose-400" aria-hidden="true" />
                    ) : (
                      <Mic className="w-3 h-3 text-[#10B981]" aria-hidden="true" />
                    )}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
