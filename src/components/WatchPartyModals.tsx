import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Crown,
  Film,
  Gamepad2,
  Globe,
  Headphones,
  Keyboard,
  Lock,
  Mic,
  Moon,
  Music,
  Puzzle,
  QrCode,
  RefreshCw,
  Shield,
  Sun,
  Terminal,
  Trash2,
  Trophy,
  Tv,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { PLAYER_SPEED_OPTIONS } from '../../extension/src/shared/syncEngine.ts';
import type {
  ControlMode,
  PartyCategory,
  RoomMember,
  RoomSettings,
} from '../../extension/src/shared/types.ts';
import { CATEGORY_META } from '../utils/entertainmentCatalog.ts';
import { generateQrMatrix } from '../utils/qrCode.ts';
import { extractInviteFromInput } from '../utils/videoSource.ts';

export type ActiveModalType =
  | null
  | 'create'
  | 'invite'
  | 'join'
  | 'settings'
  | 'manage'
  | 'extension';

export interface WatchPartySettingsState {
  theme: 'dark' | 'light';
  defaultVolume: number;
  defaultSpeed: number;
  waitForBuffering: boolean;
  showActionToasts: boolean;
  soundAlerts: boolean;
  joinLeaveAlerts: boolean;
  hideActivityStatus: boolean;
  micDeviceId: string;
  speakerDeviceId: string;
}

export interface DestructiveConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}

interface WatchPartyModalsProps {
  activeModal: ActiveModalType;
  onClose: () => void;
  roomCode: string | null;
  roomSettings?: RoomSettings;
  members: RoomMember[];
  selfId: string;
  isHost: boolean;
  userName: string;
  onUpdateUserName: (name: string) => void;
  settings: WatchPartySettingsState;
  onUpdateLocalSettings: (patch: Partial<WatchPartySettingsState>) => void;
  onCreateRoom: (opts: {
    roomName: string;
    isPublic: boolean;
    controlMode: ControlMode;
    category: PartyCategory;
    maxCapacity: number;
    waitingRoomEnabled: boolean;
  }) => void;
  onJoinRoom: (roomCode: string, inviteToken?: string) => void;
  onCreateInviteLink?: () => Promise<string | null>;
  onUpdateRoomSettings: (update: {
    controlMode?: ControlMode;
    waitForEveryone?: boolean;
    roomName?: string;
    isPublic?: boolean;
    locked?: boolean;
    maxCapacity?: number;
    waitingRoomEnabled?: boolean;
    category?: PartyCategory;
  }) => void;
  onTransferHost: (memberId: string) => void;
  onRequestEndRoom: () => void;
  destructiveConfirm: DestructiveConfirmState | null;
  onCloseDestructive: () => void;
  onToast: (msg: string) => void;
}

const CATEGORY_CHOICES: Array<{ id: PartyCategory; label: string; Icon: typeof Film }> = [
  { id: 'movie', label: 'Movie Night', Icon: Film },
  { id: 'sports', label: 'Live Sports', Icon: Trophy },
  { id: 'youtube', label: 'YouTube & Viral', Icon: Tv },
  { id: 'music', label: 'Music Party', Icon: Music },
  { id: 'gaming', label: 'Gaming', Icon: Gamepad2 },
];

function QrInviteSvg({ url }: { url: string }) {
  const matrix = useMemo(() => generateQrMatrix(url), [url]);
  const size = matrix.length;
  return (
    <div className="inline-flex flex-col items-center gap-1.5 rounded-[12px] bg-white p-2.5 shrink-0">
      <svg
        width="104"
        height="104"
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="QR code for room invite link"
      >
        <rect width={size} height={size} fill="#FFFFFF" />
        {matrix.map((row, r) =>
          row.map((cell, c) =>
            cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0B0E17" /> : null
          )
        )}
      </svg>
      <span className="text-[10px] font-semibold text-[#0B0E17] flex items-center gap-1">
        <QrCode className="w-3 h-3" aria-hidden="true" />
        Scan to join
      </span>
    </div>
  );
}

function ModalFrame({
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidth} wp-surface p-5 sm:p-6 space-y-5 my-auto`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[20px] font-semibold leading-tight">{title}</h2>
            {subtitle && (
              <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#313B54] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function WatchPartyModals({
  activeModal,
  onClose,
  roomCode,
  roomSettings,
  members,
  selfId,
  isHost,
  userName,
  onUpdateUserName,
  settings,
  onUpdateLocalSettings,
  onCreateRoom,
  onJoinRoom,
  onCreateInviteLink,
  onUpdateRoomSettings,
  onTransferHost,
  onRequestEndRoom,
  destructiveConfirm,
  onCloseDestructive,
  onToast,
}: WatchPartyModalsProps) {
  const [createRoomName, setCreateRoomName] = useState(
    roomSettings?.roomName || 'Midnight Watch Lounge'
  );
  const [createCategory, setCreateCategory] = useState<PartyCategory>(
    roomSettings?.category ?? 'movie'
  );
  const [createPublic, setCreatePublic] = useState(roomSettings?.isPublic ?? false);
  const [createHostOnly, setCreateHostOnly] = useState(
    roomSettings?.controlMode === 'host-only'
  );
  const [createMaxCapacity, setCreateMaxCapacity] = useState(
    roomSettings?.maxCapacity ?? 100
  );
  const [createWaitingRoom, setCreateWaitingRoom] = useState(
    Boolean(roomSettings?.waitingRoomEnabled)
  );
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const [settingsTab, setSettingsTab] = useState<'general' | 'sync' | 'audio' | 'shortcuts'>(
    'general'
  );
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);

  const [extStatus, setExtStatus] = useState<{
    loading: boolean;
    error: string | null;
    manifest: {
      name: string;
      version: string;
      description: string;
      minimum_chrome_version?: string;
      permissions: string[];
      host_permissions: string[];
    } | null;
    validation: {
      valid: boolean;
      errors: string[];
      warnings: string[];
      fileCount: number;
      totalBytes: number;
    } | null;
    defaultWsUrl: string;
    privacyPolicyUrl: string;
    cwsConfigured: boolean;
  }>({
    loading: false,
    error: null,
    manifest: null,
    validation: null,
    defaultWsUrl: '',
    privacyPolicyUrl: '/api/extension/privacy',
    cwsConfigured: false,
  });
  const [extWsOverride, setExtWsOverride] = useState('');
  const [extModeTab, setExtModeTab] = useState<'package' | 'cws'>('package');
  const [extDownloading, setExtDownloading] = useState(false);

  useEffect(() => {
    if (activeModal === 'invite' && roomSettings) {
      setCreateRoomName(roomSettings.roomName || 'Midnight Watch Lounge');
      setCreateCategory(roomSettings.category ?? 'movie');
      setCreatePublic(Boolean(roomSettings.isPublic));
      setCreateHostOnly(roomSettings.controlMode === 'host-only');
      setCreateMaxCapacity(roomSettings.maxCapacity ?? 100);
      setCreateWaitingRoom(Boolean(roomSettings.waitingRoomEnabled));
    } else if (activeModal === 'create') {
      setCreateRoomName('Friday Movie Night');
      setCreateCategory('movie');
      setCreatePublic(true);
      setCreateHostOnly(false);
      setCreateMaxCapacity(100);
      setCreateWaitingRoom(false);
    }
  }, [activeModal, roomSettings]);

  useEffect(() => {
    if (activeModal !== 'settings') return;
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        setAudioInputs(devices.filter((d) => d.kind === 'audioinput'));
        setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => {});
  }, [activeModal]);

  async function loadExtensionStatus(rebuild = false) {
    setExtStatus((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch(`/api/extension/status${rebuild ? '?rebuild=1' : ''}`);
      const data = (await res.json()) as {
        error?: string;
        manifest?: {
          name: string;
          version: string;
          description: string;
          minimum_chrome_version?: string;
          permissions: string[];
          host_permissions: string[];
        };
        validation?: {
          valid: boolean;
          errors: string[];
          warnings: string[];
          fileCount: number;
          totalBytes: number;
        };
        defaultWsUrl?: string;
        privacyPolicyUrl?: string;
        cwsConfigured?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const nextWs = data.defaultWsUrl || '';
      setExtStatus({
        loading: false,
        error: null,
        manifest: data.manifest ?? null,
        validation: data.validation ?? null,
        defaultWsUrl: nextWs,
        privacyPolicyUrl: data.privacyPolicyUrl || '/api/extension/privacy',
        cwsConfigured: Boolean(data.cwsConfigured),
      });
      setExtWsOverride((prev) => prev || nextWs);
    } catch (err) {
      setExtStatus((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to inspect extension bundle.',
      }));
    }
  }

  useEffect(() => {
    if (activeModal === 'extension') {
      void loadExtensionStatus(false);
    }
  }, [activeModal]);

  const fallbackInviteUrl =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}${window.location.pathname}?room=${roomCode}`
      : '';
  const [signedInviteUrl, setSignedInviteUrl] = useState('');

  useEffect(() => {
    if (activeModal !== 'invite' || !roomCode) {
      setSignedInviteUrl('');
      return;
    }
    let cancelled = false;
    setSignedInviteUrl(fallbackInviteUrl);
    if (onCreateInviteLink) {
      void onCreateInviteLink().then((url) => {
        if (!cancelled && url) setSignedInviteUrl(url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [activeModal, fallbackInviteUrl, onCreateInviteLink, roomCode]);

  const inviteUrl = signedInviteUrl || fallbackInviteUrl;

  function copyInviteUrl() {
    if (!inviteUrl) return;
    navigator.clipboard?.writeText(inviteUrl).catch(() => {});
    setCopiedInvite(true);
    onToast('Invite link copied to clipboard');
    setTimeout(() => setCopiedInvite(false), 1800);
  }

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    onCreateRoom({
      roomName: createRoomName.trim() || 'Midnight Watch Lounge',
      isPublic: createPublic,
      controlMode: createHostOnly ? 'host-only' : 'everyone',
      category: createCategory,
      maxCapacity: createMaxCapacity,
      waitingRoomEnabled: createWaitingRoom,
    });
    onClose();
  }

  function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    const extracted = extractInviteFromInput(joinInput);
    if (!extracted) {
      setJoinError('Enter a valid 6-character room code or invite link.');
      return;
    }
    setJoinError(null);
    onJoinRoom(extracted.roomCode, extracted.inviteToken);
    setJoinInput('');
    onClose();
  }

  async function handlePasteJoinLink() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setJoinInput(text);
        setJoinError(null);
      }
    } catch {
      onToast('Paste blocked by browser — paste manually into the input');
    }
  }

  return (
    <>
      {/* Create Room / Invite Friends Modal */}
      {(activeModal === 'create' || activeModal === 'invite') && (
        <ModalFrame
          title={activeModal === 'invite' ? 'Invite Friends' : 'Create Watch Party'}
          subtitle={
            activeModal === 'invite'
              ? 'Share your link or QR code so friends join in frame-accurate sync.'
              : 'Pick a party category, visibility, and playback rules.'
          }
          onClose={onClose}
          maxWidth="max-w-xl"
        >
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="modal-room-name"
                className="block text-[12px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Party Room Name
              </label>
              <input
                id="modal-room-name"
                type="text"
                maxLength={80}
                value={createRoomName}
                onChange={(e) => setCreateRoomName(e.target.value)}
                placeholder="e.g. Friday Sci-Fi Marathon"
                className="w-full min-h-[42px] rounded-[12px] border px-3.5 text-[14px]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            {/* Category Selector */}
            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Entertainment Mode
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {CATEGORY_CHOICES.map(({ id, label, Icon }) => {
                  const active = createCategory === id;
                  const accent = CATEGORY_META[id].accent;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setCreateCategory(id)}
                      className={`rounded-[10px] border p-2 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-white'
                          : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" style={{ color: accent }} aria-hidden="true" />
                      <span className="truncate w-full text-center">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Public vs Private toggle */}
              <button
                type="button"
                onClick={() => setCreatePublic((v) => !v)}
                className="wp-elevated p-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:border-[#3B82F6]/50 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  {createPublic ? (
                    <Globe className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                  ) : (
                    <Lock className="w-4 h-4 text-[#8B5CF6]" aria-hidden="true" />
                  )}
                  <div>
                    <div className="text-[13px] font-semibold">
                      {createPublic ? 'Public Party' : 'Private Party'}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {createPublic ? 'Listed in Explore tab' : 'Invite link required'}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                    createPublic ? 'bg-[#10B981]' : 'bg-[#313B54]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      createPublic ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              {/* Host-only controls toggle */}
              <button
                type="button"
                onClick={() => setCreateHostOnly((v) => !v)}
                className="wp-elevated p-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:border-[#3B82F6]/50 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Crown className="w-4 h-4 text-amber-400" aria-hidden="true" />
                  <div>
                    <div className="text-[13px] font-semibold">Host-Only Controls</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {createHostOnly ? 'Only host plays/seeks' : 'Everyone can control'}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                    createHostOnly ? 'bg-[#3B82F6]' : 'bg-[#313B54]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      createHostOnly ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="wp-elevated p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold">Max Room Capacity</span>
                  <span className="font-mono text-[#60A5FA]">{createMaxCapacity} users</span>
                </div>
                <select
                  value={createMaxCapacity}
                  onChange={(e) => setCreateMaxCapacity(Number(e.target.value))}
                  aria-label="Maximum room capacity"
                  className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1.5 text-[12px] text-white"
                >
                  {[20, 50, 100, 250, 500, 1000].map((cap) => (
                    <option key={cap} value={cap}>
                      {cap} concurrent participants
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setCreateWaitingRoom((v) => !v)}
                className="wp-elevated p-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:border-[#3B82F6]/50 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Shield className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                  <div>
                    <div className="text-[13px] font-semibold">Waiting Room</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {createWaitingRoom ? 'Host admits new guests' : 'Instant join via link'}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                    createWaitingRoom ? 'bg-[#10B981]' : 'bg-[#313B54]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      createWaitingRoom ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>

            {inviteUrl && (
              <div className="wp-elevated p-3 flex flex-col sm:flex-row items-center gap-3">
                <QrInviteSvg url={inviteUrl} />
                <div className="flex-1 min-w-0 w-full space-y-2">
                  <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Direct Invite Link & Mobile QR
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={inviteUrl}
                      aria-label="Room invite link"
                      className="flex-1 min-w-0 font-mono text-[12px] rounded-[12px] border px-3 min-h-[40px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={copyInviteUrl}
                      className="inline-flex items-center gap-1.5 rounded-[12px] px-3.5 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer whitespace-nowrap"
                    >
                      {copiedInvite ? (
                        <Check className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Copy className="w-4 h-4" aria-hidden="true" />
                      )}
                      {copiedInvite ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                      <span className="w-2 h-2 rounded-full bg-[#3B82F6] animate-pulse" aria-hidden="true" />
                      {members.length <= 1
                        ? 'Waiting for friends…'
                        : `${members.length} participants synced`}
                    </span>
                    {roomCode && <span className="font-mono font-semibold text-[#60A5FA]">#{roomCode}</span>}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[12px] border border-[#232A3D] bg-[#1B2133] px-4 min-h-[40px] text-[13px] font-medium cursor-pointer"
              >
                Close
              </button>
              {activeModal === 'invite' && isHost && roomCode ? (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateRoomSettings({
                      roomName: createRoomName.trim() || 'Midnight Watch Lounge',
                      isPublic: createPublic,
                      controlMode: createHostOnly ? 'host-only' : 'everyone',
                      category: createCategory,
                      maxCapacity: createMaxCapacity,
                      waitingRoomEnabled: createWaitingRoom,
                    });
                    onToast('Updated room settings');
                    onClose();
                  }}
                  className="rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
                >
                  Save Room Preferences
                </button>
              ) : (
                <button
                  type="submit"
                  className="rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
                >
                  Create New Party
                </button>
              )}
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Join Room Modal */}
      {activeModal === 'join' && (
        <ModalFrame
          title="Join a Watch Party"
          subtitle="Enter a 6-character room code or paste a full invite link."
          onClose={onClose}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleJoinSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="join-code-input"
                className="block text-[12px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Room Code or Invite Link
              </label>
              <div className="flex gap-2">
                <input
                  id="join-code-input"
                  type="text"
                  value={joinInput}
                  onChange={(e) => {
                    setJoinInput(e.target.value);
                    setJoinError(null);
                  }}
                  placeholder="e.g. K7M2PX or https://...?room=K7M2PX"
                  className="flex-1 min-w-0 min-h-[42px] rounded-[12px] border px-3.5 text-[14px] font-mono"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: joinError ? 'var(--status-error)' : 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={handlePasteJoinLink}
                  className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#232A3D] bg-[#1B2133] px-3 min-h-[42px] text-[12px] font-medium cursor-pointer shrink-0"
                >
                  <ClipboardPaste className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
                  Paste link
                </button>
              </div>
              {joinError && <p className="text-[12px] text-rose-400">{joinError}</p>}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[12px] border border-[#232A3D] bg-[#1B2133] px-4 min-h-[40px] text-[13px] font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
              >
                Join Room
              </button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Settings Modal */}
      {activeModal === 'settings' && (
        <ModalFrame
          title="Watch Together Settings"
          subtitle="Customize appearance, playback defaults, sync behavior, audio, and shortcuts."
          onClose={onClose}
          maxWidth="max-w-2xl"
        >
          <div className="flex flex-wrap gap-1.5 p-1 rounded-[12px]" style={{ backgroundColor: 'var(--bg-canvas)' }}>
            {(
              [
                { id: 'general', label: 'Appearance & Profile' },
                { id: 'sync', label: 'Sync & Alerts' },
                { id: 'audio', label: 'Audio & Privacy' },
                { id: 'shortcuts', label: 'Shortcuts' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSettingsTab(tab.id)}
                className={`flex-1 min-w-[110px] rounded-[10px] px-3 py-2 text-[12px] font-semibold transition-colors cursor-pointer ${
                  settingsTab === tab.id
                    ? 'bg-[#141826] text-white border border-[#232A3D]'
                    : 'text-[#9AA3B5] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {settingsTab === 'general' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Display Name
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={userName}
                    onChange={(e) => onUpdateUserName(e.target.value)}
                    className="w-full min-h-[40px] rounded-[12px] border px-3 text-[14px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Theme
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onUpdateLocalSettings({ theme: 'dark' })}
                      className={`min-h-[40px] rounded-[12px] border flex items-center justify-center gap-2 text-[13px] font-medium cursor-pointer ${
                        settings.theme === 'dark'
                          ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-white'
                          : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5]'
                      }`}
                    >
                      <Moon className="w-4 h-4" aria-hidden="true" />
                      Dark
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateLocalSettings({ theme: 'light' })}
                      className={`min-h-[40px] rounded-[12px] border flex items-center justify-center gap-2 text-[13px] font-medium cursor-pointer ${
                        settings.theme === 'light'
                          ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]'
                          : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5]'
                      }`}
                    >
                      <Sun className="w-4 h-4" aria-hidden="true" />
                      Light
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="wp-elevated p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-medium">Default Volume</span>
                    <span className="font-mono tabular-nums text-[#60A5FA]">
                      {Math.round(settings.defaultVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.defaultVolume}
                    onChange={(e) =>
                      onUpdateLocalSettings({ defaultVolume: parseFloat(e.target.value) })
                    }
                    className="w-full accent-[#3B82F6] cursor-pointer"
                  />
                </div>

                <div className="wp-elevated p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-medium">Default Speed</span>
                    <span className="font-mono tabular-nums text-[#8B5CF6]">
                      {settings.defaultSpeed}x
                    </span>
                  </div>
                  <select
                    value={settings.defaultSpeed}
                    onChange={(e) =>
                      onUpdateLocalSettings({ defaultSpeed: parseFloat(e.target.value) })
                    }
                    className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1.5 text-[13px] text-white"
                  >
                    {PLAYER_SPEED_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'sync' && (
            <div className="space-y-2.5">
              {[
                {
                  key: 'waitForBuffering' as const,
                  title: 'Pause room when a participant buffers',
                  desc: 'Keeps everyone aligned if one connection stalls ("Waiting for Priya…").',
                  value: roomSettings?.waitForEveryone ?? settings.waitForBuffering,
                  onToggle: () => {
                    const next = !(roomSettings?.waitForEveryone ?? settings.waitForBuffering);
                    onUpdateLocalSettings({ waitForBuffering: next });
                    if (isHost) onUpdateRoomSettings({ waitForEveryone: next });
                  },
                },
                {
                  key: 'showActionToasts' as const,
                  title: 'Host action overlays on player',
                  desc: 'Show brief player toasts when someone pauses, seeks, or changes speed.',
                  value: settings.showActionToasts,
                  onToggle: () =>
                    onUpdateLocalSettings({ showActionToasts: !settings.showActionToasts }),
                },
                {
                  key: 'joinLeaveAlerts' as const,
                  title: 'Join & leave system messages',
                  desc: 'Display subtle announcements in chat when participants join or leave.',
                  value: settings.joinLeaveAlerts,
                  onToggle: () =>
                    onUpdateLocalSettings({ joinLeaveAlerts: !settings.joinLeaveAlerts }),
                },
                {
                  key: 'soundAlerts' as const,
                  title: 'Reaction sound effects',
                  desc: 'Play a soft pop chime when floating reactions appear.',
                  value: settings.soundAlerts,
                  onToggle: () => onUpdateLocalSettings({ soundAlerts: !settings.soundAlerts }),
                },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onToggle}
                  className="w-full wp-elevated p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div>
                    <div className="text-[13px] font-semibold">{item.title}</div>
                    <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {item.desc}
                    </div>
                  </div>
                  <span
                    className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
                      item.value ? 'bg-[#3B82F6]' : 'bg-[#313B54]'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        item.value ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              ))}
            </div>
          )}

          {settingsTab === 'audio' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    <Mic className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" />
                    Microphone Input
                  </label>
                  <select
                    value={settings.micDeviceId}
                    onChange={(e) => onUpdateLocalSettings({ micDeviceId: e.target.value })}
                    className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] text-white"
                  >
                    <option value="default">System Default Microphone</option>
                    {audioInputs.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    <Headphones className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                    Speaker Output
                  </label>
                  <select
                    value={settings.speakerDeviceId}
                    onChange={(e) => onUpdateLocalSettings({ speakerDeviceId: e.target.value })}
                    className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] text-white"
                  >
                    <option value="default">System Default Speakers</option>
                    {audioOutputs.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Speaker ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateLocalSettings({ hideActivityStatus: !settings.hideActivityStatus })
                }
                className="w-full wp-elevated p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div>
                  <div className="text-[13px] font-semibold">Privacy: Hide typing status</div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Do not broadcast &ldquo;is typing&rdquo; indicators to other room members.
                  </div>
                </div>
                <span
                  className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
                    settings.hideActivityStatus ? 'bg-[#8B5CF6]' : 'bg-[#313B54]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      settings.hideActivityStatus ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          )}

          {settingsTab === 'shortcuts' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { key: 'Space / K', action: 'Play or pause for room' },
                { key: 'J / ←', action: 'Rewind 10 seconds' },
                { key: 'L / →', action: 'Forward 10 seconds' },
                { key: 'M', action: 'Mute or unmute video' },
                { key: 'C', action: 'Toggle subtitles / captions' },
                { key: 'F', action: 'Toggle fullscreen player' },
                { key: 'T', action: 'Toggle theater mode' },
              ].map((row) => (
                <div
                  key={row.key}
                  className="wp-elevated px-3 py-2.5 flex items-center justify-between gap-2 text-[13px]"
                >
                  <span className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                    <Keyboard className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                    {row.action}
                  </span>
                  <kbd className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#0B0E17] border border-[#232A3D] text-white">
                    {row.key}
                  </kbd>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer"
            >
              Done
            </button>
          </div>
        </ModalFrame>
      )}

      {/* Chrome Extension Packaging & Publish Modal */}
      {activeModal === 'extension' && (
        <ModalFrame
          title="Chrome Extension & Web Store Publish"
          subtitle="Validate, download a pre-configured Manifest V3 .zip bundle, or publish to the Chrome Web Store."
          onClose={onClose}
          maxWidth="max-w-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 p-1 rounded-[12px]" style={{ backgroundColor: 'var(--bg-canvas)' }}>
            <div className="flex flex-1 gap-1.5">
              {(
                [
                  { id: 'package', label: 'Package & Sideload (.zip)' },
                  { id: 'cws', label: 'Chrome Web Store Publish' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExtModeTab(tab.id)}
                  className={`flex-1 rounded-[10px] px-3 py-2 text-[12px] font-semibold transition-colors cursor-pointer ${
                    extModeTab === tab.id
                      ? 'bg-[#141826] text-white border border-[#232A3D]'
                      : 'text-[#9AA3B5] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={extStatus.loading}
              onClick={() => void loadExtensionStatus(true)}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#141826] hover:border-[#3B82F6]/50 px-3 py-1.5 text-[12px] font-medium text-[#9AA3B5] hover:text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${extStatus.loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Rebuild
            </button>
          </div>

          {extStatus.error && (
            <div className="rounded-[12px] border border-rose-500/40 bg-rose-500/10 p-3 text-[12px] text-rose-200">
              {extStatus.error}
            </div>
          )}

          {/* Bundle Validation Preflight Summary */}
          <div className="wp-elevated p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Puzzle className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
                <span className="text-[14px] font-semibold">
                  {extStatus.manifest?.name || 'Watch Together'}{' '}
                  <span className="font-mono text-[12px] text-[#9AA3B5]">
                    v{extStatus.manifest?.version || '1.0.0'}
                  </span>
                </span>
              </div>

              {extStatus.validation ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                    extStatus.validation.valid
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  {extStatus.validation.valid ? 'MV3 Validated' : 'Validation Issues'}
                </span>
              ) : (
                <span className="text-[11px] text-[#9AA3B5]">
                  {extStatus.loading ? 'Inspecting bundle...' : 'Ready'}
                </span>
              )}
            </div>

            {extStatus.validation && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                <div className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-[#9AA3B5]">Manifest</div>
                  <div className="font-mono font-semibold text-white">MV3 · Chrome {extStatus.manifest?.minimum_chrome_version || '116'}+</div>
                </div>
                <div className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-[#9AA3B5]">Bundle Size</div>
                  <div className="font-mono font-semibold text-white">
                    {(extStatus.validation.totalBytes / 1024).toFixed(1)} KB
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-[#9AA3B5]">Files</div>
                  <div className="font-mono font-semibold text-white">
                    {extStatus.validation.fileCount} assets
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-[#9AA3B5]">Permissions</div>
                  <div className="font-mono font-semibold text-white">
                    {extStatus.manifest?.permissions.length ?? 5} scoped
                  </div>
                </div>
              </div>
            )}

            {extStatus.validation && extStatus.validation.errors.length > 0 && (
              <ul className="space-y-1 text-[12px] text-rose-300 list-disc pl-4">
                {extStatus.validation.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            )}
          </div>

          {extModeTab === 'package' ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Baked-in Default Sync WebSocket Endpoint (<span className="font-mono">config.json</span>)
                </label>
                <input
                  type="url"
                  value={extWsOverride}
                  onChange={(e) => setExtWsOverride(e.target.value)}
                  placeholder="wss://your-domain.com/ws"
                  className="w-full min-h-[40px] font-mono rounded-[12px] border px-3 text-[13px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Automatically configures newly installed extensions to sync with this server by default.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#3B82F6]/35 bg-[#3B82F6]/10 p-3.5">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[13px] font-semibold text-white">
                    Download Publish-Ready Extension (.zip)
                  </div>
                  <div className="text-[12px] text-[#9AA3B5]">
                    Includes Side Panel, Offscreen WebSocket engine, YouTube bridge, icons, and <span className="font-mono">config.json</span>.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={extDownloading || extStatus.loading}
                  onClick={async () => {
                    setExtDownloading(true);
                    try {
                      const targetWs = extWsOverride.trim();
                      const useOverride =
                        Boolean(targetWs) && targetWs !== extStatus.defaultWsUrl;
                      const url = `/api/extension/package.zip${
                        useOverride ? `?ws=${encodeURIComponent(targetWs)}` : ''
                      }`;
                      const res = await fetch(url);
                      if (!res.ok) throw new Error(`Download failed (${res.status})`);
                      const blob = await res.blob();
                      const objUrl = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = objUrl;
                      a.download = `watch-together-extension-v${extStatus.manifest?.version || '1.0.0'}.zip`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(objUrl);
                      onToast('Downloaded Chrome extension .zip bundle');
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'Unable to download extension .zip');
                    } finally {
                      setExtDownloading(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  {extDownloading ? 'Packaging…' : 'Download .zip'}
                </button>
              </div>

              <div className="wp-elevated p-3.5 space-y-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                <div className="font-semibold text-white">Load Unpacked in Chrome (Test Before Store Upload)</div>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>Extract the downloaded <span className="font-mono text-white">.zip</span> file into a folder.</li>
                  <li>Open <span className="font-mono text-white">chrome://extensions</span> and toggle <strong>Developer mode</strong> on.</li>
                  <li>Click <strong>Load unpacked</strong> and select the extracted folder.</li>
                </ol>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="wp-elevated p-3.5 space-y-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Chrome Web Store Publishing Pipeline</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold border ${
                      extStatus.cwsConfigured
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {extStatus.cwsConfigured ? 'CWS API Credentials Set' : 'Manual Dashboard or CLI Setup'}
                  </span>
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  Run the automated Chrome Web Store uploader from your repo root once{' '}
                  <span className="font-mono text-white">CWS_EXTENSION_ID</span>,{' '}
                  <span className="font-mono text-white">CWS_CLIENT_ID</span>,{' '}
                  <span className="font-mono text-white">CWS_CLIENT_SECRET</span>, and{' '}
                  <span className="font-mono text-white">CWS_REFRESH_TOKEN</span> are configured, or upload the downloaded <span className="font-mono text-white">.zip</span> in the Developer Console.
                </p>
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 font-mono text-[12px] text-[#60A5FA]">
                  <span className="inline-flex items-center gap-2 truncate">
                    <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    npm run extension:publish
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText('npm run extension:publish').catch(() => {});
                      onToast('Copied publish command');
                    }}
                    className="text-[#9AA3B5] hover:text-white cursor-pointer shrink-0"
                    aria-label="Copy publish command"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="wp-elevated p-3.5 space-y-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Hosted Privacy Policy URL</span>
                  <button
                    type="button"
                    onClick={() => {
                      const privacyFull =
                        typeof window !== 'undefined'
                          ? `${window.location.origin}${extStatus.privacyPolicyUrl}`
                          : extStatus.privacyPolicyUrl;
                      navigator.clipboard?.writeText(privacyFull).catch(() => {});
                      onToast('Copied privacy policy URL');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Copy URL
                  </button>
                </div>
                <div className="font-mono text-[11px] text-white truncate">
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}${extStatus.privacyPolicyUrl}`
                    : extStatus.privacyPolicyUrl}
                </div>
                <div className="text-[11px]">
                  Permissions declared: <span className="font-mono text-white">{(extStatus.manifest?.permissions ?? ['activeTab', 'storage', 'sidePanel', 'offscreen', 'scripting']).join(', ')}</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[12px] px-4 min-h-[40px] text-[13px] font-semibold text-white bg-[#1B2133] hover:bg-[#232A3D] border border-[#232A3D] cursor-pointer"
            >
              Close
            </button>
          </div>
        </ModalFrame>
      )}

      {/* Room Management Modal (Host) */}
      {activeModal === 'manage' && (
        <ModalFrame
          title="Room Management"
          subtitle="Manage access lock, host permissions, or end the active watch party."
          onClose={onClose}
        >
          <div className="space-y-3">
            <button
              type="button"
              disabled={!isHost}
              onClick={() => onUpdateRoomSettings({ locked: !roomSettings?.locked })}
              className="w-full wp-elevated p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-45"
            >
              <div className="flex items-center gap-3">
                {roomSettings?.locked ? (
                  <Lock className="w-4 h-4 text-amber-400" aria-hidden="true" />
                ) : (
                  <Unlock className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                )}
                <div>
                  <div className="text-[13px] font-semibold">
                    {roomSettings?.locked ? 'Room Locked' : 'Room Unlocked'}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    {roomSettings?.locked
                      ? 'New guests are blocked from joining with the code.'
                      : 'Friends with the invite link can join freely.'}
                  </div>
                </div>
              </div>
              <span
                className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
                  roomSettings?.locked ? 'bg-amber-500' : 'bg-[#313B54]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    roomSettings?.locked ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              disabled={!isHost}
              onClick={() =>
                onUpdateRoomSettings({
                  waitingRoomEnabled: !roomSettings?.waitingRoomEnabled,
                })
              }
              className="w-full wp-elevated p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-45"
            >
              <div className="flex items-center gap-3">
                <Shield className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                <div>
                  <div className="text-[13px] font-semibold">
                    Waiting Room {roomSettings?.waitingRoomEnabled ? 'Enabled' : 'Disabled'}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Require host or moderator approval before new guests enter.
                  </div>
                </div>
              </div>
              <span
                className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
                  roomSettings?.waitingRoomEnabled ? 'bg-[#10B981]' : 'bg-[#313B54]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    roomSettings?.waitingRoomEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <div className="wp-elevated p-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold">Room Capacity Limit</div>
                <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Currently {members.length} of {roomSettings?.maxCapacity ?? 100} participants
                </div>
              </div>
              <select
                disabled={!isHost}
                value={roomSettings?.maxCapacity ?? 100}
                onChange={(e) =>
                  onUpdateRoomSettings({ maxCapacity: Number(e.target.value) })
                }
                aria-label="Room capacity limit"
                className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-2.5 py-1.5 text-[12px] text-white"
              >
                {[20, 50, 100, 250, 500, 1000].map((cap) => (
                  <option key={cap} value={cap} disabled={cap < members.length}>
                    {cap} max
                  </option>
                ))}
              </select>
            </div>

            <div className="wp-elevated p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <Users className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
                <span>Transfer Host Privileges</span>
              </div>
              {members.filter((m) => m.id !== selfId).length === 0 ? (
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  Invite at least one friend to transfer host role.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto wp-scrollbar">
                  {members
                    .filter((m) => m.id !== selfId)
                    .map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 bg-[#0B0E17] border border-[#232A3D]"
                      >
                        <span className="text-[13px] font-medium truncate">{m.name}</span>
                        <button
                          type="button"
                          disabled={!isHost}
                          onClick={() => {
                            onTransferHost(m.id);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-[12px] font-semibold bg-[#1B2133] hover:bg-[#3B82F6] text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Crown className="w-3 h-3 text-amber-400" aria-hidden="true" />
                          Make Host
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="rounded-[12px] border border-rose-500/35 bg-rose-500/10 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Shield className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-[13px] font-semibold text-rose-200">End Watch Party</div>
                  <div className="text-[12px] text-rose-300/80">
                    Closes the room and disconnects all participants.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={!isHost}
                onClick={onRequestEndRoom}
                className="inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-semibold bg-[#EF4444] hover:bg-rose-600 text-white cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                End Room
              </button>
            </div>
          </div>
        </ModalFrame>
      )}

      {/* Destructive Action Confirmation Dialog */}
      {destructiveConfirm && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label={destructiveConfirm.title}
          onClick={onCloseDestructive}
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm wp-surface p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-[#EF4444] shrink-0">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[16px] font-semibold">{destructiveConfirm.title}</h3>
                <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                  {destructiveConfirm.description}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCloseDestructive}
                className="rounded-[10px] border border-[#232A3D] bg-[#1B2133] px-3.5 min-h-[38px] text-[13px] font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  destructiveConfirm.onConfirm();
                  onCloseDestructive();
                }}
                className="rounded-[10px] px-3.5 min-h-[38px] text-[13px] font-semibold bg-[#EF4444] hover:bg-rose-600 text-white cursor-pointer"
              >
                {destructiveConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
