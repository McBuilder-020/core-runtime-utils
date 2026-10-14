import { useState, useEffect, memo, startTransition, type CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { useLanguage } from '../hooks/useLanguage';
import { renderRichText } from '../utils/RichText';
import { renderSkinHead } from '../utils/skinHead';
import { useNotificationContext } from '../contexts/NotificationContext';
import {
  ShieldUser,
  UserStar,
  Shield,
  RefreshCw,
  AlertTriangle,
  Unlock,
  Lock,
  Search,
  Calendar,
  Activity,
  Copy,
  CheckCircle2,
  Check,
  Clock,
  X,
  ExternalLink,
  Globe,
  Ban,
  UserCog,
  User as UserIcon,
  Gavel,
  FlaskConical
} from 'lucide-react';
import { StaffIcon } from './RoleIcons';

interface User {
  gamertag: string;
  uuid: string;
  role: 'user' | 'staff' | 'admin' | 'betatester';
  isActive: boolean;
  createdAt: string;
  lastLogin?: string;
  isBanned: boolean;
  banReason?: string;
  bannedAt?: string;
  bannedBy?: string;
}

interface UserManagementProps {
  isOpen: boolean;
  server: string;
  staffHeaders: () => Record<string, string>;
  onClose: () => void;
  user?: { gamertag?: string; uuid?: string } | null;
  onSelfStatusChange?: (status: 'active' | 'deactivated' | 'banned', reason?: string) => void;
}

const roleLabels = {
  user: { label: 'User', icon: UserIcon, color: 'bg-blue-500/20 text-white' },
  staff: { label: 'Staff', icon: StaffIcon, color: 'bg-purple-500/20 text-white' },
  admin: { label: 'Admin', icon: UserStar, color: 'bg-red-500/20 text-white' },
  betatester: { label: 'Betatester', icon: FlaskConical, color: 'bg-emerald-500/20 text-white' }
};

const LEGACY_ACTOR_NAMES: Record<string, string> = {
  'anticheat-system': 'Bigotes Anticheat',
  'guardian': 'Bigotes Anticheat',
  'guardian-system': 'Bigotes Anticheat',
};

function prettyBannedBy(actor: string): string {
  return LEGACY_ACTOR_NAMES[actor.trim().toLowerCase()] ?? actor;
}

const avatarBlobCache = new Map<string, string>();
const avatarInFlight = new Map<string, Promise<string | null>>();

function avatarKey(uuid?: string, gamertag?: string): string {
  return (uuid || gamertag || '').toLowerCase();
}

async function fetchAvatarBlob(uuid: string | undefined, gamertag: string, size: number): Promise<string | null> {
  const key = avatarKey(uuid, gamertag);
  const existing = avatarBlobCache.get(key);
  if (existing) return existing;
  const inflight = avatarInFlight.get(key);
  if (inflight) return inflight;

  const p = (async () => {
    const headUrl = await renderSkinHead(uuid || '', gamertag, size);
    if (headUrl) { avatarBlobCache.set(key, headUrl); return headUrl; }
    return null;
  })();
  avatarInFlight.set(key, p);
  const result = await p;
  avatarInFlight.delete(key);
  return result;
}

const UserAvatar = memo(function UserAvatar({
  uuid, gamertag, size, className, style,
}: { uuid?: string; gamertag: string; size: number; className?: string; style?: CSSProperties }) {
  const key = avatarKey(uuid, gamertag);
  const [src, setSrc] = useState<string>(() => avatarBlobCache.get(key) || '');

  useEffect(() => {
    const cached = avatarBlobCache.get(key);
    if (cached) { setSrc(cached); return; }
    let cancelled = false;
    fetchAvatarBlob(uuid, gamertag, size).then(url => {
      if (!cancelled && url) setSrc(url);
    });
    return () => { cancelled = true; };
  }, [key, uuid, gamertag, size]);

  if (src) {
    return <img src={src} className={className} style={style} alt={gamertag} draggable={false} />;
  }
  return <div className={className} style={{ ...style, background: 'rgba(255,255,255,0.08)' }} aria-label={gamertag} />;
});

export default function UserManagement({ isOpen, server, staffHeaders, onClose: _onClose, user, onSelfStatusChange }: UserManagementProps) {
  const { t } = useLanguage();
  const [users, setUsers] = useState<User[]>(() => {
    try {
      const cached = localStorage.getItem('ethernal.userManagement.users');
      return cached ? JSON.parse(cached) : [];
    } catch { return []; }
  });
  const [loading, setLoading] = useState<boolean>(() => {
    try {
      return !localStorage.getItem('ethernal.userManagement.users');
    } catch { return true; }
  });
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'staff' | 'admin' | 'betatester' | 'banned'>('all');

  const [showRoleDropdown, setShowRoleDropdown] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [newRole, setNewRole] = useState<'user' | 'staff' | 'admin' | 'betatester'>('user');
  const [saving, setSaving] = useState(false);

  const [banningUser, setBanningUser] = useState<User | null>(null);
  const [banReason, setBanReason] = useState('');

  const [selectedUserDetail, setSelectedUserDetail] = useState<User | null>(null);
  const [userWhitelists, setUserWhitelists] = useState<any[]>([]);
  const [loadingInstances, setLoadingInstances] = useState(false);

  const [loginHistory, setLoginHistory] = useState<Array<{
    id: number;
    ip_address: string | null;
    country: string | null;
    region: string | null;
    city: string | null;
    user_agent: string | null;
    logged_in_at: string;
  }>>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [showDeactivateAllConfirm, setShowDeactivateAllConfirm] = useState(false);
  const [showActivateAllConfirm, setShowActivateAllConfirm] = useState(false);
  const { addNotification } = useNotificationContext();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (showRoleDropdown && !target.closest('.role-dropdown-container')) {
        setShowRoleDropdown(false);
      }
    };

    if (showRoleDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showRoleDropdown]);

  const loadUsers = async () => {
    try {
      if (users.length === 0) setLoading(true);
      setError(null);

      const headers = staffHeaders();
      const response = await fetch(`${server}/api/admin/users`, {
        headers: headers
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      const fresh = data.users || [];
      startTransition(() => setUsers(fresh));
      try { localStorage.setItem('ethernal.userManagement.users', JSON.stringify(fresh)); } catch { /* quota / disabled */ }
    } catch (err: any) {
      console.error('[UserManagement] Error loading users:', err);
      setError(err.message || t('userManagement.errorLoadingUsers'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedUserDetail) {
      loadUserWhitelists(selectedUserDetail.gamertag);
      loadLoginHistory(selectedUserDetail.gamertag);
    } else {
      setUserWhitelists([]);
      setLoginHistory([]);
    }
  }, [selectedUserDetail]);

  useEffect(() => {
    if (users.length === 0) return;
    const ric: (cb: () => void) => number =
      (window as any).requestIdleCallback || ((cb: () => void) => window.setTimeout(cb, 300));
    const cancel: (h: number) => void =
      (window as any).cancelIdleCallback || window.clearTimeout;
    const handle = ric(() => {
      users.forEach(u => { void fetchAvatarBlob(u.uuid, u.gamertag, 56); });
    });
    return () => cancel(handle);
  }, [users]);

  const loadUserWhitelists = async (gamertag: string) => {
    try {
      setLoadingInstances(true);
      setUserWhitelists([]);

      const data = await invoke('get_instances', { username: gamertag }) as any[];

      if (data && Array.isArray(data)) {
        const gt = gamertag.toLowerCase();
        const whitelistedOnly = data.filter(inst => {
          const list: string[] = inst.whitelist_usernames || inst.whitelistUsernames || [];
          return Array.isArray(list) && list.some(u => String(u).toLowerCase() === gt);
        });
        setUserWhitelists(whitelistedOnly);
      }
    } catch (err) {
      console.error('[UserManagement] Error loading user whitelists:', err);
    } finally {
      setLoadingInstances(false);
    }
  };

  const loadLoginHistory = async (gamertag: string) => {
    try {
      setLoadingHistory(true);
      setLoginHistory([]);

      let token: string | null = null;
      try {
        token = await invoke<string | null>('get_access_token');
      } catch { /* fallback */ }

      const headers: Record<string, string> = { ...staffHeaders() };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const r = await fetch(
        `${server}/api/admin/users/${encodeURIComponent(gamertag)}/login-history?limit=50`,
        { headers }
      );
      if (r.ok) {
        const data = await r.json();
        if (Array.isArray(data?.history)) {
          setLoginHistory(data.history);
        }
      }
    } catch (err) {
      console.error('[UserManagement] Error loading login history:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

  const getTimeAgo = (date: Date) => {
    const seconds = Math.floor((new Date().getTime() - date.getTime()) / 1000);
    let interval = seconds / 31536000;
    if (interval > 1) return t('userManagement.timeAgoYears').replace('{n}', Math.floor(interval).toString());
    interval = seconds / 2592000;
    if (interval > 1) return t('userManagement.timeAgoMonths').replace('{n}', Math.floor(interval).toString());
    interval = seconds / 86400;
    if (interval > 1) return t('userManagement.timeAgoDays').replace('{n}', Math.floor(interval).toString());
    interval = seconds / 3600;
    if (interval > 1) return t('userManagement.timeAgoHours').replace('{n}', Math.floor(interval).toString());
    interval = seconds / 60;
    if (interval > 1) return t('userManagement.timeAgoMinutes').replace('{n}', Math.floor(interval).toString());
    return t('userManagement.timeAgoSeconds');
  };

  useEffect(() => {
    if (isOpen && server && user?.gamertag) {
      const timer = setTimeout(() => {
        loadUsers();
      }, 100);
      return () => clearTimeout(timer);
    } else if (!isOpen) {
      setError(null);
      setUsers([]);
    }
  }, [isOpen, server, user?.gamertag]);

  const filteredUsers = users.filter(user => {
    const matchesSearch = user.gamertag.toLowerCase().includes(searchTerm.toLowerCase());
    let matchesRole = true;

    if (roleFilter === 'banned') {
      matchesRole = user.isBanned;
    } else {
      if (user.isBanned) return false;
      if (roleFilter !== 'all') {
        matchesRole = user.role === roleFilter;
      }
    }

    return matchesSearch && matchesRole;
  });

  // Sin troceado de render: las filas llevan `content-visibility: auto` +
  // `contain-intrinsic-size` (ver el <div> de cada fila más abajo), así que el
  // navegador ya se salta layout y paint de las que no están en pantalla. La
  // escalera por requestAnimationFrame que había aquí era redundante y además
  // se quedaba colgada: su único motor era "cambiaron las deps -> programa UN
  // frame", sin reprogramarse a sí misma, así que en cuanto un commit traía
  // `filteredUsers` corto (p.ej. el que React commitea con `loading` ya fresco
  // pero `users` todavía viejo, porque setUsers va en startTransition y
  // setLoading no) la guarda hacía early-return y nadie volvía a armarla:
  // la lista se quedaba clavada en 60 hasta que tecleabas en el buscador.

  const updateUserRole = async (gamertag: string, newRole: 'user' | 'staff' | 'admin' | 'betatester') => {
    try {
      setSaving(true);
      const response = await fetch(`${server}/api/admin/users/${encodeURIComponent(gamertag)}/role`, {
        method: 'PUT',
        headers: {
          ...staffHeaders(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ role: newRole })
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      setUsers(prev => prev.map(user =>
        user.gamertag === gamertag ? { ...user, role: newRole } : user
      ));

      setEditingUser(null);
    } catch (err: any) {
      console.error('[UserManagement] Error updating role:', err);
      setError(err.message || t('userManagement.errorUpdatingRole'));
    } finally {
      setSaving(false);
    }
  };

  const toggleUserStatus = async (gamertag: string, isActive: boolean) => {
    try {
      setSaving(true);
      const endpoint = isActive ? 'deactivate' : 'activate';
      const url = `${server}/api/admin/users/${encodeURIComponent(gamertag)}/${endpoint}`;

      const response = await fetch(url, {
        method: 'PUT',
        headers: staffHeaders()
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      setUsers(prev => prev.map(user =>
        user.gamertag === gamertag ? { ...user, isActive: !isActive } : user
      ));

      setSelectedUserDetail(prev =>
        prev && prev.gamertag === gamertag ? { ...prev, isActive: !isActive } : prev
      );

      await loadUsers();

      addNotification({
        title: t('userManagement.statusUpdatedTitle'),
        text: t('userManagement.userStatusSuccess')
          .replace('{gamertag}', gamertag)
          .replace('{status}', isActive ? t('userManagement.suspend').toLowerCase() : t('userManagement.reactivate').toLowerCase()),
        type: 'success'
      });

      if (user?.gamertag && gamertag.toLowerCase() === user.gamertag.toLowerCase()) {
        onSelfStatusChange?.(isActive ? 'deactivated' : 'active');
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      }
    } catch (err: any) {
      console.error('[UserManagement] Error changing user status:', err);
      setError(err.message || t('userManagement.errorChangingStatus'));
      addNotification({
        title: t('userManagement.errorTitle'),
        text: err.message || t('userManagement.errorActionFailed').replace('{action}', t('userManagement.status').toLowerCase()),
        type: 'error'
      });
    } finally {
      setSaving(false);
    }
  };

  const banUser = async (gamertag: string, reason: string) => {
    try {
      setSaving(true);
      const response = await fetch(`${server}/api/admin/users/${encodeURIComponent(gamertag)}/ban`, {
        method: 'POST',
        headers: {
          ...staffHeaders(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason })
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      setUsers(prev => prev.map(user =>
        user.gamertag === gamertag ? { ...user, isBanned: true, banReason: reason } : user
      ));

      setBanningUser(null);
      setBanReason('');
      setRoleFilter('banned');

      addNotification({
        title: t('userManagement.userBannedTitle'),
        text: t('userManagement.userBannedSuccess').replace('{gamertag}', gamertag),
        type: 'success'
      });

      if (user?.gamertag && gamertag.toLowerCase() === user.gamertag.toLowerCase()) {
        onSelfStatusChange?.('banned', reason);
        setTimeout(() => window.location.reload(), 1000);
      }
    } catch (err: any) {
      console.error('[UserManagement] Error baneando usuario:', err);
      setError(err.message || t('userManagement.error'));
      addNotification({
        title: t('userManagement.errorTitle'),
        text: err.message || t('userManagement.errorActionFailed').replace('{action}', t('userManagement.btnBanUser').toLowerCase()),
        type: 'error'
      });
    } finally {
      setSaving(false);
    }
  };

  const unbanUser = async (gamertag: string) => {
    try {
      setSaving(true);
      const response = await fetch(`${server}/api/admin/users/${encodeURIComponent(gamertag)}/unban`, {
        method: 'DELETE',
        headers: staffHeaders()
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      setUsers(prev => prev.map(user =>
        user.gamertag === gamertag ? { ...user, isBanned: false, banReason: undefined } : user
      ));

      addNotification({
        title: t('userManagement.userUnbannedTitle'),
        text: t('userManagement.userUnbannedSuccess').replace('{gamertag}', gamertag),
        type: 'success'
      });

      if (user?.gamertag && gamertag.toLowerCase() === user.gamertag.toLowerCase()) {
        onSelfStatusChange?.('active');
        setTimeout(() => window.location.reload(), 1000);
      }
    } catch (err: any) {
      console.error('[UserManagement] Error desbaneando usuario:', err);
      setError(err.message || 'Error desbaneando usuario');
    } finally {
      setSaving(false);
    }
  };

  const deactivateAllUsers = async () => {
    try {
      setSaving(true);
      setShowDeactivateAllConfirm(false);

      const response = await fetch(`${server}/api/admin/users/deactivate-all`, {
        method: 'PUT',
        headers: staffHeaders()
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      await loadUsers();

      addNotification({
        title: t('userManagement.actionCompletedTitle'),
        text: t('userManagement.usersCountActionSuccess')
          .replace('{count}', data.count.toString())
          .replace('{status}', t('userManagement.suspend').toLowerCase()),
        type: 'success'
      });
    } catch (err: any) {
      console.error('[UserManagement] Error desactivando a todos:', err);
      setError(err.message || 'Error desactivando a todos los usuarios');
      addNotification({
        title: 'Error',
        text: err.message || 'No se pudo desactivar a los usuarios.',
        type: 'error'
      });
    } finally {
      setSaving(false);
    }
  };

  const activateAllUsers = async () => {
    try {
      setSaving(true);
      setShowActivateAllConfirm(false);

      const response = await fetch(`${server}/api/admin/users/activate-all`, {
        method: 'PUT',
        headers: staffHeaders()
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      await loadUsers();

      addNotification({
        title: t('userManagement.actionCompletedTitle'),
        text: t('userManagement.usersCountActionSuccess')
          .replace('{count}', data.count.toString())
          .replace('{status}', t('userManagement.reactivate').toLowerCase()),
        type: 'success'
      });
    } catch (err: any) {
      console.error('[UserManagement] Error activando a todos:', err);
      setError(err.message || 'Error activando a todos los usuarios');
      addNotification({
        title: 'Error',
        text: err.message || 'No se pudo activar a los usuarios.',
        type: 'error'
      });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const canOpenLauncher = users.some(u => !u.isBanned && !u.isActive);
  const canCloseLauncher = users.some(u => u.role !== 'admin' && u.isActive);

  return (
    <div className="w-full h-full flex flex-col overflow-hidden text-white font-sans selection:bg-[#3e90ff] selection:text-white">
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Page Header Container */}
        <div className="bg-white/[0.05] rounded-lg p-5 mb-4 flex flex-col md:flex-row md:items-center justify-between gap-4 relative overflow-hidden flex-shrink-0 shadow-lg">
          <div className="flex items-center gap-4 relative z-10">
            <div className="w-11 h-11 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
              <ShieldUser className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-bold text-white tracking-tight leading-snug">{t('userManagement.title')}</h2>
              <p className="text-xs md:text-sm text-[#8b91a0] mt-0.5">{t('userManagement.managementSubtitle')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 relative z-10">
            <button
              onClick={() => setShowActivateAllConfirm(true)}
              disabled={saving || loading || !canOpenLauncher}
              className="py-2 px-4 rounded-lg bg-[#2f6b52] hover:bg-[#377d5f] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer"
              title={canOpenLauncher ? t('userManagement.tipOpenLauncher') : t('userManagement.tipAlreadyOpen')}
            >
              <Unlock className="w-4 h-4" />
              <span>{t('userManagement.btnOpenLauncher')}</span>
            </button>

            <button
              onClick={() => setShowDeactivateAllConfirm(true)}
              disabled={saving || loading || !canCloseLauncher}
              className="py-2 px-4 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer"
              title={canCloseLauncher ? t('userManagement.tipCloseLauncher') : t('userManagement.tipAlreadyClosed')}
            >
              <Lock className="w-4 h-4" />
              <span>{t('userManagement.btnCloseLauncher')}</span>
            </button>
          </div>
        </div>

        {/* Controls: Tabs & Search */}
        <div className="flex flex-col xl:flex-row items-center gap-3 mb-4 flex-shrink-0">
          {/* Tab Bar */}
          <div className="h-10 bg-white/[0.075] rounded-lg p-1 flex overflow-x-auto no-scrollbar flex-1 w-full xl:w-auto items-center gap-1">
            {(['all', 'user', 'staff', 'admin', 'betatester', 'banned'] as const).map((filterType, idx) => {
              const count = filterType === 'all'
                ? users.filter(u => !u.isBanned).length
                : filterType === 'banned'
                  ? users.filter(u => u.isBanned).length
                  : users.filter(u => u.role === filterType && !u.isBanned).length;

              const isActive = roleFilter === filterType;

              return (
                <div key={filterType} className="flex items-center h-full">
                  {idx > 0 && <div className="w-px h-4 bg-white/10 mx-1 flex-shrink-0" />}
                  <button
                    onClick={() => setRoleFilter(filterType)}
                    className={`relative h-8 px-3 rounded-lg font-medium text-xs md:text-sm whitespace-nowrap flex items-center gap-2 transition-colors cursor-pointer select-none active:scale-95 ${
                      isActive ? 'text-white' : 'text-[#8b91a0] hover:text-white'
                    }`}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="activeRoleTabPill"
                        transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                        className="absolute inset-0 bg-white/[0.15] rounded-lg shadow-sm"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2">
                      {filterType === 'user' && <UserIcon className="w-4 h-4" />}
                      {filterType === 'staff' && <StaffIcon className="w-4 h-4" />}
                      {filterType === 'admin' && <UserStar className="w-4 h-4" />}
                      {filterType === 'betatester' && <FlaskConical className="w-4 h-4" />}
                      {filterType === 'banned' && <Ban className="w-4 h-4" />}
                      <span>
                        {filterType === 'all' ? t('userManagement.allRoles') :
                          filterType === 'user' ? t('userManagement.usersLabel') :
                            filterType === 'staff' ? t('userManagement.staffLabel') :
                              filterType === 'admin' ? t('userManagement.administratorsLabel') :
                                filterType === 'betatester' ? t('userManagement.betatesterLabel') :
                                  t('userManagement.bannedLabel')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-white/[0.05] text-[#8b91a0]'
                        }`}
                      >
                        {count}
                      </span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Search & Actions */}
          <div className="flex items-center gap-2.5 w-full xl:w-auto h-10">
            <div className="h-10 flex items-center gap-2 bg-white/[0.075] border border-transparent focus-within:border-[#3e90ff] rounded-lg px-3 transition-all flex-1 xl:w-80">
              <Search className="w-4 h-4 text-[#8b91a0] flex-shrink-0" />
              <input
                type="text"
                placeholder={t('userManagement.searchHint')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="bg-transparent text-xs text-white placeholder-[#8b91a0] focus:outline-none w-full"
              />
            </div>
            <button
              onClick={loadUsers}
              disabled={loading}
              className="w-10 h-10 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] flex items-center justify-center text-[#8b91a0] hover:text-white active:scale-95 transition-all flex-shrink-0 cursor-pointer"
              title={t('userManagement.reloadBtn')}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Error Notification */}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-4 p-3.5 bg-red-500/20 rounded-lg text-[#cf8f8f] text-xs md:text-sm flex items-center gap-2 flex-shrink-0"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </motion.div>
        )}

        {/* User List */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 pb-4">
          {loading ? (
            <div className="space-y-2.5">
              {[...Array(6)].map((_, i) => (
                <div
                  key={i}
                  className="p-4 rounded-lg bg-white/[0.05] flex items-center justify-between animate-pulse"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-lg bg-white/10" />
                    <div className="space-y-2">
                      <div className="h-4 w-32 bg-white/10 rounded" />
                      <div className="h-3 w-24 bg-white/5 rounded" />
                    </div>
                  </div>
                  <div className="h-8 w-28 bg-white/5 rounded-lg" />
                </div>
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="text-center py-16 flex flex-col items-center justify-center bg-white/[0.03] rounded-lg">
              <div className="w-16 h-16 rounded-lg bg-white/[0.075] flex items-center justify-center mb-3">
                <Search className="w-8 h-8 text-[#8b91a0]/60" />
              </div>
              <h3 className="text-lg font-bold text-white mb-1">{t('userManagement.noUsersFound')}</h3>
              <p className="text-xs text-[#8b91a0] max-w-sm">
                {searchTerm || roleFilter !== 'all'
                  ? t('userManagement.adjustFilters')
                  : t('userManagement.noUsersRegistered')}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredUsers.map((u) => {
                return (
                  <div
                    key={u.gamertag}
                    onClick={() => setSelectedUserDetail(u)}
                    className="bg-white/[0.05] rounded-lg p-3.5 flex items-center gap-4 hover:bg-white/[0.075] active:scale-[0.995] transition-all group relative cursor-pointer"
                    style={{ contentVisibility: 'auto', containIntrinsicSize: '0 76px' }}
                  >
                    {/* Avatar with status indicator dot */}
                    <div className="relative flex-shrink-0">
                      <UserAvatar
                        uuid={u.uuid}
                        gamertag={u.gamertag}
                        size={48}
                        className="w-12 h-12 rounded-lg object-cover transition-colors"
                      />
                      <div
                        className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#131315] ${u.isBanned
                          ? 'bg-[#c06a6a]'
                          : u.isActive
                            ? 'bg-[#4f9e79]'
                            : 'bg-[#8b91a0]'
                          }`}
                        title={
                          u.isBanned
                            ? t('userManagement.bannedLabel')
                            : u.isActive
                              ? t('userManagement.activeIdentity')
                              : t('userManagement.inactiveIdentity')
                        }
                      />
                    </div>

                    {/* Gamertag & Date Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-sm md:text-base text-white truncate group-hover:text-[#3e90ff] transition-colors">
                          {u.gamertag}
                        </h3>
                        {u.isBanned && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-white uppercase tracking-wider flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {t('userManagement.bannedLabel')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-[#8b91a0] mt-0.5 flex-wrap">
                        <span className="flex items-center gap-1 text-[11px]">
                          <Calendar className="w-3 h-3 text-[#8b91a0]/70" />
                          {new Date(u.createdAt).toLocaleDateString()}
                        </span>
                        {u.lastLogin && (
                          <>
                            <span className="w-1 h-1 rounded-full bg-white/20" />
                            <span className="flex items-center gap-1 text-[11px]">
                              <Activity className="w-3 h-3 text-[#8b91a0]/70" />
                              {t('userManagement.lastAccess')}: {new Date(u.lastLogin).toLocaleDateString()}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Rol actual — solo icono, monocromático */}
                    <div
                      className="flex items-center justify-center w-8 h-8 rounded-lg flex-shrink-0 text-[#8b91a0] group-hover:text-white opacity-70 group-hover:opacity-100 transition-all"
                      title={t(`userManagement.role${u.role.charAt(0).toUpperCase() + u.role.slice(1)}` as any)}
                      aria-label={t(`userManagement.role${u.role.charAt(0).toUpperCase() + u.role.slice(1)}` as any)}
                    >
                      {u.role === 'admin' ? (
                        <UserStar className="w-4 h-4" />
                      ) : u.role === 'staff' ? (
                        <StaffIcon className="w-4 h-4" />
                      ) : u.role === 'betatester' ? (
                        <FlaskConical className="w-4 h-4" />
                      ) : (
                        <UserIcon className="w-4 h-4" />
                      )}
                    </div>

                    {/* Action buttons (always visible) */}
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {/* El botón "Ver Perfil" se quitó: el propio renglón ya abre el
                          perfil con su onClick (setSelectedUserDetail), así que era una
                          segunda vía para la misma acción. */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingUser(u);
                          setNewRole(u.role);
                        }}
                        className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-[#3e90ff]/20 flex items-center justify-center text-[#8b91a0] hover:text-white hover:border-[#3e90ff]/30 active:scale-95 transition-all cursor-pointer"
                        title={t('userManagement.btnEditRole')}
                      >
                        <UserCog className="w-4 h-4" />
                      </button>

                      {!u.isBanned && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleUserStatus(u.gamertag, u.isActive);
                          }}
                          disabled={saving}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                            u.isActive
                              ? 'bg-white/[0.11] hover:bg-emerald-500/20 text-[#8b91a0] hover:text-white'
                              : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-white'
                          }`}
                          title={u.isActive ? t('userManagement.btnDeactivateUser') : t('userManagement.btnActivateUser')}
                        >
                          {u.isActive ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                        </button>
                      )}

                      {u.isBanned ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            unbanUser(u.gamertag);
                          }}
                          disabled={saving}
                          className="w-8 h-8 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 flex items-center justify-center text-white active:scale-95 transition-all cursor-pointer"
                          title={t('userManagement.btnUnbanUser')}
                        >
                          <Unlock className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setBanningUser(u);
                            setBanReason('');
                          }}
                          disabled={saving}
                          className="w-8 h-8 rounded-lg bg-white/[0.075] hover:bg-red-500/20 flex items-center justify-center text-[#8b91a0] hover:text-white active:scale-95 transition-all cursor-pointer"
                          title={t('userManagement.btnBanUser')}
                        >
                          <Gavel className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Edit Role */}
      <AnimatePresence>
        {editingUser && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0a0b0e]/85 backdrop-blur-md flex items-center justify-center p-4 z-[210]"
            onClick={() => setEditingUser(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              className="relative w-full max-w-sm bg-[#17171b] rounded-lg shadow-2xl p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3.5 mb-6">
                <UserAvatar
                  uuid={editingUser.uuid}
                  gamertag={editingUser.gamertag}
                  size={52}
                  className="w-12 h-12 rounded-lg object-cover"
                />
                <div>
                  <h3 className="text-base font-bold text-white leading-tight">{editingUser.gamertag}</h3>
                  <p className="text-xs text-[#8b91a0] mt-0.5">{t('userManagement.changeAccessRole')}</p>
                </div>
              </div>

              <div className="space-y-2">
                {(['user', 'staff', 'admin', 'betatester'] as const).map((role) => {
                  const info = roleLabels[role];
                  const Icon = info.icon;
                  const isActive = newRole === role;

                  return (
                    <motion.button
                      key={role}
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.99 }}
                      onClick={() => setNewRole(role)}
                      className={`w-full p-3 rounded-lg flex items-center justify-between transition-all border cursor-pointer ${isActive
                        ? 'bg-[#3e90ff]/15 border-[#3e90ff]/40 text-white'
                        : 'bg-white/[0.075] border-transparent text-[#8b91a0] hover:bg-white/[0.11] hover:text-white'
                        }`}
                    >
                      <div className="flex items-center gap-3">
                        <Icon className="w-4 h-4" />
                        <span className="font-semibold text-xs tracking-wider uppercase">
                          {t(`userManagement.role${role.charAt(0).toUpperCase() + role.slice(1)}` as any)}
                        </span>
                      </div>
                      {isActive && <CheckCircle2 className="w-4 h-4 text-[#3e90ff]" />}
                    </motion.button>
                  );
                })}
              </div>

              <div className="flex gap-2.5 mt-6">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setEditingUser(null)}
                  disabled={saving}
                  className="flex-1 py-2.5 px-4 bg-white/[0.11] hover:bg-white/[0.15] text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('userManagement.btnCancel')}
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => updateUserRole(editingUser.gamertag, newRole)}
                  disabled={saving}
                  className="flex-1 py-2.5 px-4 bg-[#3e90ff] hover:bg-[#2b7cee] text-white rounded-lg text-xs font-semibold shadow-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin mx-auto" /> : t('userManagement.btnSave')}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Ban User */}
      <AnimatePresence>
        {banningUser && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0a0b0e]/85 backdrop-blur-md flex items-center justify-center p-4 z-[210]"
            onClick={() => setBanningUser(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              className="relative w-full max-w-sm bg-[#17171b] rounded-lg shadow-2xl p-6 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-12 h-12 rounded-lg bg-red-500/20 flex items-center justify-center mx-auto mb-4 text-white">
                <Ban className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white mb-1 tracking-tight">{t('userManagement.banUserTitle')}</h3>
              <p className="text-xs text-[#8b91a0] mb-5 leading-relaxed">
                {t('userManagement.confirmBanUser').replace('{gamertag}', banningUser.gamertag)}
              </p>

              <div className="space-y-1.5 mb-5 text-left">
                <label className="text-[10px] font-bold text-[#8b91a0]/60 uppercase tracking-widest ml-0.5">
                  {t('userManagement.banReasonLabel')}
                </label>
                <textarea
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder={t('userManagement.banReasonPlaceholder')}
                  className="w-full h-20 bg-white/[0.075] rounded-lg p-3 text-xs text-white placeholder-[#8b91a0] resize-none outline-none border border-transparent focus:border-[#c47a7a] transition-colors"
                />
              </div>

              <div className="flex gap-2.5">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setBanningUser(null)}
                  className="flex-1 py-2.5 px-4 bg-white/[0.11] hover:bg-white/[0.15] text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('userManagement.btnCancel')}
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => banUser(banningUser.gamertag, banReason.trim() || t('userManagement.defaultBanReason'))}
                  disabled={saving}
                  className="flex-1 py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-semibold shadow-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin mx-auto" /> : t('userManagement.btnConfirm')}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Open Launcher confirmation */}
      <AnimatePresence>
        {showActivateAllConfirm && (
          <div className="fixed inset-0 z-[220] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowActivateAllConfirm(false)}
              className="absolute inset-0 bg-[#0a0b0e]/85 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              className="relative w-full max-w-md bg-[#17171b] rounded-lg p-6 shadow-2xl"
            >
              <div className="flex items-center gap-3.5 mb-4">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/20 flex items-center justify-center text-white flex-shrink-0">
                  <Unlock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">{t('userManagement.openLauncherTitle')}</h3>
                  <p className="text-xs text-[#8b91a0]">{t('userManagement.openLauncherSubtitle')}</p>
                </div>
              </div>

              <div className="text-xs text-[#8b91a0] leading-relaxed mb-6">
                {renderRichText(t('userManagement.openLauncherConfirm'))}
              </div>

              <div className="flex gap-2.5">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setShowActivateAllConfirm(false)}
                  className="flex-1 py-2.5 px-4 bg-white/[0.11] hover:bg-white/[0.15] text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('userManagement.btnCancel')}
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={activateAllUsers}
                  disabled={saving}
                  className="flex-1 py-2.5 px-4 bg-[#3e90ff] hover:bg-[#2b7cee] text-white rounded-lg text-xs font-semibold shadow-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin mx-auto" /> : t('userManagement.btnOpenForAll')}
                </motion.button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: Close Launcher confirmation */}
      <AnimatePresence>
        {showDeactivateAllConfirm && (
          <div className="fixed inset-0 z-[220] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDeactivateAllConfirm(false)}
              className="absolute inset-0 bg-[#0a0b0e]/85 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              className="relative w-full max-w-md bg-[#17171b] rounded-lg p-6 shadow-2xl"
            >
              <div className="flex items-center gap-3.5 mb-4">
                <div className="w-10 h-10 rounded-lg bg-red-500/20 flex items-center justify-center text-white flex-shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white tracking-tight">{t('userManagement.shutDownLauncher')}</h3>
                  <p className="text-xs text-[#cf8f8f]/80">{t('userManagement.securityMeasure')}</p>
                </div>
              </div>

              <div className="text-xs text-[#8b91a0] leading-relaxed mb-6">
                {renderRichText(t('userManagement.lockAccessWarning'))}
              </div>

              <div className="flex gap-2.5">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setShowDeactivateAllConfirm(false)}
                  className="flex-1 py-2.5 px-4 bg-white/[0.11] hover:bg-white/[0.15] text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('userManagement.btnCancel')}
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={deactivateAllUsers}
                  disabled={saving}
                  className="flex-1 py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-semibold shadow-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin mx-auto" /> : t('userManagement.btnConfirm')}
                </motion.button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: User Details Sheet */}
      <AnimatePresence>
        {selectedUserDetail && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0a0b0e]/85 backdrop-blur-md flex items-center justify-center p-4 z-[200]"
            onClick={() => setSelectedUserDetail(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="relative w-full max-w-md bg-[#17171b] rounded-lg overflow-hidden shadow-2xl flex flex-col max-h-[calc(100vh-3rem)]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top bar */}
              <div className="shrink-0 flex items-center justify-between px-5 pt-4 pb-2 border-b border-white/5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8b91a0]/60">User Profile</span>
                <motion.button
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => setSelectedUserDetail(null)}
                  className="p-1 rounded-lg text-[#8b91a0] hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </motion.button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-4">
                {/* Header info */}
                <div className="flex items-center gap-4 pb-4">
                  <div className="relative shrink-0">
                    <UserAvatar
                      uuid={selectedUserDetail.uuid}
                      gamertag={selectedUserDetail.gamertag}
                      size={128}
                      className="w-16 h-16 rounded-lg object-cover bg-white/[0.03]"
                    />
                    <div
                      className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#131315] ${selectedUserDetail.isBanned
                        ? 'bg-[#c06a6a]'
                        : selectedUserDetail.isActive
                          ? 'bg-[#4f9e79]'
                          : 'bg-[#8b91a0]'
                        }`}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-xl font-bold text-white tracking-tight truncate">
                      {selectedUserDetail.gamertag}
                    </h2>
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-lg text-[10px] font-semibold uppercase tracking-wider bg-[#3e90ff]/20 text-white">
                        {t(`userManagement.role${selectedUserDetail.role.charAt(0).toUpperCase() + selectedUserDetail.role.slice(1)}` as any)}
                      </span>
                      {selectedUserDetail.isBanned && (
                        <span className="px-2.5 py-0.5 rounded-lg text-[10px] font-semibold uppercase tracking-wider bg-red-500/20 text-white">
                          {t('userManagement.restricted' as any)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* UUID & namemc */}
                <div className="flex items-center gap-2 pb-4 text-[11px] min-w-0">
                  <motion.button
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.99 }}
                    className="group/uuid font-mono text-[#8b91a0]/60 hover:text-white transition-colors flex items-center gap-1.5 min-w-0 cursor-pointer"
                    onClick={() => {
                      navigator.clipboard.writeText(selectedUserDetail.uuid);
                      addNotification({ title: t('app.success'), text: 'UUID copied', type: 'success' });
                    }}
                    title="Click to copy UUID"
                  >
                    <span className="truncate">{selectedUserDetail.uuid}</span>
                    <Copy className="w-3 h-3 shrink-0 opacity-60 group-hover/uuid:opacity-100 transition-opacity" />
                  </motion.button>
                  <span className="w-px h-3 bg-white/10 shrink-0" />
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    type="button"
                    onClick={async () => {
                      const url = `https://namemc.com/profile/${selectedUserDetail.uuid}`;
                      try { await invoke('open_url', { url }); }
                      catch { try { window.open(url, '_blank'); } catch { /* noop */ } }
                    }}
                    className="shrink-0 text-[#3e90ff] hover:text-[#2b7cee] transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>namemc</span>
                    <ExternalLink className="w-3 h-3" />
                  </motion.button>
                </div>

                {/* Detail attributes */}
                <div className="divide-y divide-white/5 border-y border-white/5">
                  <div className="flex items-center justify-between py-3 gap-4">
                    <div className="flex items-center gap-2 text-[#8b91a0] shrink-0">
                      <Calendar className="w-4 h-4" />
                      <span className="text-xs">Joined</span>
                    </div>
                    <span className="text-xs font-medium text-white tabular-nums truncate">
                      {new Date(selectedUserDetail.createdAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-3 gap-4">
                    <div className="flex items-center gap-2 text-[#8b91a0] shrink-0">
                      <Clock className="w-4 h-4" />
                      <span className="text-xs">Last seen</span>
                    </div>
                    <span className={`text-xs font-medium truncate ${selectedUserDetail.lastLogin ? 'text-white' : 'text-[#8b91a0]/50'}`}>
                      {selectedUserDetail.lastLogin ? getTimeAgo(new Date(selectedUserDetail.lastLogin)) : t('userManagement.noActivity' as any)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-3 gap-4">
                    <div className="flex items-center gap-2 text-[#8b91a0] shrink-0">
                      <Shield className="w-4 h-4" />
                      <span className="text-xs">Standing</span>
                    </div>
                    {selectedUserDetail.isBanned ? (
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-[#cf8f8f]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#c06a6a]" />
                        {t('userManagement.restricted' as any)}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-[#6fae8f]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#4f9e79]" />
                        {t('userManagement.cleanAccount' as any)}
                      </span>
                    )}
                  </div>

                  {selectedUserDetail.isBanned && (
                    <div className="py-3">
                      <div className="flex items-center gap-2 text-[#cf8f8f] mb-2">
                        <Ban className="w-4 h-4" />
                        <span className="text-xs font-semibold">Reason</span>
                      </div>
                      <div className="rounded-lg bg-red-500/10 p-3">
                        <p className="text-xs leading-relaxed text-white/90 whitespace-pre-wrap break-words">
                          {selectedUserDetail.banReason?.trim() || 'No reason recorded'}
                        </p>
                        {(selectedUserDetail.bannedBy || selectedUserDetail.bannedAt) && (
                          <div className="mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#8b91a0]">
                            {selectedUserDetail.bannedBy && (
                              <span className="truncate">
                                by <span className="text-white">{prettyBannedBy(selectedUserDetail.bannedBy)}</span>
                              </span>
                            )}
                            {selectedUserDetail.bannedAt && (
                              <span className="tabular-nums">
                                {new Date(selectedUserDetail.bannedAt).toLocaleString(undefined, {
                                  day: '2-digit', month: 'short', year: 'numeric',
                                  hour: '2-digit', minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="py-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2 text-[#8b91a0] shrink-0">
                        <Check className="w-4 h-4" />
                        <span className="text-xs">Whitelists</span>
                      </div>
                      {loadingInstances ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-white/40" />
                      ) : (
                        <span className="text-xs font-medium text-[#8b91a0] tabular-nums truncate text-right">
                          {userWhitelists.length === 0 ? t('userManagement.noAdditionalAccess' as any) : `${userWhitelists.length} ${t('userManagement.instances' as any)}`}
                        </span>
                      )}
                    </div>
                    {userWhitelists.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2.5">
                        {userWhitelists.map(inst => (
                          <span key={inst.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.075] text-[11px] text-white">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#4f9e79]" />
                            <span className="truncate max-w-[150px]">{inst.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Recent Sessions */}
                <div className="pt-4 pb-1">
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="flex items-center gap-2 text-[#8b91a0]">
                      <Activity className="w-4 h-4" />
                      <span className="text-[11px] font-bold uppercase tracking-wider">Recent Sessions</span>
                    </div>
                  </div>
                  {loadingHistory ? (
                    <div className="py-4 flex justify-center"><RefreshCw className="w-4 h-4 animate-spin text-white/30" /></div>
                  ) : loginHistory.length === 0 ? (
                    <p className="text-xs text-[#8b91a0]/50 py-1">Sin registros de inicios de sesión todavía.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {loginHistory.map(entry => {
                        const date = new Date(entry.logged_in_at);
                        const dateStr = date.toLocaleString();
                        const loc = [entry.city, entry.region, entry.country].filter(Boolean).join(', ');
                        return (
                          <div key={entry.id} className="flex items-start gap-2.5 px-3 py-2 rounded-lg bg-white/[0.075]">
                            <div className="w-7 h-7 rounded-lg bg-white/5 flex items-center justify-center shrink-0 mt-0.5">
                              <Globe className="w-3.5 h-3.5 text-[#3e90ff]" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="font-mono text-xs text-white tabular-nums truncate">{entry.ip_address || '—'}</span>
                                <span className="text-[10px] text-[#8b91a0]/60 tabular-nums shrink-0">{dateStr}</span>
                              </div>
                              <div className="text-[11px] text-[#8b91a0] mt-0.5">{loc || 'ubicación desconocida'}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Actions Footer */}
              <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-white/[0.05] flex flex-wrap items-center gap-2">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={(e) => { e.stopPropagation(); setEditingUser(selectedUserDetail); setNewRole(selectedUserDetail.role); }}
                  className="flex-1 basis-[calc(50%-0.25rem)] min-w-[7rem] h-9 px-3 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <UserCog className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('userManagement.manageRole' as any)}</span>
                </motion.button>

                {selectedUserDetail.isBanned ? (
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={(e) => { e.stopPropagation(); unbanUser(selectedUserDetail.gamertag); }}
                    className="flex-1 basis-[calc(50%-0.25rem)] min-w-[7rem] h-9 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('userManagement.unban' as any)}</span>
                  </motion.button>
                ) : (
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={(e) => { e.stopPropagation(); setBanningUser(selectedUserDetail); setBanReason(''); }}
                    className="flex-1 basis-[calc(50%-0.25rem)] min-w-[7rem] h-9 px-3 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('userManagement.sanction' as any)}</span>
                  </motion.button>
                )}

                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={(e) => { e.stopPropagation(); toggleUserStatus(selectedUserDetail.gamertag, selectedUserDetail.isActive); }}
                  className={`basis-full h-9 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${selectedUserDetail.isActive
                    ? 'bg-white/[0.11] hover:bg-white/[0.15] text-white'
                    : 'bg-[#3e90ff] hover:bg-[#2b7cee] text-white shadow-md'
                    }`}
                >
                  {selectedUserDetail.isActive ? (
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{selectedUserDetail.isActive ? 'Close launcher' : 'Open launcher'}</span>
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
