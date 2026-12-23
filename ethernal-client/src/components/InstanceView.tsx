import ChristmasLights from './ChristmasLights';
import { motion, AnimatePresence } from 'framer-motion';
import { isLowEffects, canUseVideo } from '../utils/renderProfile';
import { useSkinHead } from '../utils/skinHead';
import { ChevronLeft, ChevronRight, Puzzle, Images, Terminal, Camera, Play, ChevronDown, ChevronUp, Package, FolderOpen, FileText, Grid, List, X, Trash2, Gamepad2, Search, Copy, Save, Download, Loader2, Upload, Activity, Eye, EyeOff, Info } from 'lucide-react';
import { JavaIcon } from './Settings';
import FabricIcon from './icons/FabricIcon';
import { useHalloween } from '../utils/halloween';
import { CobwebSvg } from './HalloweenIcons';
import { useState, useEffect, useRef, useMemo } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useLanguage } from '../hooks/useLanguage';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useNotificationContext } from '../contexts/NotificationContext';
import { globalImageCache } from './InstanceList';
import { uploadModFile } from '../utils/upload';
import { useSocket } from '../contexts/SocketContext';
import { useDiscordRPC } from '../hooks/useDiscordRPC';
import { confirm } from '@tauri-apps/plugin-dialog';

// Detecta si el banner de la instancia es un video (mp4) → render <video> en vez de <img>.
const isVideoUrl = (u?: string): boolean => !!u && (/\.mp4(\?|#|$)/i.test(u) || u.startsWith('data:video'));


// Icono del apartado "Packs" (resourcepacks) — tres libros/lomos en un estante.
// stroke=currentColor para heredar el color del menú.
function PacksIcon({ className = '' }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect x="4.5" y="5" width="4.5" height="14" rx="1" />
      <rect x="9.75" y="5" width="4.5" height="14" rx="1" />
      <rect x="15" y="5" width="4.5" height="14" rx="1" />
      <path d="M5.6 7.6 L7.9 7.6" />
      <path d="M10.85 7.6 L13.15 7.6" />
      <path d="M16.1 7.6 L18.4 7.6" />
    </svg>
  );
}

interface InstanceViewProps {
  instance: {
    id: string;
    name: string;
    version: string;
    fabric: boolean;
    imageUrl?: string;
    whitelist?: boolean;
    createdBy?: string;
    minecraft_version?: string;
    fabric_loader_version?: string;
    memoryAllocation?: string | null;
    enabledResourcePacks?: string[] | null;
    blockSingleplayer?: boolean;
    disableModsSingleplayer?: boolean;
    captureMetadataEnabled?: boolean;
  };
  allInstances?: Array<{
    id: string;
    name: string;
    version: string;
    fabric: boolean;
    imageUrl?: string;
    whitelist?: boolean;
    createdBy?: string;
  }>;
  user: {
    gamertag: string;
    uuid: string;
    role?: string;
  } | null;
  cardPosition?: { x: number; y: number; width: number; height: number } | null;
  onBack: () => void;
  onPlay: () => void;
  onSettings: () => void;
  onInstanceChange?: (instance: InstanceViewProps['instance']) => void;
  onOpenModManagement?: (instance: any) => void;
  onOpenModSearch?: (instance: any) => void;
  server?: string;
  staffHeaders?: Record<string, string>;
  userRole?: string;
  autoPlay?: boolean;
  onShowDownloadModal: (show: boolean, progress: number, status: 'downloading' | 'completed' | 'error', message: string, instanceId?: string) => void;
  onInstanceLaunched?: (instanceId: string) => void;
  /** Hay un lanzamiento en curso (pantalla de carga o tarjeta mini). El backend tiene un solo
   *  ABORT_FLAG global, así que no se puede lanzar una segunda instancia a la vez. */
  launchBusy?: boolean;
}

type MenuSection = 'console' | 'mods' | 'packs' | 'screenshots' | 'settings';

// Respuesta de `preview_java_for_version` (Rust): qué Java usaría el lanzamiento para esta versión.
interface JavaPreview {
  required_major: number;
  source: 'settings' | 'system' | 'internal' | 'pending';
  path: string | null;
  major: number | null;
  settings_ignored_path: string | null;
  settings_ignored_major: number | null;
}

interface FabricLoader {
  version: string;
  stable: boolean;
  loader?: {
    version: string;
  };
}

/** Versiones de Minecraft que el agente de Bigotes sabe controlar en singleplayer (espejo de McTable.VERIFIED). */
const SP_SUPPORTED_VERSIONS = [
  '1.20.1', '1.20.2', '1.20.3', '1.20.4', '1.20.5', '1.20.6',
  '1.21', '1.21.1', '1.21.2', '1.21.3', '1.21.4', '1.21.5', '1.21.6', '1.21.7', '1.21.8', '1.21.9', '1.21.10', '1.21.11',
  '26.1', '26.1.1', '26.1.2', '26.2', '26.3',
];

export default function InstanceView({
  instance,
  allInstances: _allInstances = [],
  user,
  cardPosition,
  onBack,
  onPlay: _onPlay, // Rename to avoid conflict with local function
  onSettings: _onSettings,
  onInstanceChange,
  onOpenModManagement: _onOpenModManagement,
  onOpenModSearch,
  server = (() => {
    const envUrl = (import.meta as any).env?.VITE_SERVER_URL || "https://api.ethernalstudios.com";
    if (envUrl.includes('localhost') || envUrl.includes('127.0.0.1')) {
      return "https://api.ethernalstudios.com";
    }
    return envUrl;
  })(),
  staffHeaders = {},
  userRole,
  autoPlay = false,
  onShowDownloadModal,
  onInstanceLaunched,
  launchBusy = false
}: InstanceViewProps) {
  const { t } = useLanguage();
  const { isHalloween } = useHalloween();
  // Cabeza del jugador: MISMO sistema que el header (App.tsx). Antes esto era un
  // <img> directo a mc-heads.net/avatar, que cachea en su servidor y servía la
  // skin vieja durante meses (verificado: 2020 B de mc-heads frente a los 1754 B
  // reales de Mojang). useSkinHead baja la skin por el HTTP de Tauri desde
  // nuestro proxy /api/skin, que resuelve contra la sessionserver de Mojang.
  const headDataUrl = useSkinHead(user?.uuid || '', user?.gamertag || '', 64);
  const [selectedSection, setSelectedSection] = useState<MenuSection>('settings');
  const imageLoadedRef = useRef<{ [key: string]: boolean }>({});
  const cachedImagePathRef = useRef<{ [key: string]: string | null }>({});
  const [imageKey, setImageKey] = useState(() => Date.now());
  const [cachedImagePath, setCachedImagePath] = useState<string | null>(null);
  const imageCacheKeyRef = useRef<string>('');
  const [backgroundImageLoaded, setBackgroundImageLoaded] = useState(() => {
    const key = `${instance.id}-${instance.imageUrl}`;
    imageCacheKeyRef.current = key;
    // Iniciar como true para evitar el flash del overlay negro
    return true;
  });
  const [availableLoaders, setAvailableLoaders] = useState<FabricLoader[]>([]);
  const [currentLoader, setCurrentLoader] = useState<string>('');
  const [selectedLoader, setSelectedLoader] = useState<string>('');
  const [loadingLoaders, setLoadingLoaders] = useState(false);
  // Java que de verdad se usará al darle Play a ESTA instancia. Lo calcula Rust con la misma decisión
  // que el lanzamiento (Ajustes si sirve para la versión; si no, uno automático: 26.x → Java 25, el
  // resto → Java 21). Antes la tarjeta enseñaba el Java guardado en Ajustes aunque el lanzamiento
  // fuera a elegir otro (p. ej. Java 21 guardado y Minecraft 26.3, que exige 25).
  const [javaPreview, setJavaPreview] = useState<JavaPreview | null>(null);
  useEffect(() => {
    let cancelled = false;
    const gameVersion = instance.version || instance.minecraft_version || '';
    if (!gameVersion) return;
    (async () => {
      try {
        const p = await invoke<JavaPreview>('preview_java_for_version', { version: gameVersion });
        if (!cancelled) setJavaPreview(p);
      } catch { /* sin vista previa: la tarjeta queda con el texto genérico */ }
    })();
    return () => { cancelled = true; };
  }, [instance.id, instance.version, instance.minecraft_version]);
  const javaSourceLabel = !javaPreview ? ''
    : javaPreview.source === 'settings' ? t('instancePage.javaSourceSettings')
    : javaPreview.source === 'system' ? t('instancePage.javaSourceAuto')
    : javaPreview.source === 'internal' ? t('instancePage.javaSourceInternal')
    : t('instancePage.javaPendingInstall');
  // Aviso solo si hay un Java guardado en Ajustes que NO se va a usar para esta versión
  const javaIgnoredNote = !javaPreview?.settings_ignored_path ? ''
    : (javaPreview.settings_ignored_major != null && javaPreview.settings_ignored_major < javaPreview.required_major)
      ? t('instancePage.javaSettingsIgnored')
          .replace('{saved}', String(javaPreview.settings_ignored_major))
          .replace('{needed}', String(javaPreview.required_major))
      : t('instancePage.javaSettingsUnusable');

  const [showLoaderDropdown, setShowLoaderDropdown] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<string[]>([]);
  const consoleEndRef = useRef<HTMLDivElement | null>(null);
  const consoleContainerRef = useRef<HTMLDivElement | null>(null);
  const [shouldAutoScroll, setShouldAutoScroll] = useState(true);
  // Pre-clasifica el color de cada línea UNA vez por update del array, no por
  // re-render. Antes hacíamos 3× line.toLowerCase().includes(...) por línea
  // en cada render → con 1500 líneas eran 4500 ops por re-render, y cualquier
  // cosa que tocara el state del padre re-renderizaba todo.
  const classifiedConsoleLogs = useMemo(() => {
    return consoleLogs.map(line => {
      const lower = line.toLowerCase();
      let color = 'text-gray-300';
      if (lower.includes('error') || lower.includes('exception') || lower.includes('fatal')) {
        color = 'text-[#c47a7a]';
      } else if (lower.includes('warn')) {
        color = 'text-[#bd9a55]';
      }
      return { line, color };
    });
  }, [consoleLogs]);
  const [instanceMods, setInstanceMods] = useState<any[]>([]);
  const [selectedMods, setSelectedMods] = useState<string[]>([]);
  const [loadingMods, setLoadingMods] = useState(false);
  const [modSearchQuery, setModSearchQuery] = useState<string>('');
  const [instanceTexturePacks, setInstanceTexturePacks] = useState<any[]>([]);
  const [loadingTexturePacks, setLoadingTexturePacks] = useState(false);
  const [packSearchQuery, setPackSearchQuery] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'A-Z' | 'Z-A'>('A-Z');
  const [packSortOrder, setPackSortOrder] = useState<'A-Z' | 'Z-A'>('A-Z');
  const [memoryAllocation, setMemoryAllocation] = useState<string>(instance.memoryAllocation || '4096');
  const [savingMemory, setSavingMemory] = useState<boolean>(false);
  // Switches de un jugador (los aplica Bigotes dentro del juego). Solo los ve y edita quien puede editar la instancia.
  const [blockSp, setBlockSp] = useState<boolean>(!!instance.blockSingleplayer);
  const [modsOffSp, setModsOffSp] = useState<boolean>(!!instance.disableModsSingleplayer);
  const [captureMetadataEnabled, setCaptureMetadataEnabled] = useState(instance.captureMetadataEnabled ?? true);
  const [savingSp, setSavingSp] = useState<boolean>(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadedModFiles, setUploadedModFiles] = useState<File[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [showUploadResourcePackModal, setShowUploadResourcePackModal] = useState(false);
  const [uploadedResourcePackFiles, setUploadedResourcePackFiles] = useState<File[]>([]);
  const [isResourcePackDragOver, setIsResourcePackDragOver] = useState(false);
  const [uploadingResourcePacks, setUploadingResourcePacks] = useState(false);
  const resourcePackDragDropRef = useRef<HTMLDivElement | null>(null);
  const resourcePackDragDropUnlistenRef = useRef<(() => void) | null>(null);
  const dragDropRef = useRef<HTMLDivElement | null>(null);
  const dragDropUnlistenRef = useRef<(() => void) | null>(null);
  const [availableRAM, setAvailableRAM] = useState<number>(8192);
  const [screenshots, setScreenshots] = useState<Array<{ filename: string; modified: string }>>([]);
  const [screenshotUrls, setScreenshotUrls] = useState<Map<string, string>>(new Map());
  const [loadingScreenshots, setLoadingScreenshots] = useState(false);
  const [screenshotViewMode, setScreenshotViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedScreenshotIndex, setSelectedScreenshotIndex] = useState<number | null>(null);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [screenshotToRename, setScreenshotToRename] = useState<string | null>(null);
  const [newScreenshotName, setNewScreenshotName] = useState<string>('');
  const [selectedScreenshots, setSelectedScreenshots] = useState<Set<string>>(new Set());
  const { addNotification } = useNotificationContext();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [screenshotSortBy, setScreenshotSortBy] = useState<'name' | 'date'>('name');
  const [screenshotSortOrder, setScreenshotSortOrder] = useState<'asc' | 'desc'>('asc');
  const [showSortDropdown, setShowSortDropdown] = useState(false);
  const [showDownloadOverlay, setShowDownloadOverlay] = useState(false);
  const [downloadingModId, setDownloadingModId] = useState<string | null>(null);
  const { socket } = useSocket();
  const discordRPC = useDiscordRPC();

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [downloadingInstance, setDownloadingInstance] = useState<string | null>(null);
  const [launchingInstance, setLaunchingInstance] = useState<string | null>(null);

  // Audio effect removed as requested to only play during download/launch
  // Auto-play effect removed as we reverted the auto-open behavior

  // Auto-play cuando se abre el InstanceView con autoPlay=true
  useEffect(() => {
    if (autoPlay) {
      // Pequeño delay para que la UI se renderice primero
      const timer = setTimeout(() => {
        downloadModsAndPlay();
      }, 500);

      return () => clearTimeout(timer);
    }
  }, [autoPlay]); // Solo ejecutar una vez cuando se monta

  useEffect(() => {
    const checkRunning = async () => {
      try {
        const running = await invoke<boolean>('check_instance_running', {
          instanceId: instance.id
        });
        setIsRunning(running);
      } catch (error) {
        console.error('Error checking instance running status:', error);
        setIsRunning(false);
      }
    };

    checkRunning();

    const interval = setInterval(checkRunning, 2000);

    return () => clearInterval(interval);
  }, [instance.id]);


  useEffect(() => {
    if (!socket) return;

    socket.emit('join-instance', instance.id);

    const handleUpdates = (data: any) => {
      if (data.instanceId === instance.id) {
        if (data.action === 'upload' || data.type === 'resourcepacks') {
          loadInstanceTexturePacks();
          addNotification({ title: t('instanceList.resourcePacksUpdated'), type: 'success' });
        }
        if (data.action === 'toggle' && data.enabledResourcePacks) {
          const newEnabledList: string[] = data.enabledResourcePacks || [];

          // Fetch server packs to know what to disable (Server Managed && Not in Enabled List)
          fetch(`${server}/api/instances/${instance.id}/texturepacks`, { headers: staffHeaders })
            .then(res => res.json())
            .then(data => {
              const serverPacks: any[] = data.texturepacks || [];
              const disableList = serverPacks
                .filter(p => !newEnabledList.includes(p.name))
                .map(p => p.name);

              invoke('sync_resource_packs', {
                instanceId: instance.id,
                enable: newEnabledList,
                disable: disableList
              }).catch(e => console.error("[Socket Sync] Failed to sync packs", e));
            })
            .catch(err => console.error("[Socket Sync] Failed to fetch server packs for sync", err));

          setInstanceTexturePacks(prev => prev.map(p => ({
            ...p,
            enabled: newEnabledList.includes(p.name)
          })));
        }
      }
    };

    socket.on('resource-packs-updated', handleUpdates);

    return () => {
      socket.emit('leave-instance', instance.id);
      socket.off('resource-packs-updated', handleUpdates);
    };
  }, [socket, instance.id]);

  useEffect(() => {
    if (!user?.gamertag) return;

    let lastServerState: string | null = null;

    const syncResourcePacksFromServer = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const instances = await invoke<any[]>('get_instances', { username: user.gamertag, role: user.role || null });
        const serverInstance = instances.find((inst: any) => inst.id === instance.id);

        if (serverInstance && serverInstance.enabledResourcePacks) {
          const serverEnabledPacks = Array.isArray(serverInstance.enabledResourcePacks)
            ? serverInstance.enabledResourcePacks.map((p: string) => p.replace(/^file\//, '')).sort()
            : [];

          const serverStateKey = JSON.stringify(serverEnabledPacks);

          if (lastServerState === serverStateKey) {
            return;
          }

          lastServerState = serverStateKey;

          const currentEnabledPacks = (instance.enabledResourcePacks || [])
            .map((p: string) => p.replace(/^file\//, ''))
            .sort();

          const needsSync = JSON.stringify(serverEnabledPacks) !== JSON.stringify(currentEnabledPacks);

          if (needsSync) {

            fetch(`${server}/api/instances/${instance.id}/texturepacks`, { headers: staffHeaders })
              .then(res => res.json())
              .then(data => {
                const serverPacks: any[] = data.texturepacks || [];
                const disableList = serverPacks
                  .filter(p => !serverEnabledPacks.includes(p.name))
                  .map(p => p.name);

                invoke('sync_resource_packs', {
                  instanceId: instance.id,
                  enable: serverEnabledPacks,
                  disable: disableList
                }).then(() => {
                  loadInstanceTexturePacks();
                  if (onInstanceChange) {
                    onInstanceChange({
                      ...instance,
                      enabledResourcePacks: serverInstance.enabledResourcePacks
                    });
                  }
                }).catch(e => console.error("[Polling Sync] Failed to sync packs", e));
              })
              .catch(err => console.error("[Polling Sync] Failed to fetch server packs", err));
          }
        }
      } catch (error) {
        console.error('[Polling Sync] Error sincronizando resource packs:', error);
      }
    };

    const interval = setInterval(syncResourcePacksFromServer, 5000);

    return () => clearInterval(interval);
  }, [instance.id, instance.enabledResourcePacks, user?.gamertag, server, staffHeaders, onInstanceChange]);

  useEffect(() => {
    const convertGiphyUrl = (url: string) => {
      if (url.includes('giphy.com') && url.includes('/gifs/')) {
        const giphyId = url.split('/gifs/')[1]?.split('-')[0] || url.split('/').pop()?.split('?')[0];
        if (giphyId) {
          return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
        }
      }
      if (url.includes('giphy.com/media/')) {
        const parts = url.split('/media/');
        if (parts[1]) {
          const giphyId = parts[1].split('/')[0];
          return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
        }
      }
      const giphyIdMatch = url.match(/giphy\.com\/(?:gifs|embed|clips)\/([a-zA-Z0-9]+)/);
      if (giphyIdMatch && giphyIdMatch[1]) {
        const giphyId = giphyIdMatch[1];
        return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
      }
      return url;
    };

    const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
    imageCacheKeyRef.current = imageCacheKey;
    const wasLoaded = imageLoadedRef.current[imageCacheKey];
    const cachedPathFromRef = cachedImagePathRef.current[imageCacheKey];

    if (wasLoaded && cachedPathFromRef) {
      setCachedImagePath(cachedPathFromRef);
      requestAnimationFrame(() => {
        setBackgroundImageLoaded(true);
      });
      return;
    }

    if (wasLoaded && cachedImagePath) {
      cachedImagePathRef.current[imageCacheKey] = cachedImagePath;
      requestAnimationFrame(() => {
        setBackgroundImageLoaded(true);
      });
      return;
    }

    if (wasLoaded) {
      requestAnimationFrame(() => {
        setBackgroundImageLoaded(true);
      });
    }

    const loadCachedImage = async () => {
      if (instance.imageUrl && instance.imageUrl.trim()) {
        // Check globalImageCache first (instant — already loaded by InstanceList)
        const globalCachedPath = globalImageCache.get(instance.id);
        if (globalCachedPath) {
          cachedImagePathRef.current[imageCacheKey] = globalCachedPath;
          setCachedImagePath(globalCachedPath);
          imageLoadedRef.current[imageCacheKey] = true;
          requestAnimationFrame(() => {
            setBackgroundImageLoaded(true);
          });
          return;
        }

        try {
          const cachedPath = await invoke<string | null>('get_cached_image_path', {
            instanceId: instance.id,
            imageUrl: instance.imageUrl.trim()
          });

          if (cachedPath) {
            try {
              const imageData = await invoke<number[]>('get_cached_image_data', {
                instanceId: instance.id,
                imageUrl: instance.imageUrl.trim()
              });

              if (imageData && imageData.length > 0) {
                const uint8Array = new Uint8Array(imageData);
                const fileExtension = cachedPath.toLowerCase().split('.').pop() || 'png';
                const mimeType = fileExtension === 'jpg' || fileExtension === 'jpeg'
                  ? 'image/jpeg'
                  : fileExtension === 'gif'
                    ? 'image/gif'
                    : 'image/png';
                const blob = new Blob([uint8Array], { type: mimeType });
                const fileUrl = URL.createObjectURL(blob);
                if (cachedImagePathRef.current[imageCacheKey] && cachedImagePathRef.current[imageCacheKey]?.startsWith('blob:')) {
                  URL.revokeObjectURL(cachedImagePathRef.current[imageCacheKey]!);
                }
                cachedImagePathRef.current[imageCacheKey] = fileUrl;
                setCachedImagePath(fileUrl);

                const img = new Image();
                img.src = fileUrl;
                if (img.complete) {
                  imageLoadedRef.current[imageCacheKey] = true;
                  requestAnimationFrame(() => {
                    setBackgroundImageLoaded(true);
                  });
                } else {
                  img.onload = () => {
                    imageLoadedRef.current[imageCacheKey] = true;
                    requestAnimationFrame(() => {
                      setBackgroundImageLoaded(true);
                    });
                  };
                  img.onerror = () => {
                    imageLoadedRef.current[imageCacheKey] = false;
                    requestAnimationFrame(() => {
                      setBackgroundImageLoaded(true);
                    });
                  };
                }
              } else {
                setCachedImagePath(null);
                if (!wasLoaded) {
                  setImageKey(Date.now());
                  requestAnimationFrame(() => {
                    setBackgroundImageLoaded(true);
                  });
                }
              }
            } catch (error) {
              console.error('Error leyendo imagen en caché:', error);
              setCachedImagePath(null);
              if (!wasLoaded) {
                setImageKey(Date.now());
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              }
            }
          } else {
            setCachedImagePath(null);
            const finalUrl = convertGiphyUrl(instance.imageUrl.trim());
            setImageKey(Date.now());
            const img = new Image();
            img.src = `${finalUrl}?nocache=${Date.now()}`;
            if (img.complete) {
              imageLoadedRef.current[imageCacheKey] = true;
              requestAnimationFrame(() => {
                setBackgroundImageLoaded(true);
              });
            } else {
              img.onload = () => {
                imageLoadedRef.current[imageCacheKey] = true;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              };
              img.onerror = () => {
                imageLoadedRef.current[imageCacheKey] = false;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              };
            }
          }
        } catch (error) {
          console.error('Error obteniendo imagen en caché:', error);
          setCachedImagePath(null);
          if (!wasLoaded) {
            setImageKey(Date.now());
            requestAnimationFrame(() => {
              setBackgroundImageLoaded(true);
            });
          }
        }
      } else {
        setCachedImagePath(null);
        if (!wasLoaded) {
          setImageKey(Date.now());
          requestAnimationFrame(() => {
            setBackgroundImageLoaded(true);
          });
        }
      }
    };

    loadCachedImage();
  }, [instance.id, instance.imageUrl, instance.name]);

  useEffect(() => {
    const loadMemory = async () => {
      let memory = instance.memoryAllocation || '4096';

      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const localMem = await invoke<string | null>('get_instance_memory_override', { instanceId: instance.id });
        if (localMem) {
          memory = localMem;
        }
      } catch (e) {
        console.error("Failed to load local memory", e);
      }

      setMemoryAllocation(memory);
    };

    if (!savingMemory) {
      loadMemory();
    }
  }, [instance.memoryAllocation, instance.id]);

  useEffect(() => {
    const loadAvailableRAM = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const ram = await invoke<number>('get_available_ram');
        setAvailableRAM(ram);
      } catch (err) {
        console.error('Error cargando RAM disponible:', err);
        setAvailableRAM(8192); // Default fallback
      }
    };
    loadAvailableRAM();
  }, []);

  const saveMemoryAllocation = async (value: string) => {
    if (savingMemory) return;

    const numValue = parseInt(value);
    if (isNaN(numValue) || numValue < 512) {
      console.error('Valor de memoria inválido:', value);
      return;
    }

    setSavingMemory(true);
    const valueToSave = numValue.toString();
    let localSaveSuccess = false;

    try {
      // Save locally first (per user preference)
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('save_instance_memory_override', {
          instanceId: instance.id,
          memory: valueToSave
        });
        localSaveSuccess = true;
      } catch (localErr) {
        console.error('Error saving local memory override:', localErr);
      }

      // Try to save to server (might fail if user is not creator)
      try {
        const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            ...staffHeaders
          },
          body: JSON.stringify({
            memoryAllocation: valueToSave
          })
        });

        if (response.ok) {
          const result = await response.json();
          const savedValue = result.memoryAllocation || valueToSave;

          setMemoryAllocation(savedValue);

          if (onInstanceChange) {
            const updatedInstance = {
              ...instance,
              memoryAllocation: savedValue
            };
            onInstanceChange(updatedInstance);
          }
          addNotification({ title: t('instancePage.memorySaved'), type: 'success' });
        } else {
          // If server fails but local succeeded, rely on local
          if (localSaveSuccess) {
            console.warn('Server update failed, but local save succeeded. Using local value.');
            setMemoryAllocation(valueToSave);
            addNotification({ title: t('instancePage.memorySavedLocal'), type: 'success' }); // Consider adding a new translation key or reusing generic success
          } else {
            const errorText = await response.text();
            console.error('Error guardando memoria:', errorText);
            addNotification({ title: `${t('instancePage.errorSavingMemory')} ${errorText}`, type: 'error' });
            setMemoryAllocation(instance.memoryAllocation || '4096');
          }
        }
      } catch (networkError) {
        // Network error
        if (localSaveSuccess) {
          console.warn('Network error saving to server, but local save succeeded.');
          setMemoryAllocation(valueToSave);
          addNotification({ title: t('instancePage.memorySavedLocal'), type: 'success' });
        } else {
          console.error('Error guardando memoria:', networkError);
          addNotification({ title: `${t('instancePage.errorSavingMemory')}: ${networkError}`, type: 'error' });
          setMemoryAllocation(instance.memoryAllocation || '4096');
        }
      }

    } catch (error) {
      console.error('Error general guardando memoria:', error);
      // Fallback
      if (localSaveSuccess) {
        setMemoryAllocation(valueToSave);
      } else {
        setMemoryAllocation(instance.memoryAllocation || '4096');
      }
    } finally {
      setSavingMemory(false);
    }
  };

  // Guarda uno o los dos switches de un jugador en el API. El launcher los baja al juego en vivo (cada pocos
  // segundos) y Bigotes los aplica sin reiniciar Minecraft. Si falla se deshace el cambio visual.
  const saveSingleplayerPolicy = async (patch: { blockSingleplayer?: boolean; disableModsSingleplayer?: boolean; captureMetadataEnabled?: boolean }) => {
    const prevBlock = blockSp;
    const prevMods = modsOffSp;
    const prevCapture = captureMetadataEnabled;
    if (patch.blockSingleplayer !== undefined) setBlockSp(patch.blockSingleplayer);
    if (patch.disableModsSingleplayer !== undefined) setModsOffSp(patch.disableModsSingleplayer);
    if (patch.captureMetadataEnabled !== undefined) setCaptureMetadataEnabled(patch.captureMetadataEnabled);
    setSavingSp(true);
    try {
      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', ...staffHeaders },
        body: JSON.stringify(patch)
      });
      if (!response.ok) throw new Error(await response.text());
      if (onInstanceChange) {
        onInstanceChange({
          ...instance,
          blockSingleplayer: patch.blockSingleplayer ?? prevBlock,
          disableModsSingleplayer: patch.disableModsSingleplayer ?? prevMods,
          captureMetadataEnabled: patch.captureMetadataEnabled ?? prevCapture
        });
      }
      addNotification({ title: t('instancePage.instanceControlsSaved'), type: 'success' });
    } catch (err) {
      setBlockSp(prevBlock);
      setModsOffSp(prevMods);
      setCaptureMetadataEnabled(prevCapture);
      addNotification({ title: `${t('instancePage.instanceControlsSaveError')} ${err}`, type: 'error' });
    } finally {
      setSavingSp(false);
    }
  };

  // Si cambia la instancia (o el valor llega actualizado del servidor), los switches siguen a la instancia.
  useEffect(() => {
    setBlockSp(!!instance.blockSingleplayer);
    setModsOffSp(!!instance.disableModsSingleplayer);
    setCaptureMetadataEnabled(instance.captureMetadataEnabled ?? true);
  }, [instance.id, instance.blockSingleplayer, instance.disableModsSingleplayer, instance.captureMetadataEnabled]);

  useEffect(() => {
    if (selectedSection === 'settings' && instance.fabric) {
      loadFabricLoaders();
    }
    if (selectedSection === 'mods') {
      loadInstanceMods();
    }
    if (selectedSection === 'packs') {
      loadInstanceTexturePacks();
    }

    if (selectedSection === 'settings') {
      const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
      const wasLoaded = imageLoadedRef.current[imageCacheKey];
      const cachedPathFromRef = cachedImagePathRef.current[imageCacheKey];

      if (wasLoaded && cachedPathFromRef) {
        if (cachedImagePath !== cachedPathFromRef) {
          setCachedImagePath(cachedPathFromRef);
        }
        if (!backgroundImageLoaded) {
          requestAnimationFrame(() => {
            setBackgroundImageLoaded(true);
          });
        }
      } else if (wasLoaded && !backgroundImageLoaded) {
        requestAnimationFrame(() => {
          setBackgroundImageLoaded(true);
        });
      } else if (cachedPathFromRef && cachedImagePath !== cachedPathFromRef) {
        setCachedImagePath(cachedPathFromRef);
      }
    }
  }, [selectedSection, instance.id, instance.version, instance.fabric, instance.imageUrl, instance.enabledResourcePacks]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (showLoaderDropdown && !target.closest('.loader-dropdown-container')) {
        setShowLoaderDropdown(false);
      }
    };

    if (showLoaderDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showLoaderDropdown]);

  // Ordenar mods cuando cambie el sortOrder
  useEffect(() => {
    if (selectedSection === 'mods') {
      setInstanceMods((prevMods) => {
        if (prevMods.length === 0) return prevMods;
        const sorted = [...prevMods];
        if (sortOrder === 'A-Z') {
          sorted.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
        } else {
          sorted.sort((a: any, b: any) => (b.name || '').localeCompare(a.name || ''));
        }
        // Desactivados al fondo (sort estable → mantiene el orden A-Z dentro de
        // cada grupo). Se aplica solo al (re)entrar al apartado de mods o cambiar
        // el orden — NO al togglear — así un mod recién apagado no salta al fondo
        // al instante; recién baja al volver a entrar a mods o refrescar.
        sorted.sort((a: any, b: any) => (a.enabled === false ? 1 : 0) - (b.enabled === false ? 1 : 0));
        return sorted;
      });
    }
  }, [sortOrder, selectedSection]);

  // Ordenar texture packs cuando cambie el packSortOrder
  useEffect(() => {
    if (selectedSection === 'packs') {
      setInstanceTexturePacks((prevPacks) => {
        if (prevPacks.length === 0) return prevPacks;
        const sorted = [...prevPacks];
        if (packSortOrder === 'A-Z') {
          sorted.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
        } else {
          sorted.sort((a: any, b: any) => (b.name || '').localeCompare(a.name || ''));
        }
        return sorted;
      });
    }
  }, [packSortOrder, selectedSection]);

  const loadInstanceMods = async () => {
    setLoadingMods(true);
    try {
      const headers: Record<string, string> = { ...staffHeaders };
      const response = await fetch(`${server}/api/instances/${instance.id}/mods`, {
        headers: headers
      });

      if (response.ok) {
        const data = await response.json();
        let mods = data.mods || [];

        const sortedMods = [...mods];
        if (sortOrder === 'A-Z') {
          sortedMods.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
        } else {
          sortedMods.sort((a: any, b: any) => (b.name || '').localeCompare(a.name || ''));
        }
        // Desactivados al fondo (estable). Solo al cargar/refrescar, no al togglear.
        sortedMods.sort((a: any, b: any) => (a.enabled === false ? 1 : 0) - (b.enabled === false ? 1 : 0));

        setInstanceMods(sortedMods);
      } else {
        setInstanceMods([]);
      }
    } catch (error) {
      console.error(t('instancePage.loadingMods'), error);
      setInstanceMods([]);
    } finally {
      setLoadingMods(false);
    }
  };

  // Activar/desactivar un mod sin borrarlo. El backend lo excluye del bundle y del
  // .ethmodpkg (Guardian), así el cliente lo purga; el .jar queda en el server para
  // reactivarlo. Update optimista + revertir si el server falla.
  const [togglingModEnabled, setTogglingModEnabled] = useState<string | null>(null);
  const handleToggleModEnabled = async (mod: any) => {
    const targetName: string = mod.originalName || mod.name;
    const displayName: string = mod.name || targetName;
    const currentlyEnabled = mod.enabled !== false;
    const newEnabled = !currentlyEnabled;

    setTogglingModEnabled(targetName);
    setInstanceMods(prev => prev.map(m =>
      (m.originalName || m.name) === targetName ? { ...m, enabled: newEnabled } : m
    ));

    try {
      const response = await fetch(
        `${server}/api/instances/${encodeURIComponent(instance.id)}/mods/${encodeURIComponent(targetName)}/enabled`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...staffHeaders },
          body: JSON.stringify({ enabled: newEnabled })
        }
      );
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || response.statusText);
      }
      addNotification({
        title: newEnabled
          ? `${displayName}: activado`
          : `${displayName}: desactivado (no se cargará hasta reactivarlo)`,
        type: 'success'
      });
    } catch (err: any) {
      // Revertir el estado optimista
      setInstanceMods(prev => prev.map(m =>
        (m.originalName || m.name) === targetName ? { ...m, enabled: currentlyEnabled } : m
      ));
      addNotification({ title: `Error: ${err?.message || err}`, type: 'error' });
    } finally {
      setTogglingModEnabled(null);
    }
  };


  const handleTogglePack = async (packName: string) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const newState = await invoke<boolean>('toggle_resource_pack', {
        instanceId: instance.id,
        packName: packName
      });

      setInstanceTexturePacks(prev => {
        const nextState = prev.map(p => {
          if (p.name === packName) {
            return { ...p, enabled: newState };
          }
          return p;
        });

        if (userRole === 'admin' || user?.role === 'admin') {
          const enabledPacks = nextState.filter(p => p.enabled).map(p => p.name);

          fetch(`${server}/api/instances/${instance.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              ...staffHeaders
            },
            body: JSON.stringify({
              enabledResourcePacks: enabledPacks
            })
          })
            .then(async (response) => {
              if (response.ok) {
                const updatedInstanceData = await response.json();

                if (onInstanceChange && updatedInstanceData.enabledResourcePacks !== undefined) {
                  onInstanceChange({
                    ...instance,
                    enabledResourcePacks: updatedInstanceData.enabledResourcePacks
                  });
                }

                setTimeout(() => {
                  loadInstanceTexturePacks();
                }, 500);
              } else {
                console.error("Failed to sync enabled packs:", await response.text());
              }
            })
            .catch(e => console.error("Failed to sync enabled packs:", e));
        }

        return nextState;
      });

    } catch (error) {
      console.error('Failed to toggle pack', error);
      addNotification({ title: `Error toggling pack: ${error}`, type: 'error' });
    }
  };

  const uploadModFiles = async () => {
    if (!uploadedModFiles || uploadedModFiles.length === 0) return;

    setUploading(true);
    try {
      // Subida por archivo vía helper: los >90MB van por chunks (Cloudflare
      // rechaza cuerpos >100MB en el edge y el fetch fallaba como "CORS").
      let totalUploaded = 0;
      for (let i = 0; i < uploadedModFiles.length; i++) {
        const file = uploadedModFiles[i];
        setUploadProgress(`${file.name} (${i + 1}/${uploadedModFiles.length})`);
        const result = await uploadModFile(server, instance.id, file, { ...staffHeaders }, (fraction) => {
          setUploadProgress(`${file.name} (${i + 1}/${uploadedModFiles.length}) — ${Math.round(fraction * 100)}%`);
        });
        totalUploaded += result.count;
      }
      addNotification({ title: t('instanceList.modsUploadedSuccessfully').replace('{count}', totalUploaded.toString()), type: 'success' });
      setUploadedModFiles([]);
      setShowUploadModal(false);
      await loadInstanceMods();
    } catch (error: any) {
      console.error('Error subiendo mods:', error);
      addNotification({ title: `${t('instanceList.errorUploadingMods')}: ${error?.message || error}`, type: 'error' });
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const uploadResourcePackFiles = async () => {
    if (!uploadedResourcePackFiles || uploadedResourcePackFiles.length === 0) return;

    setUploadingResourcePacks(true);
    try {
      // 1. Upload to Server (Existing logic)
      const formData = new FormData();
      uploadedResourcePackFiles.forEach(file => {
        formData.append('files', file);
      });

      const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/files/texturepacks`, {
        method: 'POST',
        headers: { ...staffHeaders },
        body: formData
      });

      if (response.ok) {
        const result = await response.json();

        // 2. Save Locally (New logic for "Instant" appearance)
        try {
          const { invoke } = await import('@tauri-apps/api/core');

          for (const file of uploadedResourcePackFiles) {
            const arrayBuffer = await file.arrayBuffer();
            const uint8Array = new Uint8Array(arrayBuffer);
            await invoke('save_resource_pack_local', {
              instanceId: instance.id,
              filename: file.name,
              data: Array.from(uint8Array)
            });
          }
          addNotification({ title: t('instanceList.resourcePacksUploadedSuccessfully').replace('{count}', result.count.toString()), type: 'success' });
        } catch (localError) {
          console.error('Error saving local pack:', localError);
          // Still success effectively as server has it, but log error
        }

        setUploadedResourcePackFiles([]);
        setShowUploadResourcePackModal(false);
        await loadInstanceTexturePacks();
      } else {
        const errorData = await response.json();
        addNotification({ title: `${t('instanceList.errorUploadingResourcePacks')}: ${errorData.error || response.statusText}`, type: 'error' });
      }
    } catch (error) {
      console.error('Error subiendo resource packs:', error);
      addNotification({ title: `${t('instanceList.errorUploadingResourcePacks')}: ${error}`, type: 'error' });
    } finally {
      setUploadingResourcePacks(false);
    }
  };

  // Setup drag and drop listeners using Tauri API
  useEffect(() => {
    if (!showUploadModal) {
      if (dragDropUnlistenRef.current) {
        dragDropUnlistenRef.current();
        dragDropUnlistenRef.current = null;
      }
      return;
    }

    const setupDragDropListener = async () => {
      try {
        if (dragDropUnlistenRef.current) {
          dragDropUnlistenRef.current();
        }

        const webview = getCurrentWebview();
        dragDropUnlistenRef.current = await webview.onDragDropEvent(async (event) => {
          if (event.payload.type === 'enter') {
            setIsDragOver(true);
            return;
          }
          if (event.payload.type === 'leave') {
            setIsDragOver(false);
            return;
          }
          if (event.payload.type === 'over') {
            const element = dragDropRef.current;
            if (element && 'x' in event.payload && 'y' in event.payload) {
              const rect = element.getBoundingClientRect();
              const x = event.payload.x as number;
              const y = event.payload.y as number;
              if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                setIsDragOver(true);
              } else {
                setIsDragOver(false);
              }
            }
            return;
          }
          if (event.payload.type !== 'drop') {
            return;
          }

          if (!event.payload.paths || event.payload.paths.length === 0) {
            return;
          }

          setIsDragOver(false);

          // Filtrar solo archivos .jar
          const jarPaths = event.payload.paths.filter((path: string) =>
            path.toLowerCase().endsWith('.jar')
          );

          if (jarPaths.length === 0) {
            addNotification({ title: t('instanceList.pleaseDragOnlyJarFiles'), type: 'error' });
            return;
          }

          // Leer los archivos usando invoke
          const files: File[] = [];
          for (const filePath of jarPaths) {
            try {
              const fileName = filePath.split(/[/\\]/).pop() || 'mod.jar';
              const data = await invoke<number[]>('read_mod_file', { path: filePath });
              const uint8Array = new Uint8Array(data);
              const blob = new Blob([uint8Array], { type: 'application/java-archive' });
              files.push(new File([blob], fileName, { type: 'application/java-archive' }));
            } catch (error) {
              console.error('Error reading file:', filePath, error);
            }
          }

          if (files.length > 0) {
            setUploadedModFiles(prev => [...prev, ...files]);
          }
        });
      } catch (error) {
        console.error('Failed to set up drag and drop listener:', error);
      }
    };

    setupDragDropListener();

    return () => {
      if (dragDropUnlistenRef.current) {
        dragDropUnlistenRef.current();
        dragDropUnlistenRef.current = null;
      }
    };
  }, [showUploadModal]);

  useEffect(() => {
    if (!showUploadResourcePackModal) {
      if (resourcePackDragDropUnlistenRef.current) {
        resourcePackDragDropUnlistenRef.current();
        resourcePackDragDropUnlistenRef.current = null;
      }
      return;
    }

    const setupDragDropListener = async () => {
      try {
        if (resourcePackDragDropUnlistenRef.current) {
          resourcePackDragDropUnlistenRef.current();
        }

        const webview = getCurrentWebview();
        resourcePackDragDropUnlistenRef.current = await webview.onDragDropEvent(async (event) => {
          if (event.payload.type === 'enter') {
            setIsResourcePackDragOver(true);
            return;
          }
          if (event.payload.type === 'leave') {
            setIsResourcePackDragOver(false);
            return;
          }
          if (event.payload.type === 'over') {
            const element = resourcePackDragDropRef.current;
            if (element && 'x' in event.payload && 'y' in event.payload) {
              const rect = element.getBoundingClientRect();
              const x = event.payload.x as number;
              const y = event.payload.y as number;
              if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                setIsResourcePackDragOver(true);
              } else {
                setIsResourcePackDragOver(false);
              }
            }
            return;
          }
          if (event.payload.type !== 'drop') {
            return;
          }

          if (!event.payload.paths || event.payload.paths.length === 0) {
            return;
          }

          setIsResourcePackDragOver(false);

          const packPaths = event.payload.paths.filter((path: string) =>
            path.toLowerCase().endsWith('.zip') || path.toLowerCase().endsWith('.mcpack')
          );

          if (packPaths.length === 0) {
            addNotification({ title: t('instanceList.pleaseDragOnlyZipMcpackFiles'), type: 'error' });
            return;
          }

          const files: File[] = [];
          for (const filePath of packPaths) {
            try {
              const fileName = filePath.split(/[/\\]/).pop() || 'pack.zip';
              const data = await invoke<number[]>('read_mod_file', { path: filePath });
              const uint8Array = new Uint8Array(data);
              const blob = new Blob([uint8Array], { type: 'application/zip' });
              files.push(new File([blob], fileName, { type: 'application/zip' }));
            } catch (error) {
              console.error('Error reading file:', filePath, error);
            }
          }

          if (files.length > 0) {
            setUploadedResourcePackFiles(prev => [...prev, ...files]);
          }
        });
      } catch (error) {
        console.error('Failed to set up drag and drop listener:', error);
      }
    };

    setupDragDropListener();

    return () => {
      if (resourcePackDragDropUnlistenRef.current) {
        resourcePackDragDropUnlistenRef.current();
        resourcePackDragDropUnlistenRef.current = null;
      }
    };
  }, [showUploadResourcePackModal]);

  const loadInstanceTexturePacks = async () => {
    setLoadingTexturePacks(true);
    try {
      // Fetch from Server (Source of Truth)
      let serverPacks: any[] = [];
      try {
        const headers: Record<string, string> = { ...staffHeaders };
        const response = await fetch(`${server}/api/instances/${instance.id}/texturepacks`, { headers });
        if (response.ok) {
          const data = await response.json();
          serverPacks = data.texturepacks || [];
        }
      } catch (err) {
        console.warn('Failed to fetch server packs', err);
      }

      // Fetch Local (Files on disk)
      let localPacks: any[] = [];
      try {
        localPacks = await invoke<any[]>('list_resource_packs', { instanceId: instance.id });
      } catch (err) {
        console.warn('Failed to fetch local packs', err);
      }

      // Merge packs (Server + Local)
      const packMap = new Map<string, any>();

      // Add server packs first
      serverPacks.forEach(p => {
        packMap.set(p.name, { ...p, source: 'Server' });
      });

      // Add/Merge local packs
      localPacks.forEach(p => {
        const existing = packMap.get(p.name);
        // If it exists in both, we can assume it's "Downloaded" or just present. 
        // We defer to local properties if meaningful, but keep existing metadata if local is sparse.
        packMap.set(p.name, { ...(existing || {}), ...p, source: existing ? 'Server' : 'Local' });
      });

      let allPacks = Array.from(packMap.values());

      if (instance.enabledResourcePacks && Array.isArray(instance.enabledResourcePacks) && instance.enabledResourcePacks.length > 0) {
        const enabledSet = new Set(instance.enabledResourcePacks.map(p => p.replace(/^file\//, '')));

        const enableList = instance.enabledResourcePacks;

        const disableList = serverPacks
          .filter(p => !enabledSet.has(p.name))
          .map(p => p.name);

        try {
          await invoke('sync_resource_packs', {
            instanceId: instance.id,
            enable: enableList,
            disable: disableList
          });
        } catch (e) {
          console.error("[Sync] Failed to batch sync packs", e);
        }

        allPacks = allPacks.map(p => {
          if (enabledSet.has(p.name)) {
            return { ...p, enabled: true };
          }
          if (serverPacks.some(sp => sp.name === p.name)) {
            return { ...p, enabled: false };
          }
          return p;
        });
      } else {

        try {
          const localEnabledPacks = await invoke<string[]>('get_enabled_resource_packs', { instanceId: instance.id });
          const localEnabledSet = new Set(localEnabledPacks.map(p => p.replace(/^file\//, '')));

          allPacks = allPacks.map(p => {
            if (localEnabledSet.has(p.name)) {
              return { ...p, enabled: true };
            }
            return { ...p, enabled: false };
          });
        } catch (e) {
          console.warn('[Sync] Failed to get local enabled packs, using current state', e);
        }
      }

      if (packSortOrder === 'A-Z') {
        allPacks.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
        allPacks.sort((a: any, b: any) => (b.name || '').localeCompare(a.name || ''));
      }

      setInstanceTexturePacks(allPacks);
    } catch (error) {
      console.error('Error cargando resource packs:', error);
      setInstanceTexturePacks([]);
    } finally {
      setLoadingTexturePacks(false);
    }
  };

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    if (selectedSection === 'console') {
      // Cap UI a las últimas N líneas. El backend ya recorta a 256KB del final,
      // pero para mods MUY chatty (5-10k lines/min) eso sigue siendo ~3-5k
      // líneas que React tendría que reconciliar cada 2s — suficiente para
      // engagear el GC del WebView en máquinas débiles. 1500 líneas cubre el
      // último minuto de actividad típica sin colapsar el renderer.
      const MAX_LINES = 1500;
      const loadLogs = async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const logContent = await invoke<string>('read_instance_logs', { instanceId: instance.id });

          if (logContent) {
            const lines = logContent.split('\n').filter(line => line.trim().length > 0);
            const capped = lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines;
            // Evita re-render si el contenido no cambió (mismo número de
            // líneas + último igual = casi seguro mismo contenido). React
            // entonces no reconcilia el árbol entero por cada poll.
            setConsoleLogs(prev => {
              if (prev.length === capped.length && prev[prev.length - 1] === capped[capped.length - 1]) {
                return prev;
              }
              return capped;
            });
          } else {
            setConsoleLogs(prev => (prev.length === 1 && prev[0] === t('instancePage.noLogsAvailable')) ? prev : [t('instancePage.noLogsAvailable')]);
          }
        } catch (error: any) {
          if (error?.includes('No such file') || error?.includes('not found')) {
            setConsoleLogs(prev => (prev.length === 1 && prev[0] === t('instancePage.noLogsAvailable')) ? prev : [t('instancePage.noLogsAvailable')]);
          } else {
            console.error(t('instancePage.errorLoadingLogs'), error);
            setConsoleLogs([`${t('instancePage.errorLoadingLogs')} ${error}`]);
          }
        }
      };

      loadLogs();
      // Antes: 1s. A 2s la consola sigue sintiéndose "viva" pero el WebView
      // tiene la mitad de presión — usuarios con CPU lenta dejan de tener
      // freezes al abrir la pestaña de consola con una instancia activa.
      intervalId = setInterval(loadLogs, 2000);
    } else {
      setConsoleLogs([]);
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [selectedSection, instance.id]);


  useEffect(() => {
    if (selectedSection === 'screenshots') {
      const loadScreenshots = async () => {
        setLoadingScreenshots(true);
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const screenshotFiles = await invoke<Array<{ filename: string; modified: string }>>('get_instance_screenshots', { instanceId: instance.id });

          // Ordenar screenshots
          const sorted = [...screenshotFiles].sort((a, b) => {
            if (screenshotSortBy === 'name') {
              const comparison = a.filename.localeCompare(b.filename);
              return screenshotSortOrder === 'asc' ? comparison : -comparison;
            } else {
              // Ordenar por fecha
              const dateA = a.modified || '';
              const dateB = b.modified || '';
              const comparison = dateA.localeCompare(dateB);
              return screenshotSortOrder === 'asc' ? comparison : -comparison;
            }
          });

          setScreenshots(sorted);
        } catch (error) {
          console.error('Error cargando screenshots:', error);
          setScreenshots([]);
        } finally {
          setLoadingScreenshots(false);
        }
      };
      loadScreenshots();
    } else {
      setScreenshots([]);
      screenshotUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      screenshotUrlsRef.current = new Map();
      setScreenshotUrls(new Map());
    }
  }, [selectedSection, instance.id, screenshotSortBy, screenshotSortOrder]);

  // Copia de las URLs vigentes, para el efecto de carga y para liberarlas.
  const screenshotUrlsRef = useRef<Map<string, string>>(new Map());

  // Carga las capturas en paralelo (de SCREENSHOT_CONCURRENCY en
  // SCREENSHOT_CONCURRENCY) y enseña cada una en cuanto llega, en vez de esperar
  // a tenerlas todas. Las URLs blob se reutilizan si la captura ya estaba
  // cargada (p. ej. al cambiar el orden) y solo se liberan cuando dejan de
  // usarse o al salir de la sección.
  useEffect(() => {
    if (screenshots.length === 0) return;
    let cancelled = false;
    const SCREENSHOT_CONCURRENCY = 4;
    const wanted = new Set(screenshots.map((s) => s.filename));

    // Soltar las que ya no están en la lista (borradas o renombradas).
    // Al borrar o renombrar NO hay que vaciar screenshotUrls a mano: el ref aún
    // tendría las URLs viejas, no se pediría nada y la galería quedaría en gris.
    setScreenshotUrls((prev) => {
      let changed = false;
      const next = new Map(prev);
      next.forEach((url, name) => {
        if (!wanted.has(name)) {
          URL.revokeObjectURL(url);
          next.delete(name);
          changed = true;
        }
      });
      return changed ? next : prev;
    });

    const pending = screenshots.filter((s) => !screenshotUrlsRef.current.has(s.filename));
    let cursor = 0;
    const worker = async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      while (!cancelled && cursor < pending.length) {
        const screenshot = pending[cursor++];
        try {
          // Respuesta binaria: llega como ArrayBuffer, sin pasar por JSON. Pero si
          // el WebView bloquea el protocolo ipc: (en Linux y macOS la CSP no lo
          // permite), Tauri cae a postMessage y llega como number[]: un Blob hecho
          // con esa lista guarda el texto "137,80,78…" y la imagen sale rota.
          // Uint8Array acepta las dos formas.
          const imageData = new Uint8Array(await invoke<ArrayBuffer | number[]>('get_screenshot_data', {
            instanceId: instance.id,
            filename: screenshot.filename
          }));
          if (cancelled) return;
          const fileExtension = screenshot.filename.toLowerCase().split('.').pop() || 'png';
          const mimeType = fileExtension === 'jpg' || fileExtension === 'jpeg' ? 'image/jpeg' : 'image/png';
          const url = URL.createObjectURL(new Blob([imageData], { type: mimeType }));
          setScreenshotUrls((prev) => {
            const next = new Map(prev);
            const old = next.get(screenshot.filename);
            if (old) URL.revokeObjectURL(old);
            next.set(screenshot.filename, url);
            return next;
          });
        } catch (error) {
          console.error(`Error cargando screenshot ${screenshot.filename}:`, error);
        }
      }
    };
    for (let i = 0; i < SCREENSHOT_CONCURRENCY; i++) worker();

    return () => { cancelled = true; };
  }, [screenshots, instance.id]);

  // Libera todas las URLs blob al desmontar.
  useEffect(() => {
    screenshotUrlsRef.current = screenshotUrls;
  }, [screenshotUrls]);
  useEffect(() => () => {
    screenshotUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    if (selectedSection === 'console' && consoleEndRef.current && shouldAutoScroll) {
      const container = consoleContainerRef.current;
      if (container) {
        const { scrollTop, scrollHeight, clientHeight } = container;
        const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
        if (isNearBottom) {
          // 'auto' (instant) en vez de 'smooth': el smooth scroll animaba en
          // cada update (cada 2s) y bloqueaba el compositor cuando había
          // muchas líneas, contribuyendo al freeze. Salto instantáneo basta.
          consoleEndRef.current.scrollIntoView({ behavior: 'auto' });
        }
      }
    }
  }, [consoleLogs, selectedSection, shouldAutoScroll]);

  useEffect(() => {
    if (selectedScreenshotIndex !== null) {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setSelectedScreenshotIndex(prev => {
            if (prev === null) return null;
            return prev > 0 ? prev - 1 : screenshots.length - 1;
          });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setSelectedScreenshotIndex(prev => {
            if (prev === null) return null;
            return prev < screenshots.length - 1 ? prev + 1 : 0;
          });
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setSelectedScreenshotIndex(null);
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [selectedScreenshotIndex, screenshots.length]);

  useEffect(() => {
    const container = consoleContainerRef.current;
    if (!container || selectedSection !== 'console') return;

    let scrollTimeout: ReturnType<typeof setTimeout>;

    const handleScroll = () => {
      clearTimeout(scrollTimeout);

      const { scrollTop, scrollHeight, clientHeight } = container;
      const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;

      scrollTimeout = setTimeout(() => {
        setShouldAutoScroll(isNearBottom);
      }, 150);

      if (!isNearBottom) {
        setShouldAutoScroll(false);
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      container.removeEventListener('scroll', handleScroll);
      clearTimeout(scrollTimeout);
    };
  }, [selectedSection]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (showLoaderDropdown && !target.closest('.loader-dropdown-container')) {
        setShowLoaderDropdown(false);
      }
      if (showSortDropdown && !target.closest('.sort-dropdown-container')) {
        setShowSortDropdown(false);
      }
    };

    if (showLoaderDropdown || showSortDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [showLoaderDropdown, showSortDropdown]);

  const loadFabricLoaders = async () => {
    if (!instance.fabric) return;

    setLoadingLoaders(true);
    try {
      const headers: Record<string, string> = { ...staffHeaders };

      let detectedLoader = '0.17.2';

      const profileResponse = await fetch(`${server}/api/instances/${instance.id}/fabric-profile`, {
        headers: headers
      });

      if (profileResponse.ok) {
        const profile = await profileResponse.json();
        // Usar actualLoaderVersion del servidor, o extraer del ID como fallback
        detectedLoader = profile.actualLoaderVersion || (() => {
          if (profile.id) {
            const idParts = profile.id.split('-');
            for (const part of idParts) {
              if (part.match(/^0\.\d+\.\d+/)) {
                return part;
              }
            }
          }
          return '0.17.2';
        })();
      }

      setCurrentLoader(detectedLoader);
      setSelectedLoader(detectedLoader);

      const gameVersion = instance.version || instance.minecraft_version || '1.20.2';
      const endpoint = `${server}/api/fabric/loaders/${gameVersion}`;

      const loadersResponse = await fetch(endpoint, {
        headers: headers
      });

      if (loadersResponse.ok) {
        const data = await loadersResponse.json();
        const loaders = Array.isArray(data) ? data : (data.loaders || []);

        const has0172 = loaders.some((l: FabricLoader) => {
          const version = l.version || l.loader?.version || '';
          return version === '0.17.2';
        });

        if (!has0172) {
          loaders.unshift({
            version: '0.17.2',
            stable: true,
            loader: { version: '0.17.2' }
          });
        }

        loaders.sort((a: FabricLoader, b: FabricLoader) => {
          const aVersion = a.version || a.loader?.version || '';
          const bVersion = b.version || b.loader?.version || '';

          if (aVersion === '0.17.2') return -1;
          if (bVersion === '0.17.2') return 1;

          if (a.stable !== b.stable) {
            return a.stable ? -1 : 1;
          }

          return bVersion.localeCompare(aVersion);
        });

        setAvailableLoaders(loaders);
      } else {
        setAvailableLoaders([{
          version: '0.17.2',
          stable: true,
          loader: { version: '0.17.2' }
        }]);
      }
    } catch (error) {
      console.error(t('instancePage.errorLoadingLoaders'), error);
      setAvailableLoaders([{
        version: '0.17.2',
        stable: true,
        loader: { version: '0.17.2' }
      }]);
    } finally {
      setLoadingLoaders(false);
    }
  };



  const convertGiphyUrl = (url: string): string => {
    if (!url || !url.includes('giphy.com')) return url;
    if (url.includes('media.giphy.com') || url.includes('media2.giphy.com') || url.includes('media3.giphy.com') || url.includes('media4.giphy.com')) {
      if (url.includes('/giphy.gif') || url.includes('/source.gif') || url.includes('/original.gif')) {
        return url;
      }
      const mediaIdMatch = url.match(/media[0-9]*\.giphy\.com\/media\/([^\/]+)/);
      if (mediaIdMatch && mediaIdMatch[1]) {
        const giphyId = mediaIdMatch[1];
        return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
      }
    }
    if (url.includes('i.giphy.com')) {
      const idMatch = url.match(/i\.giphy\.com\/([^\/]+)\.gif/);
      if (idMatch && idMatch[1]) {
        const giphyId = idMatch[1];
        return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
      }
    }
    const giphyIdMatch = url.match(/giphy\.com\/(?:gifs|embed|clips)\/([a-zA-Z0-9]+)/);
    if (giphyIdMatch && giphyIdMatch[1]) {
      const giphyId = giphyIdMatch[1];
      return `https://media.giphy.com/media/${giphyId}/giphy.gif`;
    }
    return url;
  };

  const defaultBackgroundUrl = 'https://launcher.soulhost.es/multimedia/fondodiesminutos.png';
  const backgroundUrl = instance.imageUrl
    ? (cachedImagePath || `${convertGiphyUrl(instance.imageUrl.trim())}?nocache=${imageKey}`)
    : `${defaultBackgroundUrl}?nocache=${imageKey}`;

  const getInitialContentAnimation = () => {
    if (!cardPosition) {
      return {
        x: 0,
        y: 0,
        scale: 1,
        opacity: 0,
      };
    }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const sidebarWidth = 151;

    const cardViewportCenterX = cardPosition.x + cardPosition.width / 2;
    const cardViewportCenterY = cardPosition.y + cardPosition.height / 2;

    const targetContentWidth = viewportWidth - sidebarWidth;
    const targetContentHeight = viewportHeight;

    const initialScaleX = cardPosition.width / targetContentWidth;
    const initialScaleY = cardPosition.height / targetContentHeight;
    const initialScale = Math.min(initialScaleX, initialScaleY);

    const initialX = cardViewportCenterX - sidebarWidth - (targetContentWidth / 2);
    const initialY = cardViewportCenterY - (targetContentHeight / 2);

    return {
      x: initialX,
      y: initialY,
      scale: initialScale,
      opacity: 0,
    };
  };

  const initialContentAnimation = getInitialContentAnimation();

  const copyScreenshotToClipboard = async (filename: string) => {
    try {
      await invoke('copy_screenshot_to_clipboard', {
        instanceId: instance.id,
        filename: filename
      });

      addNotification({
        title: t('instancePage.screenshotCopied') || 'Imagen copiada al portapapeles',
        type: 'success'
      });
    } catch (error) {
      console.error('Error copiando imagen al portapapeles:', error);
      addNotification({
        title: t('instancePage.errorCopyingScreenshot') || 'Error al copiar la imagen',
        type: 'error'
      });
    }
  };

  const saveScreenshotToFile = async (filename: string, instanceId: string) => {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const buffer = await invoke<ArrayBuffer | number[]>('get_screenshot_data', {
        instanceId: instanceId,
        filename: filename
      });
      // write_temp_file recibe Vec<u8> por JSON: necesita una lista de números.
      const imageData = Array.from(new Uint8Array(buffer));

      const selectedPath = await save({
        title: t('instancePage.saveScreenshot') || 'Guardar screenshot',
        defaultPath: filename,
        filters: [{
          name: 'Imagen',
          extensions: ['png', 'jpg', 'jpeg']
        }]
      });

      if (selectedPath) {
        await invoke('write_temp_file', {
          path: selectedPath,
          data: imageData
        });
        addNotification({
          title: t('instancePage.screenshotSaved') || 'Screenshot guardado',
          type: 'success'
        });
      }
    } catch (error) {
      console.error('Error guardando screenshot:', error);
      addNotification({
        title: t('instancePage.errorSavingScreenshot') || 'Error al guardar la imagen',
        type: 'error'
      });
    }
  };

  const downloadModsAndPlay = async () => {
    let aborted = false;
    let unlisten: (() => void) | undefined;
    const onAbort = () => {
      aborted = true;
      unlisten?.();
      unlisten = undefined;
      setDownloadingInstance(null);
      setLaunchingInstance(null);
    };
    window.addEventListener('launch-aborted', onAbort);

    try {
      if (isRunning || launchBusy) return;

      const inst = instance;
      setDownloadingInstance(inst.id);
      setLaunchingInstance(inst.id);

      // Lógica para lanzar instancia
      onShowDownloadModal(true, 0, 'downloading', t('instanceList.startingDownload'), inst.id);

      // Verificar si es la primera vez que se abre la instancia
      const isFirstTime = await invoke('check_instance_first_time', { instanceId: inst.id });
      if (aborted) return;

      if (isFirstTime) {
        onShowDownloadModal(true, 10, 'downloading', t('instanceList.downloadingAssetsFirstTime'), inst.id);
      } else {
        onShowDownloadModal(true, 10, 'downloading', t('instanceList.loadingInstance'), inst.id);
      }

      // Paso 1: Preparación
      await new Promise(resolve => setTimeout(resolve, 300));
      if (aborted) return;
      onShowDownloadModal(true, 20, 'downloading', isFirstTime ? t('instanceList.verifyingInstance') : t('instanceList.loadingConfiguration'), inst.id);

      // Paso 2: Verificación
      await new Promise(resolve => setTimeout(resolve, 400));
      if (aborted) return;
      onShowDownloadModal(true, 40, 'downloading', isFirstTime ? t('instanceList.preparingFiles') : t('instanceList.verifyingAssets'), inst.id);

      // Paso 3: Intentar descarga opcional de mods
      onShowDownloadModal(true, 60, 'downloading', isFirstTime ? t('instanceList.checkingAvailableMods') : t('instanceList.preparingMods'), inst.id);

      // Verificar estado del servidor primero
      try {
        onShowDownloadModal(true, 70, 'downloading', t('instanceList.verifyingServer'), inst.id);

        // Verificar si el servidor responde
        const healthCheck = await fetch(`${server}/api/health`, {
          method: 'GET',
          headers: { ...staffHeaders }
        });

        if (aborted) return;

        if (healthCheck.ok) {
          onShowDownloadModal(true, 75, 'downloading', isFirstTime ? t('instanceList.serverAvailable') : t('instanceList.serverAvailable'), inst.id);
        } else {
          onShowDownloadModal(true, 75, 'downloading', isFirstTime ? t('instanceList.serverProblems') : t('instanceList.serverProblems'), inst.id);
        }
      } catch (serverError) {
        if (aborted) return;
        onShowDownloadModal(true, 75, 'downloading', isFirstTime ? t('instanceList.serverUnavailable') : t('instanceList.serverUnavailable'), inst.id);
      }

      // Los mods se descargarán automáticamente en launch_instance
      onShowDownloadModal(true, 85, 'downloading', t('instanceList.modsDownloadedCorrectly'), inst.id);
      // Paso 4: Finalización
      onShowDownloadModal(true, 90, 'downloading', isFirstTime ? t('instanceList.finishingDownload') : t('instanceList.finishingLoad'), inst.id);
      await new Promise(resolve => setTimeout(resolve, 500));
      if (aborted) return;

      // Lanzar la instancia
      onShowDownloadModal(true, 90, 'downloading', isFirstTime ? t('instanceList.startingMinecraft') : t('instanceList.launchingMinecraft'), inst.id);

      try {
        // Escuchar eventos de progreso de descarga detallados
        unlisten = await listen<unknown>('download-progress', (event) => {
          if (aborted) return;
          const payload: any = event.payload;
          // Struct de progreso (el emit_progress del backend). Solo el del Bigotes mueve la barra aquí: la primera descarga del
          // bundle de mods (~540 MB) llega en este tramo final, que arranca en 90, así que ocupa del 90 al 99.
          if (payload && typeof payload === 'object') {
            if (payload.stage !== 'bigotes') return;
            const pct = typeof payload.percent === 'number' && !isNaN(payload.percent) ? payload.percent : 0;
            const mb = (b: number) => (b / 1024 / 1024).toFixed(0);
            const text = typeof payload.total === 'number' && payload.total > 0
              ? `${payload.message} ${pct}% (${mb(payload.current)} de ${mb(payload.total)} MB)`
              : String(payload.message ?? '');
            onShowDownloadModal(true, 90 + Math.round(pct * 0.09), 'downloading', text, inst.id);
            return;
          }
          const text = typeof payload === 'string' ? payload : String(payload ?? '');
          let progressValue = 90;
          // Intentar extraer porcentaje del mensaje (ej: "Descargando: mod.jar (50%)")
          const match = text.match(/\((\d+)%\)/);
          if (match) {
            progressValue = parseInt(match[1]);
          }
          onShowDownloadModal(true, progressValue, 'downloading', text, inst.id);
        });

        if (aborted) return;

        const launchResult = await invoke('launch_instance', {
          instanceId: inst.id,
          version: inst.version,
          useFabric: inst.fabric,
          memoryMB: inst.memoryAllocation ? parseInt(inst.memoryAllocation) || 4096 : 4096
        });
        if (aborted) return;
        // Verificar que el lanzamiento fue exitoso
        if (launchResult && typeof launchResult === 'string' && launchResult.includes('launched:')) {
          try {
            const saved = localStorage.getItem('ethernal.lastPlayedMap');
            const map = saved ? JSON.parse(saved) : {};
            map[inst.id] = Date.now();
            localStorage.setItem('ethernal.lastPlayedMap', JSON.stringify(map));
          } catch (e) {
            console.error('Error saving last played time in InstanceView:', e);
          }

          onShowDownloadModal(true, 100, 'completed', t('instanceList.minecraftStartedSuccessfully'), inst.id);

          setIsRunning(true);

          if (discordRPC.isConnected) {
            discordRPC.setPlayingState(inst.name, inst.version || '1.20.2');
          }

          if (onInstanceLaunched) {
            onInstanceLaunched(inst.id);
          }

          // Verificar si se debe cerrar el launcher al lanzar
          const closeOnLaunch = localStorage.getItem('ethernal.closeOnLaunch');
          const shouldClose = closeOnLaunch ? JSON.parse(closeOnLaunch) : false;

          setTimeout(async () => {
            onShowDownloadModal(false, 0, 'completed', '');
            setDownloadingInstance(null);
            setLaunchingInstance(null);

            if (shouldClose) {
              try {
                const { getCurrentWindow } = await import('@tauri-apps/api/window');
                await getCurrentWindow().hide();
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
        const isAbort = launchError.toString().toLowerCase().includes('abortado');

        onShowDownloadModal(true, 0, 'error', isAbort ? 'Lanzamiento cancelado' : `${t('instanceList.errorLaunchingMinecraft')}: ${launchError.toString()}`, inst.id);

        // Si es un aborto, cerramos mucho más rápido
        setTimeout(() => {
          onShowDownloadModal(false, 0, 'error', '');
          setDownloadingInstance(null);
          setLaunchingInstance(null);
        }, isAbort ? 1000 : 3000);
      } finally {
        if (unlisten) {
          unlisten();
        }
      }

    } catch (e: any) {
      if (aborted) return;
      console.error('Error lanzando instancia:', e);
      const isAbort = e.toString().toLowerCase().includes('abortado');
      onShowDownloadModal(true, 0, 'error', isAbort ? 'Lanzamiento cancelado' : `Error: ${e.toString()}`, instance.id);

      setTimeout(() => {
        onShowDownloadModal(false, 0, 'error', '');
        setDownloadingInstance(null);
        setLaunchingInstance(null);
      }, isAbort ? 1000 : 3000);
    } finally {
      window.removeEventListener('launch-aborted', onAbort);
    }
  };

  const menuItems: Array<{ id: MenuSection; label: string; icon: any }> = [
    { id: 'console', label: t('instancePage.console') || 'Console', icon: Terminal },
    { id: 'mods', label: t('instancePage.mods') || 'Mods', icon: Puzzle },
    { id: 'packs', label: t('instancePage.packs') || 'Packs', icon: PacksIcon },
    { id: 'screenshots', label: t('instancePage.screenshots') || 'Screenshots', icon: Images },
    { id: 'settings', label: t('instancePage.info') || 'Info', icon: Info },
  ];

  const renderContent = () => {
    switch (selectedSection) {
      case 'console':
        return (
          <div className="p-6 lg:p-8 flex flex-col gap-4 h-full relative overflow-hidden">
            {/* Header Toolbar */}
            <div className="stitch-bento-panel stitch-bento-toolbar rounded-lg px-6 py-3.5 flex flex-row justify-between items-center w-full flex-shrink-0 shadow-lg">
              <h2 className="text-xl font-bold text-white tracking-tight">{t('instancePage.console')}</h2>
              <div className="flex flex-row items-center gap-2.5">
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(consoleLogs.join('\n'));
                      addNotification({ title: 'Logs copiados al portapapeles', type: 'success' });
                    } catch (err) {
                      addNotification({ title: 'Error al copiar logs', type: 'error' });
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                  title="Copiar logs"
                >
                  <Copy className="w-3.5 h-3.5 text-white/70" />
                  <span>Copiar</span>
                </button>
                <button
                  onClick={() => setConsoleLogs([])}
                  className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                  title="Limpiar consola"
                >
                  <Trash2 className="w-3.5 h-3.5 text-white/70" />
                  <span>Limpiar</span>
                </button>
                <button
                  onClick={() => setShouldAutoScroll(!shouldAutoScroll)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none ${shouldAutoScroll
                    ? 'bg-white/[0.15] text-white'
                    : 'bg-transparent text-white/40 hover:bg-white/[0.09]'
                    }`}
                  title="Auto-desplazamiento"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Auto-scroll</span>
                </button>
              </div>
            </div>

            {/* Terminal Container */}
            <div className="stitch-bento-panel rounded-lg p-4 flex flex-col flex-1 overflow-hidden shadow-lg min-h-0">
              <div
                ref={consoleContainerRef}
                className="bg-black/30 rounded-lg p-4 font-mono text-xs text-gray-300 flex-1 overflow-y-auto overflow-x-auto no-scrollbar select-text leading-relaxed"
                style={{
                  fontFamily: 'Consolas, "Courier New", monospace',
                }}
              >
                {consoleLogs.length === 0 ? (
                  <div className="text-white/40 italic py-4">{t('instancePage.loadingLogs')}</div>
                ) : (
                  <>
                    {classifiedConsoleLogs.map(({ line, color }, index) => (
                      <div key={index} className={`${color} whitespace-pre-wrap break-words mb-0.5`}>
                        {line}
                      </div>
                    ))}
                    <div ref={consoleEndRef} />
                  </>
                )}
              </div>
            </div>
          </div>
        );
      case 'mods': {
        // isOwner = el usuario CREÓ esta instancia (createdBy). Ojo: no es el rol
        // (antes se llamaba isCreator y se confundía con el rol creator→staff).
        const isOwner = instance.createdBy && user?.gamertag ? instance.createdBy.toLowerCase() === user.gamertag.toLowerCase() : false;
        // Gestionar mods (subir/descubrir/borrar): admin sobre cualquiera; un staff
        // SOLO sobre SUS instancias (createdBy === él). Antes bastaba con ser staff
        // para ver los botones en CUALQUIER instancia → el server devolvía 403
        // garantizado. Alineado con InstanceList.canEditInstance (ownership).
        const canManageMods = userRole === 'admin' || user?.role === 'admin'
          || ((userRole === 'staff' || user?.role === 'staff') && isOwner);
        // Si no hay creador asignado a la instancia (instancias antiguas), permitimos que el admin la gestione para no dejarla "huérfana"
        const canDownloadMods = userRole === 'admin' || user?.role === 'admin' || isOwner || !instance.createdBy || (userRole !== 'admin' && user?.role !== 'admin' && canManageMods);
        const filteredMods = instanceMods.filter((mod) => {
          if (!modSearchQuery.trim()) return true;
          const searchLower = modSearchQuery.toLowerCase();
          const modName = (mod.name || '').toLowerCase();
          const modAuthor = (mod.author || '').toLowerCase();
          const modVersion = (mod.version || '').toLowerCase();
          return modName.includes(searchLower) ||
            modAuthor.includes(searchLower) ||
            modVersion.includes(searchLower);
        });
        // NOTA: acá NO re-ordenamos por enabled. El "desactivados al fondo" se
        // aplica solo al cargar/entrar a mods (loadInstanceMods + effect de
        // sortOrder), así un mod recién apagado PERMANECE en su lugar (solo anima
        // el switch) hasta volver a entrar a mods o refrescar — sin saltar al fondo.

        const handleSelectAll = () => {
          if (selectedMods.length === filteredMods.length && filteredMods.length > 0) {
            setSelectedMods([]);
          } else {
            setSelectedMods(filteredMods.map(m => m.path || m.name));
          }
        };

        const handleSelectMod = (modIdentifier: string) => {
          if (selectedMods.includes(modIdentifier)) {
            setSelectedMods(selectedMods.filter(id => id !== modIdentifier));
          } else {
            setSelectedMods([...selectedMods, modIdentifier]);
          }
        };

        const handleDownloadMod = async (mod: any) => {
          const modId = mod.path || mod.name;
          setDownloadingModId(modId);
          setShowDownloadOverlay(true);

          // No-op delay removed for better UX
          setShowDownloadOverlay(false);

          try {
            const { save } = await import('@tauri-apps/plugin-dialog');

            const modFileName = mod.originalName || mod.name || (mod.path ? mod.path.split('/').pop() : 'mod.jar');
            const downloadUrl = `${server}/api/instances/${encodeURIComponent(instance.id)}/files/mods/${encodeURIComponent(modFileName)}`;

            const selectedPath = await save({
              defaultPath: modFileName,
              filters: [{
                name: 'Java Archive',
                extensions: ['jar']
              }]
            });

            if (!selectedPath) {
              setDownloadingModId(null);
              return;
            }

            // Descargar usando Tauri fetch para manejar archivos binarios correctamente
            const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');

            const response = await tauriFetch(downloadUrl, {
              method: 'GET',
              headers: { ...staffHeaders }
            });

            if (!response.ok) {
              throw new Error(`Failed to download: ${response.status}`);
            }

            const data = await response.bytes();

            await invoke('write_temp_file', {
              path: selectedPath,
              data: Array.from(data)
            });

            addNotification({ title: `${t('instancePage.modDownloaded')} - ${modFileName}`, type: 'success' });

          } catch (error) {
            console.error('Error downloading mod:', error);
            addNotification({ title: `${t('instancePage.errorDownloadingMod') || 'Error descargando mod'}: ${error}`, type: 'error' });
          } finally {
            setDownloadingModId(null);
            setShowDownloadOverlay(false);
          }
        };

        const handleDownloadSelectedMods = async () => {
          try {
            const { open } = await import('@tauri-apps/plugin-dialog');
            const selectedDir = await open({
              directory: true,
              multiple: false,
              title: t('instancePage.selectDownloadFolder') || 'Seleccionar carpeta de descarga',
            });

            if (!selectedDir) return;

            // Handle string | string[] | null
            const targetDir = typeof selectedDir === 'string' ? selectedDir : null;
            if (!targetDir) return;

            setLoadingMods(true);
            let successCount = 0;
            let failCount = 0;

            const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');

            for (const modId of selectedMods) {
              const mod = instanceMods.find(m => (m.path || m.name) === modId);
              if (!mod) continue;

              const modFileName = mod.originalName || mod.name || (mod.path ? mod.path.split('/').pop() : 'mod.jar');
              const downloadUrl = `${server}/api/instances/${encodeURIComponent(instance.id)}/files/mods/${encodeURIComponent(modFileName)}`;

              const separator = targetDir.includes('\\') ? '\\' : '/';
              const filePath = `${targetDir}${targetDir.endsWith(separator) ? '' : separator}${modFileName}`;

              try {
                const response = await tauriFetch(downloadUrl, { method: 'GET', headers: { ...staffHeaders } });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const data = await response.bytes();
                await invoke('write_temp_file', {
                  path: filePath,
                  data: Array.from(data)
                });
                successCount++;
              } catch (error) {
                console.error(`Error downloading ${modFileName}:`, error);
                failCount++;
              }
            }

            if (successCount > 0) {
              addNotification({
                title: t('instancePage.modsDownloadedSuccessfully')
                  ?.replace('{count}', successCount.toString()) || `${successCount} mods descargados`,
                type: 'success'
              });
            }
            if (failCount > 0) {
              addNotification({
                title: t('instancePage.errorDownloadingSomeMods') || `Error descargando ${failCount} mods`,
                type: 'error'
              });
            }

          } catch (error) {
            console.error('Batch download error:', error);
            addNotification({ title: `Error: ${error}`, type: 'error' });
          } finally {
            setLoadingMods(false);
          }
        };

        const handleDeleteSelectedMods = async () => {
          const isConfirmed = await confirm(`¿Estás seguro de que quieres eliminar ${selectedMods.length} mod(s)?`, { title: 'Eliminar Mods', kind: 'warning' });
          if (!isConfirmed) return;

          let deletedCount = 0;
          const errors: string[] = [];

          setLoadingMods(true);
          try {
            for (const modId of selectedMods) {
              const mod = instanceMods.find(m => (m.path || m.name) === modId);
              if (!mod) continue;

              try {
                const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/mods/${encodeURIComponent(mod.originalName || mod.name)}`, {
                  method: 'DELETE',
                  headers: { ...staffHeaders }
                });

                if (response.ok) {
                  deletedCount++;
                } else {
                  errors.push(mod.name || modId);
                }
              } catch (err) {
                errors.push(mod.name || modId);
              }
            }

            if (deletedCount > 0) {
              setSelectedMods([]);
              await loadInstanceMods();
              addNotification({ title: t('instancePage.modsDeletedSuccessfully').replace('{count}', deletedCount.toString()), type: 'success' });
            }

            if (errors.length > 0) {
              addNotification({ title: `${t('instancePage.errorDeletingSomeMods')}: ${errors.join(', ')}`, type: 'error' });
            }
          } catch (error) {
            console.error('Error in bulk delete:', error);
            addNotification({ title: `${t('instancePage.errorDeletingMods') || 'Error eliminando mods'}: ${error}`, type: 'error' });
          } finally {
            setLoadingMods(false);
          }
        };

        return (
          <div className="p-6 lg:p-8 flex flex-col gap-4 h-full relative overflow-hidden">
            <AnimatePresence>
              {selectedMods.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 50 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 50 }}
                  transition={{ duration: 0.2, ease: "easeInOut" }}
                  className="fixed bottom-8 left-1/2 transform -translate-x-1/2 z-50 stitch-bento-panel flex flex-row items-center gap-4 px-6 py-3 shadow-2xl backdrop-blur-xl bg-black/80 rounded-lg"
                >
                  <span className="text-white font-medium text-sm whitespace-nowrap">
                    {selectedMods.length} {selectedMods.length === 1 ? t('instancePage.modSelected') : t('instancePage.modsSelected')}
                  </span>
                  <div className="h-4 w-px bg-white/20 mx-1" />
                  {canDownloadMods && (
                    <button
                      onClick={handleDownloadSelectedMods}
                      className="flex flex-row items-center gap-2 text-[#7099c4] hover:text-[#84a8cf] transition-colors font-medium text-sm cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>{t('instancePage.downloadSelected') || 'Descargar'}</span>
                    </button>
                  )}
                  {canManageMods && (
                    <>
                      <div className="h-4 w-px bg-white/20 mx-1" />
                      <button
                        onClick={handleDeleteSelectedMods}
                        className="flex flex-row items-center gap-2 text-[#c47a7a] hover:text-[#cf8f8f] transition-colors font-medium text-sm cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{t('instancePage.deleteSelected')}</span>
                      </button>
                    </>
                  )}
                  <div className="h-4 w-px bg-white/20 mx-1" />
                  <button
                    onClick={() => setSelectedMods([])}
                    className="flex flex-row items-center gap-2 text-white/50 hover:text-white transition-colors ml-2 cursor-pointer"
                    title="Cancelar selección"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Header Toolbar */}
            <div className="stitch-bento-panel stitch-bento-toolbar rounded-lg px-6 py-3.5 flex flex-row justify-between items-center w-full flex-shrink-0 shadow-lg">
              <div className="flex flex-row items-center gap-4 sm:gap-6">
                <h2 className="text-xl font-bold text-white tracking-tight">{t('instancePage.mods')}</h2>
                {canManageMods && (
                  <div className="flex flex-row items-center gap-2.5">
                    <button
                      onClick={() => onOpenModSearch?.(instance)}
                      className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                    >
                      <Search className="w-3.5 h-3.5 text-white/70" />
                      <span>{t('instancePage.discoverMods')}</span>
                    </button>
                    <button
                      onClick={() => setShowUploadModal(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                    >
                      <Upload className="w-3.5 h-3.5 text-white/70" />
                      <span>{t('instancePage.uploadMods')}</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="flex flex-row items-center gap-3">
                <div className="relative flex items-center">
                  <input
                    type="text"
                    placeholder="Buscar mods..."
                    value={modSearchQuery}
                    onChange={(e) => setModSearchQuery(e.target.value)}
                    className="stitch-bento-field bg-white/[0.09] rounded-lg px-3.5 py-1.5 text-xs text-white placeholder-white/40 focus:outline-none w-56 sm:w-64 shadow-none"
                  />
                </div>
                <button
                  onClick={() => setSortOrder(sortOrder === 'A-Z' ? 'Z-A' : 'A-Z')}
                  className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-white/90 font-medium flex items-center gap-1.5 hover:bg-white/[0.09] transition-all cursor-pointer shadow-none"
                >
                  <span>{sortOrder}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-white/60 transition-transform ${sortOrder === 'Z-A' ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {/* Table Container */}
            <div className="stitch-bento-panel rounded-lg p-5 flex flex-col gap-1 flex-1 overflow-y-auto overflow-x-auto no-scrollbar min-h-0 shadow-lg">
              <div className="grid grid-cols-[28px_40px_minmax(140px,1.5fr)_minmax(80px,1fr)_minmax(100px,1.2fr)_minmax(120px,1.2fr)_175px] items-center gap-4 px-3 py-2.5 border-b border-white/10 text-[11px] font-semibold text-white/50 uppercase tracking-wider select-none min-w-[785px]">
                <input
                  type="checkbox"
                  checked={filteredMods.length > 0 && selectedMods.length === filteredMods.length}
                  onChange={handleSelectAll}
                  className="w-4 h-4 rounded-sm border-white/20 text-blue-600 focus:ring-0 bg-white/10 cursor-pointer accent-blue-600"
                />
                <span className="text-center">{t('instancePage.image')}</span>
                <span>{t('instancePage.modName')}</span>
                <span className="text-center">{t('instancePage.modVersion')}</span>
                <span className="text-center">{t('instancePage.modAuthor')}</span>
                <span className="text-center">{t('instancePage.lastUpdated')}</span>
                <span className="text-right pr-2">{t('instancePage.actions') || 'ACTIONS'}</span>
              </div>

              {loadingMods ? (
                <div className="text-white/50 text-center py-12 flex flex-col items-center gap-3">
                  <Loader2 className="w-6 h-6 animate-spin text-white/40" />
                  <span>{t('instancePage.loadingMods')}</span>
                </div>
              ) : instanceMods.length === 0 ? (
                <div className="text-white/50 text-center py-12">{t('instancePage.noModsInInstance')}</div>
              ) : filteredMods.length === 0 ? (
                <div className="text-white/50 text-center py-12">No se encontraron mods que coincidan con "{modSearchQuery}"</div>
              ) : (
                <div className="flex flex-col gap-1 min-w-[760px] pt-1">
                  {filteredMods.map((mod, index) => {
                    const modName = mod.name || (mod.path ? mod.path.split('/').pop()?.replace(/\.(jar|zip)$/i, '') : t('instancePage.unknown'));
                    const modId = mod.path || mod.name;
                    let modAuthor = mod.author;
                    if (modAuthor && typeof modAuthor === 'string') {
                      modAuthor = String(modAuthor).trim();
                      modAuthor = modAuthor.replace(/Local/gi, '');
                      modAuthor = modAuthor.replace(/\s+/g, ' ');
                      modAuthor = modAuthor.trim();
                      if (modAuthor === '' || modAuthor.toLowerCase() === 'local') {
                        modAuthor = t('instancePage.unknown');
                      } else if (modAuthor.length > 18) {
                        modAuthor = modAuthor.substring(0, 18) + '...';
                      }
                    } else {
                      modAuthor = t('instancePage.unknown');
                    }
                    const modVersion = mod.version || t('instancePage.nA');
                    const lastUpdated = mod.lastModified ? new Date(mod.lastModified).toLocaleString() : (mod.lastModifiedFormatted || t('instancePage.unknown'));

                    return (
                      <div
                        key={index}
                        className="grid grid-cols-[28px_40px_minmax(140px,1.5fr)_minmax(80px,1fr)_minmax(100px,1.2fr)_minmax(120px,1.2fr)_175px] items-center gap-4 px-3 py-2.5 border-b border-white/5 last:border-b-0 hover:bg-white/[0.03] transition-colors rounded-lg"
                      >
                        <input
                          type="checkbox"
                          checked={selectedMods.includes(modId)}
                          onChange={() => handleSelectMod(modId)}
                          className="w-4 h-4 rounded-sm border-white/20 text-blue-600 focus:ring-0 bg-white/10 cursor-pointer accent-blue-600"
                        />
                        <div
                          className="w-10 h-10 !rounded-none bg-white/5 flex items-center justify-center flex-shrink-0 overflow-hidden"
                          style={mod.icon ? {
                            backgroundImage: `url(${mod.icon})`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                            borderRadius: 0,
                          } : { borderRadius: 0 }}
                        >
                          {!mod.icon && <Package className="w-5 h-5 text-white/30" />}
                        </div>
                        <span className="text-sm font-semibold text-white truncate" title={modName} style={{ opacity: mod.enabled === false ? 0.4 : 1 }}>
                          {modName}
                        </span>
                        <span className="text-xs text-white/70 text-center font-mono truncate" style={{ opacity: mod.enabled === false ? 0.4 : 1 }}>
                          {modVersion}
                        </span>
                        <span className="text-xs text-white/70 text-center truncate" title={modAuthor} style={{ opacity: mod.enabled === false ? 0.4 : 1 }}>
                          {modAuthor}
                        </span>
                        <span className="text-xs text-white/50 text-center truncate" style={{ opacity: mod.enabled === false ? 0.4 : 1 }}>
                          {lastUpdated}
                        </span>
                        <div className="flex items-center justify-end gap-2 pr-1">
                          {(userRole === 'admin' || user?.role === 'admin') && (
                            <label
                              className="mod-switch mr-1"
                              onClick={(e) => e.stopPropagation()}
                              title={mod.enabled !== false ? 'Mod activo — clic para desactivarlo' : 'Mod desactivado — clic para reactivarlo'}
                            >
                              <input
                                type="checkbox"
                                checked={mod.enabled !== false}
                                disabled={togglingModEnabled !== null}
                                onChange={(e) => { e.stopPropagation(); if (togglingModEnabled) return; handleToggleModEnabled(mod); }}
                                aria-label={mod.enabled !== false ? 'Desactivar mod' : 'Activar mod'}
                              />
                              <span className="mod-slider" />
                            </label>
                          )}
                          {canDownloadMods && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                if (downloadingModId) return;
                                handleDownloadMod(mod);
                              }}
                              className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/15 text-white/90 hover:text-white flex items-center justify-center transition-all cursor-pointer shadow-none flex-shrink-0"
                              title={t('instancePage.downloadMod') || 'Descargar mod'}
                              aria-label={t('instancePage.downloadMod') || 'Descargar mod'}
                              disabled={downloadingModId !== null}
                            >
                              <Download size={16} strokeWidth={2} className="w-4 h-4 text-white flex-shrink-0" />
                            </button>
                          )}
                          {(userRole === 'admin' || user?.role === 'admin') && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                const newHidden = !mod.hiddenForUsers;
                                try {
                                  const response = await fetch(
                                    `${server}/api/instances/${encodeURIComponent(instance.id)}/mods/${encodeURIComponent(mod.originalName || mod.name)}/visibility`,
                                    {
                                      method: 'PUT',
                                      headers: { 'Content-Type': 'application/json', ...staffHeaders },
                                      body: JSON.stringify({ hidden: newHidden })
                                    }
                                  );
                                  if (response.ok) {
                                    addNotification({
                                      title: newHidden
                                        ? `${modName}: oculto para usuarios`
                                        : `${modName}: visible para usuarios`,
                                      type: 'success'
                                    });
                                    await loadInstanceMods();
                                  } else {
                                    const err = await response.json().catch(() => ({}));
                                    addNotification({
                                      title: `Error: ${err.error || response.statusText}`,
                                      type: 'error'
                                    });
                                  }
                                } catch (err) {
                                  console.error('Error toggling mod visibility:', err);
                                  addNotification({ title: `Error: ${err}`, type: 'error' });
                                }
                              }}
                              className={`w-8 h-8 rounded-lg transition-all flex items-center justify-center cursor-pointer shadow-none flex-shrink-0 ${mod.hiddenForUsers
                                ? 'bg-amber-500/20 hover:bg-amber-500/30 text-white'
                                : 'bg-white/5 hover:bg-white/15 text-white/90 hover:text-white'
                                }`}
                              title={mod.hiddenForUsers
                                ? 'Mod oculto para usuarios — clic para hacerlo visible'
                                : 'Mod visible para usuarios — clic para ocultarlo'}
                              aria-label="Toggle mod visibility for users"
                            >
                              {mod.hiddenForUsers ? (
                                <EyeOff size={16} strokeWidth={2} className="w-4 h-4 text-[#c9a765] flex-shrink-0" />
                              ) : (
                                <Eye size={16} strokeWidth={2} className="w-4 h-4 text-white flex-shrink-0" />
                              )}
                            </button>
                          )}
                          {canManageMods && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                const isConfirmed = await confirm(`¿Estás seguro de que quieres eliminar "${modName}"?`, { title: 'Eliminar Mod', kind: 'warning' });
                                if (!isConfirmed) return;

                                try {
                                  const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/mods/${encodeURIComponent(mod.originalName || mod.name)}`, {
                                    method: 'DELETE',
                                    headers: { ...staffHeaders }
                                  });

                                  if (response.ok) {
                                    addNotification({ title: `${t('instancePage.modDeleted')}: ${modName}`, type: 'success' });
                                    await loadInstanceMods();
                                  } else {
                                    const errorData = await response.json();
                                    addNotification({ title: `${t('instancePage.errorDeletingMod')}: ${errorData.error || response.statusText}`, type: 'error' });
                                  }
                                } catch (error) {
                                  console.error('Error eliminando mod:', error);
                                  addNotification({ title: `${t('instancePage.errorDeletingMod') || 'Error eliminando mod'}: ${error}`, type: 'error' });
                                }
                              }}
                              className="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-500/25 text-white/80 hover:text-white flex items-center justify-center transition-all cursor-pointer shadow-none flex-shrink-0"
                              title={t('instancePage.removeMod') || 'Quitar mod'}
                              aria-label={t('instancePage.removeMod') || 'Quitar mod'}
                            >
                              <Trash2 size={16} strokeWidth={2} className="w-4 h-4 text-[#c47a7a] hover:text-[#cf8f8f] flex-shrink-0" />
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
        );
      }
      case 'packs': {
        const isOwner = instance.createdBy && user?.gamertag ? instance.createdBy.toLowerCase() === user.gamertag.toLowerCase() : false;
        const canManagePacks = userRole === 'admin' || user?.role === 'admin'
          || ((userRole === 'staff' || user?.role === 'staff') && isOwner);

        const filteredPacks = instanceTexturePacks
          .filter((pack) => {
            if (!packSearchQuery.trim()) return true;
            const q = packSearchQuery.toLowerCase().trim();
            const packName = pack.name || (pack.path ? pack.path.split('/').pop()?.replace(/\.(zip|mcpack)$/i, '') : '');
            return packName.toLowerCase().includes(q) || (pack.source || '').toLowerCase().includes(q);
          })
          .sort((a, b) => {
            const nameA = (a.name || (a.path ? a.path.split('/').pop() : '') || '').toLowerCase();
            const nameB = (b.name || (b.path ? b.path.split('/').pop() : '') || '').toLowerCase();
            return packSortOrder === 'A-Z' ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA);
          });

        return (
          <div className="p-6 lg:p-8 flex flex-col gap-4 h-full relative overflow-hidden">
            {/* Header Toolbar */}
            <div className="stitch-bento-panel stitch-bento-toolbar rounded-lg px-6 py-3.5 flex flex-row justify-between items-center w-full flex-shrink-0 shadow-lg">
              <div className="flex flex-row items-center gap-4 sm:gap-6">
                <h2 className="text-xl font-bold text-white tracking-tight">{t('instancePage.resourcePacks')}</h2>
                {canManagePacks && (
                  <button
                    onClick={() => setShowUploadResourcePackModal(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                  >
                    <Upload className="w-3.5 h-3.5 text-white/70" />
                    <span>Upload Resource Packs</span>
                  </button>
                )}
              </div>
              <div className="flex flex-row items-center gap-3">
                <div className="relative flex items-center">
                  <input
                    type="text"
                    placeholder="Buscar packs..."
                    value={packSearchQuery}
                    onChange={(e) => setPackSearchQuery(e.target.value)}
                    className="stitch-bento-field bg-white/[0.09] rounded-lg px-3.5 py-1.5 text-xs text-white placeholder-white/40 focus:outline-none w-56 sm:w-64 shadow-none"
                  />
                </div>
                <button
                  onClick={() => setPackSortOrder(packSortOrder === 'A-Z' ? 'Z-A' : 'A-Z')}
                  className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-white/90 font-medium flex items-center gap-1.5 hover:bg-white/[0.09] transition-all cursor-pointer shadow-none"
                >
                  <span>{packSortOrder}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-white/60 transition-transform ${packSortOrder === 'Z-A' ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {/* Table Container */}
            <div className="stitch-bento-panel rounded-lg p-5 flex flex-col gap-1 flex-1 overflow-y-auto overflow-x-auto no-scrollbar min-h-0 shadow-lg">
              <div className="grid grid-cols-[40px_minmax(140px,1.5fr)_minmax(80px,1fr)_minmax(100px,1.2fr)_minmax(120px,1.2fr)_120px] items-center gap-4 px-3 py-2.5 border-b border-white/10 text-[11px] font-semibold text-white/50 uppercase tracking-wider select-none min-w-[720px]">
                <span className="text-center">{t('instancePage.image')}</span>
                <span>{t('instancePage.packName')}</span>
                <span className="text-center">{t('instancePage.packVersion')}</span>
                <span className="text-center">Source</span>
                <span className="text-center">{t('instancePage.lastUpdated')}</span>
                <span className="text-right pr-2">{t('instancePage.actions') || 'ACTIONS'}</span>
              </div>

              {loadingTexturePacks ? (
                <div className="text-white/50 text-center py-12 flex flex-col items-center gap-3">
                  <Loader2 className="w-6 h-6 animate-spin text-white/40" />
                  <span>{t('instancePage.loadingResourcePacks')}</span>
                </div>
              ) : instanceTexturePacks.length === 0 ? (
                <div className="text-white/50 text-center py-12">{t('instancePage.noResourcePacksInInstance')}</div>
              ) : filteredPacks.length === 0 ? (
                <div className="text-white/50 text-center py-12">No se encontraron packs que coincidan con "{packSearchQuery}"</div>
              ) : (
                <div className="flex flex-col gap-1 min-w-[720px] pt-1">
                  {filteredPacks.map((pack, index) => {
                    const packName = pack.name || (pack.path ? pack.path.split('/').pop()?.replace(/\.(zip|mcpack)$/i, '') : t('instancePage.unknown'));
                    const packSource = pack.source || 'Local';
                    const packVersion = pack.version || t('instancePage.nA');
                    const lastUpdated = pack.lastModified ? new Date(pack.lastModified).toLocaleString() : (pack.lastModifiedFormatted || t('instancePage.unknown'));

                    return (
                      <div
                        key={index}
                        className="grid grid-cols-[40px_minmax(140px,1.5fr)_minmax(80px,1fr)_minmax(100px,1.2fr)_minmax(120px,1.2fr)_120px] items-center gap-4 px-3 py-2.5 border-b border-white/5 last:border-b-0 hover:bg-white/[0.03] transition-colors rounded-lg"
                      >
                        <div
                          className="w-10 h-10 !rounded-none bg-white/5 flex items-center justify-center flex-shrink-0 overflow-hidden"
                          style={pack.icon ? {
                            backgroundImage: `url(${pack.icon})`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                            borderRadius: 0,
                          } : { borderRadius: 0 }}
                        >
                          {!pack.icon && <Package className="w-5 h-5 text-white/30" />}
                        </div>
                        <span className="text-sm font-semibold text-white truncate" title={packName}>
                          {packName}
                        </span>
                        <span className="text-xs text-white/70 text-center font-mono truncate">
                          {packVersion}
                        </span>
                        <span className="text-xs text-white/70 text-center truncate" title={packSource}>
                          {packSource}
                        </span>
                        <span className="text-xs text-white/50 text-center truncate">
                          {lastUpdated}
                        </span>
                        <div className="flex items-center justify-end gap-2 pr-1">
                          {userRole === 'admin' && (
                            <input
                              type="checkbox"
                              checked={!!pack.enabled}
                              onChange={(e) => {
                                e.stopPropagation();
                                handleTogglePack(pack.name);
                              }}
                              className="w-4 h-4 rounded-sm border-white/20 text-blue-600 focus:ring-0 bg-white/10 cursor-pointer accent-blue-600 mr-1"
                              title={pack.enabled ? 'Pack activo — clic para desactivarlo' : 'Pack desactivado — clic para activarlo'}
                            />
                          )}
                          {canManagePacks && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                const isConfirmed = await confirm(`¿Estás seguro de que quieres eliminar "${packName}"?`, { title: 'Eliminar Resource Pack', kind: 'warning' });
                                if (isConfirmed) {
                                  try {
                                    setInstanceTexturePacks(prev => prev.filter(p => p.name !== pack.name));

                                    const response = await fetch(`${server}/api/instances/${encodeURIComponent(instance.id)}/texturepacks/${encodeURIComponent(pack.name)}`, {
                                      method: 'DELETE',
                                      headers: { ...staffHeaders }
                                    });

                                    try {
                                      const { invoke } = await import('@tauri-apps/api/core');
                                      await invoke('delete_resource_pack_local', {
                                        instanceId: instance.id,
                                        filename: pack.name
                                      });
                                    } catch (localErr) {
                                      console.error("Failed to delete local pack:", localErr);
                                    }

                                    if (!response.ok) {
                                      const errorData = await response.json();
                                      addNotification({ title: `Error eliminando de servidor: ${errorData.error || response.statusText}`, type: 'error' });
                                    }
                                    await loadInstanceTexturePacks();
                                  } catch (error) {
                                    console.error('Error eliminando resource pack:', error);
                                    addNotification({ title: `Error eliminando resource pack: ${error}`, type: 'error' });
                                    await loadInstanceTexturePacks();
                                  }
                                }
                              }}
                              className="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-500/25 text-white/80 hover:text-white flex items-center justify-center transition-all cursor-pointer shadow-none flex-shrink-0"
                              title="Quitar resource pack"
                              aria-label="Quitar resource pack"
                            >
                              <Trash2 size={16} strokeWidth={2} className="w-4 h-4 text-[#c47a7a] hover:text-[#cf8f8f] flex-shrink-0" />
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
        );
      }
      case 'screenshots':
        return (
          <div className="p-6 lg:p-8 flex flex-col gap-4 h-full relative overflow-hidden">
            {/* Header Toolbar */}
            <div className="stitch-bento-panel stitch-bento-toolbar rounded-lg px-6 py-3.5 flex flex-row justify-between items-center w-full flex-shrink-0 shadow-lg">
              <div className="flex flex-row items-center gap-3 sm:gap-4 flex-wrap">
                <h2 className="text-xl font-bold text-white tracking-tight">{t('instancePage.screenshotsGallery')}</h2>

                <button
                  onClick={async () => {
                    try {
                      const { invoke } = await import('@tauri-apps/api/core');
                      await invoke('open_screenshots_folder', { instanceId: instance.id });
                    } catch (error) {
                      console.error('Error abriendo carpeta:', error);
                      addNotification({ title: `${t('instancePage.errorOpeningFolder')}: ${error}`, type: 'error' });
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-white/70" />
                  <span>{t('instancePage.viewFolder')}</span>
                </button>

                <button
                  onClick={() => {
                    if (selectedScreenshots.size === screenshots.length) {
                      setSelectedScreenshots(new Set());
                    } else {
                      setSelectedScreenshots(new Set(screenshots.map(s => s.filename)));
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                >
                  <FileText className="w-3.5 h-3.5 text-white/70" />
                  <span>{selectedScreenshots.size === screenshots.length ? (t('instancePage.deselectAll') || 'Deseleccionar Todo') : (t('instancePage.select') || 'Seleccionar Todo')}</span>
                </button>

                {selectedScreenshots.size === 1 && (
                  <button
                    onClick={() => {
                      const selectedFilename = Array.from(selectedScreenshots)[0];
                      setScreenshotToRename(selectedFilename);
                      const nameWithoutExt = selectedFilename.replace(/\.[^/.]+$/, '');
                      setNewScreenshotName(nameWithoutExt);
                      setShowRenameModal(true);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                  >
                    <Camera className="w-3.5 h-3.5 text-white/70" />
                    <span>{t('instancePage.rename')}</span>
                  </button>
                )}

                {selectedScreenshots.size > 0 && (
                  <>
                    <button
                      onClick={async () => {
                        try {
                          const { invoke } = await import('@tauri-apps/api/core');
                          const { open } = await import('@tauri-apps/plugin-dialog');

                          const selectedDir = await open({
                            directory: true,
                            multiple: false,
                            title: t('instancePage.selectDestinationFolder')
                          });

                          if (selectedDir && typeof selectedDir === 'string') {
                            const filenames = Array.from(selectedScreenshots);
                            const copiedCount = await invoke<number>('copy_screenshots_to_directory', {
                              instanceId: instance.id,
                              filenames: filenames,
                              targetDir: selectedDir
                            });

                            const savedMessage = t('instancePage.screenshotsSaved').replace('{count}', copiedCount.toString());
                            addNotification({
                              title: savedMessage,
                              type: 'success'
                            });
                          }
                        } catch (error) {
                          console.error('Error guardando screenshots:', error);
                          addNotification({
                            title: `${t('instancePage.errorSavingScreenshots')}: ${error}`,
                            type: 'error'
                          });
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/90 text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-white/70" />
                      <span>{t('instancePage.saveToFolder')}</span>
                    </button>

                    <button
                      onClick={() => setShowDeleteConfirm(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/25 text-white/80 hover:text-white text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-none"
                      title={t('instancePage.delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#c47a7a]" />
                      <span>{t('instancePage.delete')} ({selectedScreenshots.size})</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-row items-center gap-3">
                {/* Sort dropdown */}
                <div className="relative sort-dropdown-container">
                  <button
                    onClick={() => setShowSortDropdown(!showSortDropdown)}
                    className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-white/90 font-medium flex items-center gap-2 hover:bg-white/[0.09] transition-all cursor-pointer shadow-none"
                  >
                    <span>
                      {screenshotSortBy === 'name' ? t('instancePage.sortByName') : t('instancePage.sortByDate')}
                    </span>
                    {showSortDropdown ? (
                      <ChevronUp className="w-3.5 h-3.5 text-white/60" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-white/60" />
                    )}
                  </button>

                  <AnimatePresence>
                    {showSortDropdown && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.15 }}
                        className="overlay-surface absolute right-0 top-full mt-2 z-50 rounded-lg overflow-hidden bg-white/[0.075] backdrop-blur-2xl saturate-150 shadow-2xl min-w-[170px]"
                      >
                        <div className="py-1">
                          <button
                            onClick={() => {
                              setScreenshotSortBy('name');
                              setShowSortDropdown(false);
                            }}
                            className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between hover:bg-white/10 transition-colors ${screenshotSortBy === 'name' ? 'bg-white/10 text-white font-semibold' : 'text-white/70'
                              }`}
                          >
                            <span>{t('instancePage.sortByName')}</span>
                          </button>
                          <button
                            onClick={() => {
                              setScreenshotSortBy('date');
                              setShowSortDropdown(false);
                            }}
                            className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between hover:bg-white/10 transition-colors ${screenshotSortBy === 'date' ? 'bg-white/10 text-white font-semibold' : 'text-white/70'
                              }`}
                          >
                            <span>{t('instancePage.sortByDate')}</span>
                          </button>
                          <div className="h-px bg-white/10 my-1" />
                          <button
                            onClick={() => {
                              setScreenshotSortOrder(screenshotSortOrder === 'asc' ? 'desc' : 'asc');
                              setShowSortDropdown(false);
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs flex items-center justify-between hover:bg-white/10 transition-colors text-white/70"
                          >
                            <span>
                              {screenshotSortOrder === 'asc' ? t('instancePage.ascending') : t('instancePage.descending')}
                            </span>
                            {screenshotSortOrder === 'asc' ? (
                              <ChevronDown className="w-3.5 h-3.5 text-white/50" />
                            ) : (
                              <ChevronUp className="w-3.5 h-3.5 text-white/50" />
                            )}
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* View Mode Toggle */}
                <div className="flex items-center gap-1 bg-white/[0.075] rounded-lg p-1 shadow-none">
                  <button
                    onClick={() => setScreenshotViewMode('grid')}
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${screenshotViewMode === 'grid' ? 'bg-white/15 text-white shadow-sm' : 'text-white/40 hover:text-white/80'
                      }`}
                    title="Cuadrícula"
                  >
                    <Grid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setScreenshotViewMode('list')}
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${screenshotViewMode === 'list' ? 'bg-white/15 text-white shadow-sm' : 'text-white/40 hover:text-white/80'
                      }`}
                    title="Lista"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Gallery Content Container */}
            <div className="stitch-bento-panel rounded-lg p-5 flex flex-col flex-1 overflow-y-auto no-scrollbar min-h-0 shadow-lg">
              {loadingScreenshots ? (
                <div className={screenshotViewMode === 'grid' ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3' : 'flex flex-col gap-2'}>
                  {[...Array(12)].map((_, index) => (
                    screenshotViewMode === 'list' ? (
                      <div
                        key={index}
                        className="rounded-lg flex items-center gap-4 p-3 bg-white/5 animate-pulse"
                      >
                        <div className="w-4 h-4 rounded bg-white/10 flex-shrink-0" />
                        <div className="w-20 h-14 rounded-lg bg-white/10 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="h-3.5 bg-white/10 rounded w-1/2" />
                        </div>
                        <div className="flex-shrink-0">
                          <div className="h-3 bg-white/10 rounded w-20" />
                        </div>
                      </div>
                    ) : (
                      <div
                        key={index}
                        className="overflow-hidden rounded-lg relative animate-pulse bg-white/5 aspect-video"
                      >
                        <div className="w-full h-full bg-white/5" />
                      </div>
                    )
                  ))}
                </div>
              ) : screenshots.length === 0 ? (
                <div className="text-white/40 text-center py-16 flex flex-col items-center gap-3">
                  <Camera className="w-8 h-8 text-white/20" />
                  <span>{t('instancePage.noScreenshots')}</span>
                </div>
              ) : (
                <div className={screenshotViewMode === 'grid' ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3' : 'flex flex-col gap-1.5'}>
                  {screenshots.map((screenshot, index) => {
                    const imageUrl = screenshotUrls.get(screenshot.filename);
                    const isSelected = selectedScreenshots.has(screenshot.filename);
                    const isLoading = !imageUrl;

                    if (screenshotViewMode === 'list') {
                      return (
                        <div
                          key={index}
                          className={`bg-white/[0.02] hover:bg-white/[0.05] rounded-lg cursor-pointer flex items-center gap-4 p-2.5 transition-all ${isSelected ? 'ring-1 ring-blue-500 bg-blue-500/10' : ''
                            }`}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('.checkbox-container')) {
                              return;
                            }
                            if (imageUrl) {
                              setSelectedScreenshotIndex(index);
                            }
                          }}
                        >
                          <div
                            className="checkbox-container cursor-pointer flex-shrink-0"
                            onClick={(e) => {
                              e.stopPropagation();
                              const newSelected = new Set(selectedScreenshots);
                              if (isSelected) {
                                newSelected.delete(screenshot.filename);
                              } else {
                                newSelected.add(screenshot.filename);
                              }
                              setSelectedScreenshots(newSelected);
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              readOnly
                              className="w-4 h-4 rounded-sm border-white/20 text-blue-600 focus:ring-0 bg-white/10 cursor-pointer accent-blue-600 pointer-events-none"
                            />
                          </div>

                          <div className="w-16 h-11 rounded-lg overflow-hidden flex-shrink-0 relative bg-white/5">
                            {isLoading ? (
                              <div className="w-full h-full bg-white/10 animate-pulse" />
                            ) : imageUrl ? (
                              <img
                                src={imageUrl}
                                alt={screenshot.filename}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  const img = e.target as HTMLImageElement;
                                  img.style.display = 'none';
                                }}
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-white/30">
                                <Camera className="w-4 h-4" />
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <p className="text-white text-xs font-semibold truncate" title={screenshot.filename}>{screenshot.filename}</p>
                          </div>

                          <div className="flex-shrink-0 text-white/40 text-xs font-mono">
                            {screenshot.modified || '-'}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={index}
                        className={`group relative rounded-lg overflow-hidden bg-white/[0.02] transition-all cursor-pointer aspect-video shadow-md ${isSelected ? 'ring-2 ring-blue-500' : ''
                          }`}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('.checkbox-container')) {
                            return;
                          }
                          if (imageUrl) {
                            setSelectedScreenshotIndex(index);
                          }
                        }}
                      >
                        {/* Checkbox badge */}
                        <div
                          className="checkbox-container absolute top-2 left-2 z-20 cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            const newSelected = new Set(selectedScreenshots);
                            if (isSelected) {
                              newSelected.delete(screenshot.filename);
                            } else {
                              newSelected.add(screenshot.filename);
                            }
                            setSelectedScreenshots(newSelected);
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            readOnly
                            className="w-3.5 h-3.5 rounded-sm border-white/20 text-blue-600 focus:ring-0 bg-black/60 cursor-pointer accent-blue-600 pointer-events-none shadow-md"
                          />
                        </div>

                        {/* Image / Loader */}
                        {isLoading ? (
                          <div className="w-full h-full bg-white/10 animate-pulse" />
                        ) : imageUrl ? (
                          <img
                            src={imageUrl}
                            alt={screenshot.filename}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                            onError={(e) => {
                              const img = e.target as HTMLImageElement;
                              img.style.display = 'none';
                            }}
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-white/30">
                            <Camera className="w-6 h-6" />
                          </div>
                        )}

                        {/* Bottom gradient label overlay - single filename only */}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2 pt-4 flex items-center text-[10px] text-white pointer-events-none z-10">
                          <span className="truncate w-full font-medium" title={screenshot.filename}>{screenshot.filename}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      case 'settings': {
        // Solo el admin ve y cambia estos switches (ni el staff dueño); el servidor lo exige igual. Sus efectos
        // le llegan a todos los jugadores de la instancia.
        const canEditSp = userRole === 'admin' || user?.role === 'admin';
        // El agente de Bigotes solo engancha las versiones verificadas del juego (McTable.VERIFIED en bigotes-agent):
        // de 1.20.1 a 1.21.11 y de 26.1 a 26.3.
        const spVersionSupported = SP_SUPPORTED_VERSIONS.includes(String(instance.version || instance.minecraft_version || '').trim());
        const imageCacheKeyForSettings = `${instance.id}-${instance.imageUrl}`;
        const cachedPathForSettings = cachedImagePathRef.current[imageCacheKeyForSettings] || cachedImagePath;
        const isImageLoadedForSettings = imageLoadedRef.current[imageCacheKeyForSettings] || backgroundImageLoaded;
        const defaultBackgroundUrlForSettings = 'https://launcher.soulhost.es/multimedia/fondodiesminutos.png';
        const settingsBackgroundUrl = instance.imageUrl
          ? (cachedPathForSettings || `${convertGiphyUrl(instance.imageUrl.trim())}?nocache=${imageKey}`)
          : `${defaultBackgroundUrlForSettings}?nocache=${imageKey}`;

        return (
          <div className="flex flex-col gap-4 sm:gap-5 p-4 sm:p-6 pb-24 h-full overflow-y-auto no-scrollbar max-w-7xl mx-auto w-full">
            {/* Hero Image Banner with Play Overlay */}
            <div className="stitch-hero-banner w-full h-72 sm:h-80 lg:h-96 flex-shrink-0 relative">
              {settingsBackgroundUrl && (canUseVideo() || !isVideoUrl(instance.imageUrl)) && (
                isVideoUrl(instance.imageUrl) ? (
                  <video
                    src={(instance.imageUrl ?? '').trim()}
                    className="absolute inset-0 z-0 w-full h-full object-cover"
                    style={{
                      transition: isImageLoadedForSettings ? 'opacity 0.3s ease-in-out' : 'none'
                    }}
                    autoPlay={!isLowEffects()}
                    loop={!isLowEffects()}
                    muted
                    playsInline
                  />
                ) : (
                  <img
                    key={`settings-img-${instance.id}-${instance.imageUrl || 'default'}`}
                    src={settingsBackgroundUrl}
                    alt=""
                    className="absolute inset-0 z-0 w-full h-full object-cover opacity-90"
                    style={{
                      transition: isImageLoadedForSettings ? 'opacity 0.3s ease-in-out' : 'none'
                    }}
                    onLoad={() => {
                      const cacheKey = `${instance.id}-${instance.imageUrl}`;
                      imageLoadedRef.current[cacheKey] = true;
                      if (!cachedImagePathRef.current[cacheKey] && cachedPathForSettings) {
                        cachedImagePathRef.current[cacheKey] = cachedPathForSettings;
                      }
                      requestAnimationFrame(() => {
                        setBackgroundImageLoaded(true);
                      });
                    }}
                    onError={() => {
                      const cacheKey = `${instance.id}-${instance.imageUrl}`;
                      imageLoadedRef.current[cacheKey] = false;
                      requestAnimationFrame(() => {
                        setBackgroundImageLoaded(true);
                      });
                    }}
                    loading="eager"
                    decoding="async"
                    fetchPriority="high"
                  />
                )
              )}
              {/* Fade overlay for depth and contrast */}
              <div className="absolute inset-0 bg-gradient-to-t from-[#121317]/95 via-[#121317]/40 to-transparent z-10" />

              <ChristmasLights corners={['top-left', 'top-right']} />
              {isHalloween && (
                <>
                  <div className="absolute top-0 left-0 w-28 h-28 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20">
                    <CobwebSvg className="w-full h-full" />
                  </div>
                  <div className="absolute top-0 right-0 w-28 h-28 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-x-[-1]">
                    <CobwebSvg className="w-full h-full" />
                  </div>
                </>
              )}

              {/* Play Action Overlay & Title */}
              <div className="absolute bottom-6 left-6 right-6 lg:bottom-8 lg:left-8 lg:right-8 flex flex-row justify-between items-end gap-4 z-20">
                <div className="flex flex-col gap-2 max-w-lg">
                  <h2 className="text-2xl lg:text-3xl font-bold text-white tracking-tight drop-shadow-md break-words">
                    {instance.name}
                  </h2>
                </div>
              </div>
            </div>

            {/* Bento Grid: 2 Columns */}
            <div className="grid grid-cols-2 gap-3.5 w-full flex-shrink-0">
              {/* Minecraft Card */}
              <div className="stitch-bento-panel rounded-lg p-4 sm:p-5 flex flex-col gap-3 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center text-white">
                    <svg viewBox="0 0 8 8" fill="currentColor" className="w-4 h-4">
                      <path d="M1 1h2v2H1z M5 1h2v2H5z M3 3h2v1H3z M2 4h4v2H2z M2 6h1v1H2z M5 6h1v1H5z" />
                    </svg>
                  </div>
                  <h3 className="text-sm font-semibold text-white">{t('instancePage.minecraft')}</h3>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-white/50">{t('instancePage.version')}</label>
                  <div className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 h-8 flex items-center text-white text-sm font-medium shadow-none">
                    {instance.version || instance.minecraft_version || '1.20.2'}
                  </div>
                </div>
              </div>

              {/* Mod Loader Card */}
              <div className="stitch-bento-panel rounded-lg p-4 sm:p-5 flex flex-col gap-3 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center text-white">
                    <FabricIcon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">{t('instancePage.modLoader')}</h3>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-medium text-white/50">{t('instancePage.loader')}</label>
                    <div className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 h-8 flex items-center text-white text-sm font-medium shadow-none">
                      {instance.fabric ? 'Fabric' : t('instancePage.vanilla')}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-medium text-white/50">{t('instancePage.loaderVersion')}</label>
                    <div
                      className={`stitch-bento-field bg-white/[0.09] rounded-lg px-3 h-8 flex items-center text-white text-sm font-medium shadow-none ${(!instance.fabric || loadingLoaders || availableLoaders.length === 0) ? 'opacity-60' : ''}`}
                    >
                      <span className="flex items-center gap-2">
                        {loadingLoaders ? (
                          <span className="animate-pulse flex items-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            {t('instancePage.loading')}
                          </span>
                        ) : (
                          selectedLoader || currentLoader || instance.fabric_loader_version || '0.16.9'
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Java Card */}
              <div className="stitch-bento-panel rounded-lg p-4 sm:p-5 flex flex-col gap-3 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center text-white p-2">
                    <JavaIcon className="w-full h-full" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">{t('instancePage.java')}</h3>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-white/50">{t('instancePage.installationDirectory')}</label>
                  <div
                    className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 h-8 flex items-center text-white text-sm font-medium truncate cursor-text select-all shadow-none"
                    title={javaPreview?.path || ''}
                  >
                    {javaPreview ? (javaPreview.path || `Java ${javaPreview.required_major}`) : t('instancePage.javaPath')}
                  </div>
                  {javaPreview && (
                    <span className="text-[11px] text-white/50">
                      {`Java ${javaPreview.major ?? javaPreview.required_major} (${javaSourceLabel})`}
                    </span>
                  )}
                  {javaIgnoredNote && (
                    <span className="text-[11px] text-[#bd9a55] leading-snug">{javaIgnoredNote}</span>
                  )}
                </div>
              </div>

              {/* Memory Card */}
              <div className="stitch-bento-panel rounded-lg p-4 sm:p-5 flex flex-col gap-3 shadow-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center text-white p-2">
                      <Activity className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-white">{t('instancePage.memory')}</h3>
                  </div>
                  <button
                    onClick={async () => {
                      try {
                        const { invoke } = await import('@tauri-apps/api/core');
                        const [, maxMem] = await invoke<[string, string]>('calculate_optimal_memory');
                        const maxMB = maxMem.includes('G') ? parseInt(maxMem.replace('G', '')) * 1024 : parseInt(maxMem.replace('M', ''));
                        setMemoryAllocation(maxMB.toString());
                        saveMemoryAllocation(maxMB.toString());
                      } catch (err) {
                        console.error('Error calculando memoria óptima:', err);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/5 text-[10px] font-semibold text-white/70 hover:text-white hover:bg-white/10 transition-all uppercase tracking-wider cursor-pointer"
                  >
                    {t('settings.recommendedConfig')}
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-white/50">{t('instancePage.memoryAllocations') || t('instancePage.memory') || 'Memoria asignada'}</label>
                  <div className="stitch-bento-field bg-white/[0.09] rounded-lg px-3 h-8 flex items-center justify-between text-white text-sm font-medium shadow-none">
                    <input
                      type="number"
                      min="512"
                      max={availableRAM}
                      value={parseInt(memoryAllocation) || 4096}
                      onChange={(e) => setMemoryAllocation(e.target.value)}
                      onBlur={(e) => {
                        const value = e.target.value.trim() || '4096';
                        const numValue = parseInt(value);
                        const clampedValue = Math.max(512, Math.min(numValue, availableRAM));
                        setMemoryAllocation(clampedValue.toString());
                        saveMemoryAllocation(clampedValue.toString());
                      }}
                      onKeyPress={(e) => {
                        if (e.key === 'Enter') {
                          const value = memoryAllocation.trim() || '4096';
                          const numValue = parseInt(value);
                          const clampedValue = Math.max(512, Math.min(numValue, availableRAM));
                          setMemoryAllocation(clampedValue.toString());
                          saveMemoryAllocation(clampedValue.toString());
                          e.currentTarget.blur();
                        }
                      }}
                      disabled={savingMemory}
                      className="w-full h-full bg-transparent text-left text-white text-sm font-medium focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none shadow-none border-none p-0 leading-none"
                    />
                    <span className="text-white/40 text-xs font-medium ml-2 select-none flex-shrink-0 leading-none">{t('instancePage.mb') || 'MB'}</span>
                  </div>
                </div>

                {/* Custom modern slider track */}
                <div className="relative w-full pt-2 pb-1">
                  <div className="relative h-4 flex items-center w-full">
                    {/* Background Track */}
                    <div className="absolute left-0 right-0 h-1.5 bg-white/10 rounded-full pointer-events-none" />

                    {/* Progress Fill & Circle Thumb Knob */}
                    {(() => {
                      const currentValue = parseInt(memoryAllocation) || 4096;
                      const minValue = 512;
                      const maxValue = availableRAM;
                      const range = maxValue - minValue;
                      const progress = range > 0 ? Math.min(100, Math.max(0, ((currentValue - minValue) / range) * 100)) : 0;
                      return (
                        <>
                          {/* Active Blue Fill */}
                          <div
                            className="absolute left-0 h-1.5 bg-[#3e90ff] rounded-full pointer-events-none"
                            style={{
                              width: `${progress}%`,
                            }}
                          />

                          {/* Circular Thumb Handle */}
                          <div
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white border-2 border-[#3e90ff] pointer-events-none z-10"
                            style={{ left: `${progress}%` }}
                          />
                        </>
                      );
                    })()}

                    {/* Interactive Range Input Overlay */}
                    <input
                      type="range"
                      min="512"
                      max={availableRAM}
                      step="1"
                      value={parseInt(memoryAllocation) || 4096}
                      onInput={(e) => setMemoryAllocation((e.target as HTMLInputElement).value)}
                      onChange={(e) => setMemoryAllocation(e.target.value)}
                      onMouseUp={(e) => saveMemoryAllocation((e.target as HTMLInputElement).value)}
                      disabled={savingMemory}
                      className="w-full absolute inset-0 z-20 cursor-pointer opacity-0 h-full"
                    />
                  </div>
                  <div className="flex justify-between items-center mt-1 text-[10px] font-medium text-white/40">
                    <span>512 MB</span>
                    <span>{availableRAM} MB</span>
                  </div>
                </div>
              </div>

              {/* Singleplayer Card: solo admin */}
              {canEditSp && (
                <div className="stitch-bento-panel rounded-lg p-4 sm:p-5 flex flex-col gap-3 shadow-lg col-span-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center text-white">
                      <Gamepad2 className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-white">{t('instancePage.instanceControls')}</h3>
                  </div>
                  {!spVersionSupported && (
                    <span className="text-[11px] text-[#bd9a55] leading-snug">{t('instancePage.singleplayerUnsupported')}</span>
                  )}

                  <div className="flex items-center justify-between gap-4">
                    <div className="pr-4">
                      <p className="text-sm font-normal text-white">{t('instancePage.blockSingleplayer')}</p>
                      <p className="text-[11px] text-white/50 mt-0.5 leading-snug">{t('instancePage.blockSingleplayerDesc')}</p>
                    </div>
                    <label className="liquid-glass-switch scale-90 flex-shrink-0">
                      <input
                        type="checkbox"
                        checked={blockSp}
                        disabled={savingSp || !spVersionSupported}
                        onChange={(e) => saveSingleplayerPolicy({ blockSingleplayer: e.target.checked })}
                      />
                      <span className="liquid-glass-switch-slider"></span>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div className="pr-4">
                      <p className="text-sm font-normal text-white">{t('instancePage.disableModsSingleplayer')}</p>
                      <p className="text-[11px] text-white/50 mt-0.5 leading-snug">{t('instancePage.disableModsSingleplayerDesc')}</p>
                    </div>
                    <label className="liquid-glass-switch scale-90 flex-shrink-0">
                      <input
                        type="checkbox"
                        checked={modsOffSp}
                        disabled={savingSp || !spVersionSupported}
                        onChange={(e) => saveSingleplayerPolicy({ disableModsSingleplayer: e.target.checked })}
                      />
                      <span className="liquid-glass-switch-slider"></span>
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-3">
                    <div className="pr-4">
                      <p id="instance-capture-metadata-label" className="text-sm font-normal text-white">{t('instancePage.captureMetadataEnabled')}</p>
                      <p id="instance-capture-metadata-description" className="text-[11px] text-white/50 mt-0.5 leading-snug">{t('instancePage.captureMetadataEnabledDesc')}</p>
                    </div>
                    <label className="liquid-glass-switch scale-90 flex-shrink-0">
                      <input type="checkbox" checked={captureMetadataEnabled} disabled={savingSp}
                        aria-labelledby="instance-capture-metadata-label" aria-describedby="instance-capture-metadata-description"
                        onChange={e => saveSingleplayerPolicy({ captureMetadataEnabled: e.target.checked })} />
                      <span className="liquid-glass-switch-slider"></span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      }
      default:
        return null;
    }
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-hidden flex bg-[#0e0e10]"
      style={{ margin: 0, padding: 0 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: backgroundImageLoaded ? 1 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.1, ease: "easeIn" } }}
      transition={{ duration: 0.15, ease: "easeOut" }}
    >
      {backgroundUrl && (canUseVideo() || !isVideoUrl(instance.imageUrl)) && (
        <div
          key={`bg-${instance.id}-${imageKey}`}
          /* Fondo ambiental propio de esta vista: la portada de la instancia
             difuminada. Es el equivalente de `.app-ambient` puertas adentro, y
             como aquel, el tema clásico lo apaga (ver index.css). */
          className="instance-ambient fixed inset-0"
          style={{
            zIndex: 0,
          }}
        >
          <div
            className="absolute inset-0 bg-black/50"
            style={{
              opacity: 0,
              transition: 'opacity 0.4s ease-out',
              pointerEvents: 'none',
            }}
          />
          {isVideoUrl(instance.imageUrl) ? (
            <video
              src={(instance.imageUrl ?? '').trim()}
              className="absolute inset-0 w-full h-full object-cover"
              style={{
                opacity: 1,
                transition: 'opacity 0.3s ease-out',
                filter: 'brightness(0.62) saturate(1.1) blur(30px)',
                transform: 'scale(1.08)',
              }}
              autoPlay={!isLowEffects()}
              loop={!isLowEffects()}
              muted
              playsInline
              preload={isLowEffects() ? 'metadata' : 'auto'}
              onLoadedData={() => {
                const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
                imageLoadedRef.current[imageCacheKey] = true;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              }}
              onError={() => {
                const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
                imageLoadedRef.current[imageCacheKey] = false;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              }}
            />
          ) : (
            <img
              src={backgroundUrl}
              alt=""
              className="absolute inset-0 w-full h-full object-cover"
              style={{
                opacity: 1,
                transition: 'opacity 0.3s ease-out',
                filter: 'brightness(0.62) saturate(1.1) blur(30px)',
                transform: 'scale(1.08)',
              }}
              onLoad={() => {
                const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
                imageLoadedRef.current[imageCacheKey] = true;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              }}
              onError={() => {
                const imageCacheKey = `${instance.id}-${instance.imageUrl}`;
                imageLoadedRef.current[imageCacheKey] = false;
                requestAnimationFrame(() => {
                  setBackgroundImageLoaded(true);
                });
              }}
              loading="eager"
              decoding="async"
              fetchPriority="high"
            />
          )}
        </div>
      )}

      <div
        className="fixed inset-0"
        style={{
          background: 'linear-gradient(180deg, rgba(0, 0, 0, 0.75) 0%, rgba(0, 0, 0, 0.65) 23.96%, rgba(0, 0, 0, 0.25) 50.52%, rgba(0, 0, 0, 0.2) 100%)',
          zIndex: 1,
        }}
      />

      <div className="relative z-10 flex flex-row items-stretch w-full h-full p-0 gap-0">
        <motion.div
          initial={{ x: -10, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.15 }}
          className="flex flex-col gap-5 px-5 py-6 w-60 sm:w-64 flex-shrink-0 h-full bg-white/[0.05] backdrop-blur-[22px] border-r border-white/5 select-none"
        >
          {/* Back Button & Title */}
          <div className="flex flex-col gap-1.5">
            <button
              onClick={onBack}
              className="flex flex-row items-center gap-1.5 text-white/75 hover:text-white bg-white/[0.07] hover:bg-white/[0.12] active:scale-[0.98] text-xs font-semibold py-1.5 px-3 rounded-lg cursor-pointer w-fit transition-all shadow-none"
            >
              <ChevronLeft className="w-3.5 h-3.5 text-inherit" />
              <span>{t('instancePage.back') || 'Back'}</span>
            </button>

            <h1 className="text-xl font-bold text-white tracking-tight mt-2 mb-1 truncate" title={instance.name}>
              {instance.name}
            </h1>
          </div>

          {/* Navigation Items */}
          <div className="flex flex-col gap-2 flex-1 overflow-y-auto no-scrollbar">
            {/* Play Button */}
            <button
              onClick={downloadModsAndPlay}
              disabled={isRunning || launchBusy}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-all w-full active:scale-[0.98] ${isRunning
                ? 'bg-red-500/15 text-white hover:bg-red-500/20 cursor-pointer'
                : launchBusy
                  ? 'bg-white/[0.07] text-white/50 opacity-75 cursor-not-allowed shadow-none'
                  : 'bg-white/[0.07] text-white/90 hover:text-white hover:bg-white/[0.12] shadow-none cursor-pointer'
                }`}
            >
              {isRunning ? (
                <>
                  <Gamepad2 className="w-4 h-4 text-white flex-shrink-0" />
                  <span className="truncate">{t('instanceList.playing')}</span>
                </>
              ) : (downloadingInstance === instance.id || launchingInstance === instance.id) ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-white flex-shrink-0" />
                  <span className="truncate">{t('instanceList.loading')}</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 text-[#4f9e79] flex-shrink-0" />
                  <span className="truncate">{t('instancePage.play')}</span>
                </>
              )}
            </button>

            {menuItems.map((item) => {
              const Icon = item.icon;
              const isSelected = selectedSection === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => setSelectedSection(item.id)}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs transition-all cursor-pointer w-full active:scale-[0.98] ${isSelected
                    ? 'bg-white/[0.16] text-white font-bold shadow-sm'
                    : 'bg-white/[0.07] text-white/70 hover:text-white hover:bg-white/[0.12] font-semibold'
                    }`}
                >
                  <Icon
                    className={`w-4 h-4 flex-shrink-0 transition-colors ${isSelected ? 'text-white' : 'text-white/60 group-hover:text-white'
                      }`}
                  />
                  <span className="truncate">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* User Profile */}
          {user && (
            <div className="flex flex-row items-center gap-3 px-3.5 py-2.5 rounded-lg bg-white/[0.07] shadow-md mt-auto">
              {headDataUrl ? (
                <img
                  className="w-7 h-7 rounded-md flex-shrink-0"
                  style={{ imageRendering: 'pixelated' }}
                  alt="head"
                  src={headDataUrl}
                />
              ) : (
                // Mientras llega la skin, un hueco neutro: mejor que enseñar un
                // Steve que el usuario tomaría por un fallo.
                <div className="w-7 h-7 rounded-md flex-shrink-0 bg-white/[0.08]" />
              )}
              <span className="text-xs font-semibold text-white truncate flex-1">
                {user.gamertag}
              </span>
            </div>
          )}
        </motion.div>

        <motion.div
          initial={cardPosition ? initialContentAnimation : { opacity: 0 }}
          animate={cardPosition ? { x: 0, y: 0, scale: 1, opacity: 1 } : { opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{
            duration: 0.2,
            ease: "easeOut",
            opacity: { duration: 0.1, ease: "easeOut" },
            scale: { duration: 0.2, ease: "easeOut" },
          }}
          className="flex-1 flex flex-col relative overflow-y-auto no-scrollbar h-full bg-transparent"
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={selectedSection}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: "easeInOut" }}
              className="h-full w-full"
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </div >

      <AnimatePresence>
        {selectedScreenshotIndex !== null && screenshots[selectedScreenshotIndex] && screenshotUrls.get(screenshots[selectedScreenshotIndex].filename) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm overflow-y-auto"
            onClick={() => setSelectedScreenshotIndex(null)}
            style={{ paddingBottom: '100px', paddingTop: '20px' }}
          >
            <button
              onClick={() => setSelectedScreenshotIndex(null)}
              className="fixed top-4 right-4 z-[60] p-2 glass-button rounded-lg no-hover-transform"
            >
              <X className="w-6 h-6 text-white" />
            </button>


            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              className="relative w-full min-h-full flex items-center justify-center py-32 px-4"
            >
              <div
                className="relative inline-block"
                onClick={(e) => e.stopPropagation()}
              >
                {selectedScreenshotIndex > 0 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedScreenshotIndex(selectedScreenshotIndex - 1);
                    }}
                    className="absolute -left-20 top-1/2 transform -translate-y-1/2 z-[60] p-3 glass-button rounded-lg no-hover-transform bg-black/50 hover:bg-black/70 backdrop-blur-sm"
                  >
                    <ChevronLeft className="w-8 h-8 text-white" />
                  </button>
                )}

                <img
                  src={screenshotUrls.get(screenshots[selectedScreenshotIndex].filename) || ''}
                  alt={screenshots[selectedScreenshotIndex].filename || ''}
                  className="max-w-full max-h-[calc(100vh-240px)] object-contain rounded-lg shadow-2xl"
                  onError={(e) => {
                    const img = e.target as HTMLImageElement;
                    img.style.display = 'none';
                  }}
                />

                {selectedScreenshotIndex < screenshots.length - 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedScreenshotIndex(selectedScreenshotIndex + 1);
                    }}
                    className="absolute -right-20 top-1/2 transform -translate-y-1/2 z-[60] p-3 glass-button rounded-lg no-hover-transform bg-black/50 hover:bg-black/70 backdrop-blur-sm"
                  >
                    <ChevronRight className="w-8 h-8 text-white" />
                  </button>
                )}
              </div>
            </motion.div>

            <div className="fixed bottom-24 left-1/2 transform -translate-x-1/2 glass-panel px-4 py-2 rounded-lg z-[60] flex flex-row items-center gap-4">
              <div className="flex flex-row gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const filename = screenshots[selectedScreenshotIndex].filename;
                    if (filename) {
                      copyScreenshotToClipboard(filename);
                    }
                  }}
                  className="p-2 glass-button rounded-lg no-hover-transform bg-black/50 hover:bg-black/70 backdrop-blur-sm"
                  title={t('instancePage.copyScreenshot') || 'Copiar imagen'}
                >
                  <Copy className="w-4 h-4 text-white" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    saveScreenshotToFile(screenshots[selectedScreenshotIndex].filename, instance.id);
                  }}
                  className="p-2 glass-button rounded-lg no-hover-transform bg-black/50 hover:bg-black/70 backdrop-blur-sm"
                  title={t('instancePage.saveScreenshot') || 'Guardar imagen'}
                >
                  <Save className="w-4 h-4 text-white" />
                </button>
              </div>
              <span className="text-white text-sm">
                {selectedScreenshotIndex + 1} / {screenshots.length}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showRenameModal && screenshotToRename && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
            onClick={() => {
              setShowRenameModal(false);
              setScreenshotToRename(null);
              setNewScreenshotName('');
              setSelectedScreenshots(new Set());
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="stitch-bento-panel rounded-lg p-6 max-w-md w-full mx-4 flex flex-col shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-xl font-bold text-white mb-4">{t('instancePage.rename')}</h3>

              <div className="mb-6">
                <div className="w-full h-48 rounded-lg overflow-hidden mb-4 bg-white/5">
                  {screenshotUrls.get(screenshotToRename) && (
                    <img
                      src={screenshotUrls.get(screenshotToRename)}
                      alt={screenshotToRename}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
                <p className="text-white/60 text-xs mb-3 font-mono truncate">{screenshotToRename}</p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newScreenshotName}
                    onChange={(e) => setNewScreenshotName(e.target.value)}
                    className="stitch-bento-field bg-white/[0.09] rounded-lg px-3.5 py-2 text-white text-xs w-full focus:outline-none shadow-none"
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (newScreenshotName.trim() && screenshotToRename) {
                          try {
                            const { invoke } = await import('@tauri-apps/api/core');
                            const ext = screenshotToRename.split('.').pop() || 'png';
                            const newName = `${newScreenshotName.trim()}.${ext}`;

                            await invoke('rename_screenshot', {
                              instanceId: instance.id,
                              oldFilename: screenshotToRename,
                              newFilename: newName
                            });

                            const updatedScreenshots = await invoke<Array<{ filename: string; modified: string }>>('get_instance_screenshots', { instanceId: instance.id });
                            setScreenshots(updatedScreenshots);
                            setShowRenameModal(false);
                            setScreenshotToRename(null);
                            setNewScreenshotName('');
                            setSelectedScreenshots(new Set());
                            addNotification({ title: t('instancePage.screenshotRenamed'), type: 'success' });
                          } catch (error) {
                            console.error('Error renombrando screenshot:', error);
                            addNotification({ title: `${t('instancePage.errorRenaming')}: ${error}`, type: 'error' });
                          }
                        }
                      } else if (e.key === 'Escape') {
                        setShowRenameModal(false);
                        setScreenshotToRename(null);
                        setNewScreenshotName('');
                        setSelectedScreenshots(new Set());
                      }
                    }}
                    autoFocus
                    placeholder={t('instancePage.newName')}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5">
                <button
                  onClick={() => {
                    setShowRenameModal(false);
                    setScreenshotToRename(null);
                    setNewScreenshotName('');
                    setSelectedScreenshots(new Set());
                  }}
                  className="px-4 py-2 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/80 text-xs font-semibold cursor-pointer transition-colors"
                >
                  {t('instancePage.cancel')}
                </button>
                <button
                  onClick={async () => {
                    if (newScreenshotName.trim() && screenshotToRename) {
                      try {
                        const { invoke } = await import('@tauri-apps/api/core');
                        const ext = screenshotToRename.split('.').pop() || 'png';
                        const newName = `${newScreenshotName.trim()}.${ext}`;

                        await invoke('rename_screenshot', {
                          instanceId: instance.id,
                          oldFilename: screenshotToRename,
                          newFilename: newName
                        });

                        const updatedScreenshots = await invoke<Array<{ filename: string; modified: string }>>('get_instance_screenshots', { instanceId: instance.id });
                        setScreenshots(updatedScreenshots);
                        setShowRenameModal(false);
                        setScreenshotToRename(null);
                        setNewScreenshotName('');
                        setSelectedScreenshots(new Set());
                        addNotification({ title: t('instancePage.screenshotRenamed'), type: 'success' });
                      } catch (error) {
                        console.error('Error renombrando screenshot:', error);
                        addNotification({ title: `${t('instancePage.errorRenaming')}: ${error}`, type: 'error' });
                      }
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer transition-colors shadow-none"
                >
                  {t('instancePage.save')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDeleteConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
            onClick={() => setShowDeleteConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="stitch-bento-panel rounded-lg p-6 max-w-md w-full mx-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-xl font-bold text-white mb-2">{t('instancePage.confirmDelete')}</h3>
              <p className="text-white/60 text-xs mb-6 leading-relaxed">
                {t('instancePage.confirmDeleteMessage').replace('{count}', selectedScreenshots.size.toString())}
              </p>

              <div className="flex justify-end gap-2.5">
                <button
                  onClick={() => setShowDeleteConfirm(false)}
                  className="px-4 py-2 rounded-lg bg-white/[0.11] hover:bg-white/[0.13] text-white/80 text-xs font-semibold cursor-pointer transition-colors"
                >
                  {t('instancePage.cancel')}
                </button>
                <button
                  onClick={async () => {
                    try {
                      const { invoke } = await import('@tauri-apps/api/core');

                      for (const filename of selectedScreenshots) {
                        await invoke('delete_screenshot', {
                          instanceId: instance.id,
                          filename: filename
                        });
                      }

                      const updatedScreenshots = await invoke<Array<{ filename: string; modified: string }>>('get_instance_screenshots', { instanceId: instance.id });
                      setScreenshots(updatedScreenshots);
                      setSelectedScreenshots(new Set());
                      setShowDeleteConfirm(false);
                      addNotification({ title: t('instancePage.screenshotsDeleted'), type: 'success' });
                    } catch (error) {
                      console.error('Error eliminando screenshots:', error);
                      addNotification({ title: `${t('instancePage.errorDeleting')}: ${error}`, type: 'error' });
                      setShowDeleteConfirm(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer transition-colors shadow-none"
                >
                  {t('instancePage.delete')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>



      {/* Modal de Upload Mod Files */}
      <AnimatePresence>
        {showUploadModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
            onClick={() => !uploading && setShowUploadModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-modal w-full max-w-2xl mx-4"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gradient">{t('instancePage.uploadModFiles')}</h2>
                <button
                  onClick={() => !uploading && setShowUploadModal(false)}
                  disabled={uploading}
                  className="text-white/60 hover:text-white  p-2 hover:bg-white/10 rounded-lg disabled:opacity-50"
                >
                  <X className="w-6 h-6 !text-white" />
                </button>
              </div>

              <div
                ref={dragDropRef}
                onClick={() => {
                  const input = document.getElementById('mod-file-input') as HTMLInputElement;
                  if (input) {
                    input.click();
                  }
                }}
                className={`border-2 border-dashed rounded-md p-12 text-center transition-all cursor-pointer ${isDragOver
                  ? 'border-gray-500 bg-gray-500/10'
                  : 'border-white/20 bg-white/5'
                  }`}
              >
                <div className="mb-4 flex justify-center">
                  <svg width="30" height="33" viewBox="0 0 19 21" fill="currentColor" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true" focusable="false" className={`${isDragOver ? 'text-gray-300' : 'text-white/30'}  drop-shadow-lg`}>
                    <g id="source">
                      <path id="Union" fillRule="evenodd" clipRule="evenodd" d="M10.5 0.499985H8.5V2.49998H6.5V4.49998H4.5V6.49998H6.5V4.49998H8.5V16.5H10.5V4.49998H12.5V6.49998H14.5V4.49998H12.5V2.49998H10.5V0.499985ZM4.5 8.49998H2.5H0.5V10.5V18.5V20.5H18.5V18.5V10.5V8.49998H16.5H14.5V10.5H16.5V18.5H2.5L2.5 10.5H4.5V8.49998Z" fill="currentColor"></path>
                    </g>
                  </svg>
                </div>
                <p className="text-white text-lg mb-2">
                  {t('instancePage.dragDropJarFiles')}
                </p>
                <p className="text-white/60 text-sm">
                  {t('instancePage.clickToSelectFiles')}
                </p>
                <input
                  type="file"
                  multiple
                  accept=".jar"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const files = Array.from(e.target.files);
                      setUploadedModFiles(prev => [...prev, ...files]);
                    }
                  }}
                  className="hidden"
                  id="mod-file-input"
                />
              </div>

              {uploadedModFiles && uploadedModFiles.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-white font-semibold mb-3">
                    {t('instancePage.filesSelectedCount').replace('{count}', uploadedModFiles.length.toString())}
                  </h3>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {Array.from(uploadedModFiles).map((file, index) => (
                      <div
                        key={index}
                        className="glass-panel p-3 flex items-center justify-between"
                      >
                        <span className="text-white text-sm truncate flex-1">{file.name}</span>
                        <span className="text-white/60 text-xs ml-2">
                          {(file.size / 1024 / 1024).toFixed(2)} MB
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-4 mt-6">
                <button
                  onClick={() => {
                    setShowUploadModal(false);
                    setUploadedModFiles([]);
                    setIsDragOver(false);
                  }}
                  disabled={uploading}
                  className="flex-1 glass-button no-hover-transform !bg-white/5 !text-sm !px-6 !py-3 disabled:opacity-50"
                >
                  {t('instancePage.cancel')}
                </button>
                <button
                  onClick={uploadModFiles}
                  disabled={uploadedModFiles.length === 0 || uploading}
                  className="flex-1 glass-button no-hover-transform !bg-gray-600/20 !text-gray-200 !text-sm !px-6 !py-3 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {uploading ? (
                    <>
                      <div className="w-4 h-4 border-2 border-gray-300 border-t-transparent rounded-full animate-spin" />
                      {uploadProgress || t('instancePage.uploading')}
                    </>
                  ) : (
                    t('instancePage.uploadMods')
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de Upload Resource Packs */}
      <AnimatePresence>
        {showUploadResourcePackModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
            onClick={() => !uploadingResourcePacks && setShowUploadResourcePackModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-modal w-full max-w-2xl mx-4"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gradient">{t('instancePage.uploadResourcePacks')}</h2>
                <button
                  onClick={() => !uploadingResourcePacks && setShowUploadResourcePackModal(false)}
                  disabled={uploadingResourcePacks}
                  className="text-white/60 hover:text-white  p-2 hover:bg-white/10 rounded-lg disabled:opacity-50"
                >
                  <X className="w-6 h-6 !text-white" />
                </button>
              </div>

              <div
                ref={resourcePackDragDropRef}
                onClick={() => {
                  const input = document.getElementById('resourcepack-file-input') as HTMLInputElement;
                  if (input) {
                    input.click();
                  }
                }}
                className={`border-2 border-dashed rounded-md p-12 text-center transition-all cursor-pointer ${isResourcePackDragOver
                  ? 'border-gray-500 bg-gray-500/10'
                  : 'border-white/20 bg-white/5'
                  }`}
              >
                <div className="mb-4 flex justify-center">
                  <svg width="30" height="33" viewBox="0 0 19 21" fill="currentColor" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true" focusable="false" className={`w-16 h-16 mx-auto ${isResourcePackDragOver ? 'text-gray-300' : 'text-white/30'}  drop-shadow-lg`}>
                    <g id="source">
                      <path id="Union" fillRule="evenodd" clipRule="evenodd" d="M10.5 0.499985H8.5V2.49998H6.5V4.49998H4.5V6.49998H6.5V4.49998H8.5V16.5H10.5V4.49998H12.5V6.49998H14.5V4.49998H12.5V2.49998H10.5V0.499985ZM4.5 8.49998H2.5H0.5V10.5V18.5V20.5H18.5V18.5V10.5V8.49998H16.5H14.5V10.5H16.5V18.5H2.5L2.5 10.5H4.5V8.49998Z" fill="currentColor"></path>
                    </g>
                  </svg>
                </div>
                <p className="text-white text-lg mb-2">
                  {t('instancePage.dragDropZipMcpackFiles')}
                </p>
                <p className="text-white/60 text-sm">
                  {t('instancePage.clickToSelectFiles')}
                </p>
                <input
                  type="file"
                  multiple
                  accept=".zip,.mcpack"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const files = Array.from(e.target.files);
                      setUploadedResourcePackFiles(prev => [...prev, ...files]);
                    }
                  }}
                  className="hidden"
                  id="resourcepack-file-input"
                />
              </div>

              {uploadedResourcePackFiles && uploadedResourcePackFiles.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-white font-semibold mb-3">
                    Archivos seleccionados ({uploadedResourcePackFiles.length}):
                  </h3>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {Array.from(uploadedResourcePackFiles).map((file, index) => (
                      <div
                        key={index}
                        className="glass-panel p-3 flex items-center justify-between"
                      >
                        <span className="text-white text-sm truncate flex-1">{file.name}</span>
                        <span className="text-white/60 text-xs ml-2">
                          {(file.size / 1024 / 1024).toFixed(2)} MB
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-4 mt-6">
                <button
                  onClick={() => {
                    setShowUploadResourcePackModal(false);
                    setUploadedResourcePackFiles([]);
                    setIsResourcePackDragOver(false);
                  }}
                  disabled={uploadingResourcePacks}
                  className="flex-1 glass-button no-hover-transform !bg-white/5 !text-sm !px-6 !py-3 disabled:opacity-50"
                >
                  {t('instancePage.cancel')}
                </button>
                <button
                  onClick={uploadResourcePackFiles}
                  disabled={uploadedResourcePackFiles.length === 0 || uploadingResourcePacks}
                  className="flex-1 glass-button no-hover-transform !bg-gray-600/20 !text-gray-200 !text-sm !px-6 !py-3 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {uploadingResourcePacks ? (
                    <>
                      <div className="w-4 h-4 border-2 border-gray-300 border-t-transparent rounded-full animate-spin" />
                      {t('instancePage.uploading')}
                    </>
                  ) : (
                    t('instancePage.uploadResourcePacksButton')
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDownloadOverlay && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              className="flex flex-col items-center gap-6 p-8 rounded-lg bg-white/[0.075]"
            >
              <div className="relative w-32 h-32 flex items-center justify-center">
                <svg className="absolute inset-0 w-32 h-32 transform -rotate-90">
                  <circle
                    cx="64"
                    cy="64"
                    r="60"
                    stroke="currentColor"
                    strokeWidth="8"
                    fill="transparent"
                    className="text-white/10"
                  />
                  <circle
                    cx="64"
                    cy="64"
                    r="60"
                    stroke="currentColor"
                    strokeWidth="8"
                    fill="transparent"
                    className="text-[#4f9070]"
                    strokeDasharray="377"
                    strokeDashoffset="377"
                    strokeLinecap="round"
                    style={{
                      animation: 'progress-ring 4s linear forwards'
                    }}
                  />
                </svg>
                <Download className="w-12 h-12 text-white z-10" />
              </div>
              <h3 className="text-2xl font-bold text-white">
                {(t('instancePage.preparingDownload') || 'Preparando descarga...').replace(/\.*$/, '')}
                <span className="loading-dots"></span>
              </h3>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div >
  );
}
