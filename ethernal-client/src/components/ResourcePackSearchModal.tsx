import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Package, User, Download as DownloadIcon, Star, Gamepad2, Plus, Loader2, List, Search } from 'lucide-react';
import { useNotificationContext } from '../contexts/NotificationContext';

interface ResourcePackSearchModalProps {
  isOpen: boolean;
  instance: any | null;
  onClose: () => void;
  onAddResourcePack: (pack: any) => void;
  server: string;
  staffHeaders: Record<string, string>;
}

export default function ResourcePackSearchModal({ isOpen, instance, onClose, onAddResourcePack, server, staffHeaders }: ResourcePackSearchModalProps) {
  const { addNotification } = useNotificationContext();
  const [packSearchQuery, setPackSearchQuery] = useState('');
  const [packSearchResults, setPackSearchResults] = useState<any[]>([]);
  const [packSearchLoading, setPackSearchLoading] = useState(false);
  const [searchSource, setSearchSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [selectedPack, setSelectedPack] = useState<any | null>(null);
  const [packVersions, setPackVersions] = useState<any[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [showVersionsModal, setShowVersionsModal] = useState(false);

  const searchResourcePacks = async (forcePopular = false) => {
    const shouldShowPopular = forcePopular || !packSearchQuery.trim();

    setPackSearchLoading(true);
    try {
      const gameVersion = instance?.version ? `&gameVersion=${encodeURIComponent(instance.version)}` : '';

      const queryParam = shouldShowPopular ? '' : `&query=${encodeURIComponent(packSearchQuery)}`;
      const response = await fetch(`${server}/api/resourcepacks/search?limit=20&source=${searchSource}${queryParam}${gameVersion}`);

      if (response.ok) {
        const data = await response.json();
        setPackSearchResults(data.hits || []);
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        console.error('Error buscando resource packs:', response.status, errorData);
        addNotification({ title: `Error buscando resource packs: ${errorData.error || response.statusText}`, type: 'error' });
        setPackSearchResults([]);
      }
    } catch (error) {
      console.error('Error buscando resource packs:', error);
      addNotification({ title: `Error de conexión: ${error instanceof Error ? error.message : String(error)}`, type: 'error' });
      setPackSearchResults([]);
    } finally {
      setPackSearchLoading(false);
    }
  };

  const loadPackVersions = async (pack: any) => {
    if (!instance) return;

    setSelectedPack(pack);
    setLoadingVersions(true);
    setShowVersionsModal(true);

    try {
      const gameVersion = instance.version;
      const packSource = pack.source || 'modrinth';

      if (packSource === 'curseforge') {
        const filesUrl = `${server}/api/mods/${pack.curseforge_id || pack.id}/files?gameVersion=${gameVersion}&source=curseforge`;
        const filesResponse = await fetch(filesUrl);

        if (!filesResponse.ok) {
          const errorData = await filesResponse.json();
          throw new Error(errorData.error || `Error obteniendo archivos del resource pack de CurseForge: ${filesResponse.status}`);
        }

        const files = await filesResponse.json();
        const downloadableFiles = files.filter((f: any) => f.downloadUrl && f.downloadUrl !== '');

        if (downloadableFiles.length === 0) {
          throw new Error('Este resource pack no permite descarga de terceros. Por favor, descárgalo manualmente desde CurseForge.');
        }

        setPackVersions(downloadableFiles.map((f: any) => ({
          id: f.id.toString(),
          version_number: f.version_number || f.fileName,
          fileName: f.fileName,
          fileDate: f.fileDate,
          gameVersions: f.gameVersions || [],
          releaseType: f.releaseType
        })));
      } else {
        const versionsResponse = await fetch(`${server}/api/mods/${pack.id}/versions?gameVersion=${gameVersion}`);

        if (!versionsResponse.ok) {
          throw new Error(`Error obteniendo versiones del resource pack: ${versionsResponse.status}`);
        }

        const versions = await versionsResponse.json();

        if (!versions || versions.length === 0) {
          throw new Error(`No se encontraron versiones compatibles del resource pack para ${gameVersion}`);
        }

        setPackVersions(versions);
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
    if (isOpen && instance) {
      const loadPopularPacks = async () => {
        setPackSearchLoading(true);
        try {
          const gameVersion = instance?.version ? `&gameVersion=${encodeURIComponent(instance.version)}` : '';

          const response = await fetch(`${server}/api/resourcepacks/search?limit=20&source=${searchSource}${gameVersion}`);

          if (response.ok) {
            const data = await response.json();
            setPackSearchResults(data.hits || []);
          } else {
            const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
            console.error('Error cargando resource packs populares:', response.status, errorData);
            setPackSearchResults([]);
          }
        } catch (error) {
          console.error('Error cargando resource packs populares:', error);
          setPackSearchResults([]);
        } finally {
          setPackSearchLoading(false);
        }
      };

      loadPopularPacks();
    } else if (!isOpen) {
      setPackSearchQuery('');
      setPackSearchResults([]);
    }
  }, [isOpen, instance, searchSource]);

  const handleAddResourcePack = async (pack: any, version?: any) => {
    if (!instance || !pack) return;

    try {
      const gameVersion = instance.version;
      const packSource = pack.source || 'modrinth';

      if (!version) {
        addNotification({ title: 'Por favor, selecciona una versión del resource pack', type: 'error' });
        return;
      }

      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/resourcepacks/download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...staffHeaders
        },
        body: JSON.stringify({
          packId: pack.id,
          versionId: version.id,
          gameVersion: gameVersion,
          source: packSource
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Error del servidor: ${response.status}`);
      }

      await response.json();

      onAddResourcePack({ ...pack, selectedVersion: version });
      setShowVersionsModal(false);
      setSelectedPack(null);

    } catch (error) {
      console.error('Error agregando resource pack:', error);
      addNotification({ title: `Error agregando resource pack: ${error instanceof Error ? error.message : String(error)}`, type: 'error' });
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0b0e]/85 backdrop-blur-md p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 12 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="bg-[#131315] border border-white/10 rounded-lg shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-6 border-b border-white/10 bg-[#1a1a1d]">
            <div>
              <h2 className="text-lg font-bold text-white tracking-tight">Buscar Resource Packs</h2>
              <p className="text-xs text-[#8b91a0] mt-0.5">Explora y añade resource packs compatibles a tu instancia</p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-[#222225] hover:bg-[#2c2c31] border border-white/10 text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search Bar & Filters */}
          <div className="p-6 pb-4 bg-[#131315] flex items-center gap-3 border-b border-white/5">
            <div className="flex-1 flex items-center gap-2 bg-[#1a1a1d] border border-white/10 focus-within:border-[#3e90ff] rounded-lg px-3 py-1.5 transition-all">
              <Search className="w-4 h-4 text-[#8b91a0] flex-shrink-0" />
              <input
                type="text"
                placeholder="Buscar resource packs..."
                value={packSearchQuery}
                onChange={(e) => setPackSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    searchResourcePacks();
                  }
                }}
                className="bg-transparent text-xs text-white placeholder-[#8b91a0] focus:outline-none w-full"
              />
            </div>

            <button
              onClick={() => searchResourcePacks()}
              disabled={packSearchLoading}
              className="py-2 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] disabled:opacity-50 text-white font-medium text-xs flex items-center gap-2 transition-colors cursor-pointer shadow-md active:scale-[0.98]"
            >
              {packSearchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>Buscar</span>
            </button>

            <div className="flex items-center gap-1 bg-[#1a1a1d] border border-white/10 rounded-lg p-1">
              <button
                onClick={() => {
                  setSearchSource('modrinth');
                  setPackSearchResults([]);
                }}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  searchSource === 'modrinth'
                    ? 'bg-[#3e90ff]/20 text-[#3e90ff] border border-[#3e90ff]/30'
                    : 'text-[#8b91a0] hover:text-white'
                }`}
              >
                Modrinth
              </button>
              <button
                onClick={() => {
                  setSearchSource('curseforge');
                  setPackSearchResults([]);
                }}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  searchSource === 'curseforge'
                    ? 'bg-amber-500/20 text-[#c9a765] border border-amber-500/30'
                    : 'text-[#8b91a0] hover:text-white'
                }`}
              >
                CurseForge
              </button>
            </div>
          </div>

          {/* Results list */}
          <div className="flex-1 p-6 bg-[#0e0e10] overflow-y-auto">
            {packSearchLoading ? (
              <div className="text-center py-16">
                <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3 text-[#3e90ff]" />
                <div className="text-xs text-[#8b91a0]">Buscando resource packs...</div>
              </div>
            ) : packSearchResults.length === 0 ? (
              <div className="text-center py-16 text-[#8b91a0]">
                <Package className="w-12 h-12 mx-auto mb-3 text-white/20" />
                <div className="text-sm font-semibold text-white mb-1">No se encontraron resource packs</div>
                <div className="text-xs">
                  {packSearchQuery ? 'Intenta con otros términos de búsqueda' : 'Escribe algo para buscar'}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {packSearchResults.map((pack) => (
                  <div
                    key={pack.id}
                    className="rounded-lg border border-white/10 hover:border-white/20 bg-[#131315] hover:bg-[#1a1a1d] p-4 flex items-start gap-4 transition-all relative group"
                  >
                    <div className="w-16 h-16 rounded-lg overflow-hidden bg-[#0e0e10] border border-white/10 flex items-center justify-center flex-shrink-0">
                      {pack.icon_url ? (
                        <img
                          src={pack.icon_url}
                          alt={pack.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package className="w-8 h-8 text-white/30" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0 pr-32">
                      <h3 className="font-semibold text-xs text-white truncate mb-1">{pack.title}</h3>
                      <p className="text-xs text-[#8b91a0] line-clamp-2 leading-relaxed mb-2.5">
                        {pack.description || 'Sin descripción disponible'}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8b91a0]">
                        <span className="flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-white/40" />
                          {pack.author}
                        </span>
                        <span className="flex items-center gap-1">
                          <DownloadIcon className="w-3.5 h-3.5 text-white/40" />
                          {pack.downloads?.toLocaleString() || 0} descargas
                        </span>
                        <span className="flex items-center gap-1">
                          <Star className="w-3.5 h-3.5 text-white/40" />
                          {pack.follows?.toLocaleString() || 0} seguidores
                        </span>
                        {pack.game_versions && pack.game_versions.length > 0 && (
                          <span className="flex items-center gap-1 text-white/70">
                            <Gamepad2 className="w-3.5 h-3.5 text-white/40" />
                            {pack.game_versions.slice(0, 3).join(', ')}
                            {pack.game_versions.length > 3 && ` +${pack.game_versions.length - 3}`}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() => loadPackVersions(pack)}
                      className="absolute top-4 right-4 py-2 px-3.5 rounded-lg bg-[#222225] hover:bg-[#2c2c31] border border-white/10 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98]"
                    >
                      <List className="w-3.5 h-3.5" />
                      <span>Versiones</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </motion.div>

        {/* Versions Submodal */}
        <AnimatePresence>
          {showVersionsModal && selectedPack && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-60 flex items-center justify-center bg-[#0a0b0e]/90 backdrop-blur-md p-4"
              onClick={() => {
                setShowVersionsModal(false);
                setSelectedPack(null);
              }}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="bg-[#131315] border border-white/10 rounded-lg shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden"
              >
                <div className="flex items-center justify-between p-5 border-b border-white/10 bg-[#1a1a1d]">
                  <div>
                    <h3 className="text-sm font-bold text-white tracking-tight">Versiones de {selectedPack.title}</h3>
                    <p className="text-xs text-[#8b91a0] mt-0.5">Selecciona la versión a descargar</p>
                  </div>
                  <button
                    onClick={() => {
                      setShowVersionsModal(false);
                      setSelectedPack(null);
                    }}
                    className="w-7 h-7 rounded-lg bg-[#222225] hover:bg-[#2c2c31] border border-white/10 text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 p-5 bg-[#0e0e10] overflow-y-auto">
                  {loadingVersions ? (
                    <div className="text-center py-12">
                      <Loader2 className="w-7 h-7 animate-spin mx-auto mb-2 text-[#3e90ff]" />
                      <div className="text-xs text-[#8b91a0]">Cargando versiones...</div>
                    </div>
                  ) : packVersions.length === 0 ? (
                    <div className="text-center py-12 text-xs text-[#8b91a0]">
                      No se encontraron versiones compatibles
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {packVersions.map((version) => (
                        <button
                          key={version.id}
                          onClick={() => handleAddResourcePack(selectedPack, version)}
                          className="w-full bg-[#131315] hover:bg-[#1a1a1d] border border-white/10 hover:border-white/20 rounded-lg p-3.5 text-left transition-all flex items-center justify-between group cursor-pointer"
                        >
                          <div>
                            <div className="font-semibold text-xs text-white group-hover:text-[#3e90ff] transition-colors">
                              {version.version_number || version.fileName}
                            </div>
                            {version.gameVersions && version.gameVersions.length > 0 && (
                              <div className="text-[11px] text-[#8b91a0] mt-0.5">
                                MC: {version.gameVersions.join(', ')}
                              </div>
                            )}
                            {version.fileDate && (
                              <div className="text-[10px] text-white/40 mt-0.5">
                                {new Date(version.fileDate).toLocaleDateString()}
                              </div>
                            )}
                          </div>
                          <div className="w-7 h-7 rounded-lg bg-[#222225] group-hover:bg-[#3e90ff] text-[#8b91a0] group-hover:text-white border border-white/10 group-hover:border-[#3e90ff] flex items-center justify-center transition-colors">
                            <Plus className="w-4 h-4" />
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  );
}
