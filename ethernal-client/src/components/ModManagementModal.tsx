import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Package, Plus, Upload, Search, Info, Trash2, Loader2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useNotificationContext } from '../contexts/NotificationContext';
import { confirm } from '@tauri-apps/plugin-dialog';
import { uploadModFile, UploadError, CHUNKED_UPLOAD_THRESHOLD, MAX_MOD_SIZE } from '../utils/upload';

interface ModManagementModalProps {
  isOpen: boolean;
  instance: any | null;
  onClose: () => void;
  onOpenModSearch: () => void;
  server: string;
  staffHeaders: Record<string, string>;
  userRole?: string;
}

export default function ModManagementModal({ isOpen, instance, onClose, onOpenModSearch, server, staffHeaders, userRole }: ModManagementModalProps) {
  const { t } = useLanguage();
  const { addNotification } = useNotificationContext();
  const [instanceMods, setInstanceMods] = useState<any[]>([]);
  const [loadingInstanceMods, setLoadingInstanceMods] = useState(false);
  const [uploadedModFiles, setUploadedModFiles] = useState<FileList | null>(null);
  const [uploadedTexturePackFiles, setUploadedTexturePackFiles] = useState<FileList | null>(null);
  const [uploadedShaderPackFiles, setUploadedShaderPackFiles] = useState<FileList | null>(null);
  const [uploadingMods, setUploadingMods] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);

  const loadInstanceMods = async (instanceId: string) => {
    setLoadingInstanceMods(true);
    try {
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instanceId)}/mods`, { headers: staffHeaders });
      if (response.ok) {
        const data = await response.json();
        setInstanceMods(data.mods || []);
      } else {
        console.error('Error cargando mods de la instancia:', response.status);
        setInstanceMods([]);
      }
    } catch (error) {
      console.error('Error cargando mods de la instancia:', error);
      setInstanceMods([]);
    } finally {
      setLoadingInstanceMods(false);
    }
  };

  const deleteModFromInstance = async (instanceId: string, modName: string) => {
    const isConfirmed = await confirm(`¿Estás seguro de que deseas eliminar el mod ${modName}?`, { title: 'Eliminar Mod', kind: 'warning' });
    if (!isConfirmed) {
      return;
    }

    try {
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instanceId)}/mods/${encodeURIComponent(modName)}`, {
        method: 'DELETE',
        headers: staffHeaders
      });

      if (response.ok) {
        const result = await response.json();
        // Recargar la lista de mods
        await loadInstanceMods(instanceId);

        if (result.deletedMod) {
          addNotification({ title: `${t('instanceList.modDeletedSuccessfully').replace('{name}', result.deletedMod.name)}`, type: 'success' });
        } else {
          addNotification({ title: t('instancePage.modDeleted'), type: 'success' });
        }
      } else {
        const errorData = await response.json();
        addNotification({ title: `Error eliminando mod: ${errorData.error || response.statusText}`, type: 'error' });
      }
    } catch (error) {
      console.error('Error eliminando mod:', error);
      addNotification({ title: `Error eliminando mod: ${error}`, type: 'error' });
    }
  };

  // Función no utilizada - comentada para evitar warnings
  /*
  const syncModsWithServer = async (instanceId: string) => {
    if (!confirm('¿Sincronizar mods con el servidor? Esto eliminará todos los mods que no estén en la lista del servidor y descargará los mods del servidor al cliente local.')) return;
    
    try {
      // Enviar la lista actual de mods al servidor para sincronización
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instanceId)}/mods/sync`, {
        method: 'POST',
        headers: {
          ...staffHeaders,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          serverMods: instanceMods
        })
      });
      
      if (response.ok) {
        const result = await response.json();
        console.log('Mods sincronizados en servidor:', result);
        
        // Descargar mods del servidor al cliente local usando método directo
        try {
          
          // Obtener el username del header creator
          const username = staffHeaders['x-staff'] || 'system';
          
          // Importar invoke dinámicamente
          const { invoke } = await import('@tauri-apps/api/core');
          
          // Usar método directo que es más confiable
          try {
            await invoke('download_mods_direct_command', { 
              instanceId: instanceId,
              username: username
            });
        } catch (directError) {
          console.warn('Método directo falló, intentando método con bundle...', directError);
            // Si el método directo falla, intentar el método con bundle
            await invoke('download_instance_mods', { 
              instanceId: instanceId,
              username: username
            });
        }
      } catch (downloadError) {
        console.error('Error descargando mods al cliente local:', downloadError);
          alert('Sincronización del servidor completada, pero hubo un error descargando los mods localmente. Se descargarán automáticamente al lanzar la instancia.');
        }
        
        // Recargar la lista de mods
        await loadInstanceMods(instanceId);
        
        // Mostrar información de los mods eliminados
        if (result.deletedMods && result.deletedMods.length > 0) {
          const deletedNames = result.deletedMods.map((mod: any) => mod.name).join(', ');
          alert(`Sincronización completada\nMods eliminados (${result.deletedCount}): ${deletedNames}\nMods descargados al cliente local exitosamente.`);
        } else {
          alert('Sincronización completada\nNo se eliminaron mods\nMods descargados al cliente local exitosamente.');
        }
      } else {
        const errorData = await response.json();
        alert(`Error sincronizando mods: ${errorData.error || response.statusText}`);
      }
    } catch (error) {
      console.error('Error sincronizando mods:', error);
      alert(`Error sincronizando mods: ${error}`);
    }
  };
  */

  const uploadModFiles = async () => {
    if (!uploadedModFiles || !instance) return;

    setUploadingMods(true);
    try {
      const files = Array.from(uploadedModFiles);
      // El servidor acepta hasta 500MB por archivo. Los >90MB van por chunks
      // (Cloudflare rechaza cuerpos >100MB en el edge con un 413 sin cabeceras
      // CORS y el navegador lo reporta como error CORS), así que ya no hace
      // falta el aviso de 50MB que había antes.
      const tooBigFiles = files.filter(f => f.size > MAX_MOD_SIZE);
      if (tooBigFiles.length > 0) {
        const names = tooBigFiles.map(f => `${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)`).join('\n');
        alert(`Estos archivos superan el límite de 500MB del servidor y no se subirán:\n\n${names}`);
      }
      const uploadableFiles = files.filter(f => f.size <= MAX_MOD_SIZE);

      let totalUploaded = 0;
      let totalFailed = tooBigFiles.length;
      const errors: string[] = tooBigFiles.map(f => `${f.name}: supera el límite de 500MB del servidor`);

      for (let i = 0; i < uploadableFiles.length; i++) {
        const file = uploadableFiles[i];

        // Agregar un delay entre subidas para evitar saturar el servidor
        if (i > 0) {
          await new Promise(resolve => setTimeout(resolve, 300)); // 300ms delay entre subidas
        }

        let retries = 5;
        let success = false;

        while (retries > 0 && !success) {
          try {
            // staffHeaders completos: el server exige Authorization: Bearer
            // (getAuthenticatedUser); antes solo se reenviaban x-staff y
            // x-user-uuid y la subida fallaba con 401.
            const headers: Record<string, string> = { ...staffHeaders };

            setUploadProgress(`Subiendo ${file.name} (${i + 1}/${uploadableFiles.length})...`);
            const result = await uploadModFile(server, instance.id, file, headers, (fraction) => {
              if (file.size > CHUNKED_UPLOAD_THRESHOLD) {
                setUploadProgress(`Subiendo ${file.name} (${i + 1}/${uploadableFiles.length}): ${Math.round(fraction * 100)}%`);
              }
            });

            totalUploaded += result.count;
            success = true;
          } catch (error: any) {
            console.error(`Error subiendo ${file.name} (intentos restantes: ${retries - 1}):`, error);

            // 4xx = error definitivo (tamaño, permisos, sesión expirada), no reintentar
            const isDefinitive = error instanceof UploadError &&
              error.status !== undefined && error.status >= 400 && error.status < 500;

            if (retries === 1 || isDefinitive) {
              errors.push(`${file.name}: ${error.message || 'Error desconocido'}`);
              totalFailed++;
              success = true;
            } else {
              // Reintentar con delay exponencial más largo (1s, 2s, 3s, 4s)
              retries--;
              const delay = 1000 * (6 - retries);
              await new Promise(resolve => setTimeout(resolve, delay));
            }
          }
        }
      }

      if (totalUploaded > 0) {
        await loadInstanceMods(instance.id);
      }

      setUploadedModFiles(null);

      if (totalFailed === 0) {
        addNotification({ title: `${totalUploaded} mod(s) subido(s) exitosamente`, type: 'success' });
      } else if (totalUploaded > 0) {
        addNotification({ title: `${totalUploaded} mod(s) subido(s) exitosamente`, type: 'success' });
        addNotification({ title: `${totalFailed} mod(s) fallaron al subir`, type: 'error' });
      } else {
        addNotification({ title: `Error subiendo mods: ${errors[0] || 'Error desconocido'}`, type: 'error' });
      }
    } catch (error: any) {
      console.error('Error subiendo mods:', error);
      addNotification({ title: `Error subiendo mods: ${error.message || error}`, type: 'error' });
    } finally {
      setUploadingMods(false);
      setUploadProgress(null);
    }
  };

  const uploadTexturePackFiles = async () => {
    if (!uploadedTexturePackFiles || !instance) return;

    try {
      const files = Array.from(uploadedTexturePackFiles);
      let totalUploaded = 0;
      let totalFailed = 0;
      const errors: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const formData = new FormData();
          formData.append('files', file);

          // staffHeaders completos: el server exige Authorization: Bearer
          // (antes solo se reenviaban x-staff/x-user-uuid → 401).
          const headers: Record<string, string> = { ...staffHeaders };

          const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/files/texturepacks`, {
            method: 'POST',
            headers: headers,
            body: formData
          });

          if (!response.ok) {
            let errorMessage = `Error ${response.status}: ${response.statusText}`;
            try {
              const errorData = await response.json();
              errorMessage = errorData.error || errorData.details || errorMessage;
            } catch {
              const errorText = await response.text();
              if (errorText) errorMessage = errorText;
            }

            if (response.status === 413) {
              errors.push(`${file.name}: Archivo demasiado grande (${(file.size / 10240 / 10240).toFixed(2)} MB)`);
            } else {
              errors.push(`${file.name}: ${errorMessage}`);
            }
            totalFailed++;
            continue;
          }

          const result = await response.json();
          totalUploaded += result.count || 1;
        } catch (error: any) {
          console.error(`Error subiendo ${file.name}:`, error);
          errors.push(`${file.name}: ${error.message || 'Error desconocido'}`);
          totalFailed++;
        }
      }

      setUploadedTexturePackFiles(null);

      if (totalFailed === 0) {
        addNotification({ title: `${totalUploaded} texture pack(s) subido(s) exitosamente`, type: 'success' });
      } else if (totalUploaded > 0) {
        addNotification({ title: `${totalUploaded} texture pack(s) subido(s) exitosamente`, type: 'success' });
        addNotification({ title: `${totalFailed} fallaron`, type: 'error' });
      } else {
        addNotification({ title: `Error subiendo texture packs: ${errors[0] || 'Error desconocido'}`, type: 'error' });
      }
    } catch (error: any) {
      console.error('Error subiendo texture packs:', error);
      addNotification({ title: `Error subiendo texture packs: ${error.message || error}`, type: 'error' });
    }
  };

  const uploadShaderPackFiles = async () => {
    if (!uploadedShaderPackFiles || !instance) return;

    try {
      const files = Array.from(uploadedShaderPackFiles);
      let totalUploaded = 0;
      let totalFailed = 0;
      const errors: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const formData = new FormData();
          formData.append('files', file);

          // staffHeaders completos: el server exige Authorization: Bearer
          // (antes solo se reenviaban x-staff/x-user-uuid → 401).
          const headers: Record<string, string> = { ...staffHeaders };

          const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/files/shaderpacks`, {
            method: 'POST',
            headers: headers,
            body: formData
          });

          if (!response.ok) {
            let errorMessage = `Error ${response.status}: ${response.statusText}`;
            try {
              const errorData = await response.json();
              errorMessage = errorData.error || errorData.details || errorMessage;
            } catch {
              const errorText = await response.text();
              if (errorText) errorMessage = errorText;
            }

            if (response.status === 413) {
              errors.push(`${file.name}: Archivo demasiado grande (${(file.size / 1024 / 1024).toFixed(2)} MB)`);
            } else {
              errors.push(`${file.name}: ${errorMessage}`);
            }
            totalFailed++;
            continue;
          }

          const result = await response.json();
          totalUploaded += result.count || 1;
        } catch (error: any) {
          console.error(`Error subiendo ${file.name}:`, error);
          errors.push(`${file.name}: ${error.message || 'Error desconocido'}`);
          totalFailed++;
        }
      }

      setUploadedShaderPackFiles(null);

      if (totalFailed === 0) {
        addNotification({ title: `${totalUploaded} shader pack(s) subido(s) exitosamente`, type: 'success' });
      } else if (totalUploaded > 0) {
        addNotification({ title: `${totalUploaded} shader pack(s) subido(s) exitosamente`, type: 'success' });
        addNotification({ title: `${totalFailed} fallaron`, type: 'error' });
      } else {
        addNotification({ title: `Error subiendo shader packs: ${errors[0] || 'Error desconocido'}`, type: 'error' });
      }
    } catch (error: any) {
      console.error('Error subiendo shader packs:', error);
      addNotification({ title: `Error subiendo shader packs: ${error.message || error}`, type: 'error' });
    }
  };

  useEffect(() => {
    if (isOpen && instance) {
      loadInstanceMods(instance.id);
    }
  }, [isOpen, instance]);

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
            className="bg-[#17171b] rounded-lg shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/10 bg-white/[0.075]">
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">{t('modManagement.title')} — {instance.name}</h2>
                <p className="text-xs text-[#8b91a0] mt-0.5">Gestiona y añade mods, texture packs y shader packs</p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={onOpenModSearch}
                  className="py-2 px-3.5 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer active:scale-[0.98] shadow-md"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Explorar Mods</span>
                </button>
                <button
                  onClick={onClose}
                  className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 p-6 bg-black/20 overflow-hidden flex flex-col">
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 flex-1 overflow-hidden">

                {/* Panel izquierdo: Mods actuales */}
                <div className="flex flex-col space-y-3 overflow-hidden">
                  <div className="flex items-center justify-between flex-shrink-0">
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                      <Package className="w-4 h-4 text-[#3e90ff]" />
                      <span>Mods actuales ({instanceMods.length})</span>
                    </h3>
                    <div className="flex items-center gap-2">
                      {instanceMods.length > 0 && (
                        <div className="text-xs text-[#8b91a0]">
                          {instanceMods.filter(mod => mod.isJar).length} {t('instanceList.jar')} • {instanceMods.filter(mod => !mod.isJar).length} {t('instanceList.otherMods')}
                        </div>
                      )}
                    </div>
                  </div>

                  {loadingInstanceMods ? (
                    <div className="bg-white/[0.05] rounded-lg p-12 text-center flex-1 flex flex-col items-center justify-center">
                      <Loader2 className="w-8 h-8 animate-spin mb-3 text-[#3e90ff]" />
                      <p className="text-xs text-[#8b91a0]">Cargando mods...</p>
                    </div>
                  ) : instanceMods.length > 0 ? (
                    <div className="space-y-2.5 overflow-y-auto flex-1 pr-1 custom-scrollbar">
                      {instanceMods.map((mod, index) => (
                        <div key={index} className="bg-white/[0.05] hover:bg-white/[0.075] rounded-lg p-3.5 flex items-center justify-between gap-4 transition-all">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <div className="font-semibold text-xs text-white truncate">
                                {mod.name}
                              </div>
                              {mod.isJar && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md font-semibold bg-emerald-500/20 text-white flex-shrink-0">
                                  JAR
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8b91a0] space-y-0.5">
                              <div className="truncate text-white/40">Ruta: {mod.path}</div>
                              <div className="flex items-center gap-4 text-white/60">
                                <span>Tamaño: {mod.sizeFormatted}</span>
                                <span>Modificado: {mod.lastModifiedFormatted}</span>
                              </div>
                            </div>
                          </div>

                          <button
                            onClick={() => deleteModFromInstance(instance.id, mod.originalName || mod.name)}
                            className="py-1.5 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-white hover:text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98] flex-shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('instanceList.remove')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-white/[0.05] rounded-lg p-12 text-center flex-1 flex flex-col items-center justify-center text-[#8b91a0]">
                      <Package className="w-12 h-12 mx-auto mb-3 text-white/20" />
                      <p className="text-sm font-semibold text-white mb-1">No hay mods en esta instancia</p>
                      <p className="text-xs">Agrega mods usando las opciones del panel derecho</p>
                    </div>
                  )}
                </div>

                {/* Panel derecho: Agregar mods */}
                <div className="flex flex-col space-y-3.5 overflow-y-auto pr-1 custom-scrollbar">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <Plus className="w-4 h-4 text-[#3e90ff]" />
                    <span>Agregar elementos</span>
                  </h3>

                  {/* Opción 1: Subir archivos JAR - Solo para administradores */}
                  {userRole === 'admin' && (
                    <div className="bg-white/[0.05] rounded-lg p-4 space-y-3">
                      <h4 className="font-semibold text-xs text-white flex items-center gap-2">
                        <Upload className="w-4 h-4 text-[#3e90ff]" />
                        <span>Subir archivos JAR</span>
                      </h4>
                      <div className="space-y-2.5">
                        <input
                          type="file"
                          multiple
                          accept=".jar"
                          onChange={(e) => setUploadedModFiles(e.target.files)}
                          className="w-full text-xs text-[#8b91a0] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-white/[0.11] file:text-white hover:file:bg-white/[0.15] file:cursor-pointer"
                        />
                        {uploadedModFiles && uploadedModFiles.length > 0 && (
                          <div className="text-[11px] text-[#6fae8f] font-medium">
                            {uploadedModFiles.length} archivo(s) seleccionado(s)
                          </div>
                        )}

                        <button
                          onClick={uploadModFiles}
                          disabled={!uploadedModFiles || uploadedModFiles.length === 0 || uploadingMods}
                          className="py-2 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] disabled:opacity-50 text-white font-semibold text-xs w-full flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                        >
                          {uploadingMods ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                          <span>{uploadingMods ? (uploadProgress || 'Subiendo...') : 'Subir mods'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Opción 2: Buscar mods */}
                  <div className="bg-white/[0.05] rounded-lg p-4 space-y-2.5">
                    <h4 className="font-semibold text-xs text-white flex items-center gap-2">
                      <Search className="w-4 h-4 text-[#3e90ff]" />
                      <span>Buscar en línea</span>
                    </h4>
                    <p className="text-xs text-[#8b91a0] leading-relaxed">
                      Busca y descarga mods compatibles desde Modrinth o CurseForge
                    </p>
                    <button
                      onClick={() => {
                        onOpenModSearch();
                        onClose();
                      }}
                      className="py-2 px-4 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white font-medium text-xs w-full flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Explorar repositorio</span>
                    </button>
                  </div>

                  {/* Opción 3: Subir Texture Packs */}
                  <div className="bg-white/[0.05] rounded-lg p-4 space-y-3">
                    <h4 className="font-semibold text-xs text-white flex items-center gap-2">
                      <Package className="w-4 h-4 text-[#9b82c2]" />
                      <span>Subir Texture Packs</span>
                    </h4>
                    <div className="space-y-2.5">
                      <input
                        type="file"
                        multiple
                        accept=".zip,.mcpack"
                        onChange={(e) => setUploadedTexturePackFiles(e.target.files)}
                        className="w-full text-xs text-[#8b91a0] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-white/[0.11] file:text-white hover:file:bg-white/[0.15] file:cursor-pointer"
                      />
                      {uploadedTexturePackFiles && uploadedTexturePackFiles.length > 0 && (
                        <div className="text-[11px] text-[#6fae8f] font-medium">
                          {uploadedTexturePackFiles.length} pack(s) seleccionado(s)
                        </div>
                      )}
                      <button
                        onClick={uploadTexturePackFiles}
                        disabled={!uploadedTexturePackFiles || uploadedTexturePackFiles.length === 0}
                        className="py-2 px-4 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 disabled:opacity-50 text-white hover:text-white font-semibold text-xs w-full flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Subir texture packs</span>
                      </button>
                    </div>
                  </div>

                  {/* Opción 4: Subir Shader Packs */}
                  <div className="bg-white/[0.05] rounded-lg p-4 space-y-3">
                    <h4 className="font-semibold text-xs text-white flex items-center gap-2">
                      <Package className="w-4 h-4 text-[#bd9a55]" />
                      <span>Subir Shader Packs</span>
                    </h4>
                    <div className="space-y-2.5">
                      <input
                        type="file"
                        multiple
                        accept=".zip"
                        onChange={(e) => setUploadedShaderPackFiles(e.target.files)}
                        className="w-full text-xs text-[#8b91a0] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-white/[0.11] file:text-white hover:file:bg-white/[0.15] file:cursor-pointer"
                      />
                      {uploadedShaderPackFiles && uploadedShaderPackFiles.length > 0 && (
                        <div className="text-[11px] text-[#6fae8f] font-medium">
                          {uploadedShaderPackFiles.length} shader(s) seleccionado(s)
                        </div>
                      )}
                      <button
                        onClick={uploadShaderPackFiles}
                        disabled={!uploadedShaderPackFiles || uploadedShaderPackFiles.length === 0}
                        className="py-2 px-4 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 disabled:opacity-50 text-white hover:text-white font-semibold text-xs w-full flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Subir shader packs</span>
                      </button>
                    </div>
                  </div>

                  {/* Información adicional */}
                  <div className="bg-white/[0.075] rounded-lg p-4 space-y-2 text-xs text-[#8b91a0]">
                    <div className="font-semibold text-white flex items-center gap-2">
                      <Info className="w-3.5 h-3.5 text-[#3e90ff]" />
                      <span>Información de compatibilidad</span>
                    </div>
                    <ul className="space-y-1 text-[11px] leading-relaxed">
                      <li>• Mods: carpeta <code className="bg-black/20 px-1.5 py-0.5 rounded text-white/90">mods/</code> (.jar)</li>
                      <li>• Texture packs: <code className="bg-black/20 px-1.5 py-0.5 rounded text-white/90">resourcepacks/</code> (.zip, .mcpack)</li>
                      <li>• Shader packs: <code className="bg-black/20 px-1.5 py-0.5 rounded text-white/90">shaderpacks/</code> (.zip)</li>
                      <li>• Minecraft: <span className="text-[#3e90ff] font-semibold">{instance.version}</span></li>
                      {instance.fabric && <li>• Cargador: <span className="text-[#5fa07f] font-semibold">Fabric</span></li>}
                    </ul>
                  </div>

                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
