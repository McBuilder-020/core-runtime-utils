import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Edit2, Trash2, RotateCcw, Check, Upload } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import * as skin3d from 'skin3d';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { setupSkinModel } from '../utils/skin-rendering';
import { useNotificationContext } from '../contexts/NotificationContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useHalloween } from '../utils/halloween';
import { CobwebSvg } from './HalloweenIcons';
import confetti from 'canvas-confetti';

const skinCardCache = new Map<string, { front: string; back: string }>();

class SkinPreviewStorage {
  private dbName = 'skin-previews';
  private version = 1;
  private db: IDBDatabase | null = null;

  async init(): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('previews')) {
          db.createObjectStore('previews');
        }
      };
    });
  }

  async store(key: string, front: string, back: string): Promise<void> {
    if (!this.db) await this.init();

    const transaction = this.db!.transaction(['previews'], 'readwrite');
    const store = transaction.objectStore('previews');

    const storedPreview = {
      front,
      back,
      timestamp: Date.now(),
    };

    return new Promise((resolve, reject) => {
      const request = store.put(storedPreview, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async retrieve(key: string): Promise<{ front: string; back: string } | null> {
    if (!this.db) await this.init();

    const transaction = this.db!.transaction(['previews'], 'readonly');
    const store = transaction.objectStore('previews');

    return new Promise((resolve, reject) => {
      const request = store.get(key);

      request.onsuccess = () => {
        const result = request.result as { front: string; back: string; timestamp: number } | undefined;
        if (!result) {
          resolve(null);
          return;
        }
        resolve({ front: result.front, back: result.back });
      };
      request.onerror = () => reject(request.error);
    });
  }
}

const skinPreviewStorage = new SkinPreviewStorage();

interface SkinsManagerProps {
  user: {
    gamertag: string;
    uuid: string;
  };
  server: string;
  onBack: () => void;
  // true cuando Skins es la página activa. Con keep-alive el componente sigue
  // montado al cambiar de página; usamos esto para pausar el render loop de
  // three.js cuando no se ve (no gastar GPU en background).
  isActive?: boolean;
}

interface SavedSkin {
  id: string;
  name: string;
  skinUrl: string;
  capeUrl?: string;
  capeId?: string;
  variant?: 'classic' | 'slim';
  isDefault?: boolean;
}

// @ts-expect-error - Constante no utilizada
const _DEFAULT_SKINS: SavedSkin[] = [
  { id: 'steve-classic', name: 'Steve', skinUrl: 'https://textures.minecraft.net/texture/31f477eb1a7beee631c2ca64d06f8f68fa93a3386d04452ab27f43acdf1b60cb', isDefault: true },
  { id: 'steve-slim', name: 'Steve', skinUrl: 'https://textures.minecraft.net/texture/d5c4ee5ce20aed9e33e866c66caa37178606234b3721084bf01d13320fb2eb3f', isDefault: true },
  { id: 'alex-classic', name: 'Alex', skinUrl: 'https://textures.minecraft.net/texture/1abc803022d8300ab7578b189294cce39622d9a404cdc00d3feacfdf45be6981', isDefault: true },
  { id: 'alex-slim', name: 'Alex', skinUrl: 'https://textures.minecraft.net/texture/46acd06e8483b176e8ea39fc12fe105eb3a2a4970f5100057e9d84d4b60bdfa7', isDefault: true },
  { id: 'ari-classic', name: 'Ari', skinUrl: 'https://textures.minecraft.net/texture/4c05ab9e07b3505dc3ec11370c3bdce5570ad2fb2b562e9b9dd9cf271f81aa44', isDefault: true },
  { id: 'ari-slim', name: 'Ari', skinUrl: 'https://textures.minecraft.net/texture/6ac6ca262d67bcfb3dbc924ba8215a18195497c780058a5749de674217721892', isDefault: true },
  { id: 'efe-classic', name: 'Efe', skinUrl: 'https://textures.minecraft.net/texture/daf3d88ccb38f11f74814e92053d92f7728ddb1a7955652a60e30cb27ae6659f', isDefault: true },
  { id: 'efe-slim', name: 'Efe', skinUrl: 'https://textures.minecraft.net/texture/fece7017b1bb13926d1158864b283b8b930271f80a90482f174cca6a17e88236', isDefault: true },
  { id: 'kai-classic', name: 'Kai', skinUrl: 'https://textures.minecraft.net/texture/e5cdc3243b2153ab28a159861be643a4fc1e3c17d291cdd3e57a7f370ad676f3', isDefault: true },
  { id: 'kai-slim', name: 'Kai', skinUrl: 'https://textures.minecraft.net/texture/226c617fde5b1ba569aa08bd2cb6fd84c93337532a872b3eb7bf66bdd5b395f8', isDefault: true },
  { id: 'makena-classic', name: 'Makena', skinUrl: 'https://textures.minecraft.net/texture/dc0fcfaf2aa040a83dc0de4e56058d1bbb2ea40157501f3e7d15dc245e493095', isDefault: true },
  { id: 'makena-slim', name: 'Makena', skinUrl: 'https://textures.minecraft.net/texture/7cb3ba52ddd5cc82c0b050c3f920f87da36add80165846f479079663805433db', isDefault: true },
  { id: 'noor-classic', name: 'Noor', skinUrl: 'https://textures.minecraft.net/texture/90e75cd429ba6331cd210b9bd19399527ee3bab467b5a9f61cb8a27b177f6789', isDefault: true },
  { id: 'noor-slim', name: 'Noor', skinUrl: 'https://textures.minecraft.net/texture/6c160fbd16adbc4bff2409e70180d911002aebcfa811eb6ec3d1040761aea6dd', isDefault: true },
  { id: 'sunny-classic', name: 'Sunny', skinUrl: 'https://textures.minecraft.net/texture/a3bd16079f764cd541e072e888fe43885e711f98658323db0f9a6045da91ee7a', isDefault: true },
  { id: 'sunny-slim', name: 'Sunny', skinUrl: 'https://textures.minecraft.net/texture/b66bc80f002b10371e2fa23de6f230dd5e2f3affc2e15786f65bc9be4c6eb71a', isDefault: true },
  { id: 'zuri-classic', name: 'Zuri', skinUrl: 'https://textures.minecraft.net/texture/eee522611005acf256dbd152e992c60c0bb7978cb0f3127807700e478ad97664', isDefault: true },
  { id: 'zuri-slim', name: 'Zuri', skinUrl: 'https://textures.minecraft.net/texture/eee522611005acf256dbd152e992c60c0bb7978cb0f3127807700e478ad97664', isDefault: true },
];

interface CapeOption {
  id: string;
  name: string;
  url: string;
  previewUrl: string;
  /** Si está set, esta cape viene del sistema de Ethernal, no de Mojang.
   *  Su valor es el `cape_id` del API server. */
  _ethernalCapeId?: string;
  /** Sha256 del PNG (solo para Ethernal capes — sirve para escribir state JSON). */
  _ethernalSha256?: string;
  /** Slug human-friendly de la cape Ethernal. */
  _ethernalSlug?: string;
  /** 'static' | 'animated' — opaco para el launcher, solo se reenvía al agente. */
  _ethernalKind?: string;
  /** Cantidad de frames si es animada (null/undefined si estática). */
  _ethernalFrameCount?: number | null;
}

interface EthernalCapeFromApi {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sha256: string;
  width: number;
  height: number;
  kind?: string;
  frame_count?: number | null;
  source: 'admin' | 'code' | 'event' | 'default';
  granted_at: string;
  is_equipped: boolean;
  public_url: string | null;
}

interface UserCape {
  id: string;
  name: string;
  url: string;
  is_equipped?: boolean;
}

// ----------------------------------------------------------------------------
// capes-state.json: único punto de escritura del renderer.
// El agente de capas lee ese fichero; varias acciones seguidas del usuario (quitar la capa Ethernal,
// activar una oficial...) hacen leer-combinar-escribir, así que se encadenan para que no se pisen.
// ----------------------------------------------------------------------------
let capesStateQueue: Promise<unknown> = Promise.resolve();

function updateCapesState(mutate: (current: Record<string, any>) => Record<string, any>): Promise<void> {
  const run = async () => {
    let current: Record<string, any> = {};
    try {
      current = (await invoke<Record<string, any> | null>('read_capes_state')) || {};
    } catch {
      /* sin fichero previo o ilegible: se parte de cero */
    }
    await invoke('write_capes_state', { state: mutate(current) });
  };
  const next = capesStateQueue.then(run, run);
  capesStateQueue = next.catch(() => undefined);
  return next;
}

// @ts-expect-error - Constante no utilizada
const _DEFAULT_CAPES: CapeOption[] = [
  { id: 'none', name: 'None', url: '', previewUrl: '' },
  { id: 'migrator', name: 'Migrator', url: 'https://textures.minecraft.net/texture/2340c0e03dd24a11b15a8b33c2a7e9e32abb2051b2481d0ba7defd635ca7a933', previewUrl: 'https://textures.minecraft.net/texture/2340c0e03dd24a11b15a8b33c2a7e9e32abb2051b2481d0ba7defd635ca7a933' },
  { id: 'vanilla', name: 'Vanilla', url: 'https://textures.minecraft.net/texture/953cac8b779fe41383e675ee2b86007a32576168', previewUrl: 'https://textures.minecraft.net/texture/953cac8b779fe41383e675ee2b86007a32576168' },
  { id: 'scrolls', name: 'Scrolls', url: 'https://textures.minecraft.net/texture/1bf91499701404e21bd46b0191d63239a4ef76ebf8a1316e5ab8c55aa3861e0e', previewUrl: 'https://textures.minecraft.net/texture/1bf91499701404e21bd46b0191d63239a4ef76ebf8a1316e5ab8c55aa3861e0e' },
  { id: 'spade', name: 'Spade', url: 'https://textures.minecraft.net/texture/153b1a0e733d286f626533d1da3e4eaa9f6c14e933990d773e86aebf2b', previewUrl: 'https://textures.minecraft.net/texture/153b1a0e733d286f626533d1da3e4eaa9f6c14e933990d773e86aebf2b' },
  { id: 'cobra', name: 'Cobra', url: 'https://textures.minecraft.net/texture/b0cc08840700447322d953a02b965f1d65a1a4a9e84e2bcfc103b3af294', previewUrl: 'https://textures.minecraft.net/texture/b0cc08840700447322d953a02b965f1d65a1a4a9e84e2bcfc103b3af294' },
  { id: 'pan', name: 'Pan', url: 'https://textures.minecraft.net/texture/8f120319222a4f51ea8d5b2e8a0e62f6c5c927b2b3c6c4e4e4e4e4e4e4e4e4e', previewUrl: 'https://textures.minecraft.net/texture/8f120319222a4f51ea8d5b2e8a0e62f6c5c927b2b3c6c4e4e4e4e4e4e4e4e' },
  { id: 'tribute', name: 'Tribute', url: 'https://textures.minecraft.net/texture/179b6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e', previewUrl: 'https://textures.minecraft.net/texture/179b6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e' },
  { id: 'birthday', name: 'Birthday', url: 'https://textures.minecraft.net/texture/8f120319222a4f51ea8d5b2e8a0e62f6c5c927b2b3c6c4e4e4e4e4e4e4e4e4e', previewUrl: 'https://textures.minecraft.net/texture/8f120319222a4f51ea8d5b2e8a0e62f6c5c927b2b3c6c4e4e4e4e4e4e4e4e4e' },
];

export default function SkinsManager({ user, server, onBack: _onBack, isActive = true }: SkinsManagerProps) {
  const { isHalloween } = useHalloween();
  // Ref espejo de isActive para que el render loop de three.js (que captura el
  // valor por closure) lea siempre el estado actual sin reiniciarse.
  const isActiveRef = useRef(isActive);
  useEffect(() => { isActiveRef.current = isActive; }, [isActive]);

  // Al SALIR de Skins (isActive true→false): si había una skin GUARDADA
  // seleccionada pero NO aplicada, la deseleccionamos volviendo a tu skin
  // actual. Como el componente es keep-alive (no se desmonta), sin esto la
  // selección quedaba pegada al volver. Ref para leer selectedSkin fresco sin
  // re-correr el efecto en cada cambio de selección.
  const selectedSkinLiveRef = useRef<SavedSkin | null>(null);
  const prevIsActiveRef = useRef(isActive);
  useEffect(() => {
    const was = prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;
    if (was && !isActive) {
      const cur = selectedSkinLiveRef.current;
      // Solo si hay una skin GUARDADA seleccionada (no la actual ni la default).
      if (cur && cur.id !== 'current' && !cur.isDefault) {
        // Volver directamente a tu skin actual aplicada (de lastAppliedSkin).
        // Seteo directo en vez de loadCurrentSkin porque ese con forceRefresh
        // salta el path que deselecciona.
        try {
          const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
          if (lastApplied) {
            const d = JSON.parse(lastApplied);
            if (d?.skinUrl) {
              setSelectedSkin({
                id: 'current',
                name: user.gamertag,
                skinUrl: d.skinUrl,
                capeUrl: d.capeUrl || undefined,
                capeId: d.capeId || undefined,
                variant: d.variant || 'classic',
                _forceUpdate: Date.now(),
              } as any);
              return;
            }
          }
        } catch { /* sigue al fallback */ }
        loadCurrentSkin(true).catch(() => { });
      }
    }
  }, [isActive]);

  const { addNotification } = useNotificationContext();
  const { t } = useLanguage();
  const [savedSkins, setSavedSkins] = useState<SavedSkin[]>([]);
  const [selectedSkin, setSelectedSkin] = useState<SavedSkin | null>(null);
  // Espejo de selectedSkin para leerlo fresco en el efecto de deselección al salir.
  selectedSkinLiveRef.current = selectedSkin;

  const [isUploading, setIsUploading] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingSkin, setEditingSkin] = useState<SavedSkin | null>(null);
  const [skinName, setSkinName] = useState('');
  const [editingCapeId, setEditingCapeId] = useState<string | undefined>(undefined);
  const [editingVariant, setEditingVariant] = useState<'classic' | 'slim'>('classic');
  const editPreviewContainerRef = useRef<HTMLDivElement>(null);
  const editViewerRef = useRef<skin3d.View | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    modelGroup?: THREE.Group;
    mixer: THREE.AnimationMixer | null;
    actions: Record<string, THREE.AnimationAction>;
    clock: THREE.Clock;
    animationFrame: number | null;
    disposeCapeAnimation: (() => void) | null;
  } | null>(null);
  const [_isDragging, _setIsDragging] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [_rotation, _setRotation] = useState({ x: 0, y: 0 });
  const [showCapeModal, setShowCapeModal] = useState(false);

  useEffect(() => {
    loadUserCapes(true);
  }, []);
  const [selectedCape, setSelectedCape] = useState<CapeOption | null>(null);
  const [previewCape, setPreviewCape] = useState<string | undefined>(undefined);
  const capePreviewContainerRef = useRef<HTMLDivElement>(null);
  const capeViewerRef = useRef<skin3d.View | null>(null);
  const [userCapes, setUserCapes] = useState<CapeOption[]>([]);
  /** Capes del sistema de Ethernal (canjeadas por código o asignadas por admin). */
  const [ethernalCapes, setEthernalCapes] = useState<CapeOption[]>([]);
  /** Cape Ethernal actualmente equipada (server-side). Para sync de UI. */
  const [equippedEthernalCapeId, setEquippedEthernalCapeId] = useState<string | null>(null);
  /** Modal de canjear código. */
  // Canjeo de códigos movido a la web (ethernalstudios.com/redeem).
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [skinToDelete, setSkinToDelete] = useState<string | null>(null);
  const [capeCooldownUntil, setCapeCooldownUntil] = useState<number | null>(null);
  const [skinCooldownUntil, setSkinCooldownUntil] = useState<number | null>(null);
  const [previousSkinOnCooldown, setPreviousSkinOnCooldown] = useState<SavedSkin | null>(null);
  const [capeCooldownRemaining, setCapeCooldownRemaining] = useState<number>(0);
  const [skinCooldownRemaining, setSkinCooldownRemaining] = useState<number>(0);

  const dragDropUnlistenRef = useRef<(() => void) | null>(null);

  const loadCurrentSkinPromiseRef = useRef<Promise<void> | null>(null);
  const previousCapeUrlRef = useRef<string | undefined>(undefined);
  const loadUserCapesPromiseRef = useRef<Promise<void> | null>(null);
  const lastRequestTimeRef = useRef<{ skin: number; capes: number }>({ skin: 0, capes: 0 });
  // @ts-expect-error - Variable no utilizada
  const _requestDebounceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateLimitDetectedRef = useRef<boolean>(false);
  const visibilityChangeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedRef = useRef<boolean>(false);
  const lastUserUuidRef = useRef<string | undefined>(undefined);
  const justAppliedSkinRef = useRef<{ skinUrl: string; capeUrl?: string; timestamp: number } | null>(null);
  const previousSelectedSkinRef = useRef<{ skinUrl: string; capeUrl?: string; id: string } | null>(null);

  useEffect(() => {
    const preloadModels = async () => {
      try {
        const { loadModel } = await import('../utils/skin-rendering');
        await Promise.all([
          loadModel('/models/classic-player.gltf'),
          loadModel('/models/slim-player.gltf')
        ]);
      } catch (error) {
        console.warn('Error pre-cargando modelos:', error);
      }
    };

    preloadModels();

    // Solo inicializar una vez, o cuando cambie el usuario
    const currentUserUuid = user?.uuid;
    const shouldInitialize = !initializedRef.current || (currentUserUuid !== lastUserUuidRef.current);

    if (shouldInitialize) {
      initializedRef.current = true;
      lastUserUuidRef.current = currentUserUuid;

      const initialize = async () => {
        await loadSavedSkins();

        const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
        if (lastApplied) {
          try {
            const lastAppliedData = JSON.parse(lastApplied);
            if (lastAppliedData.skinUrl) {
              const currentSkin = {
                id: 'current',
                name: user.gamertag,
                skinUrl: lastAppliedData.skinUrl,
                capeUrl: lastAppliedData.capeUrl || undefined,
                capeId: lastAppliedData.capeId || undefined,
                variant: lastAppliedData.variant || 'classic',
              };
              // Solo actualizar si realmente cambió
              setSelectedSkin((prev) => {
                if (!prev || prev.id !== 'current' || prev.skinUrl !== currentSkin.skinUrl || prev.capeUrl !== currentSkin.capeUrl) {
                  return currentSkin;
                }
                return prev;
              });
            }
          } catch (e) {
            console.warn('Error parsing lastAppliedSkin:', e);
          }
        }

        const userCapesCache = localStorage.getItem('ethernal.userCapes');
        if (userCapesCache) {
          try {
            const cachedCapes = JSON.parse(userCapesCache);
            setUserCapes((prev) => {
              // Solo actualizar si realmente cambió
              if (JSON.stringify(prev) !== JSON.stringify(cachedCapes)) {
                return cachedCapes;
              }
              return prev;
            });
          } catch (e) {
            console.warn('Error parsing userCapes cache:', e);
          }
        }

        setupDragDropListener();

        setTimeout(() => {
          loadUserCapes(false).catch(console.error);
          loadCurrentSkin(true).catch(console.error);
        }, 100);
      };

      initialize();
    }

    const handleSkinChanged = () => {
      const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
      if (lastApplied) {
        try {
          const lastAppliedData = JSON.parse(lastApplied);
          const cacheAge = Date.now() - (lastAppliedData.timestamp || 0);
          // Aumentar el tiempo de protección a 5 minutos para evitar sobrescribir skins aplicadas recientemente
          if (cacheAge < 300000) {
            return;
          }
        } catch (e) {
          console.warn('Error parsing lastAppliedSkin:', e);
        }
      }
      setTimeout(() => {
        loadCurrentSkin(true).catch(console.error);
      }, 2000);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (visibilityChangeTimeoutRef.current) {
          clearTimeout(visibilityChangeTimeoutRef.current);
        }

        const shouldProtectAppliedSkin = (skinUrl: string): boolean => {
          if (!justAppliedSkinRef.current) {
            return false;
          }
          const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
          const appliedSkinUrlBase = justAppliedSkinRef.current.skinUrl.startsWith('data:')
            ? justAppliedSkinRef.current.skinUrl
            : justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0];
          const currentSkinUrlBase = skinUrl.startsWith('data:')
            ? skinUrl
            : skinUrl.split('?')[0].split('#')[0];
          if (appliedSkinUrlBase === currentSkinUrlBase) {
            return false;
          }
          if (timeSinceApplied < 300000) {
            return true;
          }
          justAppliedSkinRef.current = null;
          return false;
        };

        const shouldProtectAppliedCape = (capeUrl: string | undefined): boolean => {
          if (!justAppliedSkinRef.current || !justAppliedSkinRef.current.capeUrl) {
            return false;
          }
          const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
          const appliedCapeUrlBase = justAppliedSkinRef.current.capeUrl.startsWith('data:')
            ? justAppliedSkinRef.current.capeUrl
            : justAppliedSkinRef.current.capeUrl.split('?')[0].split('#')[0];
          const currentCapeUrlBase = capeUrl
            ? (capeUrl.startsWith('data:') ? capeUrl : capeUrl.split('?')[0].split('#')[0])
            : undefined;
          if (appliedCapeUrlBase === currentCapeUrlBase) {
            return false;
          }
          if (timeSinceApplied < 300000) {
            return true;
          }
          return false;
        };

        const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
        if (lastApplied) {
          try {
            const lastAppliedData = JSON.parse(lastApplied);
            const cacheAge = Date.now() - (lastAppliedData.timestamp || 0);

            if (!justAppliedSkinRef.current && lastAppliedData.skinUrl) {
              const timeSinceApplied = Date.now() - (lastAppliedData.timestamp || 0);
              if (timeSinceApplied < 300000) {
                justAppliedSkinRef.current = {
                  skinUrl: lastAppliedData.skinUrl,
                  capeUrl: lastAppliedData.capeUrl,
                  timestamp: lastAppliedData.timestamp || Date.now()
                };
              }
            }

            if (lastAppliedData.skinUrl) {

              let finalCapeUrl = lastAppliedData.capeUrl || undefined;
              let finalCapeId = lastAppliedData.capeId || undefined;

              const localStorageCapeTimestamp = lastAppliedData.capeTimestamp || lastAppliedData.timestamp;
              const timeSinceCapeApplied = Date.now() - localStorageCapeTimestamp;

              if (justAppliedSkinRef.current && justAppliedSkinRef.current.capeUrl) {
                const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
                if (timeSinceApplied < 30000) {
                  const refCapeBase = justAppliedSkinRef.current.capeUrl.startsWith('data:')
                    ? justAppliedSkinRef.current.capeUrl
                    : justAppliedSkinRef.current.capeUrl.split('?')[0].split('#')[0];
                  const localStorageCapeBase = lastAppliedData.capeUrl
                    ? (lastAppliedData.capeUrl.startsWith('data:') ? lastAppliedData.capeUrl : lastAppliedData.capeUrl.split('?')[0].split('#')[0])
                    : undefined;

                  if (refCapeBase !== localStorageCapeBase) {
                    finalCapeUrl = justAppliedSkinRef.current.capeUrl;
                    finalCapeId = lastAppliedData.capeId;
                  } else {
                    finalCapeUrl = justAppliedSkinRef.current.capeUrl;
                    finalCapeId = lastAppliedData.capeId;
                  }
                } else if (timeSinceApplied < 300000) {
                  const refCapeBase = justAppliedSkinRef.current.capeUrl.startsWith('data:')
                    ? justAppliedSkinRef.current.capeUrl
                    : justAppliedSkinRef.current.capeUrl.split('?')[0].split('#')[0];
                  const localStorageCapeBase = lastAppliedData.capeUrl
                    ? (lastAppliedData.capeUrl.startsWith('data:') ? lastAppliedData.capeUrl : lastAppliedData.capeUrl.split('?')[0].split('#')[0])
                    : undefined;

                  if (refCapeBase !== localStorageCapeBase) {
                    const refCapeTimestamp = justAppliedSkinRef.current.timestamp;

                    if (refCapeTimestamp >= localStorageCapeTimestamp) {
                      finalCapeUrl = justAppliedSkinRef.current.capeUrl;
                    } else {
                      finalCapeUrl = justAppliedSkinRef.current.capeUrl;
                    }
                  }
                }
              } else if (timeSinceCapeApplied < 30000 && lastAppliedData.capeUrl) {

                finalCapeUrl = lastAppliedData.capeUrl;
                finalCapeId = lastAppliedData.capeId;
              }

              const currentSkin = {
                id: 'current',
                name: user.gamertag,
                skinUrl: lastAppliedData.skinUrl,
                capeUrl: finalCapeUrl,
                capeId: finalCapeId,
                variant: lastAppliedData.variant || 'classic',
              };
              setSelectedSkin((prev) => {
                if (!prev || prev.id !== 'current') {
                  return {
                    ...currentSkin,
                    _forceUpdate: Date.now()
                  } as any;
                }

                if (shouldProtectAppliedSkin(prev.skinUrl)) {
                  return prev;
                }

                const capeProtected = shouldProtectAppliedCape(prev.capeUrl);
                if (capeProtected) {
                  const protectedCapeUrl = justAppliedSkinRef.current?.capeUrl;
                  const protectedCapeId = prev.capeId;
                  return {
                    ...prev,
                    capeUrl: protectedCapeUrl,
                    capeId: protectedCapeId
                  } as any;
                }

                const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
                const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
                const prevCapeUrl = prev.capeUrl ? prev.capeUrl.split('?')[0].split('#')[0] : '';
                const currentCapeUrl = currentSkin.capeUrl ? currentSkin.capeUrl.split('?')[0].split('#')[0] : '';

                if (prevSkinUrl !== currentSkinUrl || prevCapeUrl !== currentCapeUrl) {
                  return {
                    ...currentSkin,
                    _forceUpdate: Date.now()
                  } as any;
                }
                return prev;
              });

              if (cacheAge < 300000) {
                return;
              }
            }
          } catch (e) {
            console.warn('Error parsing lastAppliedSkin:', e);
          }
        }

        const userCapesCache = localStorage.getItem('ethernal.userCapes');
        if (userCapesCache) {
          try {
            const cachedCapes = JSON.parse(userCapesCache);
            setUserCapes((prev) => {
              if (JSON.stringify(prev) !== JSON.stringify(cachedCapes)) {
                return cachedCapes;
              }
              return prev;
            });
          } catch (e) {
            console.warn('Error parsing userCapes cache:', e);
          }
        }

        visibilityChangeTimeoutRef.current = setTimeout(() => {
          loadUserCapes(false).catch(console.error);
          loadCurrentSkin(false).catch(console.error);
          visibilityChangeTimeoutRef.current = null;
        }, 1000);
      } else {
        if (visibilityChangeTimeoutRef.current) {
          clearTimeout(visibilityChangeTimeoutRef.current);
          visibilityChangeTimeoutRef.current = null;
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('skinChanged', handleSkinChanged as EventListener);

    return () => {
      if (visibilityChangeTimeoutRef.current) {
        clearTimeout(visibilityChangeTimeoutRef.current);
        visibilityChangeTimeoutRef.current = null;
      }
      if (dragDropUnlistenRef.current) {
        dragDropUnlistenRef.current();
        dragDropUnlistenRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('skinChanged', handleSkinChanged as EventListener);
    };
  }, [user?.uuid]);

  useEffect(() => {
    if (!user?.uuid) return;


    const pollInterval = setInterval(() => {
      if (document.visibilityState !== 'visible') {
        return;
      }

      if (justAppliedSkinRef.current) {
        const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
        if (timeSinceApplied < 300000) {
          return;
        }
      }

      const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
      if (lastApplied) {
        try {
          const lastAppliedData = JSON.parse(lastApplied);
          const cacheAge = Date.now() - (lastAppliedData.timestamp || 0);

          if (cacheAge < 10000) {
            return;
          }

        } catch (e) {
          console.warn('Error parsing lastAppliedSkin en polling:', e);
        }
      }

      loadCurrentSkin(true).catch((error) => {
        console.error('❌ [POLL] Error en loadCurrentSkin:', error);
      });
    }, 10000);

    return () => {
      clearInterval(pollInterval);
    };
  }, [user?.uuid]);

  useEffect(() => {
    // Solo ejecutar si el UUID realmente cambió
    const currentUuid = user?.uuid;
    if (currentUuid !== lastUserUuidRef.current) {
      lastUserUuidRef.current = currentUuid;

      if (currentUuid) {
        localStorage.removeItem('ethernal.userCapes');
        localStorage.removeItem('ethernal.userCapes.timestamp');
        setUserCapes([]);
        // Usar un pequeño delay para evitar conflictos con la inicialización
        setTimeout(() => {
          loadUserCapes(true).catch(console.error);
        }, 200);
      } else {
        localStorage.removeItem('ethernal.userCapes');
        localStorage.removeItem('ethernal.userCapes.timestamp');
        setUserCapes([]);
      }
    }
  }, [user?.uuid]);

  const setupDragDropListener = async () => {
    try {
      if (dragDropUnlistenRef.current) {
        dragDropUnlistenRef.current();
      }

      const webview = getCurrentWebview();
      dragDropUnlistenRef.current = await webview.onDragDropEvent(async (event) => {
        // Solo manejar drops cuando Skins es la vista activa. El listener es a
        // nivel de ventana y queda montado siempre; sin este guard, soltar un
        // mod en Instance View tambien disparaba aca y mostraba la notificacion
        // de "PNG/JPG no valido" de mas (los mods igual se cargaban).
        if (!isActiveRef.current) {
          return;
        }

        if (event.payload.type !== 'drop') {
          return;
        }

        if (!event.payload.paths || event.payload.paths.length === 0) {
          return;
        }

        const filePath = event.payload.paths[0];

        try {
          const file = await readFileFromPath(filePath);
          if (file) {
            await processFile(file);
          }
        } catch (error) {
          console.error('Error processing dropped file:', error);
          addNotification({
            type: 'error',
            title: t('skins.errorProcessingFile'),
            text: (error as Error).message,
          });
        }
      });
    } catch (error) {
      console.error('Failed to set up drag and drop listener:', error);
    }
  };

  const readFileFromPath = async (path: string): Promise<File | null> => {
    try {
      const fileName = path.split(/[/\\]/).pop() || 'skin.png';

      if (!fileName.toLowerCase().endsWith('.png')) {
        addNotification({
          type: 'warning',
          title: t('skins.invalidFile'),
          text: t('skins.invalidFileDescription'),
        });
        return null;
      }

      const data = await invoke<number[]>('read_skin_file', { path });
      const uint8Array = new Uint8Array(data);
      const blob = new Blob([uint8Array], { type: 'image/png' });
      return new File([blob], fileName, { type: 'image/png' });
    } catch (error) {
      console.error('Error reading file with Tauri:', error);
      addNotification({
        type: 'error',
        title: t('skins.errorReadingFile'),
        text: (error as Error).message,
      });
      return null;
    }
  };


  const loadCurrentSkin = async (forceRefresh = false) => {
    if (loadCurrentSkinPromiseRef.current && !forceRefresh) {
      await loadCurrentSkinPromiseRef.current;
      return;
    }

    const shouldProtectAppliedSkin = (skinUrl: string): boolean => {

      if (!justAppliedSkinRef.current) {
        return false;
      }

      const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
      const appliedSkinUrlBase = justAppliedSkinRef.current.skinUrl.startsWith('data:')
        ? justAppliedSkinRef.current.skinUrl
        : justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0];
      const currentSkinUrlBase = skinUrl.startsWith('data:')
        ? skinUrl
        : skinUrl.split('?')[0].split('#')[0];

      if (appliedSkinUrlBase === currentSkinUrlBase) {
        return false;
      }

      if (timeSinceApplied < 300000) {
        return true;
      }
      justAppliedSkinRef.current = null;
      return false;
    };

    const shouldProtectAppliedCape = (capeUrl: string | undefined): boolean => {
      if (!justAppliedSkinRef.current || !justAppliedSkinRef.current.capeUrl) {
        return false;
      }

      const timeSinceApplied = Date.now() - justAppliedSkinRef.current.timestamp;
      const appliedCapeUrlBase = justAppliedSkinRef.current.capeUrl.startsWith('data:')
        ? justAppliedSkinRef.current.capeUrl
        : justAppliedSkinRef.current.capeUrl.split('?')[0].split('#')[0];
      const currentCapeUrlBase = capeUrl
        ? (capeUrl.startsWith('data:') ? capeUrl : capeUrl.split('?')[0].split('#')[0])
        : undefined;

      if (appliedCapeUrlBase === currentCapeUrlBase) {
        return false;
      }

      if (timeSinceApplied < 300000) {
        return true;
      }
      return false;
    };

    const executeLoad = async () => {
      try {
        const now = Date.now();
        const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
        let lastAppliedData: any = null;
        if (lastApplied) {
          try {
            lastAppliedData = JSON.parse(lastApplied);
          } catch (e) {
            lastAppliedData = null;
          }
        }

        const cacheAge = lastAppliedData ? (now - (lastAppliedData.timestamp || 0)) : Infinity;
        const cacheValid = lastAppliedData && cacheAge < 1800000;
        const cacheStaleButUsable = lastAppliedData && cacheAge < 3600000 && rateLimitDetectedRef.current;

        if (!forceRefresh && (cacheValid || cacheStaleButUsable) && lastAppliedData?.skinUrl) {
          if (cacheStaleButUsable) {
            return;
          }
          const currentSkin = {
            id: 'current',
            name: user.gamertag,
            skinUrl: lastAppliedData.skinUrl,
            capeUrl: lastAppliedData.capeUrl || undefined,
            capeId: lastAppliedData.capeId || undefined,
            variant: lastAppliedData.variant || 'classic',
          };

          setSelectedSkin((prev) => {
            if (!prev || prev.id !== 'current') {
              return currentSkin;
            }
            // Verificar si debemos proteger la skin recién aplicada
            if (shouldProtectAppliedSkin(currentSkin.skinUrl)) {
              return prev;
            }
            const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
            const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
            if (prevSkinUrl !== currentSkinUrl || prev.capeUrl !== currentSkin.capeUrl) {
              return {
                ...currentSkin,
                _forceUpdate: Date.now()
              };
            }
            return prev;
          });
          return;
        }

        if (!forceRefresh && (now - lastRequestTimeRef.current.skin) < 2000) {
          const waitTime = 2000 - (now - lastRequestTimeRef.current.skin);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }

        lastRequestTimeRef.current.skin = Date.now();

        let currentSkinUrl: string | null = null;
        let userCapesList: UserCape[] = [];

        try {
          currentSkinUrl = await invoke<string | null>('get_current_skin');
          userCapesList = await invoke<UserCape[]>('get_user_capes').catch(() => []);
          if (rateLimitDetectedRef.current) {
            rateLimitDetectedRef.current = false;
          }
        } catch (error: any) {
          const errorStr = String(error || '');
          if (errorStr.includes('429') || errorStr.includes('Too Many Requests')) {
            if (!rateLimitDetectedRef.current) {
              rateLimitDetectedRef.current = true;
              console.warn('Rate limit detectado, aumentando intervalo de polling a 60s');
            }
          }
          console.warn('Error fetching from API (possibly rate limited):', error);
          if (lastAppliedData && lastAppliedData.skinUrl) {
            const currentSkin = {
              id: 'current',
              name: user.gamertag,
              skinUrl: lastAppliedData.skinUrl,
              capeUrl: lastAppliedData.capeUrl || undefined,
              capeId: lastAppliedData.capeId || undefined,
              variant: lastAppliedData.variant || 'classic',
            };
            setSelectedSkin((prev) => {
              if (!prev || prev.id !== 'current') {
                return {
                  ...currentSkin,
                  _forceUpdate: Date.now()
                };
              }
              // Verificar si debemos proteger la skin recién aplicada
              if (shouldProtectAppliedSkin(currentSkin.skinUrl)) {
                return prev;
              }
              return prev;
            });
            return;
          } else {
            console.warn('No cache available and API error, keeping current selectedSkin if exists');
            return;
          }
        }

        if (!currentSkinUrl || currentSkinUrl.trim() === '') {
          console.warn('No skin URL returned from API');
          if (lastAppliedData && lastAppliedData.skinUrl) {
            try {
              const currentSkin = {
                id: 'current',
                name: user.gamertag,
                skinUrl: lastAppliedData.skinUrl,
                capeUrl: lastAppliedData.capeUrl || undefined,
                capeId: lastAppliedData.capeId,
                variant: lastAppliedData.variant,
              };
              setSelectedSkin((prev) => {
                if (!prev || prev.id !== 'current') {
                  return {
                    ...currentSkin,
                    _forceUpdate: Date.now()
                  };
                }
                // Verificar si debemos proteger la skin recién aplicada
                if (shouldProtectAppliedSkin(currentSkin.skinUrl)) {
                  return prev;
                }
                const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
                const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
                if (prevSkinUrl !== currentSkinUrl || prev.capeUrl !== currentSkin.capeUrl) {
                  return {
                    ...currentSkin,
                    _forceUpdate: Date.now()
                  };
                }
                return prev;
              });
            } catch (e) {
              console.error('Error parsing last applied skin:', e);
            }
          } else {
            console.warn('No cache available and no API response, keeping current selectedSkin if exists');
          }
          return;
        }

        if (currentSkinUrl.startsWith('https://crafatar.com/')) {
          const activeCape = userCapesList.find(c => c.is_equipped === true);
          const apiCapeUrl = activeCape?.url || undefined;
          const apiCapeId = activeCape?.id || undefined;
          console.warn('Crafatar URL detected, checking if we have a more recent skin in cache');
          if (!forceRefresh && lastAppliedData && lastAppliedData.skinUrl && !lastAppliedData.skinUrl.startsWith('https://crafatar.com/')) {
            const currentSkin = {
              id: 'current',
              name: user.gamertag,
              skinUrl: lastAppliedData.skinUrl,
              capeUrl: lastAppliedData.capeUrl || undefined,
              capeId: lastAppliedData.capeId || undefined,
              variant: lastAppliedData.variant || 'classic',
            };
            setSelectedSkin((prev) => {
              if (!prev || prev.id !== 'current') {
                return {
                  ...currentSkin,
                  _forceUpdate: Date.now()
                };
              }
              const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
              const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
              if (prevSkinUrl !== currentSkinUrl || prev.capeUrl !== currentSkin.capeUrl) {
                return {
                  ...currentSkin,
                  _forceUpdate: Date.now()
                };
              }
              return prev;
            });
          } else {
            if (forceRefresh) {
            } else {
              console.warn('No valid cache available for Crafatar URL, using Crafatar URL');
            }
            const currentSkin = {
              id: 'current',
              name: user.gamertag,
              skinUrl: currentSkinUrl,
              capeUrl: apiCapeUrl,
              capeId: apiCapeId,
              variant: lastAppliedData?.variant || 'classic',
            };

            if (forceRefresh) {
              const hasJustAppliedSkin = justAppliedSkinRef.current &&
                justAppliedSkinRef.current.skinUrl &&
                (Date.now() - justAppliedSkinRef.current.timestamp < 300000);

              if (!hasJustAppliedSkin) {
                const updatedLastAppliedData = {
                  skinUrl: currentSkinUrl,
                  capeUrl: apiCapeUrl,
                  capeId: apiCapeId,
                  variant: lastAppliedData?.variant || 'classic',
                  timestamp: Date.now(),
                };
                localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(updatedLastAppliedData));
              }
            }

            setSelectedSkin((prev) => {
              if (!prev || prev.id !== 'current') {
                return currentSkin;
              }
              // Verificar si debemos proteger la skin recién aplicada
              if (shouldProtectAppliedSkin(currentSkin.skinUrl)) {
                return prev;
              }
              const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
              const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
              if (prevSkinUrl !== currentSkinUrl || prev.capeUrl !== currentSkin.capeUrl) {
                return {
                  ...currentSkin,
                  _forceUpdate: Date.now()
                };
              }
              return prev;
            });
          }
          return;
        }

        const urlParts = currentSkinUrl.split('?');
        const skinUrl = urlParts[0].split('#')[0];

        const activeCape = userCapesList.find(c => c.is_equipped === true);
        const apiCapeUrl = activeCape?.url || undefined;
        const apiCapeId = activeCape?.id || undefined;

        const lastAppliedSkinUrl = lastAppliedData?.skinUrl ? lastAppliedData.skinUrl.split('?')[0].split('#')[0] : null;
        const lastAppliedCapeUrl = lastAppliedData?.capeUrl ? lastAppliedData.capeUrl.split('?')[0].split('#')[0] : null;

        const skinMatches = lastAppliedSkinUrl === skinUrl;
        const apiCapeUrlClean = apiCapeUrl ? apiCapeUrl.split('?')[0].split('#')[0] : null;
        const capeMatches = lastAppliedCapeUrl === apiCapeUrlClean;

        const cacheTimestamp = lastAppliedData?.timestamp || 0;
        const recentCacheAge = now - cacheTimestamp;
        // Aumentar el tiempo de protección a 5 minutos para respetar skins aplicadas recientemente
        const useLocalStorageSkin = !forceRefresh && lastAppliedData && recentCacheAge < 300000 && skinMatches && capeMatches;

        if (useLocalStorageSkin) {
          const currentSkin = {
            id: 'current',
            name: user.gamertag,
            skinUrl: lastAppliedData.skinUrl,
            capeUrl: lastAppliedData.capeUrl || apiCapeUrl,
            capeId: lastAppliedData.capeId || apiCapeId,
            variant: lastAppliedData.variant || 'classic',
          };
          setSelectedSkin((prev) => {
            if (!prev || prev.id !== 'current') {
              return currentSkin;
            }
            // Verificar si debemos proteger la skin recién aplicada
            if (shouldProtectAppliedSkin(currentSkin.skinUrl)) {
              return prev;
            }
            const prevSkinUrl = prev.skinUrl ? prev.skinUrl.split('?')[0].split('#')[0] : '';
            const prevCapeUrl = prev.capeUrl ? prev.capeUrl.split('?')[0].split('#')[0] : '';
            const currentSkinUrl = currentSkin.skinUrl ? currentSkin.skinUrl.split('?')[0].split('#')[0] : '';
            const currentCapeUrl = currentSkin.capeUrl ? currentSkin.capeUrl.split('?')[0].split('#')[0] : '';
            if (prevSkinUrl !== currentSkinUrl || prevCapeUrl !== currentCapeUrl) {
              return {
                ...currentSkin,
                _forceUpdate: Date.now()
              };
            }
            return prev;
          });
          return;
        }

        const capeTimestamp = lastAppliedData?.capeTimestamp || lastAppliedData?.timestamp || 0;
        const capeAge = now - capeTimestamp;
        const localCapeRecent = lastAppliedData?.capeUrl && capeAge < 600000;
        const skinRecentlyApplied = recentCacheAge < 300000;
        const capeProtected = shouldProtectAppliedCape(lastAppliedData?.capeUrl);
        const shouldKeepLocalCape = (skinMatches && !capeMatches && localCapeRecent && !forceRefresh) || (skinRecentlyApplied && !forceRefresh) || (capeProtected && !forceRefresh);

        if (shouldKeepLocalCape) {
          return;
        }

        const hasJustAppliedSkin = justAppliedSkinRef.current &&
          justAppliedSkinRef.current.skinUrl &&
          (Date.now() - justAppliedSkinRef.current.timestamp < 300000);

        const hasJustAppliedCape = justAppliedSkinRef.current &&
          justAppliedSkinRef.current.capeUrl &&
          (Date.now() - justAppliedSkinRef.current.timestamp < 300000);

        const shouldProtectCape = hasJustAppliedCape && !capeMatches && !shouldKeepLocalCape;

        const isDataUrlInLocalStorage = lastAppliedData?.skinUrl && lastAppliedData.skinUrl.startsWith('data:');
        const timeSinceDataUrlApplied = isDataUrlInLocalStorage && lastAppliedData?.timestamp ? (Date.now() - lastAppliedData.timestamp) : null;
        const shouldProtectDataUrl = isDataUrlInLocalStorage && timeSinceDataUrlApplied !== null && timeSinceDataUrlApplied < 300000;

        if (!skinMatches || (!capeMatches && !shouldKeepLocalCape)) {

          if (!hasJustAppliedSkin && !shouldProtectCape && !shouldProtectDataUrl) {
            const updatedLastAppliedData = {
              skinUrl: skinUrl,
              capeUrl: shouldKeepLocalCape ? lastAppliedData.capeUrl : apiCapeUrl,
              capeId: shouldKeepLocalCape ? lastAppliedData.capeId : apiCapeId,
              variant: lastAppliedData?.variant || 'classic',
              timestamp: Date.now(),
              capeTimestamp: shouldKeepLocalCape ? capeTimestamp : Date.now(),
            };
            localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(updatedLastAppliedData));
            if (apiCapeUrl && !shouldKeepLocalCape) {
              localStorage.setItem('ethernal.selectedCape', apiCapeUrl);
            }
          } else {
            if (hasJustAppliedSkin) {
              return;
            }
            if (shouldProtectCape) {
              return;
            }
            if (shouldProtectDataUrl) {
              return;
            }
          }
        } else if (forceRefresh && !hasJustAppliedSkin && !shouldProtectDataUrl) {
          const updatedLastAppliedData = {
            skinUrl: skinUrl,
            capeUrl: apiCapeUrl,
            capeId: apiCapeId,
            variant: lastAppliedData?.variant || 'classic',
            timestamp: Date.now(),
            capeTimestamp: Date.now(),
          };
          localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(updatedLastAppliedData));
        }

        const finalCapeUrl = shouldKeepLocalCape ? lastAppliedData.capeUrl : apiCapeUrl;
        const finalCapeId = shouldKeepLocalCape ? lastAppliedData.capeId : apiCapeId;

        const currentSkin = {
          id: 'current',
          name: user.gamertag,
          skinUrl: skinUrl,
          capeUrl: finalCapeUrl,
          capeId: finalCapeId,
          variant: lastAppliedData?.variant || 'classic',
        };

        setSelectedSkin((prev) => {
          if (!prev) {
            return {
              ...currentSkin,
              _forceUpdate: Date.now()
            };
          }

          // Verificar si debemos proteger la skin recién aplicada
          const prevSkinUrlBase = prev.skinUrl ? (prev.skinUrl.startsWith('data:') ? prev.skinUrl : prev.skinUrl.split('?')[0].split('#')[0]) : '';
          const currentSkinUrlBase = skinUrl.startsWith('data:') ? skinUrl : skinUrl.split('?')[0].split('#')[0];

          // Si el usuario ha seleccionado una skin guardada (no 'current'), protegerla del polling de la API
          if (prev.id !== 'current') {
            return prev;
          }

          // Si la skin actual es una URL data: y NO es forceRefresh, protegerla del polling de la API
          if (!forceRefresh && prevSkinUrlBase.startsWith('data:') && !currentSkinUrlBase.startsWith('data:')) {
            return prev;
          }

          // Verificar si hay una skin recién aplicada antes de restaurar desde localStorage
          const refExists = !!justAppliedSkinRef.current;
          const refHasSkinUrl = !!justAppliedSkinRef.current?.skinUrl;
          const timeSinceApplied = justAppliedSkinRef.current ? (Date.now() - justAppliedSkinRef.current.timestamp) : null;
          const hasJustApplied = refExists && refHasSkinUrl && (timeSinceApplied !== null && timeSinceApplied < 300000);

          // Si la skin actual es una data URL (skin guardada aplicada), protegerla
          const isDataUrlSkin = prevSkinUrlBase.startsWith('data:');

          // Restaurar justAppliedSkinRef desde localStorage solo si se perdió Y no hay una skin recién aplicada Y la skin actual no es una data URL
          if (!hasJustApplied && !isDataUrlSkin) {
            try {
              const lastAppliedData = localStorage.getItem('ethernal.lastAppliedSkin');
              if (lastAppliedData) {
                const parsed = JSON.parse(lastAppliedData);
                const timeSinceApplied = Date.now() - (parsed.timestamp || 0);
                const currentRef = justAppliedSkinRef.current;
                const shouldRestore = !currentRef;

                if (shouldRestore && timeSinceApplied < 300000 && parsed.skinUrl) {
                  justAppliedSkinRef.current = {
                    skinUrl: parsed.skinUrl,
                    capeUrl: parsed.capeUrl,
                    timestamp: parsed.timestamp || Date.now()
                  };
                } else if (currentRef && timeSinceApplied < 300000) {
                  return prev;
                }
              }
            } catch (e) {
              console.warn('Error restaurando justAppliedSkinRef desde localStorage:', e);
            }
          } else {
            if (hasJustApplied) {
              return prev;
            }
            if (isDataUrlSkin) {
              if (!justAppliedSkinRef.current) {
                const lastAppliedData = localStorage.getItem('ethernal.lastAppliedSkin');
                if (lastAppliedData) {
                  try {
                    const parsed = JSON.parse(lastAppliedData);
                    if (parsed.skinUrl && parsed.skinUrl.startsWith('data:') && parsed.timestamp) {
                      const timeSinceApplied = Date.now() - (parsed.timestamp || 0);
                      if (timeSinceApplied < 300000) {
                        justAppliedSkinRef.current = {
                          skinUrl: parsed.skinUrl,
                          capeUrl: parsed.capeUrl,
                          timestamp: parsed.timestamp || Date.now()
                        };
                      }
                    }
                  } catch (e) {
                    console.warn('Error restaurando justAppliedSkinRef desde localStorage (data URL):', e);
                  }
                }
              }
            }
          }

          const finalRefExists = !!justAppliedSkinRef.current;
          const finalRefHasSkinUrl = !!justAppliedSkinRef.current?.skinUrl;
          const finalTimeSinceApplied = justAppliedSkinRef.current ? (Date.now() - justAppliedSkinRef.current.timestamp) : null;
          const finalHasJustApplied = finalRefExists && finalRefHasSkinUrl && (finalTimeSinceApplied !== null && finalTimeSinceApplied < 300000);

          if (finalHasJustApplied && !forceRefresh) {
            const appliedSkinBase = justAppliedSkinRef.current!.skinUrl.startsWith('data:')
              ? justAppliedSkinRef.current!.skinUrl
              : justAppliedSkinRef.current!.skinUrl.split('?')[0].split('#')[0];
            const apiSkinBase = currentSkinUrlBase.startsWith('data:')
              ? currentSkinUrlBase
              : currentSkinUrlBase.split('?')[0].split('#')[0];
            if (appliedSkinBase !== apiSkinBase) {

              if (prevSkinUrlBase === appliedSkinBase) {
                return prev;
              } else if (prev.id !== 'current') {
                return prev;
              } else {
                return prev;
              }
            }
          }

          const skinProtected = prev.skinUrl && shouldProtectAppliedSkin(prev.skinUrl);
          if (skinProtected && !forceRefresh) {
            const appliedSkinBase = justAppliedSkinRef.current!.skinUrl.startsWith('data:')
              ? justAppliedSkinRef.current!.skinUrl
              : justAppliedSkinRef.current!.skinUrl.split('?')[0].split('#')[0];

            if (prevSkinUrlBase === appliedSkinBase) {
              return prev;
            } else if (prev.id !== 'current') {
              return prev;
            } else {
              return prev;
            }
          }

          const prevCapeUrl = prev.capeUrl ? (prev.capeUrl.startsWith('data:') ? prev.capeUrl : prev.capeUrl.split('?')[0].split('#')[0]) : '';
          const currentCapeUrl = apiCapeUrl ? (apiCapeUrl.startsWith('data:') ? apiCapeUrl : apiCapeUrl.split('?')[0].split('#')[0]) : '';

          const capeProtected = shouldProtectAppliedCape(prev.capeUrl);
          if (capeProtected && !forceRefresh) {
            const protectedSkin = {
              ...prev,
              capeUrl: prev.capeUrl,
              capeId: prev.capeId
            };
            return protectedSkin;
          }

          if (prev.id === 'current' && (prevSkinUrlBase !== currentSkinUrlBase || prevCapeUrl !== currentCapeUrl)) {
            const hasJustAppliedDataUrl = justAppliedSkinRef.current &&
              justAppliedSkinRef.current.skinUrl &&
              justAppliedSkinRef.current.skinUrl.startsWith('data:');
            const timeSinceApplied = justAppliedSkinRef.current ? (Date.now() - justAppliedSkinRef.current.timestamp) : null;
            const appliedSkinBase = hasJustAppliedDataUrl && justAppliedSkinRef.current
              ? justAppliedSkinRef.current.skinUrl
              : (justAppliedSkinRef.current?.skinUrl ? justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0] : null);
            const prevIsAppliedDataUrl = prevSkinUrlBase.startsWith('data:') &&
              appliedSkinBase &&
              prevSkinUrlBase === appliedSkinBase;
            const shouldProtectDataUrl = prevIsAppliedDataUrl &&
              timeSinceApplied !== null &&
              timeSinceApplied < 30000;

            const appliedCapeUrlBase = justAppliedSkinRef.current?.capeUrl
              ? (justAppliedSkinRef.current.capeUrl.startsWith('data:') ? justAppliedSkinRef.current.capeUrl : justAppliedSkinRef.current.capeUrl.split('?')[0].split('#')[0])
              : null;
            const prevCapeUrlNormalized = prevCapeUrl ? (prevCapeUrl.startsWith('data:') ? prevCapeUrl : prevCapeUrl.split('?')[0].split('#')[0]) : '';
            const currentCapeUrlNormalized = currentCapeUrl ? (currentCapeUrl.startsWith('data:') ? currentCapeUrl : currentCapeUrl.split('?')[0].split('#')[0]) : '';
            const prevCapeMatchesApplied = prevCapeUrlNormalized && appliedCapeUrlBase && prevCapeUrlNormalized === appliedCapeUrlBase;
            const apiCapeDiffersFromApplied = appliedCapeUrlBase && currentCapeUrlNormalized && appliedCapeUrlBase !== currentCapeUrlNormalized;
            const shouldProtectCape = appliedCapeUrlBase &&
              timeSinceApplied !== null &&
              timeSinceApplied < 30000 &&
              apiCapeDiffersFromApplied;

            if (shouldProtectDataUrl) {
              return prev;
            }

            if (shouldProtectCape) {
              const protectedCapeUrl = prevCapeMatchesApplied ? prev.capeUrl : (justAppliedSkinRef.current?.capeUrl || prev.capeUrl);
              const protectedCapeId = prevCapeMatchesApplied ? prev.capeId : (prev.capeId);
              return {
                ...prev,
                capeUrl: protectedCapeUrl,
                capeId: protectedCapeId,
                _forceUpdate: Date.now()
              };
            }

            if (!forceRefresh && prevSkinUrlBase.startsWith('data:')) {
              const shouldProtect = timeSinceApplied !== null && timeSinceApplied < 300000;
              if (shouldProtect) {
                return prev;
              }
            }

            if (!forceRefresh && justAppliedSkinRef.current && prevSkinUrlBase === (justAppliedSkinRef.current.skinUrl.startsWith('data:') ? justAppliedSkinRef.current.skinUrl : justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0])) {
              const timeSinceAppliedCheck = Date.now() - justAppliedSkinRef.current.timestamp;
              if (timeSinceAppliedCheck < 300000) {

                return prev;
              }
            }

            if (forceRefresh && justAppliedSkinRef.current) {
              const appliedSkinBaseForCleanup = justAppliedSkinRef.current.skinUrl.startsWith('data:')
                ? justAppliedSkinRef.current.skinUrl
                : justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0];
              if (appliedSkinBaseForCleanup !== currentSkinUrlBase) {
                const timeSinceAppliedForCleanup = Date.now() - justAppliedSkinRef.current.timestamp;
                if (timeSinceAppliedForCleanup > 30000) {
                  justAppliedSkinRef.current = null;
                } else {
                  return prev;
                }
              }
            }
            return {
              ...currentSkin,
              _forceUpdate: Date.now()
            };
          }
          if (prev.id === 'current') {
            return prev;
          }
          return prev;
        });
      } catch (error: any) {
        console.error('Error loading current skin:', error);
        const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
        if (lastApplied) {
          try {
            const lastAppliedData = JSON.parse(lastApplied);
            if (lastAppliedData && lastAppliedData.skinUrl) {
              const currentSkin = {
                id: 'current',
                name: user.gamertag,
                skinUrl: lastAppliedData.skinUrl,
                capeUrl: lastAppliedData.capeUrl || undefined,
                capeId: lastAppliedData.capeId || undefined,
                variant: lastAppliedData.variant || 'classic',
              };
              setSelectedSkin((prev) => {
                if (!prev || prev.id !== 'current') {
                  return currentSkin;
                }
                return prev;
              });
            } else {
              console.warn('Cache exists but no skinUrl, keeping current selectedSkin if exists');
            }
          } catch (e) {
            console.error('Error parsing last applied skin:', e);
          }
        } else {
          console.warn('No cache available and error, keeping current selectedSkin if exists');
        }
      } finally {
        loadCurrentSkinPromiseRef.current = null;
      }
    };

    loadCurrentSkinPromiseRef.current = executeLoad();
    await loadCurrentSkinPromiseRef.current;
  };

  // ============================================================================
  // Sistema de capes Ethernal (canjeadas por código / asignadas por admin)
  // ----------------------------------------------------------------------------
  // El backend expone GET /api/capes/me con auth bearer y PUT /me/equipped.
  // Al equipar/desequipar una cape Ethernal, escribimos el state JSON a disco
  // (write_capes_state) para que el mod Fabric la pinte en el juego.
  // ============================================================================
  const authHeadersForCapes = async (extra: Record<string, string> = {}): Promise<Record<string, string>> => {
    let token: string | null = null;
    try { token = await invoke<string | null>('get_access_token'); } catch { /* ignorar */ }
    const h: Record<string, string> = { ...extra };
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  };

  const loadEthernalCapes = useCallback(async () => {
    try {
      const headers = await authHeadersForCapes();
      const r = await fetch(`${server}/api/capes/me`, { headers });
      if (!r.ok) return; // 401 al inicio (token aún no listo) es normal, lo reintenta el polling
      const data = await r.json();
      const list: EthernalCapeFromApi[] = data.capes || [];
      const asOptions: CapeOption[] = list
        .filter((c) => !!c.public_url)
        .map((c) => ({
          id: `ethernal:${c.id}`,
          name: c.name,
          url: c.public_url!,
          previewUrl: c.public_url!,
          _ethernalCapeId: c.id,
          _ethernalSha256: c.sha256,
          _ethernalSlug: c.slug,
          _ethernalKind: c.kind,
          _ethernalFrameCount: c.frame_count,
        }));
      setEthernalCapes(asOptions);
      const eq = list.find((c) => c.is_equipped);
      setEquippedEthernalCapeId(eq ? eq.id : null);
    } catch (err) {
      console.warn('[SkinsManager] loadEthernalCapes fail', err);
    }
  }, [server]);

  const syncCapesStateToDisk = useCallback(async (equipped: EthernalCapeFromApi | CapeOption | null) => {
    try {
      const uuid = (user.uuid || '').replace(/-/g, '').toLowerCase();
      const equippedCape = !equipped
        ? null
        : 'sha256' in equipped
          ? {
              capeId: equipped.id,
              slug: equipped.slug,
              name: equipped.name,
              sha256: equipped.sha256,
              publicUrl: equipped.public_url,
              kind: equipped.kind,
              frameCount: equipped.frame_count,
            }
          : {
              capeId: equipped._ethernalCapeId,
              slug: equipped._ethernalSlug,
              name: equipped.name,
              sha256: equipped._ethernalSha256,
              publicUrl: equipped.url,
              kind: equipped._ethernalKind,
              frameCount: equipped._ethernalFrameCount,
            };
      await updateCapesState((current) => {
        const next: Record<string, any> = {
          ...current,
          updatedAt: new Date().toISOString(),
          apiBaseUrl: server,
          ownerUuid: uuid,
          ownerGamertag: user.gamertag,
          equippedCape,
        };
        // Equipar una capa Ethernal la convierte en la elección vigente; y una elección oficial guardada
        // para otra cuenta no es de este usuario.
        if (equippedCape || current.ownerUuid !== uuid) delete next.mojangChoice;
        return next;
      });
    } catch (err) {
      console.warn('[SkinsManager] syncCapesStateToDisk fail', err);
    }
  }, [server, user.uuid, user.gamertag]);

  // Capa OFICIAL (de Mojang) que el usuario acaba de activar, o null = sin capa. Se escribe SOLO después de
  // que Mojang confirmó el cambio. Minecraft pide el perfil a Mojang una única vez, al arrancar, y en un
  // mundo de un jugador lo reutiliza siempre: sin esto, una capa oficial cambiada con el juego abierto no
  // se ve hasta reiniciarlo. El agente la pinta él (ver ethernal-cape-agent/MojangChoice.java).
  const syncMojangCapeToDisk = useCallback(async (cape: { id: string; url?: string } | null) => {
    try {
      const uuid = (user.uuid || '').replace(/-/g, '').toLowerCase();
      const now = Date.now();
      const mojangChoice = cape
        ? { mode: 'cape', capeId: cape.id, url: cape.url || '', changedAt: now }
        : { mode: 'none', changedAt: now };
      await updateCapesState((current) => ({
        ...current,
        updatedAt: new Date(now).toISOString(),
        apiBaseUrl: server,
        ownerUuid: uuid,
        ownerGamertag: user.gamertag,
        // elegir una capa oficial implica que ya no hay una de Ethernal puesta
        equippedCape: null,
        mojangChoice,
      }));
    } catch (err) {
      console.warn('[SkinsManager] syncMojangCapeToDisk fail', err);
    }
  }, [server, user.uuid, user.gamertag]);

  // Carga inicial de las capes Ethernal del usuario
  useEffect(() => {
    loadEthernalCapes();
  }, [loadEthernalCapes]);

  // ============================================================================
  // Override reactivo: la cape Ethernal equipada GANA sobre la Mojang en el
  // preview del current skin.
  // ----------------------------------------------------------------------------
  // loadCurrentSkin() y el polling de Mojang sobrescriben selectedSkin con la
  // cape Mojang activa. Si el usuario tiene una cape Ethernal equipada
  // server-side (en /api/capes/me/equipped), ese debe ser el cape que se ve en
  // el preview hasta que el user explícitamente cambie a una Mojang.
  //
  // El efecto re-corre cuando selectedSkin.capeId/Url cambian (lo que dispara
  // loadCurrentSkin al volver de otra pestaña) y aplica el override sin loop
  // infinito (gracias al early return si ya está sincronizado).
  // ============================================================================
  useEffect(() => {
    if (!equippedEthernalCapeId) return;
    if (!selectedSkin || selectedSkin.id !== 'current') return;
    const ethernalCape = ethernalCapes.find(c => c._ethernalCapeId === equippedEthernalCapeId);
    if (!ethernalCape) return;
    // Ya está sincronizado: no re-renderizar
    if (selectedSkin.capeId === ethernalCape.id && selectedSkin.capeUrl === ethernalCape.url) return;
    setSelectedSkin(prev => {
      if (!prev || prev.id !== 'current') return prev;
      if (prev.capeId === ethernalCape.id && prev.capeUrl === ethernalCape.url) return prev;
      return {
        ...prev,
        capeUrl: ethernalCape.url,
        capeId: ethernalCape.id,
        _forceUpdate: Date.now(),
      } as any;
    });
  }, [
    equippedEthernalCapeId,
    ethernalCapes,
    selectedSkin?.id,
    selectedSkin?.capeId,
    selectedSkin?.capeUrl,
  ]);

  const loadUserCapes = async (forceRefresh = false) => {
    if (loadUserCapesPromiseRef.current && !forceRefresh) {
      await loadUserCapesPromiseRef.current;
      return;
    }

    const executeLoad = async () => {


      const cacheKey = 'ethernal.userCapes';
      const cacheTimestamp = 'ethernal.userCapes.timestamp';
      const now = Date.now();

      if (!forceRefresh) {
        const cachedCapes = localStorage.getItem(cacheKey);
        const cachedTimestamp = localStorage.getItem(cacheTimestamp);

        if (cachedCapes && cachedTimestamp) {
          const cacheAge = now - parseInt(cachedTimestamp, 10);
          const cacheValid = cacheAge < 1800000;
          const cacheStaleButUsable = cacheAge < 3600000 && rateLimitDetectedRef.current;

          if (cacheValid || cacheStaleButUsable) {
            if (cacheStaleButUsable) {
              return;
            }
            try {
              const capes = JSON.parse(cachedCapes);
              const capeOptions: CapeOption[] = capes.map((cape: UserCape) => ({
                id: cape.id,
                name: cape.name,
                url: cape.url,
                previewUrl: cape.url,
              }));
              setUserCapes((prev) => {
                if (JSON.stringify(prev) !== JSON.stringify(capeOptions)) {
                  return capeOptions;
                }
                return prev;
              });


              return;
            } catch (e) {
              console.warn('Error parsing cached capes:', e);
            }
          }
        }
      }



      const minRequestInterval = rateLimitDetectedRef.current ? 10000 : 2000;

      if (!forceRefresh && (now - lastRequestTimeRef.current.capes) < minRequestInterval) {
        const waitTime = minRequestInterval - (now - lastRequestTimeRef.current.capes);
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }

      lastRequestTimeRef.current.capes = Date.now();

      try {
        const capes = await invoke<UserCape[]>('get_user_capes', { forceRefresh: forceRefresh });
        localStorage.setItem(cacheKey, JSON.stringify(capes));
        localStorage.setItem(cacheTimestamp, now.toString());
        rateLimitDetectedRef.current = false;

        const capeOptions: CapeOption[] = capes.map(cape => ({
          id: cape.id,
          name: cape.name,
          url: cape.url,
          previewUrl: cape.url,
        }));
        const uniqueCapes = capeOptions.filter((cape, index, self) =>
          index === self.findIndex((c) => c.id === cape.id)
        );



        setUserCapes((prev) => {
          if (JSON.stringify(prev) !== JSON.stringify(uniqueCapes)) {
            return uniqueCapes;
          }
          return prev;
        });
      } catch (error: any) {
        const errorStr = String(error || '');
        if (errorStr.includes('429') || errorStr.includes('Too Many Requests')) {
          rateLimitDetectedRef.current = true;
          console.warn('Rate limit detected for capes, enabling protection mode');
          const cachedCapes = localStorage.getItem(cacheKey);
          if (cachedCapes) {
            try {
              const capes = JSON.parse(cachedCapes);
              const capeOptions: CapeOption[] = capes.map((cape: UserCape) => ({
                id: cape.id,
                name: cape.name,
                url: cape.url,
                previewUrl: cape.url,
              }));
              setUserCapes((prev) => {
                if (JSON.stringify(prev) !== JSON.stringify(capeOptions)) {
                  return capeOptions;
                }
                return prev;
              });
              return;
            } catch (e) {
              console.warn('Error parsing cached capes:', e);
            }
          }
        } else if (errorStr.includes('403') || errorStr.includes('Forbidden')) {
          console.warn('No se tienen permisos para cargar capes o el token ha expirado');
        } else {
          console.warn('Error loading user capes:', error);
        }
        setUserCapes((prev) => {
          if (prev.length !== 0) {
            return [];
          }
          return prev;
        });
      } finally {
        loadUserCapesPromiseRef.current = null;
      }
    };

    loadUserCapesPromiseRef.current = executeLoad();
    await loadUserCapesPromiseRef.current;
  };

  useEffect(() => {
    if (!selectedSkin) {
      if (viewerRef.current) {
        if (viewerRef.current.animationFrame !== null) {
          cancelAnimationFrame(viewerRef.current.animationFrame);
        }
        if (viewerRef.current.mixer) {
          viewerRef.current.mixer.stopAllAction();
        }
        viewerRef.current.renderer.dispose();
        viewerRef.current.controls.dispose();
        viewerRef.current = null;
      }
      if (previewContainerRef.current) {
        previewContainerRef.current.innerHTML = '';
      }
      return;
    }

    let isMounted = true;
    let cleanup: (() => void) | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const initPreview = async () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }

      let retries = 0;
      while (!previewContainerRef.current && retries < 10) {
        await new Promise(resolve => setTimeout(resolve, 50));
        retries++;
      }

      if (!previewContainerRef.current || !isMounted) return;

      // GUARD PRIMERO — antes de destruir el visor actual. Si ya hay un visor
      // montado y el skinUrl/cape/id efectivos NO cambiaron (p.ej. selectedSkin
      // se re-setea con la misma skin al montar, o loadCurrentSkin la confirma),
      // NO re-inicializamos: dejamos el visor que ya está renderizado. Antes el
      // cleanup corría ANTES del guard, así que el visor se destruía y recreaba
      // aunque no hiciera falta → la doble carga + parpadeo que se veía.
      {
        const gPrevSkin = previousSelectedSkinRef.current?.skinUrl
          ? (previousSelectedSkinRef.current.skinUrl.startsWith('data:')
            ? previousSelectedSkinRef.current.skinUrl.substring(0, 50)
            : previousSelectedSkinRef.current.skinUrl.split('?')[0].split('#')[0])
          : 'none';
        const gCurSkin = selectedSkin.skinUrl.startsWith('data:')
          ? selectedSkin.skinUrl.substring(0, 50)
          : selectedSkin.skinUrl.split('?')[0].split('#')[0];
        const gPrevCape = previousSelectedSkinRef.current?.capeUrl
          ? (previousSelectedSkinRef.current.capeUrl.startsWith('data:')
            ? previousSelectedSkinRef.current.capeUrl.substring(0, 50)
            : previousSelectedSkinRef.current.capeUrl.split('?')[0].split('#')[0])
          : 'none';
        const gCurCape = selectedSkin.capeUrl
          ? (selectedSkin.capeUrl.startsWith('data:')
            ? selectedSkin.capeUrl.substring(0, 50)
            : selectedSkin.capeUrl.split('?')[0].split('#')[0])
          : 'none';
        const gForce = (selectedSkin as any)?._forceUpdate;
        const gPrevForce = (previousSelectedSkinRef.current as any)?._forceUpdate;
        // _applyTimestamp cambia cuando re-aplicás la MISMA skin (forzar refresh)
        // o el launcher empuja una actualización. Lo incluimos para que ese caso
        // SÍ refresque el visor aunque la URL no haya cambiado.
        const gApply = (selectedSkin as any)?._applyTimestamp;
        const gPrevApply = (previousSelectedSkinRef.current as any)?._applyTimestamp;
        const nothingChanged =
          gPrevSkin === gCurSkin &&
          gPrevCape === gCurCape &&
          previousSelectedSkinRef.current?.id === selectedSkin.id &&
          !(gForce && gForce !== gPrevForce) &&
          gApply === gPrevApply;
        if (viewerRef.current && nothingChanged) {
          return; // visor ya montado con la misma skin → no tocar nada
        }
      }

      if (viewerRef.current) {
        if (viewerRef.current.animationFrame !== null) {
          cancelAnimationFrame(viewerRef.current.animationFrame);
          viewerRef.current.animationFrame = null;
        }
        if (viewerRef.current.mixer) {
          viewerRef.current.mixer.stopAllAction();
        }
        if (viewerRef.current.scene) {
          viewerRef.current.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) {
              if (object.geometry) {
                object.geometry.dispose();
              }
              if (object.material) {
                if (Array.isArray(object.material)) {
                  object.material.forEach((material) => {
                    if (material.map) material.map.dispose();
                    if (material.normalMap) material.normalMap.dispose();
                    material.dispose();
                  });
                } else {
                  if (object.material.map) object.material.map.dispose();
                  if (object.material.normalMap) object.material.normalMap.dispose();
                  object.material.dispose();
                }
              }
            }
          });
          while (viewerRef.current.scene.children.length > 0) {
            viewerRef.current.scene.remove(viewerRef.current.scene.children[0]);
          }
        }
        if (viewerRef.current.renderer) {
          const gl = viewerRef.current.renderer.getContext();
          if (gl) {
            const loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
              loseContext.loseContext();
            }
          }
          viewerRef.current.renderer.dispose();
        }
        if (viewerRef.current.controls) {
          viewerRef.current.controls.dispose();
        }
        viewerRef.current = null;
      }

      if (previewContainerRef.current) {
        const canvases = previewContainerRef.current.querySelectorAll('canvas');
        canvases.forEach((canvas) => {
          const gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
          if (gl) {
            const loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
              loseContext.loseContext();
            }
          }
        });
        previewContainerRef.current.innerHTML = '';
      }

      await new Promise(resolve => setTimeout(resolve, 50));

      if (isMounted && previewContainerRef.current && selectedSkin && selectedSkin.skinUrl) {
        // El guard de "¿cambió la skin?" ya se evaluó arriba (antes del cleanup).
        // Si llegamos acá es porque se re-inicializa: registramos la skin actual
        // y creamos el visor.
        previousSelectedSkinRef.current = {
          skinUrl: selectedSkin.skinUrl,
          capeUrl: selectedSkin.capeUrl,
          id: selectedSkin.id,
          _forceUpdate: (selectedSkin as any)?._forceUpdate,
          _applyTimestamp: (selectedSkin as any)?._applyTimestamp,
        } as any;

        initializePreview().then((cleanupFn) => {
          if (isMounted) {
            cleanup = cleanupFn;
          }
        }).catch((error) => {
          console.error('Error initializing preview:', error);
        });
      }

      return () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      };
    };

    // Debounce corto: agrupa cambios síncronos de selectedSkin al montar. El
    // guard de arriba ya evita re-cargar si la skin no cambió, así que este
    // debounce es solo una red extra y lo mantenemos chico para no agregar
    // latencia perceptible.
    timeoutId = setTimeout(() => { initPreview(); }, 30);

    return () => {
      isMounted = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (cleanup) {
        cleanup();
      }
      if (viewerRef.current) {
        if (viewerRef.current.animationFrame !== null) {
          cancelAnimationFrame(viewerRef.current.animationFrame);
          viewerRef.current.animationFrame = null;
        }
        if (viewerRef.current.mixer) {
          viewerRef.current.mixer.stopAllAction();
        }
        if (viewerRef.current.scene) {
          viewerRef.current.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) {
              if (object.geometry) {
                object.geometry.dispose();
              }
              if (object.material) {
                if (Array.isArray(object.material)) {
                  object.material.forEach((material) => {
                    if (material.map) material.map.dispose();
                    if (material.normalMap) material.normalMap.dispose();
                    material.dispose();
                  });
                } else {
                  if (object.material.map) object.material.map.dispose();
                  if (object.material.normalMap) object.material.normalMap.dispose();
                  object.material.dispose();
                }
              }
            }
          });
          while (viewerRef.current.scene.children.length > 0) {
            viewerRef.current.scene.remove(viewerRef.current.scene.children[0]);
          }
        }
        if (viewerRef.current.renderer) {
          const gl = viewerRef.current.renderer.getContext();
          if (gl) {
            const loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
              loseContext.loseContext();
            }
          }
          viewerRef.current.renderer.dispose();
        }
        if (viewerRef.current.controls) {
          viewerRef.current.controls.dispose();
        }
        viewerRef.current = null;
      }
      if (previewContainerRef.current) {
        const canvases = previewContainerRef.current.querySelectorAll('canvas');
        canvases.forEach((canvas) => {
          const gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
          if (gl) {
            const loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
              loseContext.loseContext();
            }
          }
        });
        previewContainerRef.current.innerHTML = '';
      }
    };
  }, [selectedSkin?.skinUrl, selectedSkin?.capeUrl, selectedSkin?.variant, selectedSkin?.id, (selectedSkin as any)?._forceUpdate, (selectedSkin as any)?._applyTimestamp, user.gamertag]);

  const loadSavedSkins = async () => {
    try {
      const saved = localStorage.getItem('ethernal.savedSkins');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const sanitizedSkins = parsed.map((s: SavedSkin) => {
            const sanitized = {
              id: s.id,
              name: s.name,
              skinUrl: s.skinUrl || '',
              capeUrl: s.capeUrl,
              capeId: s.capeId,
              variant: s.variant,
              isDefault: s.isDefault,
            };
            return sanitized;
          });
          // Solo actualizar si realmente cambió
          setSavedSkins((prev) => {
            if (JSON.stringify(prev) !== JSON.stringify(sanitizedSkins)) {
              return sanitizedSkins;
            }
            return prev;
          });
        } else if (parsed.length === 0) {
          setSavedSkins((prev) => {
            if (prev.length !== 0) {
              return [];
            }
            return prev;
          });
        }
      } else {
        setSavedSkins((prev) => {
          if (prev.length !== 0) {
            return [];
          }
          return prev;
        });
      }
    } catch (error) {
      console.error('Error loading saved skins:', error);
      setSavedSkins([]);
    }
  };

  const saveSkins = (skins: SavedSkin[]) => {
    try {
      if (skins.length === 0) {
        console.warn('Attempted to save empty skins array. Checking if this is intentional...');
        const currentSkins = localStorage.getItem('ethernal.savedSkins');
        if (currentSkins) {
          const parsed = JSON.parse(currentSkins);
          if (parsed.length > 0) {
            console.error('Prevented saving empty skins array when there are existing skins!');
            return;
          }
        }
      }

      const serialized = JSON.stringify(skins);

      localStorage.setItem('ethernal.savedSkins', serialized);
      setSavedSkins(skins);
      const saved = localStorage.getItem('ethernal.savedSkins');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.length !== skins.length) {
          console.error('Skin count mismatch! Expected:', skins.length, 'Got:', parsed.length);
          console.error('This indicates localStorage may have failed or been corrupted.');
        }
      }
    } catch (error) {
      console.error('Error saving skins to localStorage:', error);
      if (error instanceof DOMException && error.code === 22) {
        console.error('localStorage quota exceeded! Consider reducing skin image sizes.');
        addNotification({
          type: 'error',
          title: 'Error guardando skins',
          text: 'El almacenamiento local está lleno. Intenta eliminar algunas skins guardadas.',
        });
      }
    }
  };

  const initializePreview = async () => {
    if (!previewContainerRef.current || !selectedSkin || !selectedSkin.skinUrl) {
      return;
    }

    const currentCapeUrl = selectedSkin.capeUrl ? selectedSkin.capeUrl.split('?')[0].split('#')[0] : undefined;
    const capeUrlChanged = previousCapeUrlRef.current !== currentCapeUrl;

    if (capeUrlChanged) {
      try {
        const { disposeCaches } = await import('../utils/skin-rendering');
        disposeCaches();
      } catch (e) {
        console.warn('Error disposing caches:', e);
      }
    }

    previousCapeUrlRef.current = currentCapeUrl;

    if (viewerRef.current) {
      if (viewerRef.current.animationFrame !== null) {
        cancelAnimationFrame(viewerRef.current.animationFrame);
      }
      if (viewerRef.current.mixer) {
        viewerRef.current.mixer.stopAllAction();
      }
      viewerRef.current.renderer.dispose();
      viewerRef.current.controls.dispose();
      viewerRef.current = null;
    }

    previewContainerRef.current.innerHTML = '';

    if (!previewContainerRef.current || !selectedSkin || !selectedSkin.skinUrl) {
      return;
    }

    const checkIsFullscreen = () => {
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;
      const screenWidth = screen.width;
      const screenHeight = screen.height;

      const isFullscreenAPI = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );

      const widthMatch = Math.abs(windowWidth - screenWidth) <= 10;
      const heightMatch = Math.abs(windowHeight - screenHeight) <= 100;
      const isFullscreenBySize = widthMatch && heightMatch;

      return isFullscreenAPI || isFullscreenBySize;
    };

    const isFullscreen = checkIsFullscreen();

    const canvas = document.createElement('canvas');

    canvas.width = 400;
    canvas.height = 600;
    canvas.style.background = 'transparent';
    canvas.style.display = 'block';
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = '600%';
    canvas.style.width = '400px';
    canvas.style.objectFit = 'contain';
    canvas.style.imageRendering = 'pixelated';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    // Arranca invisible y hacemos fade-in tras el primer render del modelo —
    // así no se ve el canvas negro/vacío mientras carga (eso era el "parpadeo").
    canvas.style.opacity = '0';
    canvas.style.transition = 'opacity 0.35s ease';

    if (!isFullscreen) {
      canvas.style.height = '515px';
    } else {
      canvas.style.height = '600px';
    }

    previewContainerRef.current.appendChild(canvas);

    let skinUrl = selectedSkin.skinUrl.trim();
    if (!skinUrl) {
      console.error('Skin URL is empty');
      return;
    }

    if (skinUrl.startsWith('data:')) {
    } else {
      const urlParts = skinUrl.split('?');
      const baseUrl = urlParts[0].split('#')[0];
      // Cache-bust SOLO para la skin 'current' (puede cambiar al aplicar otra).
      // Para skins guardadas (id estable) usamos una URL estable → el
      // textureCache la cachea y el re-montaje del visor (al volver a Skins) es
      // instantáneo, sin re-descargar la textura (eso causaba el delay de 1-2s).
      if (selectedSkin.id === 'current') {
        skinUrl = `${baseUrl}?t=${Date.now()}&id=current_${Date.now()}`;
      } else {
        skinUrl = `${baseUrl}?id=${selectedSkin.id}`;
      }
    }

    let capeUrl: string | undefined = undefined;
    if (selectedSkin.capeUrl) {
      const capeUrlTrimmed = selectedSkin.capeUrl.trim();
      if (capeUrlTrimmed) {
        if (capeUrlTrimmed.startsWith('data:')) {
          capeUrl = capeUrlTrimmed;
        } else {
          const capeUrlParts = capeUrlTrimmed.split('?');
          const capeBaseUrl = capeUrlParts[0].split('#')[0];
          // Igual que la skin: URL estable para skins guardadas → cape cacheable
          // y re-montaje instantáneo. Solo 'current' usa cache-bust.
          if (selectedSkin.id === 'current') {
            capeUrl = `${capeBaseUrl}?t=${Date.now()}&id=current_${Date.now()}`;
          } else {
            capeUrl = `${capeBaseUrl}?id=${selectedSkin.id}`;
          }
        }
      }
    }
    // Actualizar el ref del capeUrl anterior para la próxima comparación
    const currentCapeUrlBase = capeUrl ? capeUrl.split('?')[0].split('#')[0] : undefined;
    if (previousCapeUrlRef.current !== currentCapeUrlBase) {
      previousCapeUrlRef.current = currentCapeUrlBase;
    }

    const variant = detectVariant(selectedSkin);
    const modelUrl = variant === 'slim'
      ? '/models/slim-player.gltf'
      : '/models/classic-player.gltf';

    try {
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(35, 400 / 600, 0.4, 1000);
      camera.position.set(0, 5.5, -3.5);

      const renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.toneMappingExposure = 10.0;
      renderer.setClearColor(0x000000, 0);
      renderer.setSize(400, 600);

      const currentIsFullscreen = checkIsFullscreen();
      if (!currentIsFullscreen) {
        canvas.style.setProperty('height', '515px', 'important');
      } else {
        canvas.style.setProperty('height', '600px', 'important');
      }

      const ambientLight = new THREE.AmbientLight(0xffffff, 2);
      const directionalLight = new THREE.DirectionalLight(0xffffff, 1.2);
      directionalLight.position.set(-3, 4, -2);
      directionalLight.castShadow = true;
      scene.add(ambientLight);
      scene.add(directionalLight);

      const { loadModel } = await import('../utils/skin-rendering');
      const gltf = await loadModel(modelUrl);

      // Si la capa equipada es animada (Ethernal), armar las URLs de sus frames
      // (mismo patron "-0000." -> "-000N." que usa el agente en el juego) para
      // que el visor la cicle en vivo, no solo muestre el frame 0 fijo.
      let capeFrameUrls: string[] | undefined;
      if (capeUrl && selectedSkin.capeId) {
        const matchedCape = ethernalCapes.find((c) => c.id === selectedSkin.capeId);
        const frameCount = matchedCape?._ethernalKind === 'animated' ? (matchedCape._ethernalFrameCount ?? 0) : 0;
        if (frameCount > 1) {
          const [base, query] = capeUrl.split('?');
          const suffix = query ? `?${query}` : '';
          capeFrameUrls = Array.from({ length: frameCount }, (_, i) =>
            `${base.replace('-0000.', `-${String(i).padStart(4, '0')}.`)}${suffix}`
          );
        }
      }

      const { model, disposeCapeAnimation } = await setupSkinModel(modelUrl, skinUrl, capeUrl, {}, capeFrameUrls);

      const modelGroup = new THREE.Group();
      modelGroup.add(model);
      modelGroup.position.set(0, 5.5, 1.95);
      modelGroup.scale.set(1.5, 1.5, 1.5);
      modelGroup.rotation.y = Math.PI / 8 + Math.PI;
      scene.add(modelGroup);

      const headPart = model.getObjectByName('Head');
      let target: [number, number, number] = [0, 5.2, 0];

      if (headPart) {
        const headPosition = new THREE.Vector3();
        headPart.getWorldPosition(headPosition);
        const bodyCenterY = headPosition.y - 0.8;
        target = [headPosition.x, bodyCenterY, headPosition.z];
      }

      camera.lookAt(...target);

      const controls = new OrbitControls(camera, canvas);
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.enableRotate = true;
      controls.target.set(...target);
      controls.update();

      const mixer = new THREE.AnimationMixer(model);
      const actions: Record<string, THREE.AnimationAction> = {};
      const clock = new THREE.Clock();

      let currentAnimation = '';
      let randomAnimationTimer: ReturnType<typeof setTimeout> | null = null;
      let lastRandomAnimation = '';

      const baseAnimation = 'idle';
      const randomAnimations = ['idle_sub_1', 'idle_sub_2', 'idle_sub_3'];
      const randomAnimationInterval = 8000;
      const transitionDuration = 0.2;

      let playInteractAnimation: (() => void) | null = null;

      if (gltf.animations && gltf.animations.length > 0) {
        gltf.animations.forEach((clip) => {
          const action = mixer.clipAction(clip);
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          actions[clip.name] = action;
        });

        const playAnimation = (name: string) => {
          if (!actions[name]) return false;

          const action = actions[name];

          if (currentAnimation === name && action.isRunning() && name !== baseAnimation) {
            return false;
          }

          Object.entries(actions).forEach(([actionName, actionInstance]) => {
            if (actionName !== name && actionInstance.isRunning()) {
              actionInstance.fadeOut(transitionDuration);
            }
          });

          action.reset();

          if (name === baseAnimation) {
            action.setLoop(THREE.LoopRepeat, Infinity);
          } else {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;

            const onFinished = (event: { action: THREE.AnimationAction }) => {
              if (event.action === action) {
                mixer.removeEventListener('finished', onFinished);
                if (currentAnimation === name && baseAnimation) {
                  action.fadeOut(transitionDuration);
                  const baseAction = actions[baseAnimation];
                  if (baseAction) {
                    baseAction.reset();
                    baseAction.fadeIn(transitionDuration);
                    baseAction.play();
                    currentAnimation = baseAnimation;
                    setupRandomAnimationLoop();
                  }
                }
              }
            };

            mixer.addEventListener('finished', onFinished);
          }

          action.fadeIn(transitionDuration);
          action.play();
          currentAnimation = name;
          return true;
        };

        const playRandomAnimation = (name: string) => {
          if (!actions[name]) return;

          const action = actions[name];

          if (currentAnimation === name && action.isRunning()) {
            return;
          }

          if (baseAnimation && actions[baseAnimation]?.isRunning()) {
            actions[baseAnimation].fadeOut(transitionDuration);
          }

          action.reset();
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          action.fadeIn(transitionDuration);
          action.play();
          currentAnimation = name;

          const onFinished = (event: { action: THREE.AnimationAction }) => {
            if (event.action === action) {
              mixer.removeEventListener('finished', onFinished);
              if (currentAnimation === name && baseAnimation) {
                action.fadeOut(transitionDuration);
                const baseAction = actions[baseAnimation];
                if (baseAction) {
                  baseAction.reset();
                  baseAction.fadeIn(transitionDuration);
                  baseAction.play();
                  currentAnimation = baseAnimation;
                  setupRandomAnimationLoop();
                }
              }
            }
          };

          mixer.addEventListener('finished', onFinished);
        };

        const setupRandomAnimationLoop = () => {
          if (randomAnimationTimer) {
            clearTimeout(randomAnimationTimer);
          }

          randomAnimationTimer = setTimeout(() => {
            if (randomAnimations.length > 0 && currentAnimation === baseAnimation) {
              const availableAnimations = randomAnimations.filter(
                (anim) => anim !== lastRandomAnimation
              );

              const animationsToChooseFrom =
                availableAnimations.length > 0 ? availableAnimations : randomAnimations;

              const randomIndex = Math.floor(Math.random() * animationsToChooseFrom.length);
              const randomAnimationName = animationsToChooseFrom[randomIndex];

              if (actions[randomAnimationName]) {
                lastRandomAnimation = randomAnimationName;
                playRandomAnimation(randomAnimationName);
              }
            } else {
              setupRandomAnimationLoop();
            }
          }, randomAnimationInterval);
        };

        if (baseAnimation && actions[baseAnimation]) {
          actions[baseAnimation].setLoop(THREE.LoopRepeat, Infinity);
          playAnimation(baseAnimation);
          setupRandomAnimationLoop();
        } else {
          const firstAnimationName = Object.keys(actions)[0];
          if (firstAnimationName) {
            actions[firstAnimationName].setLoop(THREE.LoopRepeat, Infinity);
            playAnimation(firstAnimationName);
          }
        }

        const interactAction = actions['interact'];
        if (interactAction) {
          playInteractAnimation = () => {
            if (!hasDragged && interactAction) {
              playRandomAnimation('interact');
            }
            hasDragged = false;
          };
        }
      }

      let hasDragged = false;
      let previousX = 0;

      const handleMouseDown = (e: MouseEvent | TouchEvent) => {
        canvas.style.cursor = 'grabbing';
        hasDragged = false;
        previousX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      };

      const handleMouseMove = (e: MouseEvent | TouchEvent) => {
        if (canvas.style.cursor === 'grabbing') {
          const currentX = 'touches' in e ? e.touches[0].clientX : e.clientX;
          const deltaX = currentX - previousX;
          if (Math.abs(deltaX) > 5) {
            hasDragged = true;
          }
          previousX = currentX;
        }
      };

      const handleMouseUp = () => {
        canvas.style.cursor = 'grab';
      };

      const handleMouseLeave = () => {
        canvas.style.cursor = 'grab';
      };

      const handleCanvasClick = () => {
        if (playInteractAnimation) {
          playInteractAnimation();
        }
      };

      canvas.addEventListener('mousedown', handleMouseDown);
      canvas.addEventListener('mousemove', handleMouseMove);
      canvas.addEventListener('mouseup', handleMouseUp);
      canvas.addEventListener('mouseleave', handleMouseLeave);
      canvas.addEventListener('click', handleCanvasClick);
      canvas.addEventListener('touchstart', handleMouseDown);
      canvas.addEventListener('touchmove', handleMouseMove);
      canvas.addEventListener('touchend', handleMouseUp);
      canvas.addEventListener('touchcancel', handleMouseUp);

      let isRendering = true;
      let isUserInteracting = false;
      let autoRotationSpeed = 0.2;
      let lastInteractionTime = Date.now();
      const autoRotationDelay = 2000;

      const handleStart = () => {
        isUserInteracting = true;
        lastInteractionTime = Date.now();
      };

      const handleEnd = () => {
        setTimeout(() => {
          if (Date.now() - lastInteractionTime >= autoRotationDelay) {
            isUserInteracting = false;
          }
        }, autoRotationDelay);
      };

      controls.addEventListener('start', handleStart);
      controls.addEventListener('end', handleEnd);

      let firstFrameRendered = false;
      const render = () => {
        if (!isRendering || !viewerRef.current) return;

        // Keep-alive: si Skins no es la página activa, mantenemos el loop vivo
        // (para reanudar al instante al volver) pero NO renderizamos → cero
        // costo de GPU en background.
        if (!isActiveRef.current) {
          viewerRef.current.animationFrame = requestAnimationFrame(render);
          return;
        }

        const delta = clock.getDelta();
        if (mixer) {
          mixer.update(delta);
        }

        if (!isUserInteracting && Date.now() - lastInteractionTime >= autoRotationDelay) {
          modelGroup.rotation.y += (autoRotationSpeed * delta);
        }

        controls.update();
        renderer.render(scene, camera);
        if (!firstFrameRendered) {
          firstFrameRendered = true;
          // Fade-in apenas el modelo está pintado (no antes) → sin parpadeo.
          canvas.style.opacity = '1';
        }
        if (viewerRef.current) {
          viewerRef.current.animationFrame = requestAnimationFrame(render);
        }
      };

      const updateCanvasHeight = () => {
        const windowWidth = window.innerWidth;
        const windowHeight = window.innerHeight;
        const screenWidth = screen.width;
        const screenHeight = screen.height;

        const isFullscreenAPI = !!(
          document.fullscreenElement ||
          (document as any).webkitFullscreenElement ||
          (document as any).mozFullScreenElement ||
          (document as any).msFullscreenElement
        );

        const widthMatch = Math.abs(windowWidth - screenWidth) <= 10;
        const heightMatch = Math.abs(windowHeight - screenHeight) <= 100;
        const isFullscreenBySize = widthMatch && heightMatch;

        const isCurrentlyFullscreen = isFullscreenAPI || isFullscreenBySize;

        if (!isCurrentlyFullscreen) {
          canvas.style.setProperty('height', '515px', 'important');
        } else {
          canvas.style.setProperty('height', '600px', 'important');
        }
      };

      const handleFullscreenChange = () => {
        setTimeout(updateCanvasHeight, 100);
      };

      document.addEventListener('fullscreenchange', handleFullscreenChange);
      document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.addEventListener('mozfullscreenchange', handleFullscreenChange);
      document.addEventListener('MSFullscreenChange', handleFullscreenChange);
      window.addEventListener('resize', handleFullscreenChange);

      updateCanvasHeight();

      viewerRef.current = {
        scene,
        camera,
        renderer,
        controls,
        mixer,
        actions,
        clock,
        animationFrame: null,
        modelGroup,
        disposeCapeAnimation,
      };

      render();



      return () => {
        isRendering = false;
        document.removeEventListener('fullscreenchange', handleFullscreenChange);
        document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
        document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
        document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
        window.removeEventListener('resize', handleFullscreenChange);
        window.removeEventListener('resize', handleFullscreenChange);
        if (viewerRef.current?.animationFrame !== null && viewerRef.current?.animationFrame !== undefined) {
          cancelAnimationFrame(viewerRef.current.animationFrame);
          if (viewerRef.current) {
            viewerRef.current.animationFrame = null;
          }
        }
        viewerRef.current?.disposeCapeAnimation?.();
        if (randomAnimationTimer) {
          clearTimeout(randomAnimationTimer);
          randomAnimationTimer = null;
        }
        if (mixer) {
          mixer.stopAllAction();
        }
        canvas.removeEventListener('mousedown', handleMouseDown);
        canvas.removeEventListener('mousemove', handleMouseMove);
        canvas.removeEventListener('mouseup', handleMouseUp);
        canvas.removeEventListener('mouseleave', handleMouseLeave);
        canvas.removeEventListener('click', handleCanvasClick);
        canvas.removeEventListener('touchstart', handleMouseDown);
        canvas.removeEventListener('touchmove', handleMouseMove);
        canvas.removeEventListener('touchend', handleMouseUp);
        canvas.removeEventListener('touchcancel', handleMouseUp);
        if (controls) {
          controls.removeEventListener('start', handleStart);
          controls.removeEventListener('end', handleEnd);
          controls.dispose();
        }
        if (scene) {
          scene.traverse((object) => {
            if (object instanceof THREE.Mesh) {
              if (object.geometry) {
                object.geometry.dispose();
              }
              if (object.material) {
                if (Array.isArray(object.material)) {
                  object.material.forEach((material) => {
                    if (material.map) material.map.dispose();
                    if (material.normalMap) material.normalMap.dispose();
                    material.dispose();
                  });
                } else {
                  if (object.material.map) object.material.map.dispose();
                  if (object.material.normalMap) object.material.normalMap.dispose();
                  object.material.dispose();
                }
              }
            }
          });
          while (scene.children.length > 0) {
            scene.remove(scene.children[0]);
          }
        }
        if (renderer) {
          const gl = renderer.getContext();
          if (gl) {
            const loseContext = gl.getExtension('WEBGL_lose_context');
            if (loseContext) {
              loseContext.loseContext();
            }
          }
          renderer.dispose();
        }
        if (viewerRef.current) {
          viewerRef.current = null;
        }
      };
    } catch (error) {
      console.error('Error initializing preview:', error);
      return () => { };
    }
  };

  useEffect(() => {
    if (showCapeModal) {
      loadUserCapes(true).catch(console.error);
    }
  }, [showCapeModal]);

  useEffect(() => {
    if (showCapeModal && userCapes.length > 0) {
      const currentCape = selectedSkin?.capeUrl || '';
      const matchingCape = userCapes.find(cape => cape.url === currentCape) || (userCapes.length > 0 ? userCapes[0] : null);
      if (matchingCape && (!selectedCape || selectedCape.id !== matchingCape.id)) {
        setSelectedCape(matchingCape);
        setPreviewCape(matchingCape.url || undefined);
      }
    }
  }, [showCapeModal, userCapes, selectedSkin?.capeUrl]);

  useEffect(() => {
    if (showCapeModal && selectedSkin && capePreviewContainerRef.current) {
      initializeCapePreview();
    }
    return () => {
      if (capeViewerRef.current) {
        capeViewerRef.current.dispose();
        capeViewerRef.current = null;
      }
    };
  }, [showCapeModal, selectedSkin, previewCape]);

  const initializeCapePreview = () => {
    if (!capePreviewContainerRef.current || !selectedSkin) return;

    if (capeViewerRef.current) {
      capeViewerRef.current.dispose();
      capeViewerRef.current = null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 450;
    canvas.style.display = 'block';
    canvas.style.margin = '0 auto';
    capePreviewContainerRef.current.innerHTML = '';
    capePreviewContainerRef.current.appendChild(canvas);

    const viewerOptions: any = {
      canvas: canvas,
      width: 300,
      height: 450,
      skin: selectedSkin.skinUrl,
    };

    if (previewCape) {
      viewerOptions.cape = previewCape;
    }

    const viewer = new skin3d.View(viewerOptions);

    viewer.controls.enableRotate = true;
    viewer.controls.enableZoom = false;
    viewer.controls.enablePan = false;
    viewer.fov = 70;

    capeViewerRef.current = viewer;

    let _animationFrame: number | undefined;
    const render = () => {
      if (capeViewerRef.current) {
        capeViewerRef.current.render();
        _animationFrame = requestAnimationFrame(render);
      }
    };
    render();

    return () => {
      if (_animationFrame !== undefined) {
        cancelAnimationFrame(_animationFrame);
      }
    };
  };

  useEffect(() => {
    if (showEditModal && editingSkin && editPreviewContainerRef.current) {
      initializeEditPreview();
    }
    return () => {
      if (editViewerRef.current) {
        editViewerRef.current.dispose();
        editViewerRef.current = null;
      }
    };
  }, [showEditModal, editingSkin, editingCapeId, editingVariant, userCapes, ethernalCapes]);

  const initializeEditPreview = () => {
    if (!editPreviewContainerRef.current || !editingSkin) return;

    if (editViewerRef.current) {
      editViewerRef.current.dispose();
      editViewerRef.current = null;
    }

    const container = editPreviewContainerRef.current;
    let containerHeight = container.clientHeight;
    let containerWidth = container.clientWidth;

    if (!containerHeight || containerHeight === 0) {
      containerHeight = 500;
    }
    if (!containerWidth || containerWidth === 0) {
      containerWidth = 160;
    }

    const aspectRatio = 2 / 3;
    let canvasWidth = Math.min(containerWidth, containerHeight * aspectRatio);
    let canvasHeight = canvasWidth / aspectRatio;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(canvasWidth);
    canvas.height = Math.round(canvasHeight);
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.objectFit = 'contain';
    canvas.style.outline = 'none';
    canvas.style.border = 'none';
    canvas.style.boxShadow = 'none';
    canvas.style.setProperty('outline', 'none', 'important');
    canvas.style.setProperty('border', 'none', 'important');
    canvas.setAttribute('tabindex', '-1');
    canvas.setAttribute('style', canvas.style.cssText + ' outline: none !important; border: none !important;');
    editPreviewContainerRef.current.innerHTML = '';
    editPreviewContainerRef.current.appendChild(canvas);

    let capeUrl: string | undefined = undefined;
    if (editingCapeId && editingCapeId !== 'none') {
      // Buscar en ambas colecciones: capes Mojang y capes Ethernal
      const associatedCape = userCapes.find(c => c.id === editingCapeId)
        || ethernalCapes.find(c => c.id === editingCapeId);
      if (associatedCape) {
        capeUrl = associatedCape.url;
      }
    } else if (editingCapeId === undefined && editingSkin.capeUrl) {
      capeUrl = editingSkin.capeUrl;
    } else if (editingCapeId === 'none') {
      capeUrl = undefined;
    }

    const viewerOptions: any = {
      canvas: canvas,
      width: Math.round(canvasWidth),
      height: Math.round(canvasHeight),
      skin: editingSkin.skinUrl,
      model: editingVariant === 'slim' ? 'slim' : 'default',
    };

    const viewer = new skin3d.View(viewerOptions);

    viewer.controls.enableRotate = true;
    viewer.controls.enableZoom = false;
    viewer.controls.enablePan = false;
    viewer.fov = 70;

    editViewerRef.current = viewer;

    // Cargar la cape DESPUÉS del constructor con error handling explícito.
    if (capeUrl) {
      // CORS-cache trick: cuando el mismo URL fue cargado antes por un <img>
      // SIN crossOrigin, Cloudflare cachea la respuesta sin headers CORS.
      // Si después pedimos la imagen con crossOrigin="anonymous", el browser
      // rechaza porque la respuesta cacheada no tiene Access-Control-Allow-Origin.
      // Workaround: agregamos un query param para forzar un cache-miss y un
      // request fresco que SÍ incluye Origin → R2 responde con CORS → cache OK.
      const corsBypass = capeUrl.includes('?') ? `${capeUrl}&cors=anon` : `${capeUrl}?cors=anon`;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          if (editViewerRef.current === viewer) {
            viewer.loadCape(img);
          }
        } catch (err) {
          console.error('[SkinsManager:editPreview] loadCape lanzó:', err);
        }
      };
      img.onerror = (err) => {
        console.error('[SkinsManager:editPreview] PNG no cargó:', corsBypass, err);
      };
      img.src = corsBypass;
    }

    // @ts-expect-error - Variable no utilizada
    let _animationFrame: number;
    const render = () => {
      if (editViewerRef.current) {
        editViewerRef.current.render();
        _animationFrame = requestAnimationFrame(render);
      }
    };
    render();
  };

  const processFile = async (file: File) => {
    const type = file.type.toLowerCase();
    const name = file.name.toLowerCase();
    const isImageType = type.startsWith('image/');
    const isImageExtension = name.endsWith('.png') ||
      name.endsWith('.jpg') ||
      name.endsWith('.jpeg') ||
      name.endsWith('.gif') ||
      name.endsWith('.webp');

    if (!isImageType && !isImageExtension) {
      addNotification({
        type: 'warning',
        title: t('skins.invalidFile'),
        text: t('skins.invalidFileDescription'),
      });
      return;
    }

    setIsUploading(true);
    try {
      const reader = new FileReader();
      reader.onerror = (error) => {
        console.error('FileReader error:', error);
        setIsUploading(false);
        addNotification({
          type: 'error',
          title: t('skins.errorReadingFile'),
          text: t('skins.errorReadingFile'),
        });
      };
      reader.onload = (e) => {
        try {
          const skinUrl = e.target?.result as string;
          if (!skinUrl) {
            throw new Error('No se pudo leer el archivo');
          }

          const currentSkinsJson = localStorage.getItem('ethernal.savedSkins');
          const currentSkins: SavedSkin[] = currentSkinsJson ? JSON.parse(currentSkinsJson) : [];

          // Extraer la parte base64 de la URL para comparar (sin el prefijo data:image/png;base64,)
          const getImageData = (url: string): string => {
            if (url.startsWith('data:')) {
              // Extraer solo la parte base64 después de la coma
              const commaIndex = url.indexOf(',');
              if (commaIndex !== -1) {
                return url.substring(commaIndex + 1);
              }
            }
            // Si es una URL normal, usar la URL completa sin parámetros
            return url.split('?')[0].split('#')[0];
          };

          const newImageData = getImageData(skinUrl);

          // Verificar si ya existe una skin con la misma imagen
          const duplicateSkin = currentSkins.find(existingSkin => {
            if (!existingSkin.skinUrl) return false;
            const existingImageData = getImageData(existingSkin.skinUrl);
            return existingImageData === newImageData;
          });

          if (duplicateSkin) {
            setIsUploading(false);
            addNotification({
              type: 'warning',
              title: t('skins.duplicateSkin'),
              text: t('skins.duplicateSkinDescription') || `Esta skin ya está guardada como "${duplicateSkin.name}"`,
            });
            // Seleccionar la skin existente en lugar de crear una nueva
            setSelectedSkin(duplicateSkin);
            return;
          }

          const newSkin: SavedSkin = {
            id: Date.now().toString(),
            name: file.name.replace(/\.[^/.]+$/, ''),
            skinUrl: skinUrl,
          };
          const updatedSkins = [...currentSkins, newSkin];
          saveSkins(updatedSkins);
          setSavedSkins(updatedSkins);
          setSelectedSkin(newSkin);
          setIsUploading(false);
          if (fileInputRef.current) {
            fileInputRef.current.value = '';
          }
        } catch (error) {
          console.error('Error processing file result:', error);
          setIsUploading(false);
          addNotification({
            type: 'error',
            title: t('skins.errorProcessingFile'),
            text: (error as Error).message,
          });
        }
      };
      reader.readAsDataURL(file);
    } catch (error) {
      console.error('Error uploading skin:', error);
      setIsUploading(false);
      addNotification({
        type: 'error',
        title: t('skins.errorReadingFile'),
        text: (error as Error).message,
      });
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-moz-file')) {
      setIsDragOver(true);
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX;
    const y = e.clientY;

    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    try {
      const files = Array.from(e.dataTransfer.files);

      if (files.length === 0) {
        console.warn('No files in dataTransfer');
        return;
      }

      const imageFile = files.find(file => {
        const type = file.type.toLowerCase();
        const name = file.name.toLowerCase();
        const isImageType = type.startsWith('image/');
        const isImageExtension = name.endsWith('.png') ||
          name.endsWith('.jpg') ||
          name.endsWith('.jpeg') ||
          name.endsWith('.gif') ||
          name.endsWith('.webp');
        return isImageType || isImageExtension;
      });

      if (imageFile) {
        await processFile(imageFile);
      } else {
        console.warn('No valid image file found. Files:', files.map(f => ({ name: f.name, type: f.type })));
        addNotification({
          type: 'warning',
          title: 'Archivo inválido',
          text: 'Por favor arrastra un archivo de imagen válido (PNG, JPG, etc.)',
        });
      }
    } catch (error) {
      console.error('Error in handleDrop:', error);
      addNotification({
        type: 'error',
        title: 'Error al procesar el archivo',
        text: (error as Error).message,
      });
    }
  };

  const handleEditSkin = (skin: SavedSkin) => {
    setEditingSkin(skin);
    setSkinName(skin.name);
    setEditingCapeId(skin.capeId || 'none');
    setEditingVariant((skin.variant || detectVariant(skin)) as 'classic' | 'slim');
    setShowEditModal(true);
    // Refrescar capes Ethernal al abrir el modal — por si el bearer token no
    // estaba listo en el mount inicial, o el user canjeó una sin reabrir la app.
    loadEthernalCapes();
  };

  const handleSaveEdit = async () => {
    if (!editingSkin || !skinName.trim()) return;

    // Buscar la cape elegida en ambas colecciones (Mojang + Ethernal)
    const selectedCape = editingCapeId && editingCapeId !== 'none'
      ? (userCapes.find(c => c.id === editingCapeId) || ethernalCapes.find(c => c.id === editingCapeId))
      : undefined;

    const isEthernalCape = !!selectedCape?._ethernalCapeId;
    // Solo editar la skin ACTUAL aplica cosas a tu cuenta. En una skin GUARDADA,
    // "Save" únicamente guarda la cape en el registro de esa skin — NO la equipa
    // en tu cuenta (no le diste "aplicar"). Por eso todo lo que toca la cuenta
    // (equipar/desequipar cape Ethernal, activar cape Mojang) se gatea con esto.
    const isCurrentSkin = editingSkin.id === 'current' || editingSkin.isDefault;

    // Si se eligió una cape Ethernal: equipar via API + write_capes_state.
    // Si se quitó la cape (none) o se cambió a una Mojang teniendo Ethernal equipada:
    // desequipar la Ethernal server-side para que el mod ya no la pinte.
    // SOLO si estás editando tu skin actual (no una guardada).
    if (isCurrentSkin && isEthernalCape && selectedCape) {
      try {
        const headers = await authHeadersForCapes({ 'Content-Type': 'application/json' });
        const r = await fetch(`${server}/api/capes/me/equipped`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ cape_id: selectedCape._ethernalCapeId }),
        });
        if (!r.ok) throw new Error(`Equip cape Ethernal HTTP ${r.status}`);
        await syncCapesStateToDisk(selectedCape);
        setEquippedEthernalCapeId(selectedCape._ethernalCapeId || null);
        addNotification({
          type: 'success',
          title: `Cape "${selectedCape.name}" equipada`,
          text: 'Visible en el juego al lanzar Minecraft.',
        });
        await loadEthernalCapes();
      } catch (err: any) {
        addNotification({ type: 'error', title: 'Error al equipar cape Ethernal', text: String(err?.message || err) });
        return;
      }
    } else if (isCurrentSkin && !isEthernalCape && equippedEthernalCapeId) {
      // El user cambió a una cape Mojang (o 'none') teniendo Ethernal previamente equipada.
      try {
        const headers = await authHeadersForCapes({ 'Content-Type': 'application/json' });
        await fetch(`${server}/api/capes/me/equipped`, {
          method: 'PUT', headers, body: JSON.stringify({ cape_id: null }),
        });
        await syncCapesStateToDisk(null);
        setEquippedEthernalCapeId(null);
      } catch (e) {
        console.warn('[SkinsManager] no se pudo desequipar cape Ethernal previa', e);
      }
    }

    const updatedSkin: SavedSkin = {
      ...editingSkin,
      name: skinName.trim(),
      capeId: editingCapeId === 'none' ? undefined : editingCapeId,
      capeUrl: selectedCape?.url,
      variant: editingVariant,
    };

    if (isCurrentSkin) {

      const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
      let previousLastAppliedData: any = null;
      if (lastApplied) {
        try {
          previousLastAppliedData = JSON.parse(lastApplied);
        } catch (e) {
          previousLastAppliedData = null;
        }
      }

      if (updatedSkin.capeId && updatedSkin.capeId !== 'none') {
        const associatedCape = userCapes.find(c => c.id === updatedSkin.capeId);
        if (associatedCape) {
          if (checkCooldownActive()) {
            const cooldownMsg = t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString());
            addNotification({
              type: 'warning',
              title: t('skins.waitAMoment'),
              text: cooldownMsg,
            });
          } else {
            const lastAppliedData = {
              skinUrl: updatedSkin.skinUrl,
              capeUrl: updatedSkin.capeUrl,
              capeId: updatedSkin.capeId,
              variant: updatedSkin.variant,
              timestamp: Date.now(),
              capeTimestamp: updatedSkin.capeUrl ? Date.now() : (previousLastAppliedData?.capeTimestamp || Date.now()),
            };
            localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(lastAppliedData));

            lastRequestTimeRef.current.skin = 0;

            const { disposeCaches } = await import('../utils/skin-rendering');
            disposeCaches();

            if (viewerRef.current) {
              try {
                if (viewerRef.current.animationFrame !== null) {
                  cancelAnimationFrame(viewerRef.current.animationFrame);
                  viewerRef.current.animationFrame = null;
                }
                if (viewerRef.current.mixer) {
                  viewerRef.current.mixer.stopAllAction();
                }
                if (viewerRef.current.scene) {
                  viewerRef.current.scene.traverse((object) => {
                    if (object instanceof THREE.Mesh) {
                      if (object.geometry) {
                        object.geometry.dispose();
                      }
                      if (object.material) {
                        if (Array.isArray(object.material)) {
                          object.material.forEach((material) => {
                            if (material.map) material.map.dispose();
                            if (material.normalMap) material.normalMap.dispose();
                            material.dispose();
                          });
                        } else {
                          if (object.material.map) object.material.map.dispose();
                          if (object.material.normalMap) object.material.normalMap.dispose();
                          object.material.dispose();
                        }
                      }
                    }
                  });
                  while (viewerRef.current.scene.children.length > 0) {
                    viewerRef.current.scene.remove(viewerRef.current.scene.children[0]);
                  }
                }
                if (viewerRef.current.renderer) {
                  const gl = viewerRef.current.renderer.getContext();
                  if (gl) {
                    const loseContext = gl.getExtension('WEBGL_lose_context');
                    if (loseContext) {
                      loseContext.loseContext();
                    }
                  }
                  viewerRef.current.renderer.dispose();
                }
                if (viewerRef.current.controls) {
                  viewerRef.current.controls.dispose();
                }
              } catch (e) {
                console.warn('Error disposing viewer:', e);
              }
              viewerRef.current = null;
            }

            if (previewContainerRef.current) {
              const canvases = previewContainerRef.current.querySelectorAll('canvas');
              canvases.forEach((canvas) => {
                const gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
                if (gl) {
                  const loseContext = gl.getExtension('WEBGL_lose_context');
                  if (loseContext) {
                    loseContext.loseContext();
                  }
                }
              });
              previewContainerRef.current.innerHTML = '';
            }

            try {
              await invoke('activate_cape', { capeId: associatedCape.id });
              await syncMojangCapeToDisk(associatedCape);
              const newPreventiveCooldown = Date.now() + (60 * 1000);
              const existingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
              const existingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
              const maxCooldown = Math.max(newPreventiveCooldown, existingCapeCooldown, existingSkinCooldown);
              setCapeCooldownUntil(maxCooldown);
              setSkinCooldownUntil(maxCooldown);
              localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
              localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());

            } catch (capeError: any) {
              console.warn('Error aplicando capa desde edición:', capeError);
              const handled = handleCooldownError(capeError, true);
              if (!handled) {
                const errorStr = String(capeError || '');
                addNotification({
                  type: 'warning',
                  title: t('skins.errorApplyingCape'),
                  text: errorStr,
                });
                const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
                if (lastApplied) {
                  try {
                    const lastAppliedData = JSON.parse(lastApplied);
                    updatedSkin.capeUrl = lastAppliedData.capeUrl;
                    updatedSkin.capeId = lastAppliedData.capeId;
                  } catch (e) {
                    console.warn('Error parseando lastAppliedSkin:', e);
                  }
                }
              }
            }
          }
        }
      } else {
        if (checkCooldownActive()) {
          const cooldownMsg = t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString());
          addNotification({
            type: 'warning',
            title: t('skins.waitAMoment'),
            text: cooldownMsg,
          });
        } else {
          const lastAppliedData = {
            skinUrl: updatedSkin.skinUrl,
            capeUrl: updatedSkin.capeUrl,
            capeId: updatedSkin.capeId,
            variant: updatedSkin.variant,
            timestamp: Date.now(),
            capeTimestamp: updatedSkin.capeUrl ? Date.now() : (previousLastAppliedData?.capeTimestamp || Date.now()),
          };
          localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(lastAppliedData));

          lastRequestTimeRef.current.skin = 0;

          const { disposeCaches } = await import('../utils/skin-rendering');
          disposeCaches();

          if (viewerRef.current) {
            try {
              if (viewerRef.current.animationFrame !== null) {
                cancelAnimationFrame(viewerRef.current.animationFrame);
                viewerRef.current.animationFrame = null;
              }
              if (viewerRef.current.mixer) {
                viewerRef.current.mixer.stopAllAction();
              }
              if (viewerRef.current.scene) {
                viewerRef.current.scene.traverse((object) => {
                  if (object instanceof THREE.Mesh) {
                    if (object.geometry) {
                      object.geometry.dispose();
                    }
                    if (object.material) {
                      if (Array.isArray(object.material)) {
                        object.material.forEach((material) => {
                          if (material.map) material.map.dispose();
                          if (material.normalMap) material.normalMap.dispose();
                          material.dispose();
                        });
                      } else {
                        if (object.material.map) object.material.map.dispose();
                        if (object.material.normalMap) object.material.normalMap.dispose();
                        object.material.dispose();
                      }
                    }
                  }
                });
                while (viewerRef.current.scene.children.length > 0) {
                  viewerRef.current.scene.remove(viewerRef.current.scene.children[0]);
                }
              }
              if (viewerRef.current.renderer) {
                const gl = viewerRef.current.renderer.getContext();
                if (gl) {
                  const loseContext = gl.getExtension('WEBGL_lose_context');
                  if (loseContext) {
                    loseContext.loseContext();
                  }
                }
                viewerRef.current.renderer.dispose();
              }
              if (viewerRef.current.controls) {
                viewerRef.current.controls.dispose();
              }
            } catch (e) {
              console.warn('Error disposing viewer:', e);
            }
            viewerRef.current = null;
          }

          if (previewContainerRef.current) {
            const canvases = previewContainerRef.current.querySelectorAll('canvas');
            canvases.forEach((canvas) => {
              const gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
              if (gl) {
                const loseContext = gl.getExtension('WEBGL_lose_context');
                if (loseContext) {
                  loseContext.loseContext();
                }
              }
            });
            previewContainerRef.current.innerHTML = '';
          }

          try {
            await invoke('deactivate_cape');
            await syncMojangCapeToDisk(null);
            const newPreventiveCooldown = Date.now() + (60 * 1000);
            const existingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
            const existingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
            const maxCooldown = Math.max(newPreventiveCooldown, existingCapeCooldown, existingSkinCooldown);
            setCapeCooldownUntil(maxCooldown);
            setSkinCooldownUntil(maxCooldown);
            localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
            localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());
          } catch (capeError: any) {
            console.warn('Error desactivando capa desde edición:', capeError);
            const handled = handleCooldownError(capeError, true);
            if (!handled) {
              addNotification({
                type: 'warning',
                title: t('skins.errorApplyingCape'),
                text: String(capeError || ''),
              });
              const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
              if (lastApplied) {
                try {
                  const lastAppliedData = JSON.parse(lastApplied);
                  updatedSkin.capeUrl = lastAppliedData.capeUrl;
                  updatedSkin.capeId = lastAppliedData.capeId;
                } catch (e) {
                  console.warn('Error parseando lastAppliedSkin:', e);
                }
              }
            }
          }
        }
      }

      const newTimestamp = Date.now();
      const finalLastAppliedData = {
        skinUrl: updatedSkin.skinUrl,
        capeUrl: updatedSkin.capeUrl,
        capeId: updatedSkin.capeId,
        variant: updatedSkin.variant,
        timestamp: newTimestamp,
        capeTimestamp: updatedSkin.capeUrl ? newTimestamp : (previousLastAppliedData?.capeTimestamp || newTimestamp),
      };
      localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(finalLastAppliedData));

      const capeUrlBase = updatedSkin.capeUrl ? updatedSkin.capeUrl.split('?')[0].split('#')[0] : undefined;
      previousCapeUrlRef.current = capeUrlBase;

      justAppliedSkinRef.current = {
        skinUrl: updatedSkin.skinUrl,
        capeUrl: updatedSkin.capeUrl,
        timestamp: newTimestamp
      };

      setSelectedSkin({
        ...updatedSkin,
        _forceUpdate: newTimestamp
      } as any);

      window.dispatchEvent(new CustomEvent('skinChanged', { detail: { skinUrl: updatedSkin.skinUrl } }));
    } else {
      const updatedSkins = savedSkins.map(skin =>
        skin.id === editingSkin.id ? updatedSkin : skin
      );
      saveSkins(updatedSkins);
      if (selectedSkin?.id === editingSkin.id) {
        setSelectedSkin({
          ...selectedSkin,
          ...updatedSkin,
          _forceUpdate: Date.now()
        } as any);
      }
    }
    setShowEditModal(false);
    setEditingSkin(null);
    setSkinName('');
    setEditingCapeId(undefined);
    setEditingVariant('classic');
  };

  const handleDeleteSkin = async (skinId: string) => {
    setSkinToDelete(skinId);
    setShowDeleteModal(true);
  };

  const confirmDeleteSkin = async () => {
    if (!skinToDelete) return;

    const skinToDeleteObj = savedSkins.find(skin => skin.id === skinToDelete);
    if (skinToDeleteObj) {
      const variant = detectVariant(skinToDeleteObj);
      let capeUrl = skinToDeleteObj.capeUrl;
      if (skinToDeleteObj.capeId) {
        const associatedCape = userCapes.find(c => c.id === skinToDeleteObj.capeId);
        if (associatedCape) {
          capeUrl = associatedCape.url;
        }
      }
      const cacheKey = `${skinToDeleteObj.id}|${skinToDeleteObj.skinUrl}|${capeUrl || ''}|${variant}`;
      skinCardCache.delete(cacheKey);
      try {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('skin-previews', 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = db.transaction(['previews'], 'readwrite');
        const store = transaction.objectStore('previews');
        store.delete(cacheKey);
      } catch (error) {
        console.warn('Error deleting from IndexedDB:', error);
      }
    }

    setSavedSkins(prevSkins => {
      const updatedSkins = prevSkins.filter(skin => skin.id !== skinToDelete);
      try {
        const serialized = JSON.stringify(updatedSkins);
        localStorage.setItem('ethernal.savedSkins', serialized);
      } catch (error) {
        console.error('Error saving skins after deletion:', error);
      }
      return updatedSkins;
    });

    if (selectedSkin?.id === skinToDelete) {
      await loadCurrentSkin();
    }

    setShowDeleteModal(false);
    setSkinToDelete(null);
  };

  const detectVariant = (skin: SavedSkin): string => {
    if (skin.variant) {
      return skin.variant;
    }
    if (skin.id.includes('-slim')) {
      return 'slim';
    }
    if (skin.id.includes('-classic')) {
      return 'classic';
    }
    if (skin.skinUrl.includes('alex') || skin.skinUrl.includes('slim')) {
      return 'slim';
    }
    return 'classic';
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && selectedSkin && selectedSkin.id !== 'current') {
        setSelectedSkin(null);
        loadCurrentSkin();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedSkin]);

  const extractCooldownSeconds = (errorMessage: string): number | null => {
    const match = errorMessage.match(/(\d+)\s*(?:segundos?|seconds?)/i);
    if (match) {
      return parseInt(match[1], 10);
    }
    return null;
  };

  const handleCooldownError = (error: any, _isCape: boolean) => {
    const errorStr = String(error || '');
    const seconds = extractCooldownSeconds(errorStr);
    if (seconds !== null) {
      const cooldownUntil = Date.now() + (seconds * 1000);
      const maxCooldown = Math.max(
        capeCooldownUntil || 0,
        skinCooldownUntil || 0,
        cooldownUntil
      );

      if (maxCooldown > Date.now()) {
        setCapeCooldownUntil(maxCooldown);
        setSkinCooldownUntil(maxCooldown);
        localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
        localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());
      } else {
        setCapeCooldownUntil(cooldownUntil);
        setSkinCooldownUntil(cooldownUntil);
        localStorage.setItem('ethernal.capeCooldownUntil', cooldownUntil.toString());
        localStorage.setItem('ethernal.skinCooldownUntil', cooldownUntil.toString());
      }

      addNotification({
        type: 'warning',
        title: t('skins.waitAMoment'),
        text: errorStr,
      });
      return true;
    }
    return false;
  };

  useEffect(() => {
    const storedCapeCooldown = localStorage.getItem('ethernal.capeCooldownUntil');
    const storedSkinCooldown = localStorage.getItem('ethernal.skinCooldownUntil');

    if (storedCapeCooldown) {
      const cooldownUntil = parseInt(storedCapeCooldown, 10);
      if (cooldownUntil > Date.now()) {
        setCapeCooldownUntil(cooldownUntil);
        const remaining = Math.ceil((cooldownUntil - Date.now()) / 1000);
        setCapeCooldownRemaining(remaining > 0 ? remaining : 0);
      } else {
        setCapeCooldownUntil(null);
        setCapeCooldownRemaining(0);
        localStorage.removeItem('ethernal.capeCooldownUntil');
      }
    }

    if (storedSkinCooldown) {
      const cooldownUntil = parseInt(storedSkinCooldown, 10);
      if (cooldownUntil > Date.now()) {
        setSkinCooldownUntil(cooldownUntil);
        const remaining = Math.ceil((cooldownUntil - Date.now()) / 1000);
        setSkinCooldownRemaining(remaining > 0 ? remaining : 0);
      } else {
        setSkinCooldownUntil(null);
        setSkinCooldownRemaining(0);
        localStorage.removeItem('ethernal.skinCooldownUntil');
      }
    }
  }, []);

  useEffect(() => {
    if (capeCooldownUntil) {
      const remaining = Math.ceil((capeCooldownUntil - Date.now()) / 1000);
      setCapeCooldownRemaining(remaining > 0 ? remaining : 0);
    } else {
      setCapeCooldownRemaining(0);
    }
  }, [capeCooldownUntil]);

  useEffect(() => {
    if (skinCooldownUntil) {
      const remaining = Math.ceil((skinCooldownUntil - Date.now()) / 1000);
      setSkinCooldownRemaining(remaining > 0 ? remaining : 0);
    } else {
      setSkinCooldownRemaining(0);
    }
  }, [skinCooldownUntil]);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();

      setCapeCooldownUntil(prev => {
        if (prev && prev <= now) {
          localStorage.removeItem('ethernal.capeCooldownUntil');
          setCapeCooldownRemaining(0);
          return null;
        }
        if (prev) {
          const remaining = Math.ceil((prev - now) / 1000);
          setCapeCooldownRemaining(remaining > 0 ? remaining : 0);
        }
        return prev;
      });

      setSkinCooldownUntil(prev => {
        if (prev && prev <= now) {
          localStorage.removeItem('ethernal.skinCooldownUntil');
          setSkinCooldownRemaining(0);
          return null;
        }
        if (prev) {
          const remaining = Math.ceil((prev - now) / 1000);
          setSkinCooldownRemaining(remaining > 0 ? remaining : 0);
        }
        return prev;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const checkCooldownActive = (): boolean => {
    const now = Date.now();
    const storedCapeCooldown = localStorage.getItem('ethernal.capeCooldownUntil');
    const storedSkinCooldown = localStorage.getItem('ethernal.skinCooldownUntil');

    let capeCooldown = storedCapeCooldown ? parseInt(storedCapeCooldown, 10) : 0;
    let skinCooldown = storedSkinCooldown ? parseInt(storedSkinCooldown, 10) : 0;

    if (capeCooldown > 0 && capeCooldown <= now) {
      localStorage.removeItem('ethernal.capeCooldownUntil');
      capeCooldown = 0;
      if (capeCooldownUntil) {
        setCapeCooldownUntil(null);
        setCapeCooldownRemaining(0);
      }
    }

    if (skinCooldown > 0 && skinCooldown <= now) {
      localStorage.removeItem('ethernal.skinCooldownUntil');
      skinCooldown = 0;
      if (skinCooldownUntil) {
        setSkinCooldownUntil(null);
        setSkinCooldownRemaining(0);
      }
    }

    const maxCooldown = Math.max(
      capeCooldownUntil || capeCooldown || 0,
      skinCooldownUntil || skinCooldown || 0
    );

    const isActive = maxCooldown > now;

    if (isActive && maxCooldown > 0) {
      return true;
    }

    return isActive;
  };

  const maxCooldownUntil = Math.max(
    capeCooldownUntil || 0,
    skinCooldownUntil || 0
  );
  const isCapeCooldownActive = maxCooldownUntil > Date.now();
  const isSkinCooldownActive = maxCooldownUntil > Date.now();

  const handleSelectSkin = (skin: SavedSkin) => {

    if (selectedSkin && selectedSkin.id !== 'add') {
      setPreviousSkinOnCooldown(selectedSkin);
    }

    let capeUrl = skin.capeUrl;
    let capeId = skin.capeId;
    if (skin.capeId) {
      const associatedCape = userCapes.find(c => c.id === skin.capeId)
        || ethernalCapes.find(c => c.id === skin.capeId);
      if (associatedCape) {
        capeUrl = associatedCape.url;
        capeId = associatedCape.id;
      } else {
        capeUrl = skin.capeUrl;
        capeId = skin.capeId;
        console.warn('⚠️ [SELECT] Capa no encontrada en userCapes/ethernalCapes, manteniendo valores originales:', {
          capeId: capeId,
          capeUrl: capeUrl
        });
      }
    }

    const skinWithCape = {
      ...skin,
      capeUrl: capeUrl,
      capeId: capeId,
    };

    setSelectedSkin(skinWithCape);
  };

  // @ts-expect-error - Función no utilizada
  const _handleChangeCape = async () => {
    await loadUserCapes(true);
    const currentCape = selectedSkin?.capeUrl || '';
    const matchingCape = userCapes.find(cape => cape.url === currentCape) || (userCapes.length > 0 ? userCapes[0] : null);
    setSelectedCape(matchingCape || null);
    setPreviewCape(matchingCape?.url || undefined);
    setShowCapeModal(true);
  };

  const handleSelectCape = (cape: CapeOption) => {
    setSelectedCape(cape);
    setPreviewCape(cape.url || undefined);
  };

  const handleApplyCape = async () => {
    if (!selectedSkin) return;

    if (checkCooldownActive()) {
      const cooldownMsg = t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString());
      addNotification({
        type: 'warning',
        title: t('skins.waitAMoment'),
        text: cooldownMsg,
      });
      if (previousSkinOnCooldown) {
        setSelectedSkin({
          ...previousSkinOnCooldown,
          _forceUpdate: Date.now()
        } as any);
        setPreviousSkinOnCooldown(null);
      }
      return;
    }

    const currentSkinState = selectedSkin;
    setPreviousSkinOnCooldown(currentSkinState);

    const capeUrl = selectedCape?.url || undefined;
    const capeId = selectedCape?.id || undefined;
    let capeChangeBlocked = false;

    try {
      if (checkCooldownActive()) {
        capeChangeBlocked = true;
        if (previousSkinOnCooldown) {
          setSelectedSkin({
            ...previousSkinOnCooldown,
            _forceUpdate: Date.now()
          } as any);
          setPreviousSkinOnCooldown(null);
        }
        return;
      }

      // CAPE ETHERNAL: flow paralelo al de Mojang. No usa el cooldown de
      // Mojang ni el activate_cape Tauri — escribe en nuestro API + state JSON.
      // Si el usuario está aplicando una cape Ethernal, también desactivamos
      // cualquier cape de Mojang que estuviera activa (so Ethernal "wins" visually).
      if (selectedCape?._ethernalCapeId) {
        const ethernalCapeId = selectedCape._ethernalCapeId;
        const headers = await authHeadersForCapes({ 'Content-Type': 'application/json' });
        const r = await fetch(`${server}/api/capes/me/equipped`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ cape_id: ethernalCapeId }),
        });
        if (!r.ok) throw new Error(`Equip cape Ethernal HTTP ${r.status}`);
        await syncCapesStateToDisk(selectedCape);
        setEquippedEthernalCapeId(ethernalCapeId);
        await loadEthernalCapes();
        addNotification({
          type: 'success',
          title: `Cape "${selectedCape.name}" equipada`,
          text: 'Verás esta cape en el juego al lanzar Minecraft.',
        });
        setShowCapeModal(false);
        setPreviousSkinOnCooldown(null);
        return;
      }

      // Cape vanilla de Mojang (o "none"): si había una cape Ethernal equipada,
      // la desequipamos primero (server-side + state JSON) para que ya no la pinte el mod.
      if (equippedEthernalCapeId) {
        try {
          const headers = await authHeadersForCapes({ 'Content-Type': 'application/json' });
          await fetch(`${server}/api/capes/me/equipped`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({ cape_id: null }),
          });
          await syncCapesStateToDisk(null);
          setEquippedEthernalCapeId(null);
        } catch (e) {
          console.warn('[SkinsManager] no se pudo desequipar cape Ethernal previa', e);
        }
      }

      if (capeId && capeId !== 'none') {
        await invoke('activate_cape', { capeId: capeId });
        await syncMojangCapeToDisk({ id: capeId, url: capeUrl });
        const newPreventiveCooldown = Date.now() + (60 * 1000);
        const existingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
        const existingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
        const maxCooldown = Math.max(newPreventiveCooldown, existingCapeCooldown, existingSkinCooldown);
        setCapeCooldownUntil(maxCooldown);
        setSkinCooldownUntil(maxCooldown);
        localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
        localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());
        setPreviousSkinOnCooldown(null);
        addNotification({
          type: 'success',
          title: t('skins.capeAppliedSuccessfully'),
          text: t('skins.skinAppliedDescription'),
        });
      } else if (capeId === 'none' || !capeId) {
        await invoke('deactivate_cape');
        await syncMojangCapeToDisk(null);
        const newPreventiveCooldown = Date.now() + (60 * 1000);
        const existingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
        const existingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
        const maxCooldown = Math.max(newPreventiveCooldown, existingCapeCooldown, existingSkinCooldown);
        setCapeCooldownUntil(maxCooldown);
        setSkinCooldownUntil(maxCooldown);
        localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
        localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());
        setPreviousSkinOnCooldown(null);
        addNotification({
          type: 'success',
          title: t('skins.capeDeactivated'),
          text: t('skins.capeDeactivated'),
        });
      }
    } catch (error: any) {
      console.error('Error activando capa:', error);
      const handled = handleCooldownError(error, true);
      if (handled && previousSkinOnCooldown) {
        capeChangeBlocked = true;

        setSelectedSkin({
          ...previousSkinOnCooldown,
          _forceUpdate: Date.now()
        } as any);
        setPreviousSkinOnCooldown(null);
      }
      if (!handled) {
        capeChangeBlocked = true;
        if (String(error || '').includes('403') || String(error || '').includes('Forbidden')) {
          addNotification({
            type: 'error',
            title: t('skins.permissionError'),
            text: t('skins.permissionErrorDescription'),
          });
        } else {
          addNotification({
            type: 'error',
            title: t('skins.errorApplyingCape'),
            text: String(error || ''),
          });
        }
      }
    }

    if (capeChangeBlocked) {
      return;
    }

    localStorage.setItem('ethernal.selectedCape', capeUrl || '');

    const updatedSkin = {
      ...selectedSkin,
      capeUrl: capeUrl,
      capeId: capeId,
    };

    if (selectedSkin.id === 'current') {
      const lastApplied = localStorage.getItem('ethernal.lastAppliedSkin');
      let lastAppliedData: any = null;
      if (lastApplied) {
        try {
          lastAppliedData = JSON.parse(lastApplied);
        } catch (e) {
          lastAppliedData = null;
        }
      }

      if (lastAppliedData) {
        lastAppliedData.capeUrl = capeUrl;
        lastAppliedData.capeId = capeId;
        lastAppliedData.timestamp = Date.now();
        lastAppliedData.capeTimestamp = Date.now();
        localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify(lastAppliedData));
      }

      const currentSkin = {
        id: 'current',
        name: user.gamertag,
        skinUrl: selectedSkin.skinUrl,
        capeUrl: capeUrl,
        capeId: capeId,
        variant: selectedSkin.variant,
      };

      // Limpiar caché de texturas para forzar recarga de la capa
      try {
        const { disposeCaches } = await import('../utils/skin-rendering');
        disposeCaches();
      } catch (e) {
        console.warn('Error disposing caches:', e);
      }

      // Actualizar el ref del capeUrl anterior ANTES de destruir el viewer
      const capeUrlBase = capeUrl ? capeUrl.split('?')[0].split('#')[0] : undefined;
      previousCapeUrlRef.current = capeUrlBase;

      // Destruir completamente el viewer y limpiar el contenedor
      if (viewerRef.current) {
        try {
          if (viewerRef.current.animationFrame !== null) {
            cancelAnimationFrame(viewerRef.current.animationFrame);
          }
          if (viewerRef.current.mixer) {
            viewerRef.current.mixer.stopAllAction();
          }
          if (viewerRef.current.scene) {
            viewerRef.current.scene.traverse((object) => {
              if (object instanceof THREE.Mesh) {
                if (object.geometry) {
                  object.geometry.dispose();
                }
                if (object.material) {
                  if (Array.isArray(object.material)) {
                    object.material.forEach((material) => {
                      if (material.map) material.map.dispose();
                      if (material.normalMap) material.normalMap.dispose();
                      material.dispose();
                    });
                  } else {
                    if (object.material.map) object.material.map.dispose();
                    if (object.material.normalMap) object.material.normalMap.dispose();
                    object.material.dispose();
                  }
                }
              }
            });
            while (viewerRef.current.scene.children.length > 0) {
              viewerRef.current.scene.remove(viewerRef.current.scene.children[0]);
            }
          }
          viewerRef.current.renderer.dispose();
          viewerRef.current.controls.dispose();
        } catch (e) {
          console.warn('Error disposing viewer:', e);
        }
        viewerRef.current = null;
      }

      if (previewContainerRef.current) {
        previewContainerRef.current.innerHTML = '';
      }

      // Forzar re-renderizado estableciendo selectedSkin a null primero
      setSelectedSkin(null);
      // Usar setTimeout para asegurar que React procese el cambio antes de establecer el nuevo valor
      setTimeout(() => {
        setSelectedSkin(currentSkin);
      }, 0);
    } else {
      // Limpiar caché de texturas para forzar recarga de la capa
      try {
        const { disposeCaches } = await import('../utils/skin-rendering');
        disposeCaches();
      } catch (e) {
        console.warn('Error disposing caches:', e);
      }

      // Actualizar el ref del capeUrl anterior
      const capeUrlBase = capeUrl ? capeUrl.split('?')[0].split('#')[0] : undefined;
      previousCapeUrlRef.current = capeUrlBase;

      setSelectedSkin(updatedSkin);
      const updatedSkins = savedSkins.map(skin =>
        skin.id === selectedSkin.id ? { ...skin, capeUrl: capeUrl, capeId: capeId } : skin
      );
      saveSkins(updatedSkins);
    }

    setShowCapeModal(false);
    window.dispatchEvent(new CustomEvent('skinChanged'));
  };

  const SkinCard = ({ skin, isSelected, onSelect, onEdit, onDelete, isDefault = false, onDragOver, onDragLeave, onDrop, isDragOver }: {
    skin: SavedSkin;
    isSelected: boolean;
    onSelect: () => void;
    onEdit?: () => void;
    onDelete?: () => void;
    isDefault?: boolean;
    onDragOver?: (e: React.DragEvent) => void;
    onDragLeave?: (e: React.DragEvent) => void;
    onDrop?: (e: React.DragEvent) => void;
    isDragOver?: boolean;
  }) => {
    // FIX refresh constante: el SkinCard se re-monta seguido porque está
    // definido inline dentro de SkinsManager y el padre re-renderiza cada ~1s
    // (timer de cooldown) / 10s (polling). En cada remontaje el estado se
    // reseteaba a isLoading=true → flash del spinner aunque el preview ya
    // estuviera renderizado. skinCardCache es module-level (persiste entre
    // remontajes), así que resolvemos el cacheKey y leemos el preview de forma
    // SÍNCRONA en el init del estado: si ya está cacheado, arrancamos con la
    // imagen puesta y sin spinner.
    const resolvePreviewCache = (): { key: string; cached: { front: string; back: string } | null } | null => {
      if (!skin.skinUrl || skin.skinUrl.trim() === '') return null;
      let capeUrl = skin.capeUrl;
      if (skin.capeId) {
        const associatedCape = userCapes.find(c => c.id === skin.capeId)
          || ethernalCapes.find(c => c.id === skin.capeId);
        capeUrl = associatedCape ? associatedCape.url : undefined;
      }
      const variant = detectVariant(skin);
      const key = `${skin.id}|${skin.skinUrl}|${capeUrl || ''}|${variant}`;
      return { key, cached: skinCardCache.get(key) || null };
    };
    const initialResolved = resolvePreviewCache();

    const [frontImage, setFrontImage] = useState<string>(initialResolved?.cached?.front || '');
    const [backImage, setBackImage] = useState<string>(initialResolved?.cached?.back || '');
    const [isHovered, setIsHovered] = useState(false);
    // isLoading arranca en true SOLO si hay una skin que cargar y todavía no
    // está cacheada. Skin vacía o cache presente → sin spinner desde el primer
    // frame del (re)montaje.
    const [isLoading, setIsLoading] = useState<boolean>(
      !!skin.skinUrl && skin.skinUrl.trim() !== '' && !initialResolved?.cached
    );

    // Si ya teníamos cache al montar, sembramos prevCacheKeyRef con esa key para
    // que el useEffect de abajo salga por el guard y ni siquiera dispare un
    // setIsLoading(true).
    const prevCacheKeyRef = useRef<string>(initialResolved?.cached ? initialResolved.key : '');
    const isMountedRef = useRef<boolean>(true);
    const currentCacheKeyRef = useRef<string>('');

    useEffect(() => {
      if (!skin.skinUrl || skin.skinUrl.trim() === '') {
        setIsLoading(false);
        setFrontImage('');
        setBackImage('');
        return;
      }


      let capeUrl = skin.capeUrl;
      if (skin.capeId) {
        const associatedCape = userCapes.find(c => c.id === skin.capeId)
          || ethernalCapes.find(c => c.id === skin.capeId);
        if (associatedCape) {
          capeUrl = associatedCape.url;
        } else {
          capeUrl = undefined;
        }
      }

      const variant = detectVariant(skin);
      const cacheKey = `${skin.id}|${skin.skinUrl}|${capeUrl || ''}|${variant}`;

      // Solo ejecutar si el cacheKey realmente cambió
      if (prevCacheKeyRef.current === cacheKey) {
        return;
      }
      prevCacheKeyRef.current = cacheKey;
      currentCacheKeyRef.current = cacheKey;

      // Check síncrono del cache en memoria ANTES de prender el spinner: si el
      // preview de este cacheKey ya fue renderizado antes (p.ej. el capeUrl
      // oscila por el polling y vuelve a un valor ya conocido), lo aplicamos sin
      // pasar por isLoading=true. Evita el flash del icono de refresh.
      const memCachedSync = skinCardCache.get(cacheKey);
      if (memCachedSync) {
        setFrontImage(memCachedSync.front);
        setBackImage(memCachedSync.back);
        setIsLoading(false);
        isMountedRef.current = true;
        return;
      }

      setIsLoading(true);
      isMountedRef.current = true;

      // Si el cacheKey cambió, el componente sigue montado para el nuevo renderizado
      // Solo se marcará como desmontado si el cacheKey cambia de nuevo durante el renderizado

      const checkCache = async () => {
        const memoryCached = skinCardCache.get(cacheKey);
        if (memoryCached) {
          if (isMountedRef.current) {
            setFrontImage(memoryCached.front);
            setBackImage(memoryCached.back);
            setIsLoading(false);
          }
          return true;
        }

        try {
          const storedCached = await skinPreviewStorage.retrieve(cacheKey);
          if (storedCached) {
            skinCardCache.set(cacheKey, storedCached);
            if (isMountedRef.current) {
              setFrontImage(storedCached.front);
              setBackImage(storedCached.back);
              setIsLoading(false);
            }
            return true;
          }
        } catch (error) {
          console.warn('Error retrieving from IndexedDB:', error);
        }

        return false;
      };

      const initRender = async () => {
        const cached = await checkCache();
        if (cached) {
          return;
        }

        // Guardar el cacheKey actual para usarlo durante todo el renderizado
        const renderCacheKey = cacheKey;
        const renderCapeUrl = capeUrl;
        const renderVariant = detectVariant(skin);

        const renderSkin = async () => {
          try {
            const modelUrl = renderVariant === 'slim'
              ? '/models/slim-player.gltf'
              : '/models/classic-player.gltf';

            const width = 360;
            const height = 504;

            const frontCanvas = document.createElement('canvas');
            frontCanvas.width = width;
            frontCanvas.height = height;

            const backCanvas = document.createElement('canvas');
            backCanvas.width = width;
            backCanvas.height = height;

            const frontRenderer = new THREE.WebGLRenderer({
              canvas: frontCanvas,
              antialias: true,
              alpha: true,
              preserveDrawingBuffer: true,
            });
            frontRenderer.outputColorSpace = THREE.SRGBColorSpace;
            frontRenderer.toneMapping = THREE.NoToneMapping;
            frontRenderer.setClearColor(0x000000, 0);
            frontRenderer.setSize(width, height);

            const backRenderer = new THREE.WebGLRenderer({
              canvas: backCanvas,
              antialias: true,
              alpha: true,
              preserveDrawingBuffer: true,
            });
            backRenderer.outputColorSpace = THREE.SRGBColorSpace;
            backRenderer.toneMapping = THREE.NoToneMapping;
            backRenderer.setClearColor(0x000000, 0);
            backRenderer.setSize(width, height);

            const frontScene = new THREE.Scene();
            const backScene = new THREE.Scene();

            const frontCamera = new THREE.PerspectiveCamera(20, width / height, 0.4, 1000);
            const backCamera = new THREE.PerspectiveCamera(20, width / height, 0.4, 1000);

            const ambientLight = new THREE.AmbientLight(0xffffff, 2);
            const directionalLight = new THREE.DirectionalLight(0xffffff, 1.2);
            directionalLight.position.set(2, 4, 3);

            frontScene.add(ambientLight.clone());
            frontScene.add(directionalLight.clone());
            backScene.add(ambientLight.clone());
            backScene.add(directionalLight.clone());

            const skinUrlToUse = skin.skinUrl || '';
            const { model } = await setupSkinModel(modelUrl, skinUrlToUse, renderCapeUrl);

            const frontGroup = new THREE.Group();
            const frontModelClone = model.clone(true);
            frontGroup.add(frontModelClone);
            frontGroup.position.set(0, 0.3, 1.95);
            frontGroup.scale.set(0.8, 0.8, 0.8);
            frontScene.add(frontGroup);

            const backGroup = new THREE.Group();
            const backModelClone = model.clone(true);
            backModelClone.rotation.y = Math.PI;
            backGroup.add(backModelClone);
            backGroup.position.set(0, 0.3, 1.95);
            backGroup.scale.set(0.8, 0.8, 0.8);
            backScene.add(backGroup);

            const headPart = frontModelClone.getObjectByName('Head');
            let frontLookAtTarget: [number, number, number] = [0, 0.7, 0];

            if (headPart) {
              const headPosition = new THREE.Vector3();
              headPart.getWorldPosition(headPosition);
              frontLookAtTarget = [headPosition.x, headPosition.y - 0.3, headPosition.z];
            }

            const backHeadPart = backModelClone.getObjectByName('Head');
            let backLookAtTarget: [number, number, number] = [0, 0.7, 0];

            if (backHeadPart) {
              const headPosition = new THREE.Vector3();
              backHeadPart.getWorldPosition(headPosition);
              backLookAtTarget = [headPosition.x, headPosition.y - 0.3, headPosition.z];
            }

            const frontCameraPos: [number, number, number] = [-1.3, 1, 6.3];
            const backCameraPos: [number, number, number] = [-1.3, 1, 6.3];

            frontCamera.position.set(...frontCameraPos);
            frontCamera.lookAt(...frontLookAtTarget);
            frontRenderer.render(frontScene, frontCamera);
            const frontDataUrl = frontCanvas.toDataURL('image/webp', 0.75);

            backCamera.position.set(...backCameraPos);
            backCamera.lookAt(...backLookAtTarget);
            backRenderer.render(backScene, backCamera);
            const backDataUrl = backCanvas.toDataURL('image/webp', 0.75);

            // Verificar que el cacheKey sigue siendo el mismo (no se inició un nuevo renderizado)
            // No usar isMountedRef aquí porque puede ser false durante re-renderizados válidos
            if (currentCacheKeyRef.current === renderCacheKey) {
              setFrontImage(frontDataUrl);
              setBackImage(backDataUrl);
              setIsLoading(false);
              skinCardCache.set(renderCacheKey, { front: frontDataUrl, back: backDataUrl });
              try {
                await skinPreviewStorage.store(renderCacheKey, frontDataUrl, backDataUrl);
              } catch (error) {
                console.warn('Error storing to IndexedDB:', error);
              }
            }

            frontRenderer.dispose();
            backRenderer.dispose();
            frontScene.clear();
            backScene.clear();
          } catch (error) {
            console.error('Error rendering skin card:', error, skin.skinUrl);
            if (currentCacheKeyRef.current === renderCacheKey) {
              setFrontImage('');
              setBackImage('');
              setIsLoading(false);
            }
          }
        };

        renderSkin();
      };

      initRender();

      return () => {
        // Solo marcar como desmontado si el cacheKey actual es diferente del que se está renderizando
        // Esto evita que se marque como desmontado si el renderizado aún está en curso
        const currentCacheKeyAtCleanup = currentCacheKeyRef.current;
        if (currentCacheKeyAtCleanup !== cacheKey) {
          // El cacheKey cambió, marcar como desmontado solo si no hay un renderizado en curso
          isMountedRef.current = false;
        }
      };
    }, [skin.id, skin.skinUrl, skin.capeUrl, skin.capeId, userCapes, ethernalCapes]);

    const isAddButton = skin.id === 'add';

    if (isAddButton) {
      return (
        <div
          className={`aspect-[3/4] rounded-lg border-2 border-dashed transition-all flex flex-col items-center justify-center gap-3 p-4 cursor-pointer group select-none ${
            isDragOver
              ? 'border-white/40 bg-white/[0.11]'
              : 'border-white/20 hover:border-white/40 bg-white/[0.075] hover:bg-white/[0.11]'
          }`}
          onClick={onSelect}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {/* El azul de marca queda reservado al estado de arrastre (igual que el borde
              discontinuo). El hover normal solo sube un peldaño de la escalera, si no
              «encima del ratón» y «suelta aquí» se ven idénticos. */}
          <div className={`w-12 h-12 rounded-lg text-white flex items-center justify-center transition-colors ${
            isDragOver ? 'bg-white/[0.24]' : 'bg-white/[0.15] group-hover:bg-white/[0.19]'
          }`}>
            <Upload size={24} strokeWidth={2.2} className="text-white shrink-0" />
          </div>
          <span className="font-semibold text-xs text-white/80 group-hover:text-white transition-colors">
            {isDragOver ? t('skins.dropSkinHere') : t('skins.addSkin')}
          </span>
        </div>
      );
    }

    return (
      <div
        className={`aspect-[3/4] rounded-lg border transition-all relative group flex flex-col overflow-hidden bg-white/[0.075] cursor-pointer ${
          isSelected
            ? 'border-white/40 ring-1 ring-white/40'
            : 'border-transparent'
        }`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {/* Capa-botón de selección: mantiene toda la card clicable y, a diferencia
            de un div con onClick, deja la galería operable con teclado (Tab + Enter). */}
        <button
          type="button"
          className="absolute inset-0 z-10 cursor-pointer rounded-lg border-none bg-transparent p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
          onClick={onSelect}
          aria-pressed={isSelected}
          aria-label={skin.name}
        />

        {/* Badge de selección */}
        {isSelected && (
          <div className="absolute top-2.5 left-2.5 z-20 bg-white/[0.2] text-white p-1.5 rounded-lg flex items-center justify-center shadow-md">
            <Check size={14} strokeWidth={3} className="text-white shrink-0" />
          </div>
        )}

        {/* Acciones superiores: Editar y Eliminar en hover */}
        {!isDefault && (
          <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            {onEdit && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit();
                }}
                className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-white/[0.18] text-white flex items-center justify-center transition-colors cursor-pointer shadow-md"
                title={t('skins.edit')}
              >
                <Edit2 size={15} strokeWidth={2.2} className="text-white shrink-0" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
                className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-red-600 text-white flex items-center justify-center transition-colors cursor-pointer shadow-md"
                title={t('app.delete')}
              >
                <Trash2 size={15} strokeWidth={2.2} className="text-white shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* Contenedor de Vista Previa 3D */}
        <div className="flex-1 relative flex items-center justify-center p-3 bg-black/20 overflow-hidden">
          {isLoading || !frontImage ? (
            <div className="w-full h-full flex items-center justify-center">
              <RotateCcw size={22} strokeWidth={2.2} className="animate-spin text-white/70 shrink-0" />
            </div>
          ) : (
            <div className="skin-button__image-parent pointer-events-none w-full h-full grid place-items-stretch relative overflow-hidden rounded-lg">
              <img
                src={frontImage}
                alt={skin.name}
                className="skin-button__image-facing object-contain w-full h-full transition-opacity duration-300 col-start-1 row-start-1 absolute inset-0"
                style={{ opacity: isHovered ? 0 : 1, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))' }}
              />
              <img
                src={backImage}
                alt={skin.name}
                className="skin-button__image-away object-contain w-full h-full transition-opacity duration-300 col-start-1 row-start-1 absolute inset-0"
                style={{ opacity: isHovered ? 1 : 0, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))' }}
              />
            </div>
          )}
        </div>

        {/* Pie de la tarjeta: Nombre */}
        <div className="p-3 border-t border-white/10 bg-white/[0.075] flex items-center justify-between">
          <p className="text-xs font-semibold text-white truncate">{skin.name}</p>
        </div>
      </div>
    );
  };

  const handleApplySkin = async () => {
    if (!selectedSkin || selectedSkin.id === 'current') return;

    if (isSkinCooldownActive || isCapeCooldownActive) {
      const cooldownMsg = isSkinCooldownActive
        ? t('skins.cooldownActive').replace('{seconds}', skinCooldownRemaining.toString())
        : t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString());
      addNotification({
        type: 'warning',
        title: t('skins.waitAMoment'),
        text: cooldownMsg,
      });
      if (previousSkinOnCooldown) {
        setSelectedSkin({
          ...previousSkinOnCooldown,
          _forceUpdate: Date.now()
        } as any);
        setPreviousSkinOnCooldown(null);
      }
      return;
    }

    const currentSkinState = selectedSkin;
    setPreviousSkinOnCooldown(currentSkinState);

    try {
      const storedCapeCooldownRaw = localStorage.getItem('ethernal.capeCooldownUntil');
      const storedSkinCooldownRaw = localStorage.getItem('ethernal.skinCooldownUntil');
      const storedCapeCooldown = storedCapeCooldownRaw ? parseInt(storedCapeCooldownRaw, 10) : 0;
      const storedSkinCooldown = storedSkinCooldownRaw ? parseInt(storedSkinCooldownRaw, 10) : 0;
      const now = Date.now();
      const maxStoredCooldown = Math.max(storedCapeCooldown, storedSkinCooldown);
      const maxStateCooldown = Math.max(capeCooldownUntil || 0, skinCooldownUntil || 0);
      const checkMaxCooldown = Math.max(maxStoredCooldown, maxStateCooldown);
      const cooldownActive = checkMaxCooldown > now;

      const cooldownCheckBefore = checkCooldownActive();

      if (cooldownActive || cooldownCheckBefore) {
        if (previousSkinOnCooldown) {
          setSelectedSkin({
            ...previousSkinOnCooldown,
            _forceUpdate: Date.now()
          } as any);
          setPreviousSkinOnCooldown(null);
        }
        const maxCooldownRemaining = Math.max(skinCooldownRemaining, capeCooldownRemaining);
        const cooldownMsg = t('skins.cooldownActive').replace('{seconds}', maxCooldownRemaining.toString());
        addNotification({
          type: 'warning',
          title: t('skins.waitAMoment'),
          text: cooldownMsg,
        });
        return;
      }

      const variant = detectVariant(selectedSkin);
      try {
        await invoke('apply_skin', {
          skinUrl: selectedSkin.skinUrl,
          variant: variant
        });
        console.log('✅ [APPLY] Skin aplicada exitosamente');
      } catch (skinError: any) {
        const handled = handleCooldownError(skinError, false);
        if (handled && previousSkinOnCooldown) {
          setSelectedSkin({
            ...previousSkinOnCooldown,
            _forceUpdate: Date.now()
          } as any);
          setPreviousSkinOnCooldown(null);
        }
        if (!handled) {
          throw skinError;
        }
        return;
      }

      console.log('✅ [APPLY] Skin aplicada, esperando antes de aplicar capa...');
      await new Promise(resolve => setTimeout(resolve, 500));

      if (selectedSkin.capeId && selectedSkin.capeId !== 'none') {
        const associatedCape = userCapes.find(c => c.id === selectedSkin.capeId)
          || ethernalCapes.find(c => c.id === selectedSkin.capeId);

        if (associatedCape && (associatedCape.url || (associatedCape as any)._ethernalCapeId)) {
          try {
            if ((associatedCape as any)._ethernalCapeId) {
              const capeHeaders = await authHeadersForCapes({ 'Content-Type': 'application/json' });
              const eqRes = await fetch(`${server}/api/capes/me/equipped`, {
                method: 'PUT', headers: capeHeaders,
                body: JSON.stringify({ cape_id: (associatedCape as any)._ethernalCapeId }),
              });
              if (!eqRes.ok) throw new Error(`Equip cape Ethernal HTTP ${eqRes.status}`);
              await syncCapesStateToDisk(associatedCape);
              setEquippedEthernalCapeId((associatedCape as any)._ethernalCapeId || null);
            } else {
              if (equippedEthernalCapeId) {
                try {
                  const unHeaders = await authHeadersForCapes({ 'Content-Type': 'application/json' });
                  await fetch(`${server}/api/capes/me/equipped`, { method: 'PUT', headers: unHeaders, body: JSON.stringify({ cape_id: null }) });
                  await syncCapesStateToDisk(null);
                  setEquippedEthernalCapeId(null);
                } catch (e) { console.warn('[APPLY] no se pudo desequipar cape Ethernal previa', e); }
              }
              await invoke('activate_cape', { capeId: associatedCape.id });
              await syncMojangCapeToDisk(associatedCape);
            }
            setPreviousSkinOnCooldown(null);
          } catch (capeError: any) {
            console.error('❌ [APPLY] Error aplicando capa asociada:', capeError);
            const handled = handleCooldownError(capeError, true);
            if (handled) {
              setPreviousSkinOnCooldown(null);
            } else {
              if (previousSkinOnCooldown && previousSkinOnCooldown.skinUrl) {
                try {
                  const previousVariant = detectVariant(previousSkinOnCooldown);
                  await invoke('apply_skin', {
                    skinUrl: previousSkinOnCooldown.skinUrl,
                    variant: previousVariant
                  });
                } catch (revertError: any) {
                  console.error('❌ [APPLY] Error revirtiendo skin:', revertError);
                }
                setSelectedSkin({
                  ...previousSkinOnCooldown,
                  _forceUpdate: Date.now()
                } as any);
                setPreviousSkinOnCooldown(null);
              }
            }
            const capeErrorPreventiveCooldown = Date.now() + (60 * 1000);
            const capeErrorExistingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
            const capeErrorExistingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
            const capeErrorMaxCooldown = Math.max(capeErrorPreventiveCooldown, capeErrorExistingCapeCooldown, capeErrorExistingSkinCooldown);
            setCapeCooldownUntil(capeErrorMaxCooldown);
            setSkinCooldownUntil(capeErrorMaxCooldown);
            localStorage.setItem('ethernal.capeCooldownUntil', capeErrorMaxCooldown.toString());
            localStorage.setItem('ethernal.skinCooldownUntil', capeErrorMaxCooldown.toString());
            return;
          }
        } else {
          setPreviousSkinOnCooldown(null);
        }
      } else {
        try {
          if (equippedEthernalCapeId) {
            try {
              const unHeaders = await authHeadersForCapes({ 'Content-Type': 'application/json' });
              await fetch(`${server}/api/capes/me/equipped`, { method: 'PUT', headers: unHeaders, body: JSON.stringify({ cape_id: null }) });
              await syncCapesStateToDisk(null);
              setEquippedEthernalCapeId(null);
            } catch (e) { console.warn('[APPLY] no se pudo desequipar cape Ethernal previa', e); }
          }
          await invoke('deactivate_cape');
          await syncMojangCapeToDisk(null);
          setPreviousSkinOnCooldown(null);
        } catch (capeError: any) {
          console.error('❌ [APPLY] Error desactivando capa:', capeError);
          const handled = handleCooldownError(capeError, true);
          if (handled) {
            setPreviousSkinOnCooldown(null);
          } else {
            if (previousSkinOnCooldown && previousSkinOnCooldown.skinUrl) {
              try {
                const previousVariant = detectVariant(previousSkinOnCooldown);
                await invoke('apply_skin', {
                  skinUrl: previousSkinOnCooldown.skinUrl,
                  variant: previousVariant
                });
              } catch (revertError: any) {
                console.error('❌ [APPLY] Error revirtiendo skin:', revertError);
              }
              setSelectedSkin({
                ...previousSkinOnCooldown,
                _forceUpdate: Date.now()
              } as any);
              setPreviousSkinOnCooldown(null);
            }
          }
          const errorPreventiveCooldown = Date.now() + (60 * 1000);
          const errorExistingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
          const errorExistingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
          const errorMaxCooldown = Math.max(errorPreventiveCooldown, errorExistingCapeCooldown, errorExistingSkinCooldown);
          setCapeCooldownUntil(errorMaxCooldown);
          setSkinCooldownUntil(errorMaxCooldown);
          localStorage.setItem('ethernal.capeCooldownUntil', errorMaxCooldown.toString());
          localStorage.setItem('ethernal.skinCooldownUntil', errorMaxCooldown.toString());
          return;
        }
      }

      const newPreventiveCooldown = Date.now() + (60 * 1000);
      const existingCapeCooldown = capeCooldownUntil || (localStorage.getItem('ethernal.capeCooldownUntil') ? parseInt(localStorage.getItem('ethernal.capeCooldownUntil')!, 10) : 0);
      const existingSkinCooldown = skinCooldownUntil || (localStorage.getItem('ethernal.skinCooldownUntil') ? parseInt(localStorage.getItem('ethernal.skinCooldownUntil')!, 10) : 0);
      const maxCooldown = Math.max(newPreventiveCooldown, existingCapeCooldown, existingSkinCooldown);
      setCapeCooldownUntil(maxCooldown);
      setSkinCooldownUntil(maxCooldown);
      localStorage.setItem('ethernal.capeCooldownUntil', maxCooldown.toString());
      localStorage.setItem('ethernal.skinCooldownUntil', maxCooldown.toString());

      addNotification({
        type: 'success',
        title: t('skins.skinAppliedSuccessfully'),
        text: t('skins.skinAppliedDescription'),
      });

      const triggerConfetti = () => {
        setTimeout(() => {
          const container = previewContainerRef.current;
          if (!container) return;

          const rect = container.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;

          let confettiCanvas = container.querySelector('canvas.confetti-canvas') as HTMLCanvasElement;
          if (confettiCanvas && confettiCanvas.parentNode) {
            confettiCanvas.parentNode.removeChild(confettiCanvas);
          }

          confettiCanvas = document.createElement('canvas');
          confettiCanvas.className = 'confetti-canvas';
          confettiCanvas.style.position = 'absolute';
          confettiCanvas.style.top = '0';
          confettiCanvas.style.left = '0';
          confettiCanvas.style.width = '100%';
          confettiCanvas.style.height = '100%';
          confettiCanvas.style.pointerEvents = 'none';
          confettiCanvas.style.zIndex = '1000';
          confettiCanvas.width = Math.max(rect.width, 400);
          confettiCanvas.height = Math.max(rect.height, 600);
          container.appendChild(confettiCanvas);

          const confettiInstance = confetti.create(confettiCanvas, {
            resize: false,
            useWorker: false,
          });

          confettiInstance({
            particleCount: 100,
            spread: 50,
            origin: { x: 0.5, y: 0.5 },
            colors: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'],
            gravity: 0.6,
            drift: 0,
            ticks: 200,
            disableForReducedMotion: true,
          });

          setTimeout(() => {
            if (confettiCanvas && confettiCanvas.parentNode) {
              confettiCanvas.parentNode.removeChild(confettiCanvas);
            }
          }, 4000);
        }, 200);
      };

      const appliedSkinUrl = selectedSkin.skinUrl.split('?')[0].split('#')[0];
      let capeUrl: string | undefined = selectedSkin.capeUrl
        ? selectedSkin.capeUrl.split('?')[0].split('#')[0]
        : undefined;
      let capeId: string | undefined = selectedSkin.capeId || undefined;
      if (selectedSkin.capeId) {
        const associatedCape = userCapes.find(c => c.id === selectedSkin.capeId)
          || ethernalCapes.find(c => c.id === selectedSkin.capeId);
        if (associatedCape) {
          capeUrl = associatedCape.url;
          capeId = associatedCape.id;
        }
      }

      try {
        const { disposeCaches } = await import('../utils/skin-rendering');
        disposeCaches();
      } catch (e) {
        console.warn('Error disposing caches:', e);
      }

      const capeUrlBase = capeUrl ? capeUrl.split('?')[0].split('#')[0] : undefined;
      previousCapeUrlRef.current = capeUrlBase;

      const lastAppliedBefore = localStorage.getItem('ethernal.lastAppliedSkin');
      let previousLastAppliedData: any = null;
      if (lastAppliedBefore) {
        try {
          previousLastAppliedData = JSON.parse(lastAppliedBefore);
        } catch (e) {
          previousLastAppliedData = null;
        }
      }

      const updatedSkin = {
        id: 'current',
        originalId: selectedSkin.id !== 'current' ? selectedSkin.id : (selectedSkin as any)?.originalId,
        name: user.gamertag,
        skinUrl: appliedSkinUrl,
        capeUrl: capeUrl,
        capeId: capeId,
        variant: selectedSkin.variant,
      };

      const newTimestamp = Date.now();

      justAppliedSkinRef.current = {
        skinUrl: appliedSkinUrl,
        capeUrl: capeUrl,
        timestamp: newTimestamp,
      };

      localStorage.setItem('ethernal.lastAppliedSkin', JSON.stringify({
        skinUrl: appliedSkinUrl,
        capeUrl: capeUrl,
        capeId: capeId,
        variant: selectedSkin.variant,
        timestamp: newTimestamp,
        capeTimestamp: capeUrl ? newTimestamp : (previousLastAppliedData?.capeTimestamp || newTimestamp),
      }));

      lastRequestTimeRef.current.skin = 0;

      const timestamp = Date.now();
      const skinUrlWithTimestamp = appliedSkinUrl.startsWith('data:')
        ? appliedSkinUrl
        : `${appliedSkinUrl}?t=${timestamp}&id=current_${timestamp}`;
      const capeUrlWithTimestamp = capeUrl
        ? (capeUrl.startsWith('data:')
          ? capeUrl
          : `${capeUrl.split('?')[0].split('#')[0]}?t=${timestamp}&id=current_${timestamp}`)
        : undefined;
      const skinWithTimestamp = {
        ...updatedSkin,
        skinUrl: skinUrlWithTimestamp,
        capeUrl: capeUrlWithTimestamp,
        _forceUpdate: timestamp,
        _applyTimestamp: timestamp
      };

      setSelectedSkin({ ...skinWithTimestamp });

      setTimeout(() => {
        triggerConfetti();
      }, 500);

      window.dispatchEvent(new CustomEvent('skinChanged', { detail: { skinUrl: appliedSkinUrl } }));
    } catch (error: any) {
      console.error('Error aplicando skin:', error);
      const handled = handleCooldownError(error, false);
      if (!handled) {
        const errorStr = String(error || '');
        if (errorStr.includes('403') || errorStr.includes('Forbidden')) {
          addNotification({
            type: 'error',
            title: t('skins.permissionError'),
            text: t('skins.permissionErrorDescription'),
          });
        } else {
          addNotification({
            type: 'error',
            title: t('skins.errorApplyingSkin'),
            text: errorStr,
          });
        }
      }
    }
  };

  // FIX flicker en hover: memoizamos los elementos de cards y mantenemos la skin activa seleccionada
  const savedSkinsCards = useMemo(() => savedSkins.map((skin) => {
    const skinToRender = {
      id: skin.id,
      name: skin.name,
      skinUrl: skin.skinUrl || '',
      capeUrl: skin.capeUrl,
      capeId: skin.capeId,
      variant: skin.variant,
      isDefault: skin.isDefault,
    };
    const isSelected = selectedSkin?.id === skin.id || (
      selectedSkin?.id === 'current' && (
        (selectedSkin as any)?.originalId === skin.id ||
        (
          !!selectedSkin?.skinUrl &&
          !!skin.skinUrl &&
          selectedSkin.skinUrl.split('?')[0].split('#')[0] === skin.skinUrl.split('?')[0].split('#')[0]
        )
      )
    );
    return (
      <SkinCard
        key={skin.id}
        skin={skinToRender}
        isSelected={isSelected}
        onSelect={() => handleSelectSkin(skinToRender)}
        onEdit={() => handleEditSkin(skinToRender)}
        onDelete={() => handleDeleteSkin(skin.id)}
      />
    );
  }), [savedSkins, selectedSkin?.id, selectedSkin?.skinUrl, (selectedSkin as any)?.originalId, userCapes, ethernalCapes]);

  const isSelectedSkinAlreadyApplied = !selectedSkin || selectedSkin.id === 'current' || (
    !!selectedSkin.skinUrl &&
    !!justAppliedSkinRef.current?.skinUrl &&
    selectedSkin.skinUrl.split('?')[0].split('#')[0] === justAppliedSkinRef.current.skinUrl.split('?')[0].split('#')[0]
  );

  return (
    <div className="skin-layout h-full bg-transparent border-0 shadow-none">
      {/* Columna Izquierda: Vista Previa 3D y Controles */}
      <div className="w-[360px] lg:w-[400px] shrink-0 bg-white/[0.05] rounded-lg flex flex-col overflow-hidden relative">
        {isHalloween && (
          <>
            <div className="absolute top-0 left-0 w-20 h-20 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 select-none">
              <CobwebSvg className="w-full h-full" />
            </div>
            <div className="absolute bottom-0 left-0 w-16 h-16 pointer-events-none text-white/70 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-y-[-1] select-none">
              <CobwebSvg className="w-full h-full" />
            </div>
          </>
        )}
        {/* Cabecera de la columna izquierda */}
        <div className="p-4 border-b border-white/10 flex justify-between items-center bg-white/[0.075]">
          <h3 className="text-sm font-semibold text-white">{t('skins.currentSkin')}</h3>
        </div>

        {/* Visor 3D */}
        {/* Relleno igual al de la tarjeta (#131315), NO el del lienzo (#0e0e10):
            el visor cubre de borde a borde, así que si usa el color de la página
            los laterales de la tarjeta se desvanecen y deja de leerse como caja. */}
        <div className="flex-1 relative flex items-center justify-center p-4 bg-white/[0.05] min-h-[300px] overflow-hidden">
          <div className="absolute bottom-3 left-0 right-0 flex justify-center pointer-events-none z-10">
            <span className="text-[#8b91a0] text-xs px-2.5 py-1 rounded-lg bg-white/[0.075] font-medium">
              {t('skins.dragToRotate')}
            </span>
          </div>
          <div ref={previewContainerRef} className="w-full h-full pointer-events-auto relative overflow-hidden" />
        </div>

        {/* Barra de Acciones Inferior */}
        <div className="p-4 border-t border-white/10 bg-white/[0.075]">
          {selectedSkin && !isSelectedSkinAlreadyApplied ? (
            <button
              type="button"
              disabled={isSkinCooldownActive || isCapeCooldownActive}
              onClick={handleApplySkin}
              className="w-full py-2.5 px-4 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
              title={isSkinCooldownActive || isCapeCooldownActive
                ? t('skins.cooldownActive').replace('{seconds}', (isSkinCooldownActive ? skinCooldownRemaining : capeCooldownRemaining).toString())
                : t('skins.applySkin')}
            >
              <Check size={16} strokeWidth={2.5} className="text-white shrink-0" />
              <span>
                {isSkinCooldownActive || isCapeCooldownActive
                  ? `${t('skins.applySkin')} (${isSkinCooldownActive ? skinCooldownRemaining : capeCooldownRemaining}s)`
                  : t('skins.applySkin')}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!selectedSkin || isSkinCooldownActive || isCapeCooldownActive}
              onClick={() => {
                if (isSkinCooldownActive || isCapeCooldownActive) {
                  const cooldownMsg = isSkinCooldownActive
                    ? t('skins.cooldownActive').replace('{seconds}', skinCooldownRemaining.toString())
                    : t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString());
                  addNotification({
                    type: 'warning',
                    title: t('skins.waitAMoment'),
                    text: cooldownMsg,
                  });
                  return;
                }
                if (selectedSkin) {
                  setEditingSkin(selectedSkin);
                  setSkinName(selectedSkin.name || user.gamertag);
                  setEditingCapeId(selectedSkin.capeId || 'none');
                  setEditingVariant((selectedSkin.variant || detectVariant(selectedSkin)) as 'classic' | 'slim');
                  setShowEditModal(true);
                }
              }}
              className="w-full py-2.5 px-4 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Edit2 size={15} strokeWidth={2.2} className="text-white shrink-0" />
              <span>
                {isSkinCooldownActive || isCapeCooldownActive
                  ? `${t('skins.edit')} (${isSkinCooldownActive ? skinCooldownRemaining : capeCooldownRemaining}s)`
                  : t('skins.edit')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Columna Derecha: Galería "Mis Skins" */}
      <div className="flex-1 bg-white/[0.05] rounded-lg flex flex-col overflow-hidden min-w-0 relative">
        {isHalloween && (
          <>
            <div className="absolute top-0 right-0 w-24 h-24 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-x-[-1] select-none">
              <CobwebSvg className="w-full h-full" />
            </div>
            <div className="absolute bottom-0 right-0 w-20 h-20 pointer-events-none text-white/70 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-[-1] select-none">
              <CobwebSvg className="w-full h-full" />
            </div>
          </>
        )}
        {/* Cabecera */}
        <div className="p-6 border-b border-white/10 bg-white/[0.075] flex flex-col gap-1">
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">{t('skins.mySkins')}</h2>
          <p className="text-xs sm:text-sm text-[#8b91a0]">{t('skins.savedSkins')}</p>
        </div>

        {/* Cuadrícula de Skins */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="skin-card-grid">
            <SkinCard
              skin={{ id: 'add', name: t('skins.addSkin'), skinUrl: '' }}
              isSelected={false}
              onSelect={() => !isUploading && fileInputRef.current?.click()}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              isDragOver={isDragOver}
            />
            {savedSkinsCards}
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Modal de Edición de Skin */}
      {/* Modal de Edición de Skin */}
      <AnimatePresence>
        {showEditModal && editingSkin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={() => setShowEditModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#17171b] p-6 rounded-lg max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header del Modal */}
              <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10">
                <h3 className="text-lg font-bold text-white">{t('skins.editSkin')}</h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowEditModal(false);
                    setEditingSkin(null);
                    setSkinName('');
                    setEditingCapeId(undefined);
                    setEditingVariant('classic');
                  }}
                  className="w-8 h-8 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={18} strokeWidth={2.2} className="text-white shrink-0" />
                </button>
              </div>

              {/* Contenido en 2 columnas: Izquierda (Player Entity 3D) / Derecha (Campos y Capas) */}
              <div className="flex flex-row gap-6 flex-1 min-h-0 overflow-hidden">
                {/* Columna Izquierda: Visor 3D de la Entidad */}
                <div className="w-[300px] shrink-0 h-[440px] rounded-lg overflow-hidden bg-black/20 relative flex items-center justify-center">
                  <div className="absolute bottom-3 left-0 right-0 flex justify-center pointer-events-none z-10">
                    <span className="text-[#8b91a0] text-xs px-2.5 py-1 rounded-lg bg-white/[0.075] font-medium">
                      {t('skins.dragToRotate')}
                    </span>
                  </div>
                  <div ref={editPreviewContainerRef} className="w-full h-full flex items-center justify-center relative z-[1]" />
                </div>

                {/* Columna Derecha: Formulario y Acciones */}
                <div className="flex-1 flex flex-col justify-between min-w-0 overflow-y-auto">
                  <div className="space-y-4 pr-1">
                    {/* Nombre */}
                    <div>
                      <label className="block text-xs font-semibold text-white/90 mb-1.5">{t('skins.name')}</label>
                      <input
                        type="text"
                        value={skinName}
                        onChange={(e) => setSkinName(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-lg bg-white/[0.075] border border-transparent text-white text-xs focus:outline-none focus:border-white/40 transition-all"
                        placeholder={t('skins.skinNamePlaceholder')}
                      />
                    </div>

                    {/* Estilo de Brazos */}
                    <div>
                      <label className="block text-xs font-semibold text-white/90 mb-1.5">{t('skins.armStyle')}</label>
                      <div className="flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => setEditingVariant('classic')}
                          className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                            editingVariant === 'classic'
                              ? 'bg-white/[0.16] text-white border-transparent'
                              : 'bg-white/[0.075] text-[#8b91a0] border-transparent hover:bg-white/[0.11] hover:text-white'
                          }`}
                        >
                          {t('skins.wide')} (Steve)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingVariant('slim')}
                          className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                            editingVariant === 'slim'
                              ? 'bg-white/[0.16] text-white border-transparent'
                              : 'bg-white/[0.075] text-[#8b91a0] border-transparent hover:bg-white/[0.11] hover:text-white'
                          }`}
                        >
                          {t('skins.slim')} (Alex)
                        </button>
                      </div>
                    </div>

                    {/* Selector de Capas Recortadas */}
                    <div>
                      <h4 className="text-xs font-semibold text-white/90 mb-1.5">{t('skins.cape')}</h4>
                      <div className="flex flex-wrap gap-2 p-2.5 bg-black/20 rounded-lg max-h-[170px] overflow-y-auto">
                        {/* Opción Sin Capa */}
                        <button
                          type="button"
                          onClick={() => setEditingCapeId('none')}
                          className={`w-[44px] h-[68px] rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                            editingCapeId === 'none' || editingCapeId === undefined
                              ? 'border-white/40 bg-white/[0.12] text-white'
                              : 'border-transparent bg-white/[0.075] hover:bg-white/[0.11] text-white/60 hover:text-white'
                          }`}
                          aria-label={t('skins.noCape')}
                          title={t('skins.noCape')}
                        >
                          <X size={18} strokeWidth={2.2} className="shrink-0" />
                        </button>

                        {/* Capas del Usuario (Mojang) */}
                        {userCapes.map((cape) => {
                          if (!cape.url || cape.url.trim() === '') return null;
                          const isSelected = editingCapeId === cape.id;
                          return (
                            <button
                              key={cape.id}
                              type="button"
                              onClick={() => setEditingCapeId(cape.id)}
                              className={`w-[44px] h-[68px] rounded-lg border transition-all cursor-pointer flex items-center justify-center ${
                                isSelected
                                  ? 'border-white/40 bg-white/[0.12] ring-1 ring-white/40'
                                  : 'border-transparent bg-white/[0.075] hover:bg-white/[0.11]'
                              }`}
                              aria-label={cape.name}
                              title={cape.name}
                            >
                              <div className="magical-cape-transform">
                                <img
                                  src={cape.previewUrl || cape.url}
                                  alt={cape.name}
                                />
                              </div>
                            </button>
                          );
                        })}

                        {/* Capas de Ethernal */}
                        {ethernalCapes.map((cape) => {
                          const isSelected = editingCapeId === cape.id;
                          return (
                            <button
                              key={cape.id}
                              type="button"
                              onClick={() => setEditingCapeId(cape.id)}
                              className={`w-[44px] h-[68px] rounded-lg border transition-all cursor-pointer flex items-center justify-center ${
                                isSelected
                                  ? 'border-white/40 bg-white/[0.12] ring-1 ring-white/40'
                                  : 'border-transparent bg-white/[0.075] hover:bg-white/[0.11]'
                              }`}
                              aria-label={cape.name}
                              title={cape.name}
                            >
                              <div className="magical-cape-transform">
                                <img
                                  src={cape.previewUrl || cape.url}
                                  alt={cape.name}
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Botones de Acción (Guardar / Cancelar) en la parte inferior derecha */}
                  <div className="flex gap-2.5 justify-end pt-4 mt-3 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        setShowEditModal(false);
                        setEditingSkin(null);
                        setSkinName('');
                        setEditingCapeId(undefined);
                        setEditingVariant('classic');
                      }}
                      className="px-4 py-2 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <X size={14} strokeWidth={2.2} className="text-white shrink-0" />
                      <span>{t('skins.cancel')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEdit}
                      disabled={!skinName.trim()}
                      className="px-5 py-2 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Check size={14} strokeWidth={2.5} className="text-white shrink-0" />
                      <span>{t('skins.save')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de Capas */}
      <AnimatePresence>
        {showCapeModal && selectedSkin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={() => setShowCapeModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#17171b] p-6 rounded-lg max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10">
                <h3 className="text-lg font-bold text-white">{t('skins.changeCapeTitle')}</h3>
                <button
                  type="button"
                  onClick={() => setShowCapeModal(false)}
                  className="w-8 h-8 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={18} strokeWidth={2.2} className="text-white shrink-0" />
                </button>
              </div>

              <div className="flex flex-row gap-6 flex-1 min-h-0 overflow-hidden">
                <div className="w-[300px] shrink-0 h-[440px] rounded-lg overflow-hidden bg-black/20 relative flex items-center justify-center">
                  <div className="absolute bottom-3 left-0 right-0 flex justify-center pointer-events-none z-10">
                    <span className="text-[#8b91a0] text-xs px-2.5 py-1 rounded-lg bg-white/[0.075] font-medium">
                      {t('skins.dragToRotate')}
                    </span>
                  </div>
                  <div ref={capePreviewContainerRef} className="w-full h-full flex items-center justify-center" />
                </div>

                <div className="flex-1 flex flex-col justify-between min-w-0 overflow-y-auto">
                  <div className="overflow-y-auto pr-1">
                    {userCapes.length > 0 && (
                      <>
                        <div className="mb-2">
                          <h4 className="text-xs font-semibold text-white/70">{t('skins.yourCapes')}</h4>
                        </div>
                        <div className="flex flex-wrap gap-2 mb-4">
                          {userCapes.map((cape) => {
                            const isSelected = selectedCape?.id === cape.id;
                            if (!cape.url || cape.url.trim() === '') return null;
                            return (
                              <button
                                key={cape.id}
                                type="button"
                                onClick={() => handleSelectCape(cape)}
                                className={`w-[44px] h-[68px] rounded-lg border transition-all cursor-pointer flex items-center justify-center ${
                                  isSelected
                                    ? 'border-white/40 bg-white/[0.12] ring-1 ring-white/40'
                                    : 'border-transparent bg-white/[0.075] hover:bg-white/[0.11]'
                                }`}
                                aria-label={cape.name}
                                title={cape.name}
                              >
                                <div className="magical-cape-transform">
                                  <img
                                    src={cape.previewUrl || cape.url}
                                    alt={cape.name}
                                    onError={(e) => {
                                      (e.target as HTMLImageElement).style.display = 'none';
                                    }}
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {ethernalCapes.length > 0 && (
                      <>
                        <div className="mb-2 flex items-center gap-2">
                          <h4 className="text-xs font-semibold text-white/70">
                            {t('skins.ethernalCapes')}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-lg bg-white/[0.11] text-white/80 font-medium">
                            {ethernalCapes.length}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {ethernalCapes.map((cape) => {
                            const isSelected = selectedCape?.id === cape.id;
                            return (
                              <button
                                key={cape.id}
                                type="button"
                                onClick={() => handleSelectCape(cape)}
                                className={`w-[44px] h-[68px] rounded-lg border transition-all cursor-pointer flex items-center justify-center relative ${
                                  isSelected
                                    ? 'border-white/40 bg-white/[0.12] ring-1 ring-white/40'
                                    : 'border-transparent bg-white/[0.075] hover:bg-white/[0.11]'
                                }`}
                                aria-label={cape.name}
                                title={cape.name}
                              >
                                <div className="magical-cape-transform">
                                  <img
                                    src={cape.previewUrl || cape.url}
                                    alt={cape.name}
                                    onError={(e) => {
                                      (e.target as HTMLImageElement).style.display = 'none';
                                    }}
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {userCapes.length === 0 && ethernalCapes.length === 0 && (
                      <div className="text-center text-white/40 py-8 text-xs">
                        {t('skins.noCapesYet')} {t('skins.redeemAt')}{' '}
                        <a
                          href="https://ethernalstudios.com/redeem"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-white hover:underline font-medium"
                        >
                          ethernalstudios.com/redeem
                        </a>
                        .
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2.5 justify-end pt-4 mt-3 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setShowCapeModal(false)}
                      className="px-4 py-2 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <X size={14} strokeWidth={2.2} className="text-white shrink-0" />
                      <span>{t('skins.cancel')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyCape}
                      disabled={isCapeCooldownActive}
                      className="px-5 py-2 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                      title={isCapeCooldownActive ? t('skins.cooldownActive').replace('{seconds}', capeCooldownRemaining.toString()) : ''}
                    >
                      <Check size={14} strokeWidth={2.5} className="text-white shrink-0" />
                      <span>{isCapeCooldownActive ? `${t('skins.selectCape')} (${capeCooldownRemaining}s)` : t('skins.selectCape')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal de Eliminación de Skin */}
      <AnimatePresence>
        {showDeleteModal && skinToDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
            onClick={() => {
              setShowDeleteModal(false);
              setSkinToDelete(null);
            }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#17171b] p-6 rounded-lg max-w-md w-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4">
                <h3 className="text-lg font-bold text-white">{t('skins.deleteSkin')}</h3>
              </div>

              <div className="mb-6">
                <p className="text-sm text-[#8b91a0]">{t('skins.deleteSkinConfirm')}</p>
              </div>

              <div className="flex gap-3 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteModal(false);
                    setSkinToDelete(null);
                  }}
                  className="px-4 py-2 rounded-lg bg-white/[0.075] hover:bg-white/[0.11] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <X size={14} strokeWidth={2.2} className="text-white shrink-0" />
                  <span>{t('skins.cancel')}</span>
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteSkin}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 size={14} strokeWidth={2.2} className="text-white shrink-0" />
                  <span>{t('app.delete')}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}

