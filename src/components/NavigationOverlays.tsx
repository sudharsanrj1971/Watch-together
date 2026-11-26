import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Compass,
  Copy,
  DoorOpen,
  Film,
  Gamepad2,
  Globe,
  Lock,
  Music,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  Tv,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { PartyCategory, PublicRoomListing } from '../../extension/src/shared/types.ts';
import {
  CATEGORY_META,
  CURATED_STREAMS,
  type CuratedStreamItem,
  type RecentRoomEntry,
  type SavedFriend,
} from '../utils/entertainmentCatalog.ts';

export type NavSection = 'home' | 'explore' | 'rooms' | 'friends' | 'profile';

interface NavigationOverlaysProps {
  activeSection: NavSection;
  onClose: () => void;
  currentRoomCode: string | null;
  recentRooms: RecentRoomEntry[];
  friends: SavedFriend[];
  myFriendCode: string;
  userName: string;
  avatarAccent: string;
  statusText: string;
  hideActivityStatus: boolean;
  fetchPublicRooms: () => Promise<PublicRoomListing[]>;
  onJoinRoom: (roomCode: string) => void;
  onCreatePartyWithStream: (item: CuratedStreamItem) => void;
  onPlayStreamInCurrentRoom: (item: CuratedStreamItem) => void;
  onAddFriend: (friend: { name: string; code: string }) => void;
  onRemoveFriend: (id: string) => void;
  onInviteFriend: (friend: SavedFriend) => void;
  onSaveProfile: (opts: {
    name: string;
    avatarAccent: string;
    statusText: string;
    hideActivityStatus: boolean;
  }) => void;
}

const ACCENT_SWATCHES = ['#3B82F6', '#8B5CF6', '#10B981', '#EC4899', '#F59E0B', '#06B6D4'];

function CategoryIcon({ category }: { category: PartyCategory }) {
  if (category === 'sports') return <Trophy className="w-3.5 h-3.5 text-[#10B981]" />;
  if (category === 'music') return <Music className="w-3.5 h-3.5 text-[#3B82F6]" />;
  if (category === 'youtube') return <Tv className="w-3.5 h-3.5 text-[#EF4444]" />;
  if (category === 'gaming') return <Gamepad2 className="w-3.5 h-3.5 text-[#F59E0B]" />;
  return <Film className="w-3.5 h-3.5 text-[#8B5CF6]" />;
}

export function NavigationOverlays({
  activeSection,
  onClose,
  currentRoomCode,
  recentRooms,
  friends,
  myFriendCode,
  userName,
  avatarAccent,
  statusText,
  hideActivityStatus,
  fetchPublicRooms,
  onJoinRoom,
  onCreatePartyWithStream,
  onPlayStreamInCurrentRoom,
  onAddFriend,
  onRemoveFriend,
  onInviteFriend,
  onSaveProfile,
}: NavigationOverlaysProps) {
  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [exploreFilter, setExploreFilter] = useState<'all' | PartyCategory>('all');

  const [friendName, setFriendName] = useState('');
  const [friendCode, setFriendCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const [profileName, setProfileName] = useState(userName);
  const [profileAccent, setProfileAccent] = useState(avatarAccent);
  const [profileStatus, setProfileStatus] = useState(statusText);
  const [profileHideTyping, setProfileHideTyping] = useState(hideActivityStatus);

  useEffect(() => {
    setProfileName(userName);
    setProfileAccent(avatarAccent);
    setProfileStatus(statusText);
    setProfileHideTyping(hideActivityStatus);
  }, [avatarAccent, hideActivityStatus, statusText, userName]);

  useEffect(() => {
    if (activeSection !== 'explore') return;
    setLoadingRooms(true);
    fetchPublicRooms()
      .then((rooms) => setPublicRooms(rooms))
      .finally(() => setLoadingRooms(false));
  }, [activeSection, fetchPublicRooms]);

  useEffect(() => {
    if (activeSection === 'home') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSection, onClose]);

  if (activeSection === 'home') return null;

  function handleAddFriendSubmit(e: FormEvent) {
    e.preventDefault();
    if (!friendName.trim()) return;
    onAddFriend({
      name: friendName.trim(),
      code: friendCode.trim().toUpperCase() || `WT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    });
    setFriendName('');
    setFriendCode('');
  }

  function handleProfileSubmit(e: FormEvent) {
    e.preventDefault();
    onSaveProfile({
      name: profileName.trim() || userName,
      avatarAccent: profileAccent,
      statusText: profileStatus.trim(),
      hideActivityStatus: profileHideTyping,
    });
    onClose();
  }

  const filteredPublicRooms =
    exploreFilter === 'all'
      ? publicRooms
      : publicRooms.filter((r) => r.category === exploreFilter);

  const filteredCurated =
    exploreFilter === 'all'
      ? CURATED_STREAMS
      : CURATED_STREAMS.filter((s) => s.category === exploreFilter);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeSection}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl wp-surface p-5 sm:p-6 space-y-5 my-auto max-h-[88vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-[10px] bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center text-[#60A5FA]">
              {activeSection === 'explore' && <Compass className="w-4 h-4" />}
              {activeSection === 'rooms' && <DoorOpen className="w-4 h-4" />}
              {activeSection === 'friends' && <Users className="w-4 h-4" />}
              {activeSection === 'profile' && <UserCheck className="w-4 h-4" />}
            </span>
            <div>
              <h2 className="text-[20px] font-semibold leading-tight capitalize">
                {activeSection === 'rooms'
                  ? 'My Rooms & History'
                  : activeSection === 'explore'
                    ? 'Explore Live Parties & Streams'
                    : activeSection === 'friends'
                      ? 'Friends & Party Invites'
                      : 'Your Watch Together Profile'}
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                {activeSection === 'explore' &&
                  'Join active public watch parties or launch a curated movie, sports, or music stream.'}
                {activeSection === 'rooms' &&
                  'Jump right back into rooms you hosted or visited recently.'}
                {activeSection === 'friends' &&
                  'Share your friend code and send instant watch-party invites.'}
                {activeSection === 'profile' &&
                  'Personalize your badge, avatar accent, and live party status.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="w-9 h-9 rounded-[10px] border border-[#232A3D] bg-[#1B2133] hover:border-[#313B54] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto wp-scrollbar pr-1 space-y-5">
          {activeSection === 'explore' && (
            <>
              {/* Category Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'movie', 'sports', 'youtube', 'music', 'gaming'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setExploreFilter(cat)}
                      className={`rounded-[10px] border px-3 py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                        exploreFilter === cat
                          ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-white'
                          : 'border-[#232A3D] bg-[#1B2133] text-[#9AA3B5] hover:text-white'
                      }`}
                    >
                      {cat === 'all' ? 'All Categories' : CATEGORY_META[cat].label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLoadingRooms(true);
                    fetchPublicRooms()
                      .then(setPublicRooms)
                      .finally(() => setLoadingRooms(false));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#1B2133] px-2.5 py-1.5 text-[12px] text-[#9AA3B5] hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {/* Active Public Rooms */}
              <div className="space-y-2">
                <div className="text-[13px] font-semibold flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                  Live Public Watch Parties
                </div>
                {filteredPublicRooms.length === 0 ? (
                  <div className="wp-elevated p-4 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    No public rooms match this filter right now. Create one as Public or start any featured stream below.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {filteredPublicRooms.map((r) => (
                      <div key={r.roomCode} className="wp-elevated p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <CategoryIcon category={r.category} />
                            <span className="text-[13px] font-semibold truncate">{r.roomName}</span>
                            {r.locked && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                          </div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {r.videoTitle} · {r.memberCount} watching · #{r.roomCode}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={r.locked || r.roomCode === currentRoomCode}
                          onClick={() => {
                            onJoinRoom(r.roomCode);
                            onClose();
                          }}
                          className="rounded-[10px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer shrink-0"
                        >
                          {r.roomCode === currentRoomCode ? 'Joined' : 'Join'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Curated Entertainment Streams */}
              <div className="space-y-2">
                <div className="text-[13px] font-semibold">Featured Free Entertainment Picks</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filteredCurated.map((item) => (
                    <div key={item.id} className="wp-elevated p-3 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <CategoryIcon category={item.category} />
                            <span className="text-[13px] font-semibold truncate">{item.title}</span>
                          </div>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {item.subtitle}
                          </p>
                        </div>
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[#141826] border border-[#232A3D] text-[#9AA3B5] shrink-0">
                          {item.sourceKind}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {currentRoomCode && (
                          <button
                            type="button"
                            onClick={() => {
                              onPlayStreamInCurrentRoom(item);
                              onClose();
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-[8px] bg-[#3B82F6] hover:bg-[#2563EB] py-1.5 text-[12px] font-semibold text-white cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Watch Here
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onCreatePartyWithStream(item);
                            onClose();
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-[8px] border border-[#232A3D] bg-[#141826] hover:border-[#8B5CF6] py-1.5 text-[12px] font-medium text-white cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#8B5CF6]" />
                          New Party
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeSection === 'rooms' && (
            <div className="space-y-3">
              {recentRooms.length === 0 ? (
                <div className="wp-elevated p-6 text-center text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                  Your recently visited watch-party rooms will appear here for 1-click rejoin.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {recentRooms.map((room) => {
                    const isCurrent = room.roomCode === currentRoomCode;
                    return (
                      <div
                        key={room.roomCode}
                        className={`wp-elevated p-3 flex items-center justify-between gap-3 ${
                          isCurrent ? 'border-[#3B82F6]' : ''
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <CategoryIcon category={room.category} />
                            <span className="text-[13px] font-semibold truncate">{room.roomName}</span>
                          </div>
                          <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                            #{room.roomCode} · {new Date(room.lastVisitedAt).toLocaleDateString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isCurrent}
                          onClick={() => {
                            onJoinRoom(room.roomCode);
                            onClose();
                          }}
                          className="rounded-[10px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer shrink-0"
                        >
                          {isCurrent ? 'Active' : 'Rejoin'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeSection === 'friends' && (
            <div className="space-y-4">
              <div className="wp-elevated p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Your Watch Together Friend Code
                  </div>
                  <div className="text-[16px] font-mono font-semibold text-[#60A5FA]">
                    {myFriendCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(myFriendCode).catch(() => {});
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#232A3D] bg-[#141826] px-3 py-2 text-[12px] font-medium cursor-pointer"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5 text-[#3B82F6]" />}
                  {copiedCode ? 'Copied' : 'Copy Code'}
                </button>
              </div>

              <form onSubmit={handleAddFriendSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  placeholder="Friend name (e.g. Priya)"
                  className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] text-white"
                />
                <input
                  type="text"
                  value={friendCode}
                  onChange={(e) => setFriendCode(e.target.value)}
                  placeholder="Friend code (optional)"
                  className="rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] font-mono text-white"
                />
                <button
                  type="submit"
                  disabled={!friendName.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[#3B82F6] hover:bg-[#2563EB] px-3 py-2 text-[13px] font-semibold text-white cursor-pointer disabled:opacity-45"
                >
                  <UserPlus className="w-4 h-4" />
                  Add Friend
                </button>
              </form>

              <div className="space-y-2">
                {friends.map((friend) => (
                  <div
                    key={friend.id}
                    className="wp-elevated px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-9 h-9 rounded-full text-white text-[13px] font-semibold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: friend.accent }}
                      >
                        {friend.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold truncate">{friend.name}</div>
                        <div className="text-[11px] font-mono truncate" style={{ color: 'var(--text-secondary)' }}>
                          {friend.code} · {friend.status}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onInviteFriend(friend)}
                        className="rounded-[8px] bg-[#3B82F6]/15 border border-[#3B82F6]/35 hover:bg-[#3B82F6]/25 px-2.5 py-1.5 text-[12px] font-semibold text-[#60A5FA] cursor-pointer"
                      >
                        Invite to Room
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFriend(friend.id)}
                        aria-label={`Remove ${friend.name}`}
                        className="p-1.5 rounded-[8px] text-[#9AA3B5] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeSection === 'profile' && (
            <form onSubmit={handleProfileSubmit} className="space-y-4">
              <div className="wp-elevated p-4 flex items-center gap-4">
                <span
                  className="w-14 h-14 rounded-full text-white text-[20px] font-semibold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: profileAccent }}
                >
                  {(profileName || 'G').slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="text-[16px] font-semibold truncate">{profileName || 'Guest'}</div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    {profileStatus || 'Ready for Watch Together'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Display Name
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Custom Status
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={profileStatus}
                    onChange={(e) => setProfileStatus(e.target.value)}
                    placeholder="e.g. Grabbing popcorn 🍿"
                    className="w-full rounded-[10px] border border-[#232A3D] bg-[#0B0E17] px-3 py-2 text-[13px] text-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Avatar Badge Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {ACCENT_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setProfileAccent(swatch)}
                      aria-label={`Select accent ${swatch}`}
                      className={`w-9 h-9 rounded-full cursor-pointer border-2 transition-transform ${
                        profileAccent === swatch ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setProfileHideTyping((v) => !v)}
                className="w-full wp-elevated p-3 flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div>
                  <div className="text-[13px] font-semibold">Hide typing indicator</div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Keep your typing status private across watch parties.
                  </div>
                </div>
                <span
                  className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
                    profileHideTyping ? 'bg-[#8B5CF6]' : 'bg-[#313B54]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      profileHideTyping ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-[10px] border border-[#232A3D] bg-[#1B2133] px-4 py-2 text-[13px] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-[10px] bg-[#3B82F6] hover:bg-[#2563EB] px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
                >
                  Save Profile
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
