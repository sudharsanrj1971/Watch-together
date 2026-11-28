import type { ControlMode, RoomSettings, UserPreferences } from '../../shared/types.ts';

interface SettingsPanelProps {
  settings: RoomSettings;
  isHost: boolean;
  canModerate?: boolean;
  prefs: UserPreferences;
  onUpdateRoomSettings: (update: { controlMode?: ControlMode; waitForEveryone?: boolean }) => void;
  onUpdatePrefs: (prefs: UserPreferences) => void;
}

export function SettingsPanel({
  settings,
  isHost,
  canModerate = isHost,
  prefs,
  onUpdateRoomSettings,
  onUpdatePrefs,
}: SettingsPanelProps) {
  return (
    <div className="p-3 space-y-4 overflow-y-auto h-full">
      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-100">Playback Control Mode</h3>
          {!canModerate && <span className="text-[11px] text-slate-400">Host / Mod only</span>}
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-md border border-slate-800">
          <button
            type="button"
            disabled={!canModerate}
            onClick={() => onUpdateRoomSettings({ controlMode: 'everyone' })}
            className={`rounded px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${
              settings.controlMode === 'everyone'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Everyone
          </button>
          <button
            type="button"
            disabled={!canModerate}
            onClick={() => onUpdateRoomSettings({ controlMode: 'host-only' })}
            className={`rounded px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${
              settings.controlMode === 'host-only'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Host Only
          </button>
        </div>

        <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-slate-200">Wait for everyone</div>
            <div className="text-[11px] text-slate-400">
              Pause room when any participant buffers, then resume together
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!canModerate}
            checked={settings.waitForEveryone}
            onChange={(e) => onUpdateRoomSettings({ waitForEveryone: e.target.checked })}
            className="h-4 w-4 accent-sky-500 rounded cursor-pointer disabled:cursor-not-allowed"
          />
        </label>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-3">
        <h3 className="text-xs font-semibold text-slate-100">Local Extension Settings</h3>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-slate-200">Debug sync logging</div>
            <div className="text-[11px] text-slate-400">
              Log NTP offsets, drift corrections, and scheduled starts to DevTools console
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.debugMode}
            onChange={(e) => onUpdatePrefs({ ...prefs, debugMode: e.target.checked })}
            className="h-4 w-4 accent-sky-500 rounded cursor-pointer"
          />
        </label>

        <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800 space-y-1">
          <div>
            Sync Server: <span className="font-mono text-slate-300">{prefs.serverUrl}</span>
          </div>
          <div>
            Extension Version:{' '}
            <span className="font-mono text-slate-300">
              v{typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : '1.0.0'}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
