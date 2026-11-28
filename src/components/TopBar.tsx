import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  Compass,
  Crown,
  DoorOpen,
  Home,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Puzzle,
  Settings,
  Shield,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ConnectionPhase, PartyCategory } from '../../extension/src/shared/types.ts';
import type { RoomNotification } from '../hooks/useStudySyncClient.ts';
import { CATEGORY_META } from '../utils/entertainmentCatalog.ts';
import { BrandLogo } from './BrandLogo.tsx';
import type { NavSection } from './NavigationOverlays.tsx';

interface TopBarProps {
  roomName: string;
  roomCode: string | null;
  category: PartyCategory;
  locked: boolean;
  phase: ConnectionPhase;
  rttMs: number | null;
  memberCount: number;
  maxCapacity: number;
  waitingCount: number;
  userName: string;
  avatarAccent: string;
  isHost: boolean;
  notifications: RoomNotification[];
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  onMarkAllRead: () => void;
  onOpenInvite: () => void;
  onOpenCreateRoom: () => void;
  onOpenJoinRoom: () => void;
  onOpenSettings: () => void;
  onOpenExtension: () => void;
  onOpenRoomManagement: () => void;
  onLeaveRoom: () => void;
}

export function TopBar({
  roomName,
  roomCode,
  category,
  locked,
  phase,
  rttMs,
  memberCount,
  maxCapacity,
  waitingCount,
  userName,
  avatarAccent,
  isHost,
  notifications,
  activeNav,
  onSelectNav,
  onMarkAllRead,
  onOpenInvite,
  onOpenCreateRoom,
  onOpenJoinRoom,
  onOpenSettings,
  onOpenExtension,
  onOpenRoomManagement,
  onLeaveRoom,
}: TopBarProps) {
  const [showNotifs, setShowNotifs] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const catMeta = CATEGORY_META[category];

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifs(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const statusMeta = (() => {
    if (phase === 'connected') {
      return {
        label: 'Connected',
        dotColor: 'var(--status-success)',
        textColor: '#10B981',
        bg: 'rgba(16, 185, 129, 0.12)',
        border: 'rgba(16, 185, 129, 0.28)',
      };
    }
    if (phase === 'calibrating' || phase === 'connecting') {
      return {
        label: 'Synchronizing',
        dotColor: 'var(--accent-primary)',
        textColor: '#60A5FA',
        bg: 'rgba(59, 130, 246, 0.14)',
        border: 'rgba(59, 130, 246, 0.32)',
      };
    }
    if (phase === 'waiting') {
      return {
        label: 'Waiting Room',
        dotColor: 'var(--status-warning)',
        textColor: '#FBBF24',
        bg: 'rgba(245, 158, 11, 0.14)',
        border: 'rgba(245, 158, 11, 0.32)',
      };
    }
    if (phase === 'reconnecting') {
      return {
        label: 'Reconnecting',
        dotColor: 'var(--status-warning)',
        textColor: '#FBBF24',
        bg: 'rgba(245, 158, 11, 0.14)',
        border: 'rgba(245, 158, 11, 0.32)',
      };
    }
    return {
      label: 'Disconnected',
      dotColor: 'var(--status-error)',
      textColor: '#F87171',
      bg: 'rgba(239, 68, 68, 0.14)',
      border: 'rgba(239, 68, 68, 0.32)',
    };
  })();

  const navItems: Array<{ id: NavSection; label: string; Icon: typeof Home }> = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'explore', label: 'Explore', Icon: Compass },
    { id: 'rooms', label: 'My Rooms', Icon: DoorOpen },
    { id: 'friends', label: 'Friends', Icon: Users },
    { id: 'profile', label: 'Profile', Icon: User },
  ];

  return (
    <header
      className="border-b shrink-0 relative z-30"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="h-14 px-3 sm:px-5 flex items-center justify-between gap-2.5">
        {/* Left Zone: Brand + Single-Page Nav + Active Room */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="xl:hidden w-9 h-9 rounded-[10px] border border-[#232A3D] bg-[#1B2133] flex items-center justify-center text-[#9AA3B5] hover:text-white cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => onSelectNav('home')}
            className="flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <BrandLogo size="sm" />
            <span className="font-semibold text-[15px] tracking-tight whitespace-nowrap hidden sm:inline">
              Watch Together
            </span>
          </button>

          {/* Desktop Single-Page Navigation */}
          <nav aria-label="Primary navigation" className="hidden xl:flex items-center gap-0.5 ml-1">
            {navItems.map(({ id, label, Icon }) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectNav(id)}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#1B2133] text-white border border-[#232A3D]'
                      : 'text-[#9AA3B5] hover:text-white hover:bg-[#1B2133]/50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </nav>

          <span
            className="h-4 w-px hidden md:inline-block shrink-0"
            style={{ backgroundColor: 'var(--border-subtle)' }}
            aria-hidden="true"
          />

          <div className="flex items-center gap-2 min-w-0">
            <h1
              className="text-[13px] sm:text-[14px] font-semibold truncate max-w-[120px] sm:max-w-[180px]"
              title={roomName}
            >
              {roomName}
            </h1>
            {locked && (
              <span title="Room locked" className="text-amber-400 shrink-0">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            )}
            <span
              className="hidden lg:inline-flex items-center rounded-[8px] px-2 py-0.5 text-[11px] font-semibold shrink-0 border"
              style={{
                color: catMeta.accent,
                borderColor: `${catMeta.accent}45`,
                backgroundColor: `${catMeta.accent}18`,
              }}
            >
              {catMeta.label}
            </span>
            {roomCode && (
              <span
                className="hidden 2xl:inline-flex items-center font-mono text-[11px] px-2 py-0.5 rounded-[8px] border shrink-0"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                #{roomCode}
              </span>
            )}
          </div>
        </div>

        {/* Right Zone: Status + Create Party + Invite + Bell + Settings + Profile */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Connection status pill */}
          <div
            role="status"
            aria-live="polite"
            title={rttMs !== null ? `Ping ${Math.round(rttMs)} ms` : statusMeta.label}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap shrink-0 border"
            style={{
              backgroundColor: statusMeta.bg,
              borderColor: statusMeta.border,
              color: statusMeta.textColor,
            }}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                phase === 'calibrating' || phase === 'reconnecting' ? 'animate-pulse' : ''
              }`}
              style={{ backgroundColor: statusMeta.dotColor }}
              aria-hidden="true"
            />
            <span>{statusMeta.label}</span>
            {phase === 'connected' && rttMs !== null && (
              <span className="hidden lg:inline tabular-nums opacity-80">· {Math.round(rttMs)}ms</span>
            )}
          </div>

          {roomCode && (
            <div
              title={`Room capacity: ${memberCount} of ${maxCapacity} participants`}
              className={`hidden md:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold tabular-nums border shrink-0 ${
                memberCount >= maxCapacity
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : memberCount >= maxCapacity * 0.85
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-[#232A3D] bg-[#1B2133] text-[#E2E8F0]'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
              <span>
                {memberCount}/{maxCapacity}
              </span>
              {waitingCount > 0 && (
                <span className="ml-0.5 rounded-full bg-amber-500/25 px-1.5 py-0.2 text-[10px] text-amber-200">
                  +{waitingCount}
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCreateRoom}
            className="hidden md:inline-flex items-center gap-1.5 rounded-[12px] border border-[#8B5CF6]/45 bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 px-3 min-h-[36px] text-[12px] font-semibold text-[#C4B5FD] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Create Party</span>
          </button>

          <button
            type="button"
            onClick={onOpenInvite}
            className="inline-flex items-center gap-1.5 rounded-[12px] px-3 min-h-[40px] sm:min-h-[36px] text-[13px] font-semibold text-white bg-[#3B82F6] hover:bg-[#2563EB] transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
          >
            <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Invite</span>
          </button>

          {/* Notifications Bell */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
              title="Notifications"
              className="relative w-10 h-10 sm:w-9 sm:h-9 rounded-[12px] border flex items-center justify-center transition-colors cursor-pointer hover:border-[#313B54]"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#3B82F6] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {showNotifs && (
              <div
                role="dialog"
                aria-label="Room notifications"
                className="absolute right-0 mt-2 w-80 wp-surface p-3 z-50"
              >
                <div className="flex items-center justify-between pb-2 border-b border-[#232A3D]">
                  <span className="text-[13px] font-semibold">Activity</span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="inline-flex items-center gap-1 text-[12px] text-[#3B82F6] hover:underline cursor-pointer"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      Mark read
                    </button>
                  )}
                </div>
                <div className="max-h-64 overflow-y-auto wp-scrollbar divide-y divide-[#232A3D]/60 mt-1">
                  {notifications.length === 0 ? (
                    <p className="py-6 text-center text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      No recent activity yet.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className="py-2 flex items-start justify-between gap-2 text-[12px]">
                        <span className={n.read ? 'text-[#9AA3B5]' : 'text-[var(--text-primary)] font-medium'}>
                          {n.text}
                        </span>
                        <span className="tabular-nums shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {new Date(n.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings"
            className="w-10 h-10 sm:w-9 sm:h-9 rounded-[12px] border flex items-center justify-center transition-colors cursor-pointer hover:border-[#313B54]"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
          </button>

          {/* User Avatar + Room Actions Dropdown */}
          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setShowUserMenu((v) => !v)}
              aria-label="Account and room actions"
              title={`${userName} · Party options`}
              className="h-10 sm:h-9 pl-1.5 pr-2.5 rounded-[12px] border flex items-center gap-2 transition-colors cursor-pointer hover:border-[#313B54]"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                className="relative w-6 h-6 rounded-full text-white text-[12px] font-semibold flex items-center justify-center shrink-0"
                style={{ backgroundColor: avatarAccent || '#3B82F6' }}
              >
                {userName.slice(0, 1).toUpperCase()}
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#1B2133]"
                  style={{
                    backgroundColor:
                      phase === 'connected' ? 'var(--status-success)' : 'var(--status-warning)',
                  }}
                />
              </span>
              <span className="hidden md:inline text-[13px] font-medium max-w-[84px] truncate">
                {userName}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#9AA3B5]" aria-hidden="true" />
            </button>

            {showUserMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-56 wp-surface p-1.5 z-50 space-y-0.5"
              >
                <div className="px-2.5 py-2 border-b border-[#232A3D] mb-1">
                  <div className="text-[13px] font-semibold flex items-center gap-1.5">
                    <span className="truncate">{userName}</span>
                    {isHost && <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    {roomCode ? `Room #${roomCode}` : 'Not in a room'}
                  </div>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowUserMenu(false);
                    onSelectNav('profile');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] hover:bg-[#1B2133] transition-colors cursor-pointer text-left"
                >
                  <User className="w-4 h-4 text-[#60A5FA]" aria-hidden="true" />
                  Edit Profile & Status
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowUserMenu(false);
                    onOpenCreateRoom();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] hover:bg-[#1B2133] transition-colors cursor-pointer text-left"
                >
                  <Plus className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
                  Create New Party
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowUserMenu(false);
                    onOpenJoinRoom();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] hover:bg-[#1B2133] transition-colors cursor-pointer text-left"
                >
                  <LogIn className="w-4 h-4 text-[#8B5CF6]" aria-hidden="true" />
                  Join by Code / Link
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowUserMenu(false);
                    onOpenExtension();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] hover:bg-[#1B2133] transition-colors cursor-pointer text-left"
                >
                  <Puzzle className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
                  Chrome Extension
                </button>

                {isHost && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowUserMenu(false);
                      onOpenRoomManagement();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] hover:bg-[#1B2133] transition-colors cursor-pointer text-left"
                  >
                    <Shield className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                    Room Management
                  </button>
                )}

                {roomCode && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowUserMenu(false);
                      onLeaveRoom();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-[13px] text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer text-left"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    Leave Room
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Mobile/Tablet Nav Strip */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="xl:hidden px-3 pb-3 pt-1 border-t border-[#232A3D] flex flex-wrap gap-1.5"
        >
          {navItems.map(({ id, label, Icon }) => {
            const active = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onSelectNav(id);
                  setMobileMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-medium cursor-pointer ${
                  active
                    ? 'bg-[#3B82F6] text-white'
                    : 'bg-[#1B2133] text-[#9AA3B5] hover:text-white border border-[#232A3D]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenCreateRoom();
            }}
            className="inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-semibold bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/40 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Party
          </button>
        </nav>
      )}
    </header>
  );
}
