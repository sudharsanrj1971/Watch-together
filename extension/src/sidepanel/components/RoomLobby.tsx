import { useState, type FormEvent } from 'react';
import { Film, Link2, PlusCircle, Users } from 'lucide-react';
import type { LocalVideoInfo, UserPreferences } from '../../shared/types.ts';

interface RoomLobbyProps {
  prefs: UserPreferences;
  videoInfo: LocalVideoInfo | null;
  connecting: boolean;
  lastError: string | null;
  onSavePrefs: (prefs: UserPreferences) => void;
  onCreateRoom: () => void;
  onJoinRoom: (roomCode: string) => void;
  onAttachActiveTab: () => void;
}

export function RoomLobby({
  prefs,
  videoInfo,
  connecting,
  lastError,
  onSavePrefs,
  onCreateRoom,
  onJoinRoom,
  onAttachActiveTab,
}: RoomLobbyProps) {
  const [joinCode, setJoinCode] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);

  function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (cleaned.length !== 6) return;
    onJoinRoom(cleaned);
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-start gap-3">
        {!logoFailed && (
          <span className="w-11 h-11 rounded-xl bg-white border border-white/15 overflow-hidden shrink-0 inline-flex items-center justify-center p-0.5 shadow-sm">
            <img
              src="./icons/icon128.png"
              alt="Watch Together logo"
              draggable={false}
              onError={() => setLogoFailed(true)}
              className="w-full h-full object-contain block"
            />
          </span>
        )}
        <div className="space-y-1 min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-slate-100">Watch Together</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            Different locations. Same entertainment. Watch movies, live sports, and YouTube in
            sub-80ms sync with live chat and reactions.
          </p>
        </div>
      </div>

      {/* Active tab video detector */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
            <Film className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span>Active Video</span>
          </div>
          <button
            type="button"
            onClick={onAttachActiveTab}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            Attach to Tab
          </button>
        </div>

        {videoInfo?.found ? (
          <div className="text-xs text-slate-300 truncate" title={videoInfo.title}>
            {videoInfo.title}
          </div>
        ) : (
          <div className="text-[11px] text-slate-400">
            Open YouTube or click <strong className="text-slate-200">Attach to Tab</strong> on any
            supported HTML5 video page.
          </div>
        )}
      </div>

      {lastError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {lastError}
        </div>
      )}

      {/* User & Server fields */}
      <div className="space-y-3">
        <div>
          <label htmlFor="displayName" className="block text-xs font-medium text-slate-300 mb-1">
            Display Name
          </label>
          <input
            id="displayName"
            type="text"
            maxLength={32}
            value={prefs.displayName}
            onChange={(e) => onSavePrefs({ ...prefs, displayName: e.target.value })}
            placeholder="e.g. Arjun"
            className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="serverUrl" className="block text-xs font-medium text-slate-300 mb-1">
            Sync Server WebSocket URL
          </label>
          <input
            id="serverUrl"
            type="url"
            value={prefs.serverUrl}
            onChange={(e) => onSavePrefs({ ...prefs, serverUrl: e.target.value })}
            placeholder="ws://localhost:3000/ws"
            className="w-full font-mono rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
      </div>

      <button
        type="button"
        disabled={connecting || !prefs.displayName.trim()}
        onClick={onCreateRoom}
        className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition-colors cursor-pointer"
      >
        <PlusCircle className="h-4 w-4" aria-hidden="true" />
        {connecting ? 'Connecting...' : 'Create Watch Party'}
      </button>

      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-slate-800" />
        <span className="mx-3 text-[11px] text-slate-500">or join existing</span>
        <div className="flex-grow border-t border-slate-800" />
      </div>

      <form onSubmit={handleJoinSubmit} className="flex gap-2">
        <input
          type="text"
          maxLength={6}
          value={joinCode}
          onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          placeholder="6-CHAR CODE"
          className="flex-1 min-w-0 font-mono tracking-widest uppercase rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={connecting || joinCode.trim().length !== 6 || !prefs.displayName.trim()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          Join
        </button>
      </form>
    </div>
  );
}
