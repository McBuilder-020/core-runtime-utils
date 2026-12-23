import { invoke } from '@tauri-apps/api/core';
import { isLowEffects, canUseVideo } from '../utils/renderProfile';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useLanguage } from '../contexts/LanguageContext';
import { useNotificationContext } from '../contexts/NotificationContext';
import { useDiscordRPC } from '../hooks/useDiscordRPC';
import { uploadModFile } from '../utils/upload';
import { useHalloween } from '../utils/halloween';

import {
  Play,
  FolderOpen,
  Package,
  Search,
  Trash2,
  X,
  Plus,
  User,
  Download as DownloadIcon,
  Star,
  Tag,
  Gamepad2,
  Loader2,
  Upload,
  Info
} from 'lucide-react';

export const globalImageCache = new Map<string, string>();
const globalImageLoadedCache = new Set<string>();
// Detecta si el banner de la instancia es un video (mp4) → render <video> en vez de <img>.
const isVideoUrl = (u?: string): boolean => !!u && (/\.mp4(\?|#|$)/i.test(u) || u.startsWith('data:video'));

interface InstanceListProps {
  instances: any[];
  staffHeaders: Record<string, string>;
  onChanged: () => void;
  server: string;
  onEditInstance: (instance: any) => void;
  onOpenModSearch: (instance: any) => void;
  onOpenModManagement: (instance: any) => void;
  userRole?: string;
  canEditAll?: boolean;
  user?: any;
  searchQuery?: string;
  filterMode?: 'all' | 'whitelisted' | 'not-whitelisted';
  isRefreshing?: boolean;
  layoutMode?: 'original' | 'minimal' | 'cards' | 'list' | 'dashboard';
  onShowDownloadModal: (show: boolean, progress: number, status: 'downloading' | 'completed' | 'error', message: string, instanceId?: string) => void;
  onInstanceClick?: (instance: any, cardInfo?: { x: number; y: number; width: number; height: number }, autoPlay?: boolean) => void;
  onInstanceLaunched?: (instanceId: string) => void;
  /** Hay un lanzamiento en curso (pantalla de carga o tarjeta mini). El backend tiene un solo
   *  ABORT_FLAG global, así que no se puede lanzar una segunda instancia a la vez. */
  launchBusy?: boolean;
}

export default function InstanceList({ instances, staffHeaders, onChanged, server, onEditInstance, onOpenModSearch, onOpenModManagement: _onOpenModManagement, userRole, canEditAll, user, searchQuery = '', filterMode = 'all', layoutMode: _layoutMode = 'original', onShowDownloadModal, onInstanceClick, onInstanceLaunched, launchBusy = false }: InstanceListProps) {
  const { t } = useLanguage();
  const { addNotification } = useNotificationContext();
  const discordRPC = useDiscordRPC();
  const { isHalloween } = useHalloween();
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number; isSmall?: boolean; instanceId?: string; useAbsolute?: boolean } | null>(null);
  const imageCacheKeyRef = useRef<number>(Date.now());
  const cachedImagePathsRef = useRef<Map<string, string>>(new Map());
  const [cachedImagePaths, setCachedImagePaths] = useState<Map<string, string>>(() => {
    const initialMap = new Map<string, string>();
    globalImageCache.forEach((value, key) => {
      initialMap.set(key, value);
      cachedImagePathsRef.current.set(key, value);
    });
    return initialMap;
  });



  // Función para convertir URLs de Giphy al formato correcto (alta calidad)
  const convertGiphyUrl = (url: string): string => {
    if (!url || !url.includes('giphy.com')) return url;

    // Si ya es una URL de media de alta calidad, mantenerla
    if (url.includes('media.giphy.com') || url.includes('media2.giphy.com') || url.includes('media3.giphy.com') || url.includes('media4.giphy.com')) {
      if (url.includes('/giphy.gif') || url.includes('/source.gif') || url.includes('/original.gif')) {
        return url;
      }
      // Si es una URL de media pero sin extensión, intentar obtener la versión original
      const mediaIdMatch = url.match(/media[0-9]*\.giphy\.com\/media\/([^\/]+)/);
      if (mediaIdMatch && mediaIdMatch[1]) {
        const giphyId = mediaIdMatch[1];
        return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
      }
    }

    // Si es i.giphy.com (baja calidad), convertir a media de alta calidad
    if (url.includes('i.giphy.com')) {
      const idMatch = url.match(/i\.giphy\.com\/([^\/]+)\.gif/);
      if (idMatch && idMatch[1]) {
        const giphyId = idMatch[1];
        return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
      }
    }

    // Si es un URL de embed de Giphy, extraer el ID y convertir a URL de alta calidad
    const giphyIdMatch = url.match(/giphy\.com\/(?:gifs|embed|clips)\/([a-zA-Z0-9]+)/);
    if (giphyIdMatch && giphyIdMatch[1]) {
      const giphyId = giphyIdMatch[1];
      // Usar media.giphy.com para alta calidad en lugar de i.giphy.com
      return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
    }

    return url;
  };

  useEffect(() => {
    if (!instances || instances.length === 0) {
      return;
    }

    const instancesWithImages = instances.filter(inst => inst.imageUrl && inst.imageUrl.trim());
    const totalImages = instancesWithImages.length;

    if (totalImages === 0) {
      return;
    }

    const checkExistingCache = () => {
      const newCachedPaths = new Map<string, string>();
      let allCached = true;
      let hasNewInstances = false;

      instancesWithImages.forEach((inst) => {
        const existingPath = cachedImagePathsRef.current.get(inst.id) || globalImageCache.get(inst.id);
        if (existingPath) {
          newCachedPaths.set(inst.id, existingPath);
          if (!cachedImagePathsRef.current.has(inst.id)) {
            cachedImagePathsRef.current.set(inst.id, existingPath);
          }
        } else {
          allCached = false;
          hasNewInstances = true;
        }
      });

      if (allCached && newCachedPaths.size === totalImages && totalImages > 0 && !hasNewInstances) {
        setCachedImagePaths(newCachedPaths);
        return true;
      }

      if (newCachedPaths.size > 0) {
        setCachedImagePaths(newCachedPaths);
      }
      return false;
    };

    if (checkExistingCache()) {
      return;
    }





    const loadCachedImages = async () => {
      const instancesWithImages = instances.filter(inst => inst.imageUrl && inst.imageUrl.trim());

      const cachePromises = instancesWithImages.map(async (inst) => {
        if (cachedImagePathsRef.current.has(inst.id)) {
          const existingPath = cachedImagePathsRef.current.get(inst.id)!;
          setCachedImagePaths(prev => {
            const newMap = new Map(prev);
            newMap.set(inst.id, existingPath);
            return newMap;
          });
          return { instanceId: inst.id, url: existingPath };
        }

        try {
          const cachedData = await invoke<number[] | Uint8Array | null>('get_cached_image_data', {
            instanceId: inst.id,
            imageUrl: inst.imageUrl.trim()
          });

          if (cachedData) {
            let uint8Array: Uint8Array;
            if (cachedData instanceof Uint8Array) {
              uint8Array = cachedData;
            } else {
              uint8Array = new Uint8Array(cachedData as number[]);
            }

            const blob = new Blob([uint8Array as any]);
            const fileUrl = URL.createObjectURL(blob);

            cachedImagePathsRef.current.set(inst.id, fileUrl);
            globalImageCache.set(inst.id, fileUrl);
            setCachedImagePaths(prev => {
              const newMap = new Map(prev);
              newMap.set(inst.id, fileUrl);
              return newMap;
            });

            return { instanceId: inst.id, url: fileUrl };
          } else {
          }
        } catch (error) {
          console.error('Error obteniendo imagen en caché:', error);
        }
        return null;
      });

      await Promise.all(cachePromises);
    };

    const preloadImages = async () => {
      await loadCachedImages();

      let loadedImages = 0;

      instances.forEach((inst) => {
        if (inst.imageUrl && inst.imageUrl.trim()) {
          const cachedPath = cachedImagePathsRef.current.get(inst.id) || globalImageCache.get(inst.id);

          if (cachedPath && globalImageLoadedCache.has(inst.id)) {
            const img = new Image();
            img.src = cachedPath;
            img.onload = () => {
              loadedImages++;
              globalImageLoadedCache.add(inst.id);
              if (loadedImages >= totalImages) {
                // All images loaded
              }
            };
            img.onerror = () => {
              loadedImages++;
              if (loadedImages >= totalImages) {
                // All images loaded
              }
            };
            return;
          }

          const img = new Image();
          const convertedUrl = convertGiphyUrl(inst.imageUrl.trim());
          const finalUrl = `${convertedUrl}?nocache=${Date.now()}`;
          img.src = finalUrl;

          img.onload = () => {
            loadedImages++;
            cachedImagePathsRef.current.set(inst.id, finalUrl);
            globalImageCache.set(inst.id, finalUrl);
            globalImageLoadedCache.add(inst.id);
            setCachedImagePaths(prev => {
              const newMap = new Map(prev);
              newMap.set(inst.id, finalUrl);
              return newMap;
            });
            if (loadedImages >= totalImages) {
              // All images loaded
            }
          };

          img.onerror = () => {
            loadedImages++;
            if (loadedImages >= totalImages) {
              // All images loaded
            }
          };
        } else {
          loadedImages++;
          if (loadedImages >= totalImages) {
            // All images loaded
          }
        }
      });


    };

    const timer = setTimeout(() => {
      preloadImages();
    }, 10);

    return () => {
      clearTimeout(timer);
    };
  }, [instances]);

  const canEditInstance = (instance: any): boolean => {
    if (canEditAll || userRole === 'admin') {
      return true;
    }

    if (userRole === 'staff') {
      const currentUser = staffHeaders['x-staff'];
      const createdBy = instance.createdBy;

      if (!createdBy) {
        return false;
      }

      return createdBy === currentUser;
    }

    return false;
  };
  const [editingInstance, setEditingInstance] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    version: '',
    fabric: false,
    imageUrl: '',
    visibility: 'public' as 'public' | 'whitelist',
    whitelistUsernames: ''
  });
  const [modSearchInstance, setModSearchInstance] = useState<any | null>(null);
  const [modSearchQuery, setModSearchQuery] = useState('');
  const [modSearchResults, setModSearchResults] = useState<any[]>([]);
  const [modSearchLoading, setModSearchLoading] = useState(false);

  // Estados para editar Fabric Loader
  const [editFabricLoaderInstance, setEditFabricLoaderInstance] = useState<any | null>(null);
  const [availableLoaders, setAvailableLoaders] = useState<any[]>([]);
  const [selectedLoader, setSelectedLoader] = useState<string>('');
  const [currentLoader, setCurrentLoader] = useState<string>('');
  const [loadingLoaders, setLoadingLoaders] = useState(false);
  const [updatingLoader, setUpdatingLoader] = useState(false);

  // Estados para la gestión de mods de la instancia
  const [instanceMods, setInstanceMods] = useState<any[]>([]);
  const [loadingInstanceMods, setLoadingInstanceMods] = useState(false);
  const [showModManagement, setShowModManagement] = useState(false);
  const [modManagementInstance, setModManagementInstance] = useState<any | null>(null);
  // Confirmación de borrado de instancia. window.confirm() NO bloquea de forma fiable en el
  // WebView2 de Tauri (devolvía truthy y seguía → borraba al instante). Modal custom que sí espera.
  const [deleteConfirmInst, setDeleteConfirmInst] = useState<any | null>(null);
  const [deletingInstance, setDeletingInstance] = useState(false);
  const [uploadedModFiles, setUploadedModFiles] = useState<FileList | null>(null);

  // Estados para la descarga de mods
  const [downloadingInstance, setDownloadingInstance] = useState<string | null>(null);
  const [launchingInstance, setLaunchingInstance] = useState<string | null>(null);
  const [runningInstances, setRunningInstances] = useState<Set<string>>(new Set());

  // Estado para rastrear la última vez que se jugó cada instancia
  const [lastPlayedMap, setLastPlayedMap] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem('ethernal.lastPlayedMap');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      console.error('Error loading lastPlayedMap:', e);
      return {};
    }
  });

  // Sincronizar lastPlayedMap al enfocar la ventana o cambiar storage
  useEffect(() => {
    const syncLastPlayed = () => {
      try {
        const saved = localStorage.getItem('ethernal.lastPlayedMap');
        if (saved) {
          setLastPlayedMap(JSON.parse(saved));
        }
      } catch (e) {
        console.error('Error syncing lastPlayedMap:', e);
      }
    };

    window.addEventListener('storage', syncLastPlayed);
    window.addEventListener('focus', syncLastPlayed);
    return () => {
      window.removeEventListener('storage', syncLastPlayed);
      window.removeEventListener('focus', syncLastPlayed);
    };
  }, []);

  // Función para guardar cuando se juega una instancia
  const recordPlayTime = (instanceId: string) => {
    const now = Date.now();
    setLastPlayedMap(prev => {
      const newMap = { ...prev, [instanceId]: now };
      try {
        localStorage.setItem('ethernal.lastPlayedMap', JSON.stringify(newMap));
      } catch (e) {
        console.error('Error saving lastPlayedMap:', e);
      }
      return newMap;
    });
  };

  // Filtrar instancias basado en la búsqueda y el modo de filtro de admin
  const filteredInstances = useMemo(() => {
    return [...instances]
      .filter(inst => {
        // 1. Filtro de búsqueda textual
        const query = searchQuery.toLowerCase().trim();
        const matchesSearch = !query || (
          inst.name.toLowerCase().includes(query) ||
          inst.version.toLowerCase().includes(query) ||
          (inst.createdBy && inst.createdBy.toLowerCase().includes(query)) ||
          (inst.fabric && 'fabric'.includes(query)) ||
          ((inst.visibility === 'whitelist' || inst.whitelist) && ('whitelist'.includes(query) || 'privada'.includes(query))) ||
          ((inst.visibility === 'public' || !inst.whitelist) && ('publica'.includes(query)))
        );

        if (!matchesSearch) return false;

        // 2. Filtro de whitelist para admins
        if (userRole === 'admin' && filterMode !== 'all') {
          const isUserWhitelisted = inst.whitelistUsernames?.includes(user?.gamertag || '');
          if (filterMode === 'whitelisted' && !isUserWhitelisted) return false;
          if (filterMode === 'not-whitelisted' && isUserWhitelisted) return false;
        }

        return true;
      })
      .sort((a, b) => {
        // 3. Ordenar por última vez jugado (más reciente primero)
        const timeA = lastPlayedMap[a.id] || a.last_played || a.lastPlayed || 0;
        const timeB = lastPlayedMap[b.id] || b.last_played || b.lastPlayed || 0;
        if (timeB !== timeA) {
          return timeB - timeA;
        }
        return (a.name || '').localeCompare(b.name || '');
      });
  }, [instances, searchQuery, filterMode, userRole, lastPlayedMap, user]);



  useEffect(() => {
    const checkRunningInstances = async () => {
      const running = new Set<string>();

      for (const inst of instances) {
        try {
          const isRunning = await invoke<boolean>('check_instance_running', { instanceId: inst.id });
          if (isRunning) {
            running.add(inst.id);
          }
        } catch (error) {
          console.error(`Error verificando instancia ${inst.id}:`, error);
        }
      }

      setRunningInstances(running);
    };

    // Verificar inmediatamente
    checkRunningInstances();

    // Verificar cada 3 segundos
    const interval = setInterval(checkRunningInstances, 3000);

    return () => clearInterval(interval);
  }, [instances]);

  useEffect(() => {
    if (openMenuId) {
      setTimeout(() => {
        const menuElement = document.querySelector(`[data-menu-id="${openMenuId}"]`);
        if (menuElement) {
          // rect removed as it was unused
        }
      }, 200);
    }
  }, [openMenuId]);

  useEffect(() => {
    if (!openMenuId) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      const menuElement = document.querySelector(`[data-menu-id="${openMenuId}"]`);
      const menuButtonContainer = target.closest(`[id^="menu-button-container-"]`);
      const menuModal = target.closest('[data-menu-id]');
      const menuButton = target.closest('button');
      const isMenuButton = menuButton && (menuButton.querySelector('.lucide-ellipsis-vertical, .lucide-more-vertical') || menuButton.closest('[id^="menu-button-container-"]'));

      const isClickOnMenuButton = menuButtonContainer && menuButtonContainer.id === `menu-button-container-${openMenuId}`;
      const isClickOnMenu = menuModal && menuModal === menuElement;
      const isClickOnMenuButtonIcon = isMenuButton;
      const isClickInsideMenu = menuElement && menuElement.contains(target);

      if (!isClickOnMenuButton && !isClickOnMenu && !isClickOnMenuButtonIcon && !isClickInsideMenu) {
        setOpenMenuId(null);
        setMenuPosition(null);
      }
    };

    const handleScroll = () => {
      if (openMenuId) {
        setOpenMenuId(null);
        setMenuPosition(null);
      }
    };

    const timeoutId = setTimeout(() => {
      document.addEventListener('click', handleClickOutside, true);
      document.addEventListener('scroll', handleScroll, true);
    }, 100);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('click', handleClickOutside, true);
      document.removeEventListener('scroll', handleScroll, true);
    };
  }, [openMenuId]);
  const openEditModal = (inst: any) => {
    onEditInstance(inst);
  };

  const closeEditModal = () => {
    setEditingInstance(null);
    setEditForm({
      name: '',
      version: '',
      fabric: false,
      imageUrl: '',
      visibility: 'public',
      whitelistUsernames: ''
    });
  };

  const saveEditInstance = async () => {
    if (!editingInstance) return;

    const body: any = {
      name: editForm.name,
      version: editForm.version,
      minecraft_version: editForm.version,
      fabric: editForm.fabric,
      imageUrl: editForm.imageUrl,
      visibility: editForm.visibility
    };

    if (editForm.visibility === 'whitelist' && editForm.whitelistUsernames.trim()) {
      body.whitelistUsernames = editForm.whitelistUsernames.split(',').map(s => s.trim()).filter(Boolean);
    }

    try {
      await fetch(`${server}/api/instances/${encodeURIComponent(editingInstance.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', ...staffHeaders },
        body: JSON.stringify(body)
      });
      onChanged();
      closeEditModal();
    } catch (error) {
      console.error('Error al editar instancia:', error);
    }
  };

  const openModSearchModal = (inst: any) => {
    onOpenModSearch(inst);
  };

  const closeModSearchModal = () => {
    setModSearchInstance(null);
    setModSearchQuery('');
    setModSearchResults([]);
  };

  // Funciones para editar Fabric Loader
  const openEditFabricLoaderModal = async (inst: any) => {
    if (!inst.fabric) return;


    setEditFabricLoaderInstance(inst);
    setLoadingLoaders(true);
    setSelectedLoader('');
    setCurrentLoader('');

    try {
      // Asegurar que los headers se envíen correctamente
      const headers: Record<string, string> = {};
      if (staffHeaders && typeof staffHeaders === 'object') {
        Object.assign(headers, staffHeaders);
      }

      // Obtener el loader actual del perfil de Fabric
      try {
        const profileResponse = await fetch(`${server}/api/instances/${inst.id}/fabric-profile`, {
          headers: headers
        });

        if (profileResponse.ok) {
          const profile = await profileResponse.json();
          // Usar actualLoaderVersion del servidor, o extraer del ID como fallback
          const loaderVersion = profile.actualLoaderVersion || profile.id?.split('-').find((part: string) => part.startsWith('0.')) || '';
          if (loaderVersion) {
            setCurrentLoader(loaderVersion);
            setSelectedLoader(loaderVersion);
          }
        } else if (profileResponse.status === 404) {
          return;
        } else {
          const errorText = await profileResponse.text();
          console.warn('Error obteniendo perfil de Fabric:', profileResponse.status, errorText);
        }
      } catch (profileError) {
        console.warn('Error al obtener perfil de Fabric:', profileError);
      }

      // Obtener loaders disponibles para esta versión
      const endpoint = `${server}/api/fabric/loaders/${inst.version}`;

      const loadersResponse = await fetch(endpoint, {
        headers: headers
      });

      if (loadersResponse.ok) {
        const data = await loadersResponse.json();
        // El endpoint devuelve { loaders: [...] } o directamente el array
        const loaders = Array.isArray(data) ? data : (data.loaders || []);
        setAvailableLoaders(loaders);
      } else {
        const errorText = await loadersResponse.text();
        console.error('Error obteniendo loaders:', loadersResponse.status, errorText);
        setAvailableLoaders([]);
        throw new Error(`Error obteniendo loaders: ${loadersResponse.status} ${errorText}`);
      }
    } catch (error) {
      console.error('Error abriendo modal de Fabric Loader:', error);
      setAvailableLoaders([]);
    } finally {
      setLoadingLoaders(false);
    }
  };

  const closeEditFabricLoaderModal = () => {
    setEditFabricLoaderInstance(null);
    setAvailableLoaders([]);
    setSelectedLoader('');
    setCurrentLoader('');
    setUpdatingLoader(false);
  };

  const handleUpdateFabricLoader = async () => {
    if (!editFabricLoaderInstance || !selectedLoader) return;

    setUpdatingLoader(true);

    try {
      // Actualizar el perfil de Fabric con el nuevo loader
      // Asegurar que los headers se envíen correctamente
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };

      // Agregar staffHeaders si existen
      if (staffHeaders && typeof staffHeaders === 'object') {
        Object.assign(headers, staffHeaders);
      }

      // Verificar que el header x-staff esté presente
      if (!headers['x-staff']) {
        throw new Error('No se encontró el header x-staff. Asegúrate de estar autenticado correctamente.');
      }

      const response = await fetch(`${server}/api/fabric/update-loader`, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          instanceId: editFabricLoaderInstance.id,
          gameVersion: editFabricLoaderInstance.version,
          loaderVersion: selectedLoader
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: `Error HTTP ${response.status}` }));
        console.error('Error del servidor:', errorData);
        throw new Error(errorData.error || `Error actualizando Fabric Loader: ${response.status} ${response.statusText}`);
      }

      await response.json();

      // Refrescar la lista de instancias
      onChanged();
      closeEditFabricLoaderModal();
    } catch (error: any) {
      console.error('Error actualizando Fabric Loader:', error);
      addNotification({ title: `${t('instancePage.errorUpdatingLoader')}: ${error.message}`, type: 'error' });
    } finally {
      setUpdatingLoader(false);
    }
  };

  const closeModManagementModal = () => {
    setModManagementInstance(null);
    setShowModManagement(false);
    setInstanceMods([]);
    setUploadedModFiles(null);
  };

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

    try {
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instanceId)}/mods/${encodeURIComponent(modName)}`, {
        method: 'DELETE',
        headers: { ...staffHeaders }
      });

      if (response.ok) {
        await response.json();
        // Recargar la lista de mods
        await loadInstanceMods(instanceId);
        addNotification({ title: t('instanceList.modDeletedSuccessfully').replace('{name}', modName), type: 'success' });
      } else {
        const errorData = await response.json();
        addNotification({ title: `${t('instanceList.errorDeletingMod')}: ${errorData.error || response.statusText}`, type: 'error' });
      }
    } catch (error) {
      console.error('Error eliminando mod:', error);
      addNotification({ title: `${t('instanceList.errorDeletingMod')}: ${error}`, type: 'error' });
    }
  };

  const uploadModFiles = async () => {
    if (!uploadedModFiles || !modManagementInstance) return;

    try {
      // Subida por archivo vía helper: los >90MB van por chunks (Cloudflare
      // rechaza cuerpos >100MB en el edge y el fetch fallaba como "CORS").
      let totalUploaded = 0;
      for (const file of Array.from(uploadedModFiles)) {
        const result = await uploadModFile(server, modManagementInstance.id, file, { ...staffHeaders });
        totalUploaded += result.count;
      }
      addNotification({ title: t('instanceList.modsUploadedSuccessfully').replace('{count}', totalUploaded.toString()), type: 'success' });
      setUploadedModFiles(null);
      await loadInstanceMods(modManagementInstance.id);
    } catch (error: any) {
      console.error('Error subiendo mods:', error);
      addNotification({ title: `${t('instanceList.errorUploadingMods')}: ${error?.message || error}`, type: 'error' });
    }
  };

  const searchMods = async () => {
    if (!modSearchQuery.trim()) return;

    setModSearchLoading(true);
    try {
      const response = await fetch(`${server}/api/mods/search?q=${encodeURIComponent(modSearchQuery)}&limit=20`);
      const data = await response.json();

      if (data.ok) {
        setModSearchResults(data.hits || []);
      } else {
        console.error('Error en búsqueda:', data.error);
        setModSearchResults([]);
      }
    } catch (error) {
      console.error('Error al buscar mods:', error);
      setModSearchResults([]);
    } finally {
      setModSearchLoading(false);
    }
  };

  const addModToInstance = async (mod: any) => {
    if (!modSearchInstance) return;

    try {

      // Obtener la versión más reciente del mod compatible con la versión del juego
      const gameVersion = modSearchInstance.version;
      const loader = modSearchInstance.fabric ? 'fabric' : 'forge';

      // Buscar versiones del mod compatibles
      const versionsResponse = await fetch(`https://api.modrinth.com/v2/project/${mod.id}/version?game_versions=[%22${gameVersion}%22]&loaders=[%22${loader}%22]`, {
        headers: {
          'User-Agent': 'Ethernal-Client/1.0',
          'Accept': 'application/json'
        }
      });

      if (!versionsResponse.ok) {
        throw new Error(`Error obteniendo versiones del mod: ${versionsResponse.status}`);
      }

      const versions = await versionsResponse.json();

      if (!versions || versions.length === 0) {
        throw new Error(`No se encontraron versiones compatibles del mod para ${gameVersion} con ${loader}`);
      }

      // Usar la versión más reciente
      const latestVersion = versions[0];


      // Llamar al endpoint del servidor para descargar el mod
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(modSearchInstance.id)}/mods/download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...staffHeaders
        },
        body: JSON.stringify({
          modId: mod.id,
          versionId: latestVersion.id,
          gameVersion: gameVersion,
          loader: loader
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Error del servidor: ${response.status}`);
      }

      await response.json();
      try {
        const username = staffHeaders['x-staff'] || 'system';

        try {
          await invoke('download_mods_direct_command', {
            instanceId: modSearchInstance.id,
            username: username
          });
        } catch (directError) {
          await invoke('download_instance_mods', {
            instanceId: modSearchInstance.id,
            username: username
          });
        }
      } catch (syncError) {
        console.error('Error sincronizando mods al cliente local:', syncError);
        // No fallar la operación si la sincronización falla, solo advertir
        console.warn('Los mods se agregaron al servidor, pero no se pudieron sincronizar localmente. Se descargarán automáticamente al lanzar la instancia.');
      }

      addNotification({ title: t('instanceList.modDownloadedSuccessfully').replace('{title}', mod.title).replace('{name}', modSearchInstance.name), type: 'success' });

      setModSearchInstance(null);
      setModSearchQuery('');
      setModSearchResults([]);

    } catch (error: any) {
      console.error('Error al agregar mod:', error);
      addNotification({ title: `${t('instanceList.errorDownloadingMod')}: ${error.message}`, type: 'error' });
    }
  };

  const onDeleteInstance = async (inst: any) => {

    try {
      // 1. Eliminar la instancia del servidor
      await fetch(`${server}/api/instances/${encodeURIComponent(inst.id)}`, { method: 'DELETE', headers: { ...staffHeaders } });

      // 2. Eliminar los archivos locales de la instancia y sus mods
      try {
        await invoke('delete_instance_files', { instanceId: inst.id });
      } catch (error) {
        console.error(`Error eliminando archivos de la instancia ${inst.id}:`, error);
        // Continuar aunque haya error en la eliminación de archivos
      }

      // 3. Actualizar la lista de instancias
      onChanged();
    } catch (error) {
      console.error('Error eliminando instancia:', error);
      addNotification({ title: t('instanceList.errorDeletingInstance') || 'Error al eliminar la instancia. Por favor, intenta de nuevo.', type: 'error' });
    }
  };

  // Función para descargar mods y luego jugar
  const downloadModsAndPlay = async (inst: any) => {
    if (launchBusy) return;
    let aborted = false;
    let launchAnim: number | undefined;
    let unlisten: (() => void) | undefined;
    const stopLaunchAnim = () => {
      if (launchAnim !== undefined) { window.clearInterval(launchAnim); launchAnim = undefined; }
    };
    const onAbort = () => {
      aborted = true;
      stopLaunchAnim();
      unlisten?.();
      unlisten = undefined;
      setDownloadingInstance(null);
      setLaunchingInstance(null);
    };
    window.addEventListener('launch-aborted', onAbort);

    try {
      setDownloadingInstance(inst.id);
      setLaunchingInstance(inst.id);

      console.log(`🚀 Iniciando proceso de instalación/lanzamiento para: ${inst.name} (${inst.id})`);
      onShowDownloadModal(true, 0, 'downloading', t('instanceList.startingDownload'), inst.id);

      // Checks silenciosos en background, sin tocar la barra
      invoke('check_instance_first_time', { instanceId: inst.id }).catch(() => { });
      fetch(`${server}/api/health`, { method: 'GET', headers: { ...staffHeaders } }).catch(() => { });
      if (aborted) return;

      // Barra unificada: 0-5 setup, 5-65 mods (struct), 65-72 client jar,
      // 72-80 java init, 80-97 launching (anim gradual), 100 OK.
      let lastUiPct = 0;
      const bumpTo = (target: number, msg: string) => {
        if (aborted) return;
        if (target > lastUiPct) {
          lastUiPct = target;
          onShowDownloadModal(true, target, 'downloading', msg, inst.id);
        } else {
          onShowDownloadModal(true, lastUiPct, 'downloading', msg, inst.id);
        }
      };
      const startLaunchAnimation = () => {
        if (aborted || launchAnim) return;
        launchAnim = window.setInterval(() => {
          if (aborted) { stopLaunchAnim(); return; }
          if (lastUiPct < 97) {
            lastUiPct += 1;
            onShowDownloadModal(true, lastUiPct, 'downloading', t('instanceList.launchingMinecraft'), inst.id);
          } else {
            window.clearInterval(launchAnim!);
            launchAnim = undefined;
          }
        }, 500);
      };
      try {
        unlisten = await listen<unknown>('download-progress', (event) => {
          if (aborted) return;
          const p: any = event.payload;
          if (p && typeof p === 'object') {
            const realPct = typeof p.percent === 'number' && !isNaN(p.percent) ? p.percent : 0;
            const uiPct = 5 + Math.round(realPct * 0.60);
            const msgBase = typeof p.message === 'string' ? p.message : '';
            let display = msgBase;
            if (typeof p.total === 'number' && p.total > 0 && typeof p.current === 'number') {
              const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
              display = `${msgBase} (${mb(p.current)}/${mb(p.total)} MB)`;
            }
            bumpTo(uiPct, display);
          } else {
            const text = typeof p === 'string' ? p : String(p ?? '');
            if (!text) return;
            const low = text.toLowerCase();
            if (low.includes('lanzando minecraft') || low.includes('launching minecraft')) {
              bumpTo(80, text);
              startLaunchAnimation();
            } else if (low.includes('java') || low.includes('jvm') || low.includes('runtime')) {
              bumpTo(72, text);
            } else if (low.includes('client') && (low.includes('verif') || low.includes('jar'))) {
              bumpTo(65, text);
            } else {
              // Otro string legacy: solo actualiza el texto sin mover la barra
              onShowDownloadModal(true, lastUiPct, 'downloading', text, inst.id);
            }
          }
        });

        if (aborted) return;

        const launchResult = await invoke('launch_instance', {
          instanceId: inst.id,
          version: inst.version,
          useFabric: inst.fabric,
          memoryMB: inst.memoryAllocation ? parseInt(inst.memoryAllocation) || 4096 : 4096
        });
        if (aborted) return;
        console.log(`✅ Resultado del lanzamiento:`, launchResult);

        // Registrar tiempo de juego exitoso
        recordPlayTime(inst.id);


        // Verificar que el lanzamiento fue exitoso
        if (launchResult && typeof launchResult === 'string' && launchResult.includes('launched:')) {
          onShowDownloadModal(true, 100, 'completed', t('instanceList.minecraftStartedSuccessfully'), inst.id);

          // Marcar la instancia como ejecutándose inmediatamente
          setRunningInstances(prev => new Set([...prev, inst.id]));

          // Actualizar Discord RPC
          if (discordRPC.isConnected) {
            discordRPC.setPlayingState(inst.name, inst.version || '1.20.2');
          }

          // Notificar a App.tsx que la instancia se lanzó
          if (onInstanceLaunched) {
            onInstanceLaunched(inst.id);
          }

          // Refrescar la lista de instancias para mostrar cambios
          onChanged();

          // Verificar si se debe cerrar el launcher al lanzar
          const closeOnLaunch = localStorage.getItem('ethernal.closeOnLaunch');
          const shouldClose = closeOnLaunch ? JSON.parse(closeOnLaunch) : false;


          // Esperar un poco más para que el usuario vea el mensaje de éxito y luego minimizar
          setTimeout(async () => {
            onShowDownloadModal(false, 0, 'completed', '');
            setDownloadingInstance(null);
            setLaunchingInstance(null); // Solo resetear cuando el proceso termine exitosamente

            // Ocultar el launcher si la opción está habilitada (se reabrirá cuando Minecraft se cierre)
            if (shouldClose) {
              try {
                const appWindow = getCurrentWindow();
                await appWindow.hide();
              } catch (error) {
                console.error('Error ocultando launcher:', error);
              }
            }
          }, 2000);
        } else {
          throw new Error('El lanzamiento no retornó información válida del proceso');
        }
      } catch (launchError: any) {
        if (aborted) return;
        console.error('Error en el lanzamiento:', launchError);
        stopLaunchAnim();
        const isAbort = launchError.toString().toLowerCase().includes('abortado');

        onShowDownloadModal(true, 0, 'error', isAbort ? 'Lanzamiento cancelado' : `${t('instanceList.errorLaunchingMinecraft')}: ${launchError.toString()}`, inst.id);

        setTimeout(() => {
          onShowDownloadModal(false, 0, 'error', '');
          setDownloadingInstance(null);
          setLaunchingInstance(null);
        }, isAbort ? 1000 : 3000);
      } finally {
        if (unlisten) {
          unlisten();
        }
        stopLaunchAnim();
      }

    } catch (e: any) {
      if (aborted) return;
      console.error('Error lanzando instancia:', e);
      const isAbort = e.toString().toLowerCase().includes('abortado');
      onShowDownloadModal(true, 0, 'error', isAbort ? 'Lanzamiento cancelado' : `Error: ${e.toString()}`, inst.id);

      // Cerrar la barra de progreso después de mostrar el error
      setTimeout(() => {
        onShowDownloadModal(false, 0, 'error', '');
        setDownloadingInstance(null);
        setLaunchingInstance(null); // Resetear también en caso de error general
      }, isAbort ? 1000 : 3000);
    } finally {
      window.removeEventListener('launch-aborted', onAbort);
    }
  };



  return (
    <div className={openMenuId ? 'overflow-visible-container' : ''} style={{ overflow: 'visible', position: 'relative', width: '100%' }}>
      {filteredInstances.length > 0 ? (
        <div
          className="stitch-instances-grid justify-start text-left"
          style={{
            overflow: 'visible',
            width: '100%',
            contain: 'layout style',
          }}
        >
          {filteredInstances.map((inst) => {
            return (
              <div key={inst.id} className={`relative ${openMenuId === inst.id ? 'z-[70]' : 'z-10'}`} style={{ overflow: 'visible', width: '100%', minWidth: 0, position: 'relative' }} data-instance-id={inst.id}>
                <div
                  className={`bg-white/[0.05] hover:bg-white/[0.075] rounded-lg overflow-hidden flex flex-col group cursor-pointer h-[320px] transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl ${
                    openMenuId === inst.id ? 'glass-card-menu-open ring-1 ring-white/20' : ''
                  } ${
                    isHalloween ? 'hover:shadow-[0_8px_30px_rgba(255,115,0,0.18)] hover:border-orange-500/30' : ''
                  }`}
                  onClick={(e) => {
                    const target = e.target as HTMLElement;
                    const menuButton = target.closest(`[id^="menu-button-container-"]`);
                    if (menuButton) {
                      e.stopPropagation();
                      return;
                    }
                    if (!target.closest('button') && !target.closest('.glass-modal') && onInstanceClick) {
                      const cardElement = e.currentTarget;
                      const rect = cardElement.getBoundingClientRect();
                      const cardInfo = {
                        x: rect.left + rect.width / 2,
                        y: rect.top + rect.height / 2,
                        width: rect.width,
                        height: rect.height
                      };
                      onInstanceClick(inst, cardInfo);
                    }
                  }}
                >
                  <div className="h-52 w-full relative overflow-hidden rounded-t-lg bg-[#0e0e10]">
                    {inst.imageUrl && inst.imageUrl.trim() && (canUseVideo() || !isVideoUrl(inst.imageUrl)) ? (
                      <>
                        {isVideoUrl(inst.imageUrl) ? (
                          <video
                            key={`vid-${inst.id}-${inst.imageUrl}`}
                            src={inst.imageUrl.trim()}
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                            autoPlay={!isLowEffects()}
                            loop={!isLowEffects()}
                            muted
                            playsInline
                            preload={isLowEffects() ? 'metadata' : 'auto'}
                          />
                        ) : (
                          <img
                            key={`img-${inst.id}-${inst.imageUrl}-${imageCacheKeyRef.current}`}
                            src={cachedImagePaths.get(inst.id) || `${convertGiphyUrl(inst.imageUrl.trim())}?nocache=${imageCacheKeyRef.current}`}
                            alt={inst.name}
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                            loading="eager"
                            onError={(e) => {
                              const img = e.target as HTMLImageElement;
                              img.style.display = 'none';
                              const parent = img.parentElement;
                              if (parent && !parent.querySelector('.image-placeholder')) {
                                const placeholder = document.createElement('div');
                                placeholder.className = 'image-placeholder w-full h-full flex items-center justify-center text-4xl text-white/30 absolute inset-0 bg-white/5';
                                placeholder.innerHTML = '<svg class="w-16 h-16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"></path></svg>';
                                parent.appendChild(placeholder);
                              }
                            }}
                            onLoad={(e) => {
                              const img = e.target as HTMLImageElement;
                              img.style.opacity = '1';
                            }}
                          />
                        )}
                      </>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-4xl text-white/30 absolute inset-0 bg-white/5">
                        <Package className="w-12 h-12" />
                      </div>
                    )}
                    <div className="absolute top-3 right-3 z-20">
                      {(inst.whitelist || inst.visibility === 'whitelist') ? (
                        <span className="bg-black/60 backdrop-blur-md text-white text-[11px] font-medium px-2.5 py-0.5 rounded-lg shadow-sm">{t('instanceList.whitelist') || 'Whitelist'}</span>
                      ) : (
                        <span className="bg-black/60 backdrop-blur-md text-white/60 text-[11px] font-medium px-2.5 py-0.5 rounded-lg shadow-sm">
                          {t('instanceList.public') || 'Public'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 pt-3 flex flex-col justify-end relative z-20">
                    <h3 className="text-base font-bold text-white truncate drop-shadow-md leading-tight">{inst.name}</h3>

                    <div className="text-xs text-[#8b91a0] mt-0.5 font-normal">
                      {inst.version} {inst.fabric ? `• Fabric` : ""}
                    </div>

                    <div className="flex items-center gap-2 pt-2.5">
                      <button
                        disabled={downloadingInstance === inst.id || launchingInstance === inst.id || runningInstances.has(inst.id) || launchBusy}
                        className={`h-10 flex-1 bg-white/[0.11] hover:bg-white/[0.15] active:scale-95 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${(downloadingInstance === inst.id || launchingInstance === inst.id || runningInstances.has(inst.id) || launchBusy) ? 'opacity-75 cursor-not-allowed text-white/60' : 'text-white'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadModsAndPlay(inst);
                        }}
                      >
                        {runningInstances.has(inst.id) ? (
                          <>
                            <Gamepad2 className="w-4 h-4 text-[#c47a7a]" />
                            <span>{t('instanceList.playing') || 'Playing'}</span>
                          </>
                        ) : (downloadingInstance === inst.id || launchingInstance === inst.id) ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-[#7099c4]" />
                            <span>{launchingInstance === inst.id ? (t('instanceList.loading') || 'Loading...') : (t('instanceList.downloading') || 'Downloading...')}</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 text-[#4f9e79] flex-shrink-0" />
                            <span>{t('instanceList.play') || 'Play'}</span>
                          </>
                        )}
                      </button>

                      <div className="relative z-[80] h-10 w-10 flex-shrink-0" id={`menu-button-container-${inst.id}`}>
                        <button
                          aria-label="More options"
                          className="h-10 w-10 bg-white/[0.11] hover:bg-white/[0.15] active:scale-95 rounded-lg text-white flex items-center justify-center transition-all cursor-pointer"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const newMenuId = openMenuId === inst.id ? null : inst.id;
                            if (newMenuId) {
                              const buttonRect = e.currentTarget.getBoundingClientRect();
                              const cardElement = e.currentTarget.closest('.bg-\\[\\#1c1d22\\]\\/90') as HTMLElement || e.currentTarget.closest('div[class*="rounded-2xl"]') as HTMLElement;
                              const cardRect = cardElement?.getBoundingClientRect();

                              const windowHeight = window.innerHeight;
                              const windowWidth = window.innerWidth;
                              const isSmallResolution = windowWidth <= 1400 && windowHeight <= 800;
                              const menuHeight = isSmallResolution ? 250 : 300;
                              const menuWidthPx = isSmallResolution ? 224 : 256;

                              if (isSmallResolution && cardRect) {
                                const buttonRelativeTop = buttonRect.top - cardRect.top;
                                const buttonRelativeRight = cardRect.right - buttonRect.right;
                                const spaceBelow = cardRect.bottom - buttonRect.bottom;
                                const spaceAbove = buttonRect.top - cardRect.top;
                                const showAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;

                                let top = showAbove ? buttonRelativeTop - menuHeight - 8 : buttonRelativeTop + buttonRect.height + 8;
                                let left = cardRect.width - buttonRelativeRight - menuWidthPx;

                                setMenuPosition({
                                  top,
                                  left,
                                  isSmall: isSmallResolution,
                                  instanceId: inst.id,
                                  useAbsolute: true
                                });
                              } else {
                                const spaceBelow = windowHeight - buttonRect.bottom;
                                const spaceAbove = buttonRect.top;
                                const showAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;

                                let top = showAbove ? buttonRect.top - menuHeight - 8 : buttonRect.bottom + 8;
                                let left = buttonRect.right - menuWidthPx;

                                setMenuPosition({
                                  top,
                                  left,
                                  isSmall: isSmallResolution,
                                  instanceId: inst.id,
                                  useAbsolute: false
                                });
                              }
                            }
                            setOpenMenuId(newMenuId);
                          }}
                        >
                          <span className="flex flex-col items-center justify-center gap-[3px]">
                            <span className="block w-[4px] h-[4px] rounded-lg bg-white" />
                            <span className="block w-[4px] h-[4px] rounded-lg bg-white" />
                            <span className="block w-[4px] h-[4px] rounded-lg bg-white" />
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                {
                  openMenuId === inst.id && menuPosition && menuPosition.instanceId === inst.id && menuPosition.useAbsolute && (
                    <motion.div
                      key={`menu-${inst.id}`}
                      data-menu-id={inst.id}
                      initial={false}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: -10 }}
                      transition={{ duration: 0.15, ease: "easeOut" }}
                      style={{
                        position: 'absolute',
                        top: `${menuPosition.top}px`,
                        left: `${menuPosition.left}px`,
                        width: menuPosition.isSmall ? '14rem' : '16rem',
                        minWidth: menuPosition.isSmall ? '14rem' : '16rem',
                        zIndex: 10000,
                        pointerEvents: 'auto',
                        visibility: 'visible',
                        display: 'block',
                        background: 'rgba(20, 20, 23, 0.93)',
                        backdropFilter: 'blur(40px) saturate(1.5)',
                        WebkitBackdropFilter: 'blur(40px) saturate(1.5)',
                        borderRadius: '16px',
                        padding: menuPosition.isSmall ? '6px' : '8px',
                        boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8)',
                        opacity: 1,
                        transform: 'translateY(0) scale(1)',
                      } as React.CSSProperties}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                    >
                      <div className="p-1 flex flex-col gap-2">
                        {/* Ver carpeta - siempre disponible */}
                        <button
                          className="sidebar-item-premium px-3 py-2"
                          onClick={async (e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            setOpenMenuId(null);
                            setMenuPosition(null);
                            try {
                              await invoke("open_instance_folder", { instanceId: inst.id });
                            } catch (e) {
                              console.error("Error al abrir carpeta:", e);
                            }
                          }}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                          }}
                        >
                          <FolderOpen className="w-4 h-4 text-[#7099c4] group-hover:text-[#84a8cf] transition-colors duration-100" />
                          <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">{t('instanceList.viewFolder')}</span>
                        </button>

                        {/* Separador - solo con permisos */}
                        {canEditInstance(inst) && (
                          <div className="mx-4 !my-0 px-3 h-px bg-white/10" />
                        )}

                        {/* Editar Fabric Loader - solo con permisos y si tiene Fabric */}
                        {canEditInstance(inst) && inst.fabric && (
                          <button
                            className="sidebar-item-premium px-3 py-2"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              openEditFabricLoaderModal(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" className="text-gray-400 group-hover:text-gray-300 transition-colors duration-100" viewBox="0 0 16 16">
                              <path d="M15.502 1.94a.5.5 0 0 1 0 .706L14.459 3.69l-2-2L13.502.646a.5.5 0 0 1 .707 0l1.293 1.293zm-1.75 2.456-2-2L4.939 9.21a.5.5 0 0 0-.121.196l-.805 2.414a.25.25 0 0 0 .316.316l2.414-.805a.5.5 0 0 0 .196-.12l6.813-6.814z" />
                              <path fillRule="evenodd" d="M1 13.5A1.5 1.5 0 0 0 2.5 15h11a1.5 1.5 0 0 0 1.5-1.5v-6a.5.5 0 0 0-1 0v6a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5H9a.5.5 0 0 0 0-1H2.5A1.5 1.5 0 0 0 1 2.5z" />
                            </svg>
                            <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">{t('instanceList.editFabricLoader')}</span>
                          </button>
                        )}

                        {/* Editar - solo con permisos */}
                        {canEditInstance(inst) && (
                          <button
                            className="sidebar-item-premium w-full px-3 py-2 text-left text-sm flex items-center gap-3 rounded-lg hover:bg-white/10 transition-all duration-300 ease-in-out group"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              openEditModal(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" className="w-4 h-4 text-[#bd9a55] group-hover:text-[#c9a765] transition-colors duration-100" viewBox="0 0 16 16">
                              <path d="M7.068.727c.243-.97 1.62-.97 1.864 0l.071.286a.96.96 0 0 0 1.622.434l.205-.211c.695-.719 1.888-.03 1.613.931l-.08.284a.96.96 0 0 0 1.187 1.187l.283-.081c.96-.275 1.65.918.931 1.613l-.211.205a.96.96 0 0 0 .434 1.622l.286.071c.97.243.97 1.62 0 1.864l-.286.071a.96.96 0 0 0-.434 1.622l.211.205c.719.695.03 1.888-.931 1.613l-.284-.08a.96.96 0 0 0-1.187 1.187l.081.283c.275.96-.918 1.65-1.613.931l-.205-.211a.96.96 0 0 0-1.622.434l-.071.286c-.243.97-1.62.97-1.864 0l-.071-.286a.96.96 0 0 0-1.622-.434l-.205.211c-.695.719-1.888.03-1.613-.931l.08-.284a.96.96 0 0 0-1.186-1.187l-.284.081c-.96.275-1.65-.918-.931-1.613l.211-.205a.96.96 0 0 0-.434-1.622l-.286-.071c-.97-.243-.97-1.62 0-1.864l.286-.071a.96.96 0 0 0 .434-1.622l-.211-.205c-.719-.695-.03-1.888.931-1.613l.284.08a.96.96 0 0 0 1.187-1.186l-.081-.284c-.275-.96.918-1.65 1.613-.931l.205.211a.96.96 0 0 0 1.622-.434zM12.973 8.5H8.25l-2.834 3.779A4.998 4.998 0 0 0 12.973 8.5m0-1a4.998 4.998 0 0 0-7.557-3.779l2.834 3.78zM5.048 3.967l-.087.065zm-.431.355A4.98 4.98 0 0 0 3.002 8c0 1.455.622 2.765 1.615 3.678L7.375 8zm.344 7.646.087.065z" />
                            </svg>
                            <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">Instance Settings</span>
                          </button>
                        )}


                        {/* Eliminar - solo con permisos */}
                        {canEditInstance(inst) && (
                          <button
                            className="sidebar-item-premium w-full px-3 py-2 text-left text-sm flex items-center gap-3 rounded-lg hover:bg-red-500/10 transition-all duration-300 ease-in-out group"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              setDeleteConfirmInst(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <Trash2 className="w-4 h-4 text-[#c47a7a] group-hover:text-[#cf8f8f] transition-colors duration-100" />
                            <span className="font-medium text-[#cf8f8f] group-hover:text-[#dcaaaa] transition-colors duration-100">{t('instanceList.delete')}</span>
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )
                }
                {
                  openMenuId === inst.id && menuPosition && menuPosition.instanceId === inst.id && !menuPosition.useAbsolute && createPortal(
                    <motion.div
                      key={`menu-${inst.id}`}
                      data-menu-id={inst.id}
                      initial={false}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: -10 }}
                      transition={{ duration: 0.15, ease: "easeOut" }}
                      style={{
                        position: 'fixed',
                        top: `${menuPosition.top}px`,
                        left: `${menuPosition.left}px`,
                        width: menuPosition.isSmall ? '14rem' : '16rem',
                        minWidth: menuPosition.isSmall ? '14rem' : '16rem',
                        zIndex: 10000,
                        pointerEvents: 'auto',
                        visibility: 'visible',
                        display: 'block',
                        background: 'rgba(20, 20, 23, 0.93)',
                        backdropFilter: 'blur(40px) saturate(1.5)',
                        WebkitBackdropFilter: 'blur(40px) saturate(1.5)',
                        borderRadius: '16px',
                        padding: menuPosition.isSmall ? '6px' : '8px',
                        boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8)',
                        opacity: 1,
                        transform: 'translateY(0) scale(1)',
                      } as React.CSSProperties}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                    >
                      <div className="p-1 flex flex-col gap-2">
                        <button
                          className="sidebar-item-premium"
                          onClick={async (e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            setOpenMenuId(null);
                            setMenuPosition(null);
                            try {
                              await invoke("open_instance_folder", { instanceId: inst.id });
                            } catch (e) {
                              console.error("Error al abrir carpeta:", e);
                            }
                          }}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                          }}
                        >
                          <FolderOpen className="w-4 h-4 text-[#7099c4] group-hover:text-[#84a8cf] transition-colors duration-100" />
                          <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">{t('instanceList.viewFolder')}</span>
                        </button>
                        {canEditInstance(inst) && (
                          <div className="mx-4 !my-0 sidebar-divider-premium" />
                        )}
                        {canEditInstance(inst) && inst.fabric && (
                          <button
                            className="sidebar-item-premium"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              openEditFabricLoaderModal(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" className="text-gray-400 group-hover:text-gray-300 transition-colors duration-100" viewBox="0 0 16 16">
                              <path d="M15.502 1.94a.5.5 0 0 1 0 .706L14.459 3.69l-2-2L13.502.646a.5.5 0 0 1 .707 0l1.293 1.293zm-1.75 2.456-2-2L4.939 9.21a.5.5 0 0 0-.121.196l-.805 2.414a.25.25 0 0 0 .316.316l2.414-.805a.5.5 0 0 0 .196-.12l6.813-6.814z" />
                              <path fillRule="evenodd" d="M1 13.5A1.5 1.5 0 0 0 2.5 15h11a1.5 1.5 0 0 0 1.5-1.5v-6a.5.5 0 0 0-1 0v6a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5H9a.5.5 0 0 0 0-1H2.5A1.5 1.5 0 0 0 1 2.5z" />
                            </svg>
                            <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">{t('instanceList.editFabricLoader')}</span>
                          </button>
                        )}
                        {canEditInstance(inst) && (
                          <button
                            className="sidebar-item-premium"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              openEditModal(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" className="w-4 h-4 text-[#bd9a55] group-hover:text-[#c9a765] transition-colors duration-100" viewBox="0 0 16 16">
                              <path d="M7.068.727c.243-.97 1.62-.97 1.864 0l.071.286a.96.96 0 0 0 1.622.434l.205-.211c.695-.719 1.888-.03 1.613.931l-.08.284a.96.96 0 0 0 1.187 1.187l.283-.081c.96-.275 1.65.918.931 1.613l-.211.205a.96.96 0 0 0 .434 1.622l.286.071c.97.243.97 1.62 0 1.864l-.286.071a.96.96 0 0 0-.434 1.622l.211.205c.719.695.03 1.888-.931 1.613l-.284-.08a.96.96 0 0 0-1.187 1.187l.081.283c.275.96-.918 1.65-1.613.931l-.205-.211a.96.96 0 0 0-1.622.434l-.071.286c-.243.97-1.62.97-1.864 0l-.071-.286a.96.96 0 0 0-1.622-.434l-.205.211c-.695.719-1.888.03-1.613-.931l.08-.284a.96.96 0 0 0-1.186-1.187l-.284.081c-.96.275-1.65-.918-.931-1.613l.211-.205a.96.96 0 0 0-.434-1.622l-.286-.071c-.97-.243-.97-1.62 0-1.864l.286-.071a.96.96 0 0 0 .434-1.622l-.211-.205c-.719-.695-.03-1.888.931-1.613l.284.08a.96.96 0 0 0 1.187-1.186l-.081-.284c-.275-.96.918-1.65 1.613-.931l.205.211a.96.96 0 0 0 1.622-.434zM12.973 8.5H8.25l-2.834 3.779A4.998 4.998 0 0 0 12.973 8.5m0-1a4.998 4.998 0 0 0-7.557-3.779l2.834 3.78zM5.048 3.967l-.087.065zm-.431.355A4.98 4.98 0 0 0 3.002 8c0 1.455.622 2.765 1.615 3.678L7.375 8zm.344 7.646.087.065z" />
                            </svg>
                            <span className="font-medium text-white/90 group-hover:text-white transition-colors duration-100">Instance Settings</span>
                          </button>
                        )}
                        {canEditInstance(inst) && (
                          <button
                            className="sidebar-item-premium"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setOpenMenuId(null);
                              setMenuPosition(null);
                              setDeleteConfirmInst(inst);
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                            }}
                          >
                            <Trash2 className="w-4 h-4 text-[#c47a7a] group-hover:text-[#cf8f8f] transition-colors duration-100" />
                            <span className="font-medium text-[#cf8f8f] group-hover:text-[#dcaaaa] transition-colors duration-100">{t('instanceList.delete')}</span>
                          </button>
                        )}
                      </div>
                    </motion.div>,
                    document.body
                  )
                }
              </div>
            );
          })}
        </div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center py-16"
        >
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.2, type: "spring", stiffness: 200 }}
            className="w-24 h-24 mx-auto mb-6 rounded-lg bg-white/5 flex items-center justify-center"
          >
            <Search className="w-12 h-12 text-white/30" />
          </motion.div>
          <h3 className="text-xl font-semibold text-white mb-2">{t('instanceList.noInstancesFound')}</h3>
          <p className="text-white/60 mb-4">
            {t('instanceList.noInstancesFoundDescription').replace('{searchQuery}', searchQuery)}
          </p>
          <motion.div className="text-sm text-white/50">
            {t('instanceList.useSearchBar')}
          </motion.div>
        </motion.div>
      )
      }

      {/* Modal de edición */}
      <AnimatePresence>
        {editingInstance && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-50 p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ duration: 0.3 }}
              className="glass-modal w-full max-w-md shadow-2xl"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gradient">{t('instanceList.editInstance')}</h2>
                <motion.button
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={closeEditModal}
                  className="text-white/60 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
                >
                  <X className="w-6 h-6" />
                </motion.button>
              </div>

              <div className="space-y-5">
                {/* Nombre */}
                <div>
                  <label className="block text-sm font-semibold mb-3 text-white">{t('instanceList.instanceName')}</label>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="glass-input w-full"
                    placeholder={t('instanceList.instanceNamePlaceholder')}
                  />
                </div>

                {/* Versión */}
                <div>
                  <label className="block text-sm font-semibold mb-3 text-white">{t('instanceList.minecraftVersion')}</label>
                  <input
                    type="text"
                    value={editForm.version}
                    onChange={(e) => setEditForm({ ...editForm, version: e.target.value })}
                    className="glass-input w-full"
                    placeholder={t('instanceList.minecraftVersionPlaceholder')}
                  />
                </div>

                {/* Fabric */}
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="fabric"
                    checked={editForm.fabric}
                    onChange={(e) => setEditForm({ ...editForm, fabric: e.target.checked })}
                    className="w-5 h-5 text-blue-600 bg-white/10 border-white/20 rounded focus:ring-blue-500/50"
                  />
                  <label htmlFor="fabric" className="text-sm font-semibold text-white">{t('instanceList.useFabric')}</label>
                </div>

                {/* URL de imagen */}
                <div>
                  <label className="block text-sm font-semibold mb-3 text-white">{t('instanceList.imageUrl')}</label>
                  <input
                    type="text"
                    value={editForm.imageUrl}
                    onChange={(e) => setEditForm({ ...editForm, imageUrl: e.target.value })}
                    className="glass-input w-full"
                    placeholder={t('instanceList.imageUrlPlaceholder') || "https://ejemplo.com/imagen.png, .gif o URL de Giphy"}
                  />
                  <div className="text-xs text-white/60 mt-1">
                    {t('instanceList.imageUrlSupport')}
                  </div>
                </div>

                {/* Visibilidad */}
                <div>
                  <label className="block text-sm font-semibold mb-3 text-white">{t('instanceList.visibility')}</label>
                  <select
                    value={editForm.visibility}
                    onChange={(e) => setEditForm({ ...editForm, visibility: e.target.value as 'public' | 'whitelist' })}
                    className="glass-input w-full"
                  >
                    <option value="public">{t('instanceList.publicOption')}</option>
                    <option value="whitelist">{t('instanceList.whitelistOption')}</option>
                  </select>
                </div>

                {/* Usernames para whitelist */}
                {editForm.visibility === 'whitelist' && (
                  <div>
                    <label className="block text-sm font-semibold mb-3 text-white">{t('instanceList.whitelistUsernames')}</label>
                    <textarea
                      value={editForm.whitelistUsernames}
                      onChange={(e) => setEditForm({ ...editForm, whitelistUsernames: e.target.value })}
                      className="glass-input w-full resize-none"
                      rows={3}
                      placeholder={t('instanceList.whitelistUsernamesPlaceholder')}
                    />
                  </div>
                )}
              </div>

              {/* Botones */}
              <div className="flex gap-4 mt-8">
                <button
                  onClick={closeEditModal}
                  className="flex-1 glass-button !bg-gray-500/10 !text-gray-200 !py-3"
                >
                  {t('instanceList.cancel')}
                </button>
                <button
                  onClick={saveEditInstance}
                  className="flex-1 glass-button !bg-purple-600/20 !text-[#c8b8e0] !py-3 hover:!bg-purple-600/30 transition-all font-medium"
                >
                  {t('instanceList.save')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de búsqueda de mods */}
      <AnimatePresence>
        {modSearchInstance && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-50 p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ duration: 0.3 }}
              className="glass-modal w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gradient">{t('instanceList.addMods')} - {modSearchInstance.name}</h2>
                <motion.button
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={closeModSearchModal}
                  className="text-white/60 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
                >
                  <X className="w-6 h-6" />
                </motion.button>
              </div>

              {/* Barra de búsqueda */}
              <div className="flex gap-4 mb-6">
                <input
                  type="text"
                  value={modSearchQuery}
                  onChange={(e) => setModSearchQuery(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && searchMods()}
                  className="glass-input flex-1"
                  placeholder={t('instanceList.searchModsPlaceholder')}
                />
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={searchMods}
                  disabled={modSearchLoading || !modSearchQuery.trim()}
                  className="glass-button !bg-blue-500/20 !text-[#9dbcda] !px-6 !py-3 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {modSearchLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t('instanceList.searching')}
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      {t('instanceList.search')}
                    </>
                  )}
                </motion.button>
              </div>

              {/* Resultados de búsqueda */}
              <div className="flex-1 overflow-y-auto">
                {modSearchResults.length > 0 ? (
                  <div className="grid gap-4 mx-4">
                    {modSearchResults.map((mod) => (
                      <div key={mod.id} className="glass-card">
                        <div className="flex items-start gap-4">
                          {/* Icono del mod */}
                          <div className="w-16 h-16 rounded-md overflow-hidden bg-white/5 flex-shrink-0">
                            {mod.icon_url ? (
                              <img
                                src={mod.icon_url}
                                alt={mod.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-2xl">
                                <Package className="w-8 h-8" />
                              </div>
                            )}
                          </div>

                          {/* Información del mod */}
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-lg mb-2 truncate text-white">{mod.title}</h3>
                            <p className="text-sm text-white/70 mb-3 line-clamp-2">
                              {mod.description || 'Sin descripción disponible'}
                            </p>

                            {/* Metadatos */}
                            <div className="flex flex-wrap gap-4 text-xs text-white/60 mb-3">
                              <span className="flex items-center gap-1">
                                <User className="w-3 h-3" />
                                {mod.author}
                              </span>
                              <span className="flex items-center gap-1">
                                <DownloadIcon className="w-3 h-3" />
                                {mod.downloads?.toLocaleString() || 0} {t('instanceList.downloads')}
                              </span>
                              <span className="flex items-center gap-1">
                                <Star className="w-3 h-3" />
                                {mod.follows?.toLocaleString() || 0} {t('instanceList.followers')}
                              </span>
                              {mod.categories && mod.categories.length > 0 && (
                                <span className="flex items-center gap-1">
                                  <Tag className="w-3 h-3" />
                                  {mod.categories.slice(0, 3).join(', ')}
                                </span>
                              )}
                            </div>

                            {/* Versiones compatibles */}
                            {mod.game_versions && mod.game_versions.length > 0 && (
                              <div className="text-xs text-white/60 mb-3 flex items-center gap-1">
                                <Gamepad2 className="w-3 h-3" />
                                <span className="font-semibold">{t('instanceList.gameVersions')}:</span> {mod.game_versions.slice(0, 5).join(', ')}
                                {mod.game_versions.length > 5 && ` +${mod.game_versions.length - 5} ${t('instanceList.more')}`}
                              </div>
                            )}
                          </div>

                          {/* Botón de agregar */}
                          <motion.button
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                            onClick={() => addModToInstance(mod)}
                            className="glass-button !bg-green-500/20 !text-[#8cc0a5] !px-4 !py-2 flex-shrink-0 flex items-center gap-2"
                          >
                            <Plus className="w-4 h-4" />
                            {t('instanceList.add')}
                          </motion.button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : modSearchQuery && !modSearchLoading ? (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-center py-16 text-white/60"
                  >
                    <Search className="w-16 h-16 mx-auto mb-6 text-white/30" />
                    <p className="text-xl font-medium mb-2">{t('instanceList.noModsFound').replace('{query}', modSearchQuery)}</p>
                    <p className="text-sm">{t('instanceList.noModsFoundDescription')}</p>
                  </motion.div>
                ) : !modSearchQuery ? (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-center py-16 text-white/60"
                  >
                    <Package className="w-16 h-16 mx-auto mb-6 text-white/30" />
                    <p className="text-xl font-medium mb-2">{t('instanceList.searchModrinthMods')}</p>
                    <p className="text-sm">{t('instanceList.searchModrinthDescription')}</p>
                  </motion.div>
                ) : null}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de gestión de mods */}
      <AnimatePresence>
        {showModManagement && modManagementInstance && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-50 p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ duration: 0.3 }}
              className="glass-modal w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gradient">{t('instanceList.manageModsTitle')} - {modManagementInstance.name}</h2>
                <div className="flex items-center gap-3">
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      closeModManagementModal();
                      openModSearchModal(modManagementInstance);
                    }}
                    className="glass-button no-hover-transform flex items-center gap-2 text-white/75 hover:text-white px-4 py-2"
                  >
                    <Search className="w-4 h-4" />
                    <span className="text-sm">Discover Mods</span>
                  </motion.button>
                  <motion.button
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.9 }}
                    onClick={closeModManagementModal}
                    className="text-white/60 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
                  >
                    <X className="w-6 h-6" />
                  </motion.button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                  {/* Panel izquierdo: Mods actuales */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                        <Package className="w-5 h-5" />
                        {t('instanceList.currentMods')} ({instanceMods.length})
                      </h3>
                      {instanceMods.length > 0 && (
                        <div className="text-sm text-white/60 my-5">
                          {instanceMods.filter(mod => mod.isJar).length} {t('instanceList.jar')} • {instanceMods.filter(mod => !mod.isJar).length} {t('instanceList.otherMods')}
                        </div>
                      )}
                    </div>

                    {loadingInstanceMods ? (
                      <div className="glass-panel p-8 text-center">
                        <Loader2 className="w-8 h-8 animate-spin mx-auto mb-4 text-[#7099c4]" />
                        <p className="text-white/70">{t('instanceList.loading')}</p>
                      </div>
                    ) : instanceMods.length > 0 ? (
                      <div className="space-y-3 max-h-96 overflow-y-auto">
                        {instanceMods.map((mod, index) => (
                          <div key={index} className="glass-panel p-4">
                            <div className="flex items-center justify-between">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 mb-2">
                                  <div className="font-medium text-white truncate">
                                    {mod.name}
                                  </div>
                                  {mod.isJar && (
                                    <span className="text-xs px-2 py-1 rounded bg-green-500/20 text-white">
                                      {t('instanceList.jar')}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-white/60 space-y-1">
                                  <div>{t('instanceList.path')}: {mod.path}</div>
                                  <div className="flex items-center gap-4">
                                    <span>{t('instanceList.size')}: {mod.sizeFormatted}</span>
                                    <span>{t('instanceList.modified')}: {mod.lastModifiedFormatted}</span>
                                  </div>
                                </div>
                              </div>
                              <motion.button
                                whileHover={{ scale: 1.05 }}
                                whileTap={{ scale: 0.95 }}
                                onClick={() => deleteModFromInstance(modManagementInstance.id, mod.originalName || mod.name)}
                                className="glass-button !bg-red-500/10 !text-white !text-sm !px-3 !py-2 flex items-center gap-1"
                              >
                                <Trash2 className="w-4 h-4" />
                                {t('instanceList.remove')}
                              </motion.button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="glass-panel p-8 text-center">
                        <Package className="w-12 h-12 mx-auto mb-4 text-white/30" />
                        <p className="text-white/70">{t('instanceList.noModsInInstance')}</p>
                        <p className="text-sm text-white/50 mt-2">{t('instanceList.noModsInInstanceDescription')}</p>
                      </div>
                    )}
                  </div>

                  {/* Panel derecho: Agregar mods */}
                  <div className="space-y-4">
                    <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                      <Plus className="w-5 h-5" />
                      {t('instanceList.addModsTitle')}
                    </h3>

                    {/* Opción 1: Subir archivos JAR - Solo para administradores */}
                    {(userRole === 'admin' || canEditAll) && (
                      <div className="glass-panel p-4">
                        <h4 className="font-medium text-white mb-3 flex items-center gap-2">
                          <Upload className="w-4 h-4" />
                          {t('instanceList.uploadJarFiles')}
                        </h4>
                        <div className="space-y-3">
                          <input
                            type="file"
                            multiple
                            accept=".jar"
                            onChange={(e) => setUploadedModFiles(e.target.files)}
                            className="glass-input w-full"
                          />
                          {uploadedModFiles && uploadedModFiles.length > 0 && (
                            <div className="text-sm text-[#6fae8f]">
                              {uploadedModFiles.length} {t('instanceList.filesSelected')}
                            </div>
                          )}
                          <motion.button
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={uploadModFiles}
                            disabled={!uploadedModFiles || uploadedModFiles.length === 0}
                            className="glass-button !bg-green-500/20 !text-[#8cc0a5] w-full disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                          >
                            <Upload className="w-4 h-4" />
                            {t('instanceList.uploadMods')}
                          </motion.button>
                        </div>
                      </div>
                    )}

                    {/* Opción 2: Buscar mods */}
                    <div className="glass-panel p-4">
                      <h4 className="font-medium text-white mb-3 flex items-center gap-2">
                        <Search className="w-4 h-4" />
                        Buscar mods
                      </h4>
                      <p className="text-sm text-white/70 mb-3">
                        Busca y descarga mods desde Modrinth o CurseForge
                      </p>
                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => {
                          closeModManagementModal();
                          openModSearchModal(modManagementInstance);
                        }}
                        className="glass-button !bg-blue-500/20 !text-[#9dbcda] w-full flex items-center justify-center gap-2"
                      >
                        <Search className="w-4 h-4" />
                        {t('instanceList.searchModsButton')}
                      </motion.button>
                    </div>

                    {/* Información adicional */}
                    <div className="glass-panel p-4 bg-blue-500/5">
                      <h4 className="font-medium text-[#84a8cf] mb-2 flex items-center gap-2">
                        <Info className="w-4 h-4" />
                        {t('instanceList.information')}
                      </h4>
                      <div className="text-sm text-white/70 space-y-1">
                        <p>• {t('instanceList.modsAutoInstall')}</p>
                        <p>• {t('instanceList.onlyJarFiles')}</p>
                        <p>• {t('instanceList.modrinthCompatible')}</p>
                        <p>• {t('instanceList.minecraftVersionInfo')}: <span className="text-[#84a8cf] font-medium">{modManagementInstance.version}</span></p>
                        {modManagementInstance.fabric && (
                          <p>• {t('instanceList.fabricLoader')}: <span className="text-[#6fae8f] font-medium">Fabric</span></p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal para editar Fabric Loader */}
      <AnimatePresence>
        {editFabricLoaderInstance && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-xl"
            onClick={closeEditFabricLoaderModal}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="glass-panel-modal max-w-md w-full max-h-[90vh] overflow-y-auto !bg-[#08090b] shadow-[0_32px_128px_rgba(0,0,0,0.9)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6">
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-3">
                    <Loader2 className="w-6 h-6 text-gray-400" />
                    <h2 className="text-xl font-semibold text-white">{t('instanceList.editFabricLoader')}</h2>
                  </div>
                  <button
                    onClick={closeEditFabricLoaderModal}
                    className="text-white/60 hover:text-white transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4 mb-6">
                  <div>
                    <p className="text-white/80 mb-1"><span className="font-medium">{t('instanceList.instanceLabel')}:</span> {editFabricLoaderInstance.name}</p>
                    <p className="text-white/80 mb-1"><span className="font-medium">{t('instanceList.versionLabel')}:</span> {editFabricLoaderInstance.version}</p>
                    {currentLoader ? (
                      <p className="text-white/80 mb-4"><span className="font-medium">{t('instanceList.currentLoader')}:</span> <span className="text-gray-400">{currentLoader}</span></p>
                    ) : (
                      <p className="text-white/60 mb-4 text-sm">{t('instanceList.noLoaderDetected')}</p>
                    )}
                  </div>

                  {loadingLoaders ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="w-6 h-6 text-gray-400 animate-spin" />
                      <span className="ml-2 text-white/80">{t('instanceList.loadingLoaders')}</span>
                    </div>
                  ) : availableLoaders.length === 0 ? (
                    <div className="text-center py-8 text-white/60">
                      <p className="mb-2">{t('instanceList.noLoadersAvailable')}</p>
                      <p className="text-sm text-white/40">{t('instanceList.versionLabel')}: {editFabricLoaderInstance.version}</p>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-sm font-medium text-white/90 mb-2">
                        {t('instanceList.selectFabricLoader')}
                      </label>
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {availableLoaders.map((loader, index) => {
                          const loaderVersion = loader.version || loader.loader?.version || String(index);
                          const isStable = loader.stable !== undefined ? loader.stable : (loader.loader?.stable || false);
                          const isCurrentLoader = currentLoader && String(currentLoader).trim() === String(loaderVersion).trim();
                          const isSelected = selectedLoader && String(selectedLoader).trim() === String(loaderVersion).trim();

                          return (
                            <motion.button
                              key={loaderVersion || `loader-${index}`}
                              whileHover={{ backgroundColor: "rgba(255, 255, 255, 0.08)" }}
                              className={`w-full px-4 py-3 text-left rounded-xl border transition-all duration-300 ease-in-out glass-card-item ${isSelected
                                ? 'border-white/25 bg-white/[0.08]'
                                : 'border-transparent bg-white/2'
                                }`}
                              onClick={() => setSelectedLoader(loaderVersion)}
                            >
                              <div className="flex items-center justify-between">
                                <div>
                                  <span className="text-white font-medium">{loaderVersion}</span>
                                  {isStable && (
                                    <span className="ml-2 text-xs text-white/60 bg-white/10 px-2 py-0.5 rounded">{t('instanceList.stableLabel')}</span>
                                  )}
                                </div>
                                {(isCurrentLoader || isSelected) && (
                                  <div className={`w-2 h-2 rounded-lg ${isSelected ? 'bg-white' : 'bg-white/40'}`} />
                                )}
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={closeEditFabricLoaderModal}
                    disabled={updatingLoader}
                    className="flex-1 px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-white transition-colors disabled:opacity-50"
                  >
                    {t('instanceList.cancel')}
                  </button>
                  <button
                    onClick={handleUpdateFabricLoader}
                    disabled={!selectedLoader || selectedLoader === currentLoader || updatingLoader || loadingLoaders}
                    className="flex-1 !bg-white !text-black !py-3 rounded-lg hover:!bg-white/90 transition-all font-semibold disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {updatingLoader ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('instanceList.updatingLoader')}
                      </>
                    ) : (
                      t('instanceList.updateLoader')
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de confirmación de borrado de instancia — custom y bloqueante de verdad.
          (window.confirm no espera el clic en el WebView2 de Tauri → borraba al instante.) */}
      <AnimatePresence>
        {deleteConfirmInst && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
            onClick={() => { if (!deletingInstance) setDeleteConfirmInst(null); }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 24 }}
              transition={{ type: 'spring', damping: 24, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-md overflow-hidden rounded-2xl bg-neutral-900/95 shadow-2xl backdrop-blur-xl"
            >
              <div className="h-1 w-full bg-gradient-to-r from-transparent via-red-500 to-transparent" />
              <div className="p-6">
                <div className="flex items-start">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg font-bold text-white">{t('instanceList.deleteInstanceTitle')}</h3>
                    <p className="mt-1 break-words text-sm text-white/70">
                      {(t('instanceList.deleteInstanceConfirm') || '').replace('{id}', deleteConfirmInst.name || deleteConfirmInst.id)}
                    </p>
                    <p className="mt-2 text-xs text-[#cf8f8f]/80">{t('instanceList.deleteInstanceWarning')}</p>
                  </div>
                </div>
                <div className="mt-6 flex items-center justify-end gap-3">
                  <motion.button
                    whileHover={{ scale: deletingInstance ? 1 : 1.02 }}
                    whileTap={{ scale: deletingInstance ? 1 : 0.98 }}
                    disabled={deletingInstance}
                    onClick={() => setDeleteConfirmInst(null)}
                    className="rounded-lg bg-white/5 px-4 py-2 text-sm font-medium text-white/90 transition-colors hover:bg-white/10 disabled:opacity-50"
                  >
                    {t('instanceList.cancel')}
                  </motion.button>
                  <motion.button
                    whileHover={{ scale: deletingInstance ? 1 : 1.02 }}
                    whileTap={{ scale: deletingInstance ? 1 : 0.98 }}
                    disabled={deletingInstance}
                    onClick={async () => {
                      const target = deleteConfirmInst;
                      setDeletingInstance(true);
                      try {
                        await onDeleteInstance(target);
                        setDeleteConfirmInst(null);
                      } finally {
                        setDeletingInstance(false);
                      }
                    }}
                    className="flex items-center gap-2 rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-red-500/20 transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {deletingInstance ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    {t('instanceList.delete')}
                  </motion.button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div >
  );
}

