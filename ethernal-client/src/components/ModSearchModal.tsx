import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, Package, User, Download as DownloadIcon, Star, Tag, Gamepad2, Plus, Loader2, List } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useLanguage } from '../hooks/useLanguage';
import { useNotificationContext } from '../contexts/NotificationContext';

interface ModSearchModalProps {
  isOpen: boolean;
  instance: any | null;
  onClose: () => void;
  onAddMod: (mod: any) => void;
  server: string;
  staffHeaders: Record<string, string>;
}

export default function ModSearchModal({ isOpen, instance, onClose, onAddMod, server, staffHeaders }: ModSearchModalProps) {
  const { t } = useLanguage();
  const { addNotification } = useNotificationContext();
  const [modSearchQuery, setModSearchQuery] = useState('');
  const [modSearchResults, setModSearchResults] = useState<any[]>([]);
  const [modSearchLoading, setModSearchLoading] = useState(false);
  const [searchSource, setSearchSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [selectedMod, setSelectedMod] = useState<any | null>(null);
  const [modVersions, setModVersions] = useState<any[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [showVersionsModal, setShowVersionsModal] = useState(false);

  const searchMods = async (forcePopular = false) => {
    const shouldShowPopular = forcePopular || !modSearchQuery.trim();

    setModSearchLoading(true);
    try {
      const mcVersion = instance?.version || instance?.minecraft_version;
      const gameVersion = mcVersion ? `&gameVersion=${encodeURIComponent(mcVersion)}` : '';
      const loader = instance?.fabric ? '&loader=fabric' : instance ? '&loader=forge' : '';

      const queryParam = shouldShowPopular ? '' : `&query=${encodeURIComponent(modSearchQuery)}`;
      const response = await fetch(`${server}/api/mods/search?limit=20&source=${searchSource}${queryParam}${gameVersion}${loader}`);

      if (response.ok) {
        const data = await response.json();
        setModSearchResults(data.hits || []);
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        console.error('Error buscando mods:', response.status, errorData);
        addNotification({ title: `Error buscando mods: ${errorData.error || response.statusText}`, type: 'error' });
        setModSearchResults([]);
      }
    } catch (error) {
      console.error('Error buscando mods:', error);
      addNotification({ title: `Error de conexión: ${error instanceof Error ? error.message : String(error)}`, type: 'error' });
      setModSearchResults([]);
    } finally {
      setModSearchLoading(false);
    }
  };

  const loadModVersions = async (mod: any) => {
    if (!instance) return;

    setSelectedMod(mod);
    setLoadingVersions(true);
    setShowVersionsModal(true);

    try {
      const gameVersion = instance.version || instance.minecraft_version;
      const loader = instance.fabric ? 'fabric' : 'forge';
      const modSource = mod.source || 'modrinth';

      if (modSource === 'curseforge') {
        const filesUrl = `${server}/api/mods/${mod.curseforge_id || mod.id}/files?gameVersion=${gameVersion}&loader=${loader}&source=curseforge`;
        const filesResponse = await fetch(filesUrl);

        if (!filesResponse.ok) {
          const errorData = await filesResponse.json();
          throw new Error(errorData.error || `Error obteniendo archivos del mod de CurseForge: ${filesResponse.status}`);
        }

        const files = await filesResponse.json();
        const downloadableFiles = files.filter((f: any) => f.downloadUrl && f.downloadUrl !== '');

        if (downloadableFiles.length === 0) {
          throw new Error('Este mod no permite descarga de terceros. Por favor, descárgalo manualmente desde CurseForge.');
        }

        setModVersions(downloadableFiles.map((f: any) => ({
          id: f.id.toString(),
          version_number: f.version_number || f.fileName,
          fileName: f.fileName,
          fileDate: f.fileDate,
          gameVersions: f.gameVersions || [],
          releaseType: f.releaseType
        })));
      } else {
        const versionsResponse = await fetch(`${server}/api/mods/${mod.id}/versions?gameVersion=${gameVersion}&loader=${loader}`);

        if (!versionsResponse.ok) {
          throw new Error(`Error obteniendo versiones del mod: ${versionsResponse.status}`);
        }

        const versions = await versionsResponse.json();

        if (!versions || versions.length === 0) {
          throw new Error(`No se encontraron versiones compatibles del mod para ${gameVersion} con ${loader}`);
        }

        setModVersions(versions);
      }
    } catch (error) {
      console.error('Error cargando versiones:', error);
      addNotification({ title: `Error cargando versiones: ${error instanceof Error ? error.message : String(error)}`, type: 'error' });
      setShowVersionsModal(false);
    } finally {
      setLoadingVersions(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !instance) {
      setModSearchResults([]);
      setModSearchQuery('');
      return;
    }

    const loadMods = async () => {
      setModSearchLoading(true);
      try {
        const mcVersion = instance?.version || instance?.minecraft_version;
        const gameVersion = mcVersion ? `&gameVersion=${encodeURIComponent(mcVersion)}` : '';
        const loader = instance?.fabric ? '&loader=fabric' : instance ? '&loader=forge' : '';

        const hasQuery = modSearchQuery.trim().length > 0;
        const queryParam = hasQuery ? `&query=${encodeURIComponent(modSearchQuery.trim())}` : '';

        const url = `${server}/api/mods/search?limit=20&source=${searchSource}${queryParam}${gameVersion}${loader}`;

        const response = await fetch(url);

        if (response.ok) {
          const data = await response.json();
          setModSearchResults(data.hits || []);
        } else {
          const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
          console.error('❌ [ModSearchModal] Error buscando mods:', response.status, errorData);
          setModSearchResults([]);
        }
      } catch (error) {
        console.error('❌ [ModSearchModal] Error buscando mods:', error);
        setModSearchResults([]);
      } finally {
        setModSearchLoading(false);
      }
    };

    if (modSearchQuery.trim().length > 0) {
      const timeoutId = setTimeout(loadMods, 500);
      return () => clearTimeout(timeoutId);
    } else {
      loadMods();
    }
  }, [isOpen, instance, searchSource, server, modSearchQuery]);

  const addModVersionToInstance = async (version: any) => {
    if (!instance || !selectedMod) return;

    try {
      const gameVersion = instance.version || instance.minecraft_version;
      const loader = instance.fabric ? 'fabric' : 'forge';
      const modSource = selectedMod.source || 'modrinth';

      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/mods/download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...staffHeaders
        },
        body: JSON.stringify({
          modId: selectedMod.id,
          versionId: version.id,
          gameVersion: gameVersion,
          loader: loader,
          source: modSource
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Error del servidor: ${response.status}`);
      }

      await response.json();
      try {
        const username = staffHeaders['x-staff'] || 'system';
        console.log(`📦 [ModSearch] Sincronizando mod "${selectedMod.title}" para la instancia: ${instance.id}`);

        try {
          await invoke('download_mods_direct_command', {
            instanceId: instance.id,
            username: username
          });
        } catch (directError) {
          console.warn('⚠️ [ModSearch] Método directo falló, intentando método con bundle...', directError);
          await invoke('download_instance_mods', {
            instanceId: instance.id,
            username: username
          });
        }
      } catch (syncError) {
        console.error('Error sincronizando mods al cliente local:', syncError);
        addNotification({ title: 'Mod agregado, pero error sincronizando. Se descargará al lanzar.', type: 'warning' });
      }

      addNotification({ title: `Mod "${selectedMod.title}" agregado exitosamente`, type: 'success' });
      onAddMod(selectedMod);
      setShowVersionsModal(false);

    } catch (error) {
      console.error('Error agregando mod:', error);
      addNotification({ title: `Error agregando mod: ${error instanceof Error ? error.message : String(error)}`, type: 'error' });
    }
  };

  return (
    <AnimatePresence>
      {isOpen && instance && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-[#0a0b0e]/85 backdrop-blur-md flex items-center justify-center z-50 p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
            className="bg-[#17171b] rounded-lg shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/10 bg-white/[0.075]">
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">{t('modSearch.title')} — {instance.name}</h2>
                <p className="text-xs text-[#8b91a0] mt-0.5">Busca e instala mods para Minecraft {instance?.version || instance?.minecraft_version} ({instance?.fabric ? 'Fabric' : 'Forge'})</p>
              </div>
              <button
                onClick={onClose}
                className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Selector de fuente y barra de búsqueda */}
            <div className="p-6 pb-4 bg-white/[0.05] flex items-center gap-3 border-b border-white/5">
              <div className="flex-1 h-9 flex items-center gap-2 bg-white/[0.075] focus-within:bg-white/[0.11] rounded-lg px-3 transition-colors">
                <Search className="w-4 h-4 text-[#8b91a0] flex-shrink-0" />
                <input
                  type="text"
                  value={modSearchQuery}
                  onChange={(e) => setModSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') searchMods();
                  }}
                  className="bg-transparent text-xs text-white placeholder-[#8b91a0] focus:outline-none w-full"
                  placeholder="Buscar mods (ej: sodium, fabric api, optifine)..."
                />
              </div>

              <button
                onClick={() => searchMods()}
                disabled={modSearchLoading}
                className="h-9 px-4 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs flex items-center gap-2 transition-colors cursor-pointer shadow-md active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
              >
                {modSearchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Buscar</span>
              </button>

              {/* Fuente de los mods. El color es el de cada marca (Modrinth verde, CurseForge naranja):
                  solo relleno teñido + texto de marca en la seleccionada; sin puntos, bordes ni brillos. */}
              <div className="h-9 flex items-center gap-1 bg-white/[0.075] rounded-lg p-1">
                <button
                  onClick={() => {
                    setSearchSource('modrinth');
                    setModSearchQuery('');
                  }}
                  className={`h-full px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                    searchSource === 'modrinth'
                      ? 'bg-[#1bd96a]/15 text-[#1bd96a]'
                      : 'text-white/50 hover:text-white hover:bg-white/5'
                  }`}
                >
                  Modrinth
                </button>
                <button
                  onClick={() => {
                    setSearchSource('curseforge');
                    setModSearchQuery('');
                  }}
                  className={`h-full px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                    searchSource === 'curseforge'
                      ? 'bg-[#f16436]/15 text-[#f16436]'
                      : 'text-white/50 hover:text-white hover:bg-white/5'
                  }`}
                >
                  CurseForge
                </button>
              </div>
            </div>

            {/* Resultados de búsqueda */}
            <div className="flex-1 p-6 bg-black/20 overflow-y-auto">
              {modSearchLoading ? (
                <div className="flex flex-col items-center justify-center py-16 text-[#8b91a0]">
                  <Loader2 className="w-8 h-8 animate-spin mb-3 text-white/60" />
                  <p className="text-sm font-semibold text-white mb-1">
                    {modSearchQuery.trim() ? 'Buscando mods...' : 'Cargando mods recomendados...'}
                  </p>
                  <p className="text-xs text-[#8b91a0]">
                    {modSearchQuery.trim() ? 'Por favor espera' : 'Mods populares compatibles con tu versión'}
                  </p>
                </div>
              ) : modSearchResults.length > 0 ? (
                <div className="space-y-3">
                  {!modSearchQuery.trim() && (
                    <div className="mb-2 px-1">
                      <h3 className="text-xs font-semibold text-[#8b91a0] uppercase tracking-wider">Mods Recomendados</h3>
                    </div>
                  )}
                  {modSearchResults.map((mod) => (
                    <div
                      key={mod.id}
                      className="rounded-lg bg-white/[0.05] hover:bg-white/[0.075] p-4 flex items-start gap-4 transition-all relative group"
                    >
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-black/20 flex items-center justify-center flex-shrink-0">
                        {mod.icon_url ? (
                          <img
                            src={mod.icon_url}
                            alt={mod.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className="w-8 h-8 text-white/30" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 pr-32">
                        <h3 className="font-semibold text-xs text-white truncate mb-1">{mod.title}</h3>
                        <p className="text-xs text-[#8b91a0] line-clamp-2 leading-relaxed mb-2.5">
                          {mod.description || 'Sin descripción disponible'}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8b91a0]">
                          <span className="flex items-center gap-1">
                            <User className="w-3.5 h-3.5 text-white/40" />
                            {mod.author}
                          </span>
                          <span className="flex items-center gap-1">
                            <DownloadIcon className="w-3.5 h-3.5 text-white/40" />
                            {mod.downloads?.toLocaleString() || 0} descargas
                          </span>
                          <span className="flex items-center gap-1">
                            <Star className="w-3.5 h-3.5 text-white/40" />
                            {mod.follows?.toLocaleString() || 0} seguidores
                          </span>
                          {mod.categories && mod.categories.length > 0 && (
                            <span className="flex items-center gap-1 text-white/60">
                              <Tag className="w-3.5 h-3.5 text-white/40" />
                              {mod.categories.slice(0, 2).join(', ')}
                            </span>
                          )}
                          {mod.game_versions && mod.game_versions.length > 0 && (
                            <span className="flex items-center gap-1 text-white/70">
                              <Gamepad2 className="w-3.5 h-3.5 text-white/40" />
                              {mod.game_versions.slice(0, 3).join(', ')}
                              {mod.game_versions.length > 3 && ` +${mod.game_versions.length - 3}`}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        onClick={() => loadModVersions(mod)}
                        className="absolute top-4 right-4 h-8 px-3.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.18] text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                      >
                        <List className="w-3.5 h-3.5" />
                        <span>Versiones</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : modSearchQuery.trim() ? (
                <div className="text-center py-16 text-[#8b91a0]">
                  <Search className="w-12 h-12 mx-auto mb-3 text-white/20" />
                  <p className="text-sm font-semibold text-white mb-1">No se encontraron mods para "{modSearchQuery}"</p>
                  <p className="text-xs">Intenta con otros términos de búsqueda</p>
                </div>
              ) : (
                <div className="text-center py-16 text-[#8b91a0]">
                  <Package className="w-12 h-12 mx-auto mb-3 text-white/20" />
                  <p className="text-sm font-semibold text-white mb-1">No se encontraron mods recomendados</p>
                  <p className="text-xs">Intenta buscar mods específicos o verifica tu conexión</p>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* Submodal de Versiones */}
      <AnimatePresence>
        {showVersionsModal && selectedMod && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0a0b0e]/90 backdrop-blur-md flex items-center justify-center z-60 p-4"
            onClick={() => setShowVersionsModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
              className="bg-[#17171b] rounded-lg shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between p-5 border-b border-white/10 bg-white/[0.075]">
                <div>
                  <h2 className="text-sm font-bold text-white tracking-tight">{selectedMod.title}</h2>
                  <p className="text-xs text-[#8b91a0] mt-0.5">Versiones para {instance?.version || instance?.minecraft_version} ({instance?.fabric ? 'Fabric' : 'Forge'})</p>
                </div>
                <button
                  onClick={() => setShowVersionsModal(false)}
                  className="w-7 h-7 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 p-5 bg-black/20 overflow-y-auto">
                {loadingVersions ? (
                  <div className="flex items-center justify-center py-16 text-[#8b91a0]">
                    <Loader2 className="w-7 h-7 animate-spin text-white/60 mr-2" />
                    <span className="text-xs">Cargando versiones...</span>
                  </div>
                ) : modVersions.length > 0 ? (
                  <div className="space-y-2">
                    {modVersions.map((version) => (
                      <div key={version.id} className="bg-white/[0.05] hover:bg-white/[0.075] rounded-lg p-3.5 flex items-center justify-between transition-all group">
                        <div className="flex-1 min-w-0 pr-4">
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-semibold text-xs text-white truncate">{version.version_number || version.fileName}</h3>
                            {version.releaseType !== undefined && (
                              <span className={`text-[10px] px-2 py-0.5 rounded-md font-semibold ${
                                version.releaseType === 1 ? 'bg-emerald-500/20 text-white' :
                                version.releaseType === 2 ? 'bg-amber-500/20 text-white' :
                                'bg-red-500/20 text-white'
                              }`}>
                                {version.releaseType === 1 ? 'Release' : version.releaseType === 2 ? 'Beta' : 'Alpha'}
                              </span>
                            )}
                          </div>
                          {version.fileDate && (
                            <p className="text-[11px] text-[#8b91a0]">
                              {new Date(version.fileDate).toLocaleDateString('es-ES', {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric'
                              })}
                            </p>
                          )}
                          {version.gameVersions && version.gameVersions.length > 0 && (
                            <p className="text-[10px] text-white/40 mt-0.5">
                              MC: {version.gameVersions.slice(0, 3).join(', ')}
                              {version.gameVersions.length > 3 && ` +${version.gameVersions.length - 3}`}
                            </p>
                          )}
                        </div>

                        <button
                          onClick={() => addModVersionToInstance(version)}
                          className="h-8 px-3.5 rounded-lg bg-[#4f9e79]/25 hover:bg-[#4f9e79]/35 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98] flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Agregar</span>
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-16 text-[#8b91a0]">
                    <Package className="w-12 h-12 mx-auto mb-3 text-white/20" />
                    <p className="text-sm font-semibold text-white mb-1">No hay versiones disponibles</p>
                    <p className="text-xs">No se encontraron versiones compatibles para esta instancia</p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </AnimatePresence>
  );
}
