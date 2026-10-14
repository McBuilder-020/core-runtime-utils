import { useState, useEffect } from 'react';
import { ArrowLeft, Trash2, Search, Plus, Check, FlaskConical } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface WhitelistManagerProps {
  whitelist: string[];
  onChange: (newList: string[]) => void;
  onBack?: () => void;
  title?: string;
  server?: string;
  staffHeaders?: Record<string, string>;
  /** Inline dentro del formulario (sin header de modal, estilo compacto). */
  embedded?: boolean;
  /** Roles con acceso automático (p.ej. 'betatester') — alternativa a listar usernames uno por uno. */
  whitelistRoles?: string[];
  onRolesChange?: (newRoles: string[]) => void;
}

export default function WhitelistManager({ whitelist, onChange, onBack, title, server, staffHeaders, embedded, whitelistRoles, onRolesChange }: WhitelistManagerProps) {
  const { t } = useLanguage();
  const [search, setSearch] = useState('');
  // Usuarios seleccionados (de la lista de registrados) pendientes de añadir.
  const [selected, setSelected] = useState<string[]>([]);
  // Usuarios registrados en el launcher (para elegirlos en vez de tipear).
  // Solo accesible a admins (/api/admin/users es admin-only); si falla
  // (creator no-admin) se degrada con gracia: simplemente no hay lista.
  const [registeredUsers, setRegisteredUsers] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!server) return;
      try {
        const res = await fetch(`${server}/api/admin/users`, { headers: { ...(staffHeaders || {}) } });
        if (!res.ok) return;
        const data = await res.json();
        const list: string[] = Array.isArray(data?.users)
          ? data.users.map((u: any) => u?.gamertag).filter((g: any): g is string => typeof g === 'string' && g.length > 0)
          : [];
        if (!cancelled) setRegisteredUsers(Array.from(new Set(list)));
      } catch { /* sin lista: no se puede añadir hasta que cargue */ }
    })();
    return () => { cancelled = true; };
  }, [server, staffHeaders]);

  const whitelistLower = whitelist.map(u => u.toLowerCase());
  const query = search.trim().toLowerCase();
  // Solo registrados que NO estén ya en la whitelist y que casen con la búsqueda.
  const available = registeredUsers
    .filter(u => !whitelistLower.includes(u.toLowerCase()))
    .filter(u => !query || u.toLowerCase().includes(query));

  const toggleSelect = (username: string) => {
    setSelected(prev =>
      prev.includes(username) ? prev.filter(u => u !== username) : [...prev, username]
    );
  };

  const handleAddSelected = () => {
    const toAdd = selected.filter(u => !whitelistLower.includes(u.toLowerCase()));
    if (toAdd.length === 0) { setSelected([]); return; }
    onChange([...whitelist, ...toAdd]);
    setSelected([]);
    setSearch('');
  };

  const handleRemoveUser = (username: string) => {
    onChange(whitelist.filter(u => u !== username));
    setSelected(prev => prev.filter(u => u !== username));
  };

  const avatar = (u: string) => `https://mc-heads.net/avatar/${u}/64`;
  const fallbackAvatar = (e: any) => { (e.target as HTMLImageElement).src = 'https://mc-heads.net/avatar/Steve/64'; };

  return (
    <div className={embedded ? 'flex flex-col gap-5' : 'flex flex-col h-full space-y-8'}>
      {/* Header — solo en modo modal (inline el título lo pone el formulario). */}
      {!embedded && (
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-4">
            <button
              onClick={onBack}
              className="w-9 h-9 bg-white/[0.075] hover:bg-white/[0.11] rounded-lg text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="flex flex-col text-left">
              <h3 className="text-lg font-bold text-white leading-tight">
                {title || t('instanceCreator.manageWhitelist')}
              </h3>
              <p className="text-xs text-[#8b91a0] mt-0.5">
                {t('instanceCreator.instanceSecurity')}
              </p>
            </div>
          </div>
          <div className="px-3.5 py-1.5 bg-white/[0.075] rounded-lg text-xs text-[#8b91a0] font-semibold">
            {whitelist.length} {t('instanceCreator.usersCount')}
          </div>
        </div>
      )}

      {/* Acceso por rol — alternativa a listar usernames uno por uno. */}
      {onRolesChange && (
        <div>
          <p className="text-[11px] font-semibold text-[#8b91a0] uppercase tracking-wider mb-2 px-1">
            {t('instanceCreator.whitelistByRole')}
          </p>
          <button
            type="button"
            onClick={() => {
              const has = (whitelistRoles || []).includes('betatester');
              onRolesChange(has
                ? (whitelistRoles || []).filter(r => r !== 'betatester')
                : [...(whitelistRoles || []), 'betatester']);
            }}
            className={`w-full flex items-center justify-between px-4 py-3 rounded-lg border transition-colors cursor-pointer ${
              (whitelistRoles || []).includes('betatester')
                ? 'bg-[#3e90ff]/15 border-[#3e90ff]/40'
                : 'bg-white/[0.075] border-transparent hover:bg-white/[0.11]'
            }`}
          >
            <div className="flex items-center gap-3 text-left">
              <FlaskConical className={`w-4 h-4 shrink-0 ${(whitelistRoles || []).includes('betatester') ? 'text-white' : 'text-[#8b91a0]'}`} />
              <div>
                <p className={`text-xs font-semibold ${(whitelistRoles || []).includes('betatester') ? 'text-white' : 'text-white/85'}`}>
                  {t('instanceCreator.whitelistRoleBetatesterLabel')}
                </p>
                <p className="text-[11px] text-[#8b91a0] mt-0.5">
                  {t('instanceCreator.whitelistRoleBetatesterHint')}
                </p>
              </div>
            </div>
            {(whitelistRoles || []).includes('betatester') && <Check className="w-4 h-4 text-[#3e90ff] shrink-0" />}
          </button>
        </div>
      )}

      {/* Buscar entre los registrados + botón Añadir (añade los seleccionados). */}
      <div className="flex gap-2.5 w-full">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8b91a0] pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('instanceCreator.searchUsersPlaceholder')}
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-white/[0.075] border border-transparent focus:border-[#3e90ff] text-xs text-white placeholder-[#8b91a0] transition-all outline-none"
          />
        </div>
        <button
          type="button"
          onClick={handleAddSelected}
          disabled={selected.length === 0}
          className={`px-5 py-2.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer active:scale-[0.98] ${
            selected.length > 0
              ? 'bg-[#3e90ff] hover:bg-[#2b7cee] text-white shadow-md'
              : 'bg-white/[0.075] text-white/30 cursor-not-allowed opacity-50'
          }`}
        >
          {t('instanceCreator.add')}{selected.length > 0 ? ` (${selected.length})` : ''}
        </button>
      </div>

      {/* Tabla — usuarios registrados (disponibles para añadir). */}
      <div>
        <p className="text-[11px] font-semibold text-[#8b91a0] uppercase tracking-wider mb-2 px-1">
          {t('instanceCreator.registeredUsers')}
        </p>
        <div className="rounded-lg bg-white/[0.075] overflow-hidden">
          {available.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-[#8b91a0]">
              {t('instanceCreator.noRegisteredUsers')}
            </p>
          ) : (
            <div className="max-h-44 overflow-y-auto custom-scrollbar divide-y divide-white/5">
              {available.map((username) => {
                const isSel = selected.includes(username);
                return (
                  <button
                    key={username}
                    type="button"
                    onClick={() => toggleSelect(username)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${
                      isSel ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={avatar(username)}
                        alt={username}
                        className="w-7 h-7 rounded-md object-cover bg-black/40 shrink-0"
                        onError={fallbackAvatar}
                      />
                      <span className={`text-sm font-medium truncate transition-colors ${isSel ? 'text-white' : 'text-white/85'}`}>
                        {username}
                      </span>
                    </div>
                    <span className={`shrink-0 ${isSel ? 'text-white' : 'text-white/25'}`}>
                      {isSel ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Tabla — usuarios autorizados (la whitelist actual). */}
      <div>
        <div className="flex items-center justify-between mb-2 px-1">
          <p className="text-[11px] font-semibold text-[#8b91a0] uppercase tracking-wider">
            {t('instanceCreator.authorizedUsers')}
          </p>
          <span className="text-[11px] text-white/40 tabular-nums">{whitelist.length}</span>
        </div>
        <div className="rounded-lg bg-white/[0.075] overflow-hidden">
          {whitelist.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-[#8b91a0]">
              {t('instanceCreator.noUsersAdded')}
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto custom-scrollbar divide-y divide-white/5">
              {whitelist.map((username) => (
                <div key={username} className="flex items-center justify-between px-4 py-2.5 hover:bg-white/[0.11] transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={avatar(username)}
                      alt={username}
                      className="w-7 h-7 rounded-lg object-cover bg-black/40 shrink-0"
                      onError={fallbackAvatar}
                    />
                    <span className="text-xs font-medium text-white/90 truncate">{username}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveUser(username)}
                    aria-label={`Remove ${username}`}
                    className="p-1.5 text-[#8b91a0] hover:text-white hover:bg-red-500/10 rounded-lg transition-colors shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
