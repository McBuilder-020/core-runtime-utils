import { useState, useEffect, useCallback, useRef } from 'react';
import { isLowEffects, canUseVideo } from '../utils/renderProfile';
import { motion, AnimatePresence } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  CheckCircle,
  Loader2,
  Search,
  Plus,
  Trash2,
  Package,
  Upload,
  ArrowLeft,
  Zap,
  Star,
  Tag,
  X,
  ChevronDown
} from 'lucide-react';
import WhitelistManager from './WhitelistManager';
import { useLanguage } from '../contexts/LanguageContext';

interface InstanceCreatorProps {
  staffHeaders: Record<string, string>;
  onChanged: () => void;
  server: string;
  isOpen: boolean;
  onClose: () => void;
  editingInstance?: any | null;
  allInstances?: any[];
  user?: any;
}

export default function InstanceCreator({ staffHeaders, onChanged, server, isOpen, onClose, editingInstance, allInstances, user }: InstanceCreatorProps) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<string>("");
  const [id, setId] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [version, setVersion] = useState<string>("");
  const [fabric, setFabric] = useState<boolean>(false);
  const [visibility, setVisibility] = useState<'public' | 'whitelist'>('public');
  const [, setWhitelistUsernames] = useState<string>("");
  const [whitelistArray, setWhitelistArray] = useState<string[]>([]);
  const [whitelistRoles, setWhitelistRoles] = useState<string[]>([]);
  const [showWhitelist, setShowWhitelist] = useState<boolean>(false);
  const [fabricLoader, setFabricLoader] = useState<string>('0.17.2');
  const [availableLoaders, setAvailableLoaders] = useState<any[]>([]);
  const [loadingLoaders, setLoadingLoaders] = useState<boolean>(false);
  const [imageUrl, setImageUrl] = useState<string>('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [uploadingImage, setUploadingImage] = useState<boolean>(false);
  const [isDraggingImage, setIsDraggingImage] = useState<boolean>(false);
  // Detecta si una URL es un video (mp4) para renderizar <video> en vez de <img>.
  const isVideoUrl = (u?: string): boolean => !!u && (/\.mp4(\?|#|$)/i.test(u) || u.startsWith('data:video'));
  const [modFiles, setModFiles] = useState<FileList | null>(null);
  const [configFiles, setConfigFiles] = useState<FileList | null>(null);
  const [assetFiles, setAssetFiles] = useState<FileList | null>(null);
  const [modSearchQuery, setModSearchQuery] = useState<string>("");
  const [modSearchResults, setModSearchResults] = useState<any[]>([]);
  const [selectedMods, setSelectedMods] = useState<any[]>([]);
  const [showModSelection, setShowModSelection] = useState<boolean>(false);
  const [minecraftVersions, setMinecraftVersions] = useState<any[]>([]);
  const [loadingVersions, setLoadingVersions] = useState<boolean>(false);
  const [searchingMods, setSearchingMods] = useState<boolean>(false);
  const [isVersionOpen, setIsVersionOpen] = useState(false);
  const [isVisibilityOpen, setIsVisibilityOpen] = useState(false);
  const [isLoaderOpen, setIsLoaderOpen] = useState(false);
  const versionDropdownRef = useRef<HTMLDivElement>(null);
  const visibilityDropdownRef = useRef<HTMLDivElement>(null);
  const loaderDropdownRef = useRef<HTMLDivElement>(null);
  const initializedInstanceId = useRef<string | null>(null);
  // BUG-2: refs para leer el valor actual SIN que sean deps de loadFabricLoaders
  // (si fabricLoader/staffHeaders fueran deps, cada vez que el usuario elige
  // un loader se re-disparaba el fetch y se reseteaba a "stable" → "pico 0.17.2
  // y se selecciona 0.16.4"). staffHeaders además es un objeto nuevo por
  // render → causaba refetch en bucle.
  const fabricLoaderRef = useRef(fabricLoader);
  const staffHeadersRef = useRef(staffHeaders);
  useEffect(() => { fabricLoaderRef.current = fabricLoader; }, [fabricLoader]);
  useEffect(() => { staffHeadersRef.current = staffHeaders; });

  // Cargar versiones de Minecraft automáticamente al montar el componente
  useEffect(() => {
    loadMinecraftVersions();
  }, []);

  // Cargar datos de la instancia cuando se está editando
  useEffect(() => {
    if (editingInstance && isOpen) {
      // Evitar re-inicializar si ya tenemos cargada esta instancia
      if (initializedInstanceId.current === editingInstance.id) {
        return;
      }

      const loadInstanceData = async () => {
        try {
          let currentInstance = allInstances?.find(inst => inst.id === editingInstance.id);

          if (!currentInstance) {
            currentInstance = editingInstance;
          }

          if (user?.gamertag) {
            try {
              const data = (await invoke("get_instances", { username: user.gamertag, role: user.role || null })) as any[];
              const freshInstance = data.find((d: any) => d.id === editingInstance.id);

              if (freshInstance) {
                let whitelistUsernames: string[] = [];

                if (freshInstance.whitelistUsernames) {
                  whitelistUsernames = Array.isArray(freshInstance.whitelistUsernames)
                    ? freshInstance.whitelistUsernames
                    : (typeof freshInstance.whitelistUsernames === 'string'
                      ? freshInstance.whitelistUsernames.split(',').map((s: string) => s.trim()).filter(Boolean)
                      : []);
                } else if (freshInstance.whitelist_usernames) {
                  whitelistUsernames = Array.isArray(freshInstance.whitelist_usernames)
                    ? freshInstance.whitelist_usernames
                    : (typeof freshInstance.whitelist_usernames === 'string'
                      ? freshInstance.whitelist_usernames.split(',').map((s: string) => s.trim()).filter(Boolean)
                      : []);
                }

                let whitelistRolesVal: string[] = [];
                const rawRoles = freshInstance.whitelistRoles ?? freshInstance.whitelist_roles;
                if (rawRoles) {
                  whitelistRolesVal = Array.isArray(rawRoles)
                    ? rawRoles
                    : (typeof rawRoles === 'string' ? rawRoles.split(',').map((s: string) => s.trim()).filter(Boolean) : []);
                }

                currentInstance = {
                  ...currentInstance,
                  ...freshInstance,
                  whitelistUsernames: whitelistUsernames,
                  whitelistRoles: whitelistRolesVal,
                  visibility: freshInstance.visibility || (freshInstance.whitelist ? 'whitelist' : 'public')
                };
              }
            } catch (error) {
              console.error('Error cargando desde servidor:', error);
            }
          }


          setName(currentInstance.name || '');
          setId(currentInstance.id || '');
          setVersion(currentInstance.version || '');
          setFabric(currentInstance.fabric || false);
          setVisibility(currentInstance.visibility || (currentInstance.whitelist ? 'whitelist' : 'public'));
          setImageUrl(currentInstance.imageUrl || currentInstance.image_url || '');

          let whitelistUsersStr = '';
          const whitelistUsernamesValue = currentInstance.whitelistUsernames || (currentInstance as any).whitelist_usernames;

          if (whitelistUsernamesValue) {
            if (Array.isArray(whitelistUsernamesValue)) {
              whitelistUsersStr = whitelistUsernamesValue.filter(Boolean).join(', ');
            } else if (typeof whitelistUsernamesValue === 'string') {
              whitelistUsersStr = whitelistUsernamesValue;
            }
          }
          console.log(`[InstanceCreator] Initializing instance ${currentInstance.id}`, { whitelist: whitelistUsernamesValue });
          setWhitelistUsernames(whitelistUsersStr);
          
          // Populate whitelistArray for the Manager
          if (whitelistUsernamesValue) {
            if (Array.isArray(whitelistUsernamesValue)) {
              setWhitelistArray(whitelistUsernamesValue.filter(Boolean));
            } else if (typeof whitelistUsernamesValue === 'string') {
              setWhitelistArray(whitelistUsernamesValue.split(',').map(s => s.trim()).filter(Boolean));
            }
          } else {
            setWhitelistArray([]);
          }

          // Populate whitelistRoles for the Manager
          const whitelistRolesValue = (currentInstance as any).whitelistRoles ?? (currentInstance as any).whitelist_roles;
          if (whitelistRolesValue) {
            if (Array.isArray(whitelistRolesValue)) {
              setWhitelistRoles(whitelistRolesValue.filter(Boolean));
            } else if (typeof whitelistRolesValue === 'string') {
              setWhitelistRoles(whitelistRolesValue.split(',').map((s: string) => s.trim()).filter(Boolean));
            }
          } else {
            setWhitelistRoles([]);
          }

          if (currentInstance.fabric && currentInstance.id) {
            try {
              const headers: Record<string, string> = { ...staffHeaders };
              const profileResponse = await fetch(`${server}/api/instances/${currentInstance.id}/fabric-profile`, {
                headers: headers
              });

              if (profileResponse.ok) {
                const profile = await profileResponse.json();
                const loaderVersion = profile.actualLoaderVersion || currentInstance.fabricLoader || currentInstance.fabric_loader_version || '0.17.2';
                setFabricLoader(loaderVersion);
              } else {
                const fallbackLoader = currentInstance.fabricLoader || currentInstance.fabric_loader_version || '0.17.2';
                setFabricLoader(fallbackLoader);
              }
            } catch (error) {
              console.warn('Error obteniendo loader actual del servidor:', error);
              const fallbackLoader = currentInstance.fabricLoader || currentInstance.fabric_loader_version || '0.17.2';
              setFabricLoader(fallbackLoader);
            }
          } else if (currentInstance.fabricLoader) {
            setFabricLoader(currentInstance.fabricLoader);
          }
          
          // Marcar como inicializado DESPUÉS de cargar todos los datos
          initializedInstanceId.current = currentInstance.id;
        } catch (error) {
          console.error('Error cargando datos de instancia:', error);
        }
      };

      loadInstanceData();
    } else if (!editingInstance && isOpen) {
      // Solo resetear si no estamos ya en modo "creación" (para evitar flashes)
      if (initializedInstanceId.current === 'new') return;
      
      setName('');
      setId('');
      setVersion('');
      setFabric(false);
      setVisibility('public');
      setWhitelistUsernames('');
      setWhitelistArray([]);
      setWhitelistRoles([]);
      setShowWhitelist(false);
      setFabricLoader('0.17.2');
      setImageUrl('');
      setImageFile(null);
      setStatus('');
      
      initializedInstanceId.current = 'new';
    }
  }, [editingInstance?.id, isOpen, server, staffHeaders, user?.gamertag]);

  // Generar ID automáticamente desde el nombre (solo si no está editando)
  useEffect(() => {
    if (name && !editingInstance) {
      const generatedId = name
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .trim();
      setId(generatedId);
    }
  }, [name, editingInstance]);

  // Cerrar dropdowns al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (versionDropdownRef.current && !versionDropdownRef.current.contains(event.target as Node)) {
        setIsVersionOpen(false);
      }
      if (visibilityDropdownRef.current && !visibilityDropdownRef.current.contains(event.target as Node)) {
        setIsVisibilityOpen(false);
      }
      if (loaderDropdownRef.current && !loaderDropdownRef.current.contains(event.target as Node)) {
        setIsLoaderOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const loadFabricLoaders = useCallback(async () => {
    if (!fabric || !version) return;

    setLoadingLoaders(true);
    try {
      const headers: Record<string, string> = { ...staffHeadersRef.current };
      const endpoint = `${server}/api/fabric/loaders/${version}`;

      const loadersResponse = await fetch(endpoint, {
        headers: headers
      });

      if (loadersResponse.ok) {
        const data = await loadersResponse.json();
        const loaders = Array.isArray(data) ? data : (data.loaders || []);

        if (loaders.length > 0) {
          // BUG-2: solo resetear si la selección actual NO está entre los
          // loaders custom devueltos (p.ej. al cambiar de versión de MC).
          // Una selección manual válida se PRESERVA (antes se pisaba siempre).
          const cur = fabricLoaderRef.current;
          const curValid = loaders.find((l: any) => l.version === cur);
          if (!cur || !curValid) {
            const stableLoader = loaders.find((l: any) => l.stable) || loaders[0];
            setFabricLoader(stableLoader.version);
          }
        }

        setAvailableLoaders(loaders);
      } else {
        console.error('Error obteniendo loaders:', loadersResponse.status);
        setAvailableLoaders([]);
      }
    } catch (error) {
      console.error('Error cargando loaders:', error);
      setAvailableLoaders([]);
    } finally {
      setLoadingLoaders(false);
    }
    // deps SIN fabricLoader ni staffHeaders (se leen por ref) → no refetch
    // al elegir loader ni en cada render.
  }, [fabric, version, server]);

  // Cargar loaders de Fabric cuando cambie la versión y fabric esté activado
  useEffect(() => {
    if (fabric && version) {
      loadFabricLoaders();
    } else {
      setAvailableLoaders([]);
      setFabricLoader('0.17.2');
    }
  }, [fabric, version, loadFabricLoaders]);

  // @ts-expect-error - Función de prueba no utilizada
  const _testMinecraftVersions = async () => {
    try {
      const response = await fetch(`${server}/api/minecraft/versions/test`);
      if (response.ok) {
        const data = await response.json();
        return data;
      } else {
        console.error('Error en prueba:', response.status, response.statusText);
      }
    } catch (error) {
      console.error('Error en prueba de conectividad:', error);
    }
  };

  // @ts-expect-error - Función de prueba no utilizada
  const _testInstanceCreation = async () => {
    try {
      const response = await fetch(`${server}/api/instances/test`, {
        method: 'POST',
        headers: { "content-type": "application/json", ...staffHeaders },
        body: JSON.stringify({ test: true })
      });
      if (response.ok) {
        const data = await response.json();
        return data;
      } else {
        console.error('Error en prueba de creación:', response.status, response.statusText);
        const errorText = await response.text();
        console.error('Error detallado:', errorText);
      }
    } catch (error) {
      console.error('Error en prueba de creación de instancias:', error);
    }
  };

  const compressImage = (file: File, maxWidth: number = 1920, quality: number = 0.8): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;

          if (width > maxWidth) {
            height = (height * maxWidth) / width;
            width = maxWidth;
          }

          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('No se pudo obtener el contexto del canvas'));
            return;
          }

          ctx.drawImage(img, 0, 0, width, height);

          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error('Error al comprimir la imagen'));
                return;
              }

              const reader2 = new FileReader();
              reader2.onload = () => resolve(reader2.result as string);
              reader2.onerror = () => reject(new Error('Error al leer la imagen comprimida'));
              reader2.readAsDataURL(blob);
            },
            file.type,
            quality
          );
        };
        img.onerror = () => reject(new Error('Error al cargar la imagen'));
        img.src = e.target?.result as string;
      };
      reader.onerror = () => reject(new Error('Error al leer el archivo'));
      reader.readAsDataURL(file);
    });
  };

  const submitMeta = async () => {
    // BUG-3: la imagen ya NO es obligatoria. Antes el botón quedaba
    // deshabilitado (y submitMeta abortaba) si no había imagen, aunque hubiera
    // nombre + versión + loader. Si no se sube imagen, la instancia se crea
    // sin icono (la lista ya muestra un placeholder).
    if (!name || !version) {
      setStatus(t('instanceCreator.pleaseCompleteFields'));
      return;
    }

    if (!editingInstance && !id) {
      setStatus(t('instanceCreator.pleaseCompleteFields'));
      return;
    }

    let finalImageUrl = imageUrl;

    if (imageUrl.startsWith('data:image/')) {
      const dataUrlSize = new Blob([imageUrl]).size;
      const maxSize = 2 * 1024 * 1024;

      if (dataUrlSize > maxSize) {
        if (imageFile) {
          setStatus(t('instanceCreator.compressingImage'));
          try {
            finalImageUrl = await compressImage(imageFile, 1920, 0.7);
            const compressedSize = new Blob([finalImageUrl]).size;

            if (compressedSize > maxSize) {
              setStatus('❌ ' + t('instanceCreator.imageTooLarge'));
              return;
            }
          } catch (error: any) {
            setStatus('❌ ' + (t('instanceCreator.compressionError') || 'Error').replace('{error}', error.message));
            return;
          }
        } else {
          setStatus('❌ ' + t('instanceCreator.imageTooLarge'));
          return;
        }
      }
    }

    if (editingInstance) {
      setStatus(t('instanceCreator.savingChanges'));
    } else {
      setStatus(t('instanceCreator.creatingInstance'));
    }

    const isEditing = !!editingInstance;
    const endpoint = isEditing
      ? `${server}/api/instances/${encodeURIComponent(editingInstance.id)}`
      : `${server}/api/instances`;

    const body: any = {
      name,
      version,
      minecraft_version: version,
      fabric,
      imageUrl: finalImageUrl,
      visibility,
      whitelist: visibility === 'whitelist'
    };

    if (isEditing) {
      if (visibility === 'whitelist') {
        body.whitelistUsernames = whitelistArray;
        body.whitelist_usernames = whitelistArray;
        body.whitelistRoles = whitelistRoles;
      } else if (visibility === 'public') {
        body.whitelistUsernames = [];
        body.whitelist_usernames = [];
        body.whitelistRoles = [];
      }
      body.fabricLoader = fabric ? fabricLoader : undefined;
    } else {
      body.id = id;
      if (visibility === 'whitelist') {
        body.whitelistUsernames = whitelistArray;
        body.whitelist_usernames = whitelistArray;
        body.whitelistRoles = whitelistRoles;
      } else {
        body.whitelistUsernames = [];
        body.whitelist_usernames = [];
        body.whitelistRoles = [];
      }
      body.fabricLoader = fabric ? fabricLoader : undefined;
    }

    const bodyString = JSON.stringify(body);
    const bodySize = new Blob([bodyString]).size;
    const maxBodySize = 1500 * 1024 * 1024;

    if (bodySize > maxBodySize) {
      setStatus('❌ ' + t('instanceCreator.dataTooLarge'));
      return;
    }

    const res = await fetch(endpoint, {
      method: isEditing ? "PUT" : "POST",
      headers: { "content-type": "application/json", ...staffHeaders },
      body: bodyString
    });

    if (!res.ok) {
      let errorMessage = isEditing ? t('instanceCreator.saveError') : t('instanceCreator.errorCreatingInstance');

      if (res.status === 413) {
        errorMessage = t('instanceCreator.imageTooLarge');
      } else {
        try {
          const errorText = await res.text();
          errorMessage = errorText || errorMessage;
        } catch {
          errorMessage = `Error ${res.status}: ${res.statusText}`;
        }
      }

      console.error(`Error ${isEditing ? 'guardando' : 'creando'} instancia:`, res.status, errorMessage);
      setStatus(`❌ ${errorMessage}`);
      return;
    }

    await res.json();

    setStatus(isEditing ? t('instanceCreator.saveSuccess') : t('instanceCreator.createSuccess'));
    onChanged();
    onClose();
  };

  const loadMinecraftVersions = async () => {
    setLoadingVersions(true);
    try {
      const response = await fetch(`${server}/api/minecraft/versions`);

      if (response.ok) {
        const data = await response.json();
        setMinecraftVersions(data.versions || []);
      } else {
        console.error('Error en respuesta del servidor:', response.status, response.statusText);
        const errorText = await response.text();
        console.error('Error detallado:', errorText);
      }
    } catch (error) {
      console.error('Error cargando versiones de Minecraft:', error);
    } finally {
      setLoadingVersions(false);
    }
  };

  const searchMods = async () => {
    if (!modSearchQuery.trim()) return;

    setSearchingMods(true);
    try {
      const response = await fetch(`${server}/api/mods/search?query=${encodeURIComponent(modSearchQuery)}`);
      if (response.ok) {
        const data = await response.json();
        setModSearchResults(data.hits || []);
      }
    } catch (error) {
      console.error('Error buscando mods:', error);
    } finally {
      setSearchingMods(false);
    }
  };

  const addModToInstance = async (mod: any) => {
    setSelectedMods(prev => [...prev, mod]);
  };

  const removeModFromInstance = (modId: string) => {
    setSelectedMods(prev => prev.filter(mod => mod.id !== modId));
  };


  const onModFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    setModFiles(e.target.files);
  };

  const onConfigFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    setConfigFiles(e.target.files);
  };

  const onAssetFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    setAssetFiles(e.target.files);
  };


  const onImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processImageFile(file);
  };

  // Procesa una imagen (validación + upload), reutilizable desde el <input type=file>
  // (click) y desde el drag-and-drop sobre el área de upload.
  const processImageFile = async (file: File) => {
    const isVideo = /^video\/mp4$/.test(file.type) || /\.mp4$/i.test(file.name);
    if (!isVideo && !file.type.match(/^image\/(png|jpeg|jpg|gif|webp)$/)) {
      setStatus('❌ ' + (t('skins.invalidFileDescription') || 'Solo se permiten imágenes o un MP4'));
      return;
    }

    const maxBytes = isVideo ? 300 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      setStatus('❌ ' + t('instanceCreator.imageTooLarge'));
      return;
    }

    setImageFile(file);
    setUploadingImage(true);
    setStatus(t('instanceCreator.uploadingImageStatus'));

    const useDataUrlFallback = () => {
      // Para video NO usamos data-URL (sería gigante y reventaría el registro de la instancia).
      if (isVideo) {
        setStatus('❌ ' + (t('instanceCreator.uploadError') || 'No se pudo subir el video'));
        setImageFile(null);
        setUploadingImage(false);
        return;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        const dataUrl = event.target?.result as string;
        setImageUrl(dataUrl);
        setStatus('⚠️ ' + (t('instanceCreator.localImageWarning') || 'Using local image (data URL). Server upload unavailable.'));
        setUploadingImage(false);
      };
      reader.onerror = () => {
        setStatus('❌ ' + (t('instanceCreator.readError') || 'Error reading file. Try with an external URL.'));
        setImageFile(null);
        setUploadingImage(false);
      };
      reader.readAsDataURL(file);
    };

    try {
      const formData = new FormData();
      formData.append('image', file);

      const response = await fetch(`${server}/api/instances/upload-image`, {
        method: 'POST',
        headers: { ...staffHeaders },
        body: formData
      });

      if (!response.ok) {
        if (response.status === 404) {
          useDataUrlFallback();
          return;
        }

        let errorMessage = t('instanceCreator.uploadError');

        try {
          const contentType = response.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            const errorData = await response.json();
            errorMessage = errorData.error || errorData.details || errorMessage;
          } else {
            const errorText = await response.text();
            if (errorText) {
              try {
                const errorJson = JSON.parse(errorText);
                errorMessage = errorJson.error || errorJson.details || errorMessage;
              } catch {
                errorMessage = errorText || errorMessage;
              }
            }
          }
        } catch (parseError) {
          console.error('Error parseando respuesta de error:', parseError);
          if (response.status === 413) {
            errorMessage = 'El archivo es demasiado grande. Intenta con una imagen más pequeña (máximo 5MB)';
          } else {
            errorMessage = `Error ${response.status}: ${response.statusText}`;
          }
        }

        if (response.status === 413) {
          errorMessage = 'El archivo es demasiado grande. Intenta con una imagen más pequeña (máximo 5MB)';
        }

        throw new Error(errorMessage);
      }

      const data = await response.json();
      const uploadedUrl = data.url || data.imageUrl || data.path;
      const fullUrl = uploadedUrl.startsWith('http') ? uploadedUrl : `${server}${uploadedUrl}`;
      setImageUrl(fullUrl);
      setStatus('✅ ' + (t('instanceCreator.saveSuccess') || 'Image uploaded successfully'));
      setUploadingImage(false);
    } catch (error: any) {
      console.error('Error subiendo imagen:', error);

      const errorMessage = error.message || '';
      const isNetworkError = errorMessage.includes('Failed to fetch') ||
        errorMessage.includes('CORS') ||
        errorMessage.includes('NetworkError') ||
        errorMessage.includes('ERR_FAILED') ||
        error.name === 'TypeError';

      const is404Error = errorMessage.includes('404') || errorMessage.includes('no encontrado');

      if (isNetworkError || is404Error) {
        useDataUrlFallback();
      } else {
        setStatus('❌ ' + (t('instanceCreator.uploadError') || 'Error') + ': ' + (errorMessage || 'No se pudo subir la imagen'));
        setImageFile(null);
        setUploadingImage(false);
      }
    }
  };

  // Ref siempre apuntando al processImageFile más nuevo (el listener nativo se registra
  // una sola vez y no debe capturar un closure viejo).
  const processImageFileRef = useRef(processImageFile);
  processImageFileRef.current = processImageFile;

  // Sube un mp4 ARRASTRADO (tenemos la ruta, no un File) directo desde Rust al API.
  // Evita meter cientos de MB por IPC y no depende del fetch del webview.
  const uploadMediaFromPath = async (path: string, _fileName: string) => {
    setImageFile(null);
    setUploadingImage(true);
    setStatus(t('instanceCreator.uploadingImageStatus'));
    try {
      const url = await invoke<string>('upload_instance_media', { path, server, headers: { ...staffHeaders } });
      const fullUrl = url.startsWith('http') ? url : `${server}${url}`;
      setImageUrl(fullUrl);
      setStatus('✅ ' + (t('instanceCreator.saveSuccess') || 'Subido correctamente'));
    } catch (err: any) {
      setStatus('❌ ' + (t('instanceCreator.uploadError') || 'Error') + ': ' + (typeof err === 'string' ? err : (err?.message || 'No se pudo subir el video')));
    } finally {
      setUploadingImage(false);
    }
  };
  const uploadMediaFromPathRef = useRef(uploadMediaFromPath);
  uploadMediaFromPathRef.current = uploadMediaFromPath;

  // Drag & drop NATIVO de Tauri: con dragDrop activo el webview NO recibe los File por
  // HTML (los onDrop no se disparan) → hay que escuchar el evento nativo, que entrega
  // RUTAS; leemos el archivo y lo procesamos como imagen. Solo mientras el modal está
  // abierto. (Mismo patrón que CapesManager/SkinsManager.)
  useEffect(() => {
    if (!isOpen) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    const extToMime = (name: string): string | null => {
      const ext = name.toLowerCase().split('.').pop() || '';
      if (ext === 'png') return 'image/png';
      if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
      if (ext === 'gif') return 'image/gif';
      if (ext === 'webp') return 'image/webp';
      if (ext === 'mp4') return 'video/mp4';
      return null;
    };
    (async () => {
      try {
        const webview = getCurrentWebview();
        const un = await webview.onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setIsDraggingImage(true);
          } else if (payload.type === 'leave') {
            setIsDraggingImage(false);
          } else if (payload.type === 'drop') {
            setIsDraggingImage(false);
            const path = payload.paths?.[0];
            if (!path) return;
            const fileName = path.split(/[/\\]/).pop() || 'image.png';
            const mime = extToMime(fileName);
            if (!mime) return; // no es un tipo soportado
            if (mime === 'video/mp4') {
              // El mp4 se sube directo desde Rust (sin pasar los bytes por IPC).
              await uploadMediaFromPathRef.current?.(path, fileName);
              return;
            }
            try {
              // PNG via read_skin_file (ya existe en builds actuales → funciona sin
              // recompilar Rust); jpg/jpeg/gif/webp via read_image_file (comando nuevo).
              const cmd = mime === 'image/png' ? 'read_skin_file' : 'read_image_file';
              const data = await invoke<number[]>(cmd, { path });
              const blob = new Blob([new Uint8Array(data)], { type: mime });
              const file = new File([blob], fileName, { type: mime });
              await processImageFileRef.current?.(file);
            } catch (err) {
              console.warn('[InstanceCreator] no se pudo leer la imagen arrastrada:', err);
            }
          }
        });
        if (cancelled) un(); else unlisten = un;
      } catch (err) {
        // En navegador (dev sin Tauri) cae al fallback HTML5 del <label>.
        console.warn('[InstanceCreator] drag-drop nativo no disponible:', err);
      }
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      setIsDraggingImage(false);
    };
  }, [isOpen]);


  const finalize = async () => {
    setStatus(t('instanceCreator.finalizingInstance'));

    // Lógica original para instancias normales
    try {
      const formData = new FormData();

      if (modFiles && modFiles.length > 0) {
        Array.from(modFiles).forEach(file => formData.append('mods', file));
      }
      if (configFiles && configFiles.length > 0) {
        Array.from(configFiles).forEach(file => formData.append('configs', file));
      }
      if (assetFiles && assetFiles.length > 0) {
        Array.from(assetFiles).forEach(file => formData.append('assets', file));
      }

      const res = await fetch(`${server}/api/instances/${encodeURIComponent(id)}/finalize`, {
        method: 'POST',
        headers: { ...staffHeaders },
        body: formData
      });

      if (res.ok) {
        setStatus('✅ ' + t('instanceCreator.finalizeSuccess'));
        onChanged();

        // Recargar archivos de la instancia
        try {
          const filesRes = await fetch(`${server}/api/instances/${encodeURIComponent(id)}/files`, { headers: staffHeaders });
          if (filesRes.ok) {
            const filesData = await filesRes.json();
            return filesData;
          }
        } catch (e) {
          console.error("Error recargando archivos:", e);
        }
      } else {
        const errorText = await res.text();
        setStatus('❌ ' + (t('instanceCreator.finalizeError') || 'Error').replace('{error}', errorText));
      }
    } catch (e) {
      console.error("Error finalizando instancia:", e);
      setStatus(`❌ Error: ${e}`);
    }
  };

  const createInstanceWithFiles = async () => {
    setStatus(t('instanceCreator.creatingAndUploading'));
    try {
      // Primero crear la instancia
      await submitMeta();

      // Esperar un momento para que se procese la creación
      await new Promise(resolve => setTimeout(resolve, 1000));

      // Luego finalizar con los archivos
      await finalize();

      setStatus('✅ ' + t('instanceCreator.createAndUploadSuccess'));
    } catch (e) {
      console.error("Error creando instancia con archivos:", e);
      setStatus('❌ ' + t('instanceCreator.error') + `: ${e}`);
    }
  };

  const handleClose = () => {
    if (!status.includes('creando') && !status.includes('Finalizando')) {
      // Solo resetear campos si NO estamos editando una instancia existente
      if (!editingInstance) {
        setStatus('');
        setId('');
        setName('');
        setVersion('');
        setFabric(false);
        setVisibility('public');
        setWhitelistUsernames('');
        setWhitelistArray([]);
        setWhitelistRoles([]);
        setShowWhitelist(false);
        setFabricLoader('0.17.2');
        setImageUrl('');
        setImageFile(null);
        setModFiles(null);
        setConfigFiles(null);
        setAssetFiles(null);
        setModSearchQuery('');
        setModSearchResults([]);
        setSelectedMods([]);
        setShowModSelection(false);
      }
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleClose();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ duration: 0.3 }}
            className="glass-modal w-full max-w-5xl max-h-[95vh] overflow-hidden flex flex-col shadow-2xl !p-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 pt-6 pb-4 mb-0 border-b border-white/10">
              <h2 className="text-2xl font-bold text-gradient">
                {editingInstance ? t('instanceCreator.editInstance') : t('instanceCreator.createInstance')}
              </h2>
              <div className="flex items-center gap-4">
                {status && (
                  <div className="text-sm text-white/70 px-3 py-1.5 bg-white/[0.08] rounded-lg">
                    {status}
                  </div>
                )}
                <motion.button
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={handleClose}
                  className="text-white/60 hover:text-white transition-colors p-2 hover:bg-white/[0.13] rounded-lg"
                >
                  <X className="w-6 h-6 !text-white" />
                </motion.button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 pb-6 space-y-6">
              {/* Whitelist View */}
              {showWhitelist && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass-panel-modal no-hover-transform p-6 rounded-xl mt-6"
                >
                  <WhitelistManager
                    server={server}
                    staffHeaders={staffHeaders}
                    whitelist={whitelistArray}
                    onChange={async (newList) => {
                      console.log('[InstanceCreator] Whitelist updated:', newList);
                      setWhitelistArray(newList);
                      setWhitelistUsernames(newList.join(', '));

                      // Auto-save if editing
                      if (editingInstance && editingInstance.id) {
                        try {
                          const body = {
                            whitelistUsernames: newList,
                            whitelist_usernames: newList,
                            visibility: visibility,
                            whitelist: visibility === 'whitelist'
                          };

                          await fetch(`${server}/api/instances/${encodeURIComponent(editingInstance.id)}`, {
                            method: "PUT",
                            headers: { "content-type": "application/json", ...staffHeaders },
                            body: JSON.stringify(body)
                          });
                          console.log('[InstanceCreator] Whitelist auto-saved');
                          onChanged();
                        } catch (error) {
                          console.error('[InstanceCreator] Error auto-saving whitelist:', error);
                        }
                      }
                    }}
                    whitelistRoles={whitelistRoles}
                    onRolesChange={async (newRoles) => {
                      setWhitelistRoles(newRoles);
                      if (editingInstance && editingInstance.id) {
                        try {
                          await fetch(`${server}/api/instances/${encodeURIComponent(editingInstance.id)}`, {
                            method: "PUT",
                            headers: { "content-type": "application/json", ...staffHeaders },
                            body: JSON.stringify({ whitelistRoles: newRoles, visibility, whitelist: visibility === 'whitelist' })
                          });
                          onChanged();
                        } catch (error) {
                          console.error('[InstanceCreator] Error auto-saving whitelist roles:', error);
                        }
                      }
                    }}
                    onBack={() => setShowWhitelist(false)}
                  />
                </motion.div>
              )}

              {/* Paso 1: Configuración básica de la instancia */}
              {!showModSelection && !showWhitelist && (
                <div className="space-y-6">
                  <div className="glass-panel-modal no-hover-transform p-6 rounded-xl mt-6">
                    <h3 className="text-lg font-semibold text-white mb-6 flex items-center gap-2">
                      {t('instanceCreator.step1Title')}
                    </h3>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      {/* Lado izquierdo: Preview de imagen y URL */}
                      <div className="flex flex-col gap-4">
                        <div className="relative">
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/jpg,image/gif,image/webp,video/mp4"
                            onChange={onImageFile}
                            disabled={uploadingImage}
                            className="hidden"
                            id="image-upload"
                          />
                          <label
                            htmlFor="image-upload"
                            onDragOver={(e) => { e.preventDefault(); if (!uploadingImage) setIsDraggingImage(true); }}
                            onDragEnter={(e) => { e.preventDefault(); if (!uploadingImage) setIsDraggingImage(true); }}
                            onDragLeave={(e) => { e.preventDefault(); setIsDraggingImage(false); }}
                            onDrop={(e) => {
                              e.preventDefault();
                              setIsDraggingImage(false);
                              if (uploadingImage) return;
                              const file = e.dataTransfer.files?.[0];
                              if (file) processImageFile(file);
                            }}
                            className={`w-full h-[300px] rounded-xl border overflow-hidden flex items-center justify-center cursor-pointer transition-all ${uploadingImage ? 'opacity-50 cursor-not-allowed border-transparent bg-white/[0.08]' : isDraggingImage ? 'border-white/40 bg-white/10 ring-2 ring-white/20' : 'border-transparent bg-white/[0.08] hover:bg-white/[0.13]'
                              }`}
                          >
                            {uploadingImage ? (
                              <div className="flex flex-col items-center gap-2 text-white/70">
                                <Loader2 className="w-8 h-8 animate-spin" />
                                <span className="text-sm">{t('instanceCreator.uploadingImage')}</span>
                              </div>
                            ) : imageUrl && (canUseVideo() || !isVideoUrl(imageUrl)) ? (
                              isVideoUrl(imageUrl) ? (
                                <video
                                  src={imageUrl}
                                  className="w-full h-full object-cover pointer-events-none"
                                  autoPlay={!isLowEffects()}
                                  loop={!isLowEffects()}
                                  muted
                                  playsInline
                                  preload={isLowEffects() ? 'metadata' : 'auto'}
                                />
                              ) : (
                                <img
                                  src={imageUrl}
                                  alt="Preview"
                                  className="w-full h-full object-cover pointer-events-none"
                                  onError={(e) => {
                                    (e.target as HTMLImageElement).style.display = 'none';
                                  }}
                                />
                              )
                            ) : (
                              <div className="text-white/30 text-sm text-center p-4 flex flex-col items-center gap-2">
                                <Upload className="w-8 h-8" />
                                <span>{t('instanceCreator.clickToUpload')}</span>
                                <span className="text-xs text-white/20">PNG, JPG, GIF, WEBP, MP4</span>
                              </div>
                            )}
                          </label>
                        </div>
                        <div className="w-full">
                          <label className="text-sm font-medium text-white block mb-2">{t('instanceCreator.imageUrl')}</label>
                          <input
                            className="glass-button no-hover-transform !bg-white/[0.08] w-full py-2.5 px-4"
                            placeholder={t('instanceList.imageUrlPlaceholder') || "https://ejemplo.com/imagen.png"}
                            value={imageUrl}
                            onChange={e => setImageUrl(e.target.value)}
                            disabled={uploadingImage}
                          />
                          {imageFile && !uploadingImage && (
                            <p className="text-xs text-white/50 mt-1">
                              Archivo: {imageFile.name}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Lado derecho: Campos del formulario */}
                      <div className="flex flex-col space-y-4">
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-white block">{t('instanceCreator.name')} *</label>
                          <input
                            className="glass-button no-hover-transform !bg-white/[0.08] w-full py-2.5 px-4"
                            placeholder={t('instanceCreator.namePlaceholder')}
                            value={name}
                            onChange={e => setName(e.target.value)}
                          />
                        </div>

                        <div className="space-y-2" ref={versionDropdownRef}>
                          <label className="text-sm font-medium text-white block">{t('instanceCreator.minecraftVersion')} *</label>
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setIsVersionOpen(!isVersionOpen)}
                              disabled={loadingVersions}
                              className="glass-button no-hover-transform !bg-white/[0.08] w-full py-2.5 px-4 flex items-center justify-between disabled:opacity-50"
                            >
                              <span className="text-white">
                                {loadingVersions
                                  ? t('instanceCreator.loadingVersions')
                                  : version
                                    ? minecraftVersions.find(v => v.id === version)?.id || version
                                    : t('instanceCreator.selectVersion')
                                }
                              </span>
                              <ChevronDown className={`w-4 h-4 text-white/70 transition-transform ${isVersionOpen ? 'rotate-180' : ''}`} />
                            </button>
                            <AnimatePresence>
                              {isVersionOpen && !loadingVersions && (
                                <motion.div
                                  initial={{ opacity: 0, y: -10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -10 }}
                                  className="absolute z-50 w-full mt-1 rounded-xl overflow-hidden !bg-[rgba(20,20,23,0.93)] backdrop-blur-2xl saturate-150 shadow-2xl max-h-60 overflow-y-auto dropdown-scroll"
                                >
                                  {minecraftVersions.map(v => (
                                    <button
                                      key={v.id}
                                      type="button"
                                      onClick={() => {
                                        setVersion(v.id);
                                        setIsVersionOpen(false);
                                      }}
                                      className={`w-full text-left px-4 py-2.5 text-sm text-white hover:bg-white/[0.13] transition-colors ${version === v.id ? 'bg-white/[0.16]' : ''
                                        }`}
                                    >
                                      {v.id} {v.label} {v.id === minecraftVersions[0]?.id ? t('instanceCreator.latestLabel') : ''}
                                    </button>
                                  ))}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>

                        <div className="space-y-2" ref={visibilityDropdownRef}>
                          <label className="text-sm font-medium text-white block">{t('instanceCreator.visibility')}</label>
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setIsVisibilityOpen(!isVisibilityOpen)}
                              className="glass-button no-hover-transform bg-white/[0.08] w-full py-2.5 px-4 flex items-center justify-between"
                            >
                              <span className="text-white">
                                {visibility === 'public'
                                  ? t('instanceCreator.publicDescription')
                                  : t('instanceCreator.whitelistDescription')
                                }
                              </span>
                              <ChevronDown className={`w-4 h-4 text-white/70 transition-transform ${isVisibilityOpen ? 'rotate-180' : ''}`} />
                            </button>
                            <AnimatePresence>
                              {isVisibilityOpen && (
                                <motion.div
                                  initial={{ opacity: 0, y: -10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -10 }}
                                  className="absolute z-50 w-full mt-1 rounded-xl overflow-hidden !bg-[rgba(20,20,23,0.93)] backdrop-blur-2xl saturate-150 shadow-2xl"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVisibility('public');
                                      setIsVisibilityOpen(false);
                                    }}
                                    className={`w-full text-left px-4 py-2.5 text-sm text-white hover:bg-white/[0.13] transition-colors ${visibility === 'public' ? 'bg-white/[0.16]' : ''
                                      }`}
                                  >
                                    {t('instanceCreator.publicDescription')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVisibility('whitelist');
                                      setIsVisibilityOpen(false);
                                    }}
                                    className={`w-full text-left px-4 py-2.5 text-sm text-white hover:bg-white/[0.13] transition-colors ${visibility === 'whitelist' ? 'bg-white/[0.16]' : ''
                                      }`}
                                  >
                                    {t('instanceCreator.whitelistDescription')}
                                  </button>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>

                        {/* Checkbox de Fabric */}
                        <div className="flex items-center pt-2">
                          <label className="flex items-center gap-2.5 text-sm text-white cursor-pointer">
                            <input
                              type="checkbox"
                              checked={fabric}
                              onChange={e => setFabric(e.target.checked)}
                              className="w-4 h-4 text-blue-600 bg-gray-700 border-gray-600 rounded focus:ring-blue-500 focus:ring-2 cursor-pointer"
                            />
                            <span>{t('instanceCreator.useFabric')}</span>
                          </label>
                        </div>

                        {/* Fabric Loader (condicional) — dropdown custom (mismo
                            diseño que Minecraft Version), no <select> nativo */}
                        {fabric && version && (
                          <div className="space-y-2" ref={loaderDropdownRef}>
                            <label className="text-sm font-medium text-white block">{t('instanceCreator.fabricLoader')}</label>
                            {loadingLoaders ? (
                              <div className="glass-button no-hover-transform bg-white/[0.08] w-full text-white/50 text-center py-2.5 px-4">
                                {t('instanceCreator.loadingLoaders')}
                              </div>
                            ) : (
                              <div className="relative">
                                <button
                                  type="button"
                                  onClick={() => setIsLoaderOpen(!isLoaderOpen)}
                                  className="glass-button no-hover-transform !bg-white/[0.08] w-full py-2.5 px-4 flex items-center justify-between"
                                >
                                  <span className="text-white">
                                    {(() => {
                                      const sel = availableLoaders.find((l: any) => l.version === fabricLoader);
                                      return sel
                                        ? `${sel.version}${sel.stable ? ' (Stable)' : ''}`
                                        : (fabricLoader || '0.17.2');
                                    })()}
                                  </span>
                                  <ChevronDown className={`w-4 h-4 text-white/70 transition-transform ${isLoaderOpen ? 'rotate-180' : ''}`} />
                                </button>
                                <AnimatePresence>
                                  {isLoaderOpen && (
                                    <motion.div
                                      initial={{ opacity: 0, y: -10 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={{ opacity: 0, y: -10 }}
                                      className="absolute z-50 w-full mt-1 rounded-xl overflow-hidden !bg-[rgba(20,20,23,0.93)] backdrop-blur-2xl saturate-150 shadow-2xl max-h-60 overflow-y-auto dropdown-scroll"
                                    >
                                      {(availableLoaders.length > 0
                                        ? availableLoaders
                                        : [{ version: '0.17.2', stable: false }]
                                      ).map((loader: any) => (
                                        <button
                                          key={loader.version}
                                          type="button"
                                          onClick={() => {
                                            setFabricLoader(loader.version);
                                            setIsLoaderOpen(false);
                                          }}
                                          className={`w-full text-left px-4 py-2.5 text-sm text-white hover:bg-white/[0.13] transition-colors ${fabricLoader === loader.version ? 'bg-white/[0.16]' : ''
                                            }`}
                                        >
                                          {loader.version} {loader.stable ? '(Stable)' : ''}
                                        </button>
                                      ))}
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Whitelist (condicional) */}
                        {visibility === 'whitelist' && (
                          <div className="space-y-4 p-5 bg-white/[0.02] rounded-2xl">
                             <div className="flex items-center justify-between">
                               <label className="text-sm font-bold text-white/70 flex items-center gap-2">
                                 {t('instanceCreator.authorizedUsers')}
                               </label>
                             </div>
                             
                             <WhitelistManager
                               embedded
                               server={server}
                               staffHeaders={staffHeaders}
                               whitelist={whitelistArray}
                               onChange={async (newList) => {
                                 setWhitelistArray(newList);
                                 setWhitelistUsernames(newList.join(', '));
                                 if (editingInstance && editingInstance.id) {
                                   try {
                                     await fetch(`${server}/api/instances/${encodeURIComponent(editingInstance.id)}`, {
                                       method: "PUT",
                                       headers: { "content-type": "application/json", ...staffHeaders },
                                       body: JSON.stringify({
                                         whitelistUsernames: newList,
                                         whitelist_usernames: newList,
                                         visibility: visibility,
                                         whitelist: visibility === 'whitelist'
                                       })
                                     });
                                     onChanged();
                                   } catch (error) {
                                     console.error('[InstanceCreator] Error auto-saving whitelist:', error);
                                   }
                                 }
                               }}
                               whitelistRoles={whitelistRoles}
                               onRolesChange={async (newRoles) => {
                                 setWhitelistRoles(newRoles);
                                 if (editingInstance && editingInstance.id) {
                                   try {
                                     await fetch(`${server}/api/instances/${encodeURIComponent(editingInstance.id)}`, {
                                       method: "PUT",
                                       headers: { "content-type": "application/json", ...staffHeaders },
                                       body: JSON.stringify({ whitelistRoles: newRoles, visibility, whitelist: visibility === 'whitelist' })
                                     });
                                     onChanged();
                                   } catch (error) {
                                     console.error('[InstanceCreator] Error auto-saving whitelist roles:', error);
                                   }
                                 }
                               }}
                             />
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Botones de acción */}
                    <div className="flex gap-3 pt-6 mt-6 border-t border-white/10">
                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={submitMeta}
                        disabled={(!editingInstance && !id) || !name || !version}
                        className="glass-button !bg-green-500/10 text-white disabled:opacity-50 flex items-center gap-2 px-6 py-3 font-medium"
                      >
                        {editingInstance ? t('instanceCreator.saveInstance') : t('instanceCreator.createInstance')}
                      </motion.button>
                    </div>
                  </div>
                </div>
              )}

              {/* Paso 2: Selección de mods */}
              {showModSelection && (
                <div className="space-y-6">
                  <div className="glass-panel-modal p-6 rounded-xl mt-6">
                    <div className="flex items-center justify-between mb-6">
                      <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                        <CheckCircle className="w-5 h-5 text-[#5fa07f]" />
                        {t('instanceCreator.instanceCreated')} {name}
                      </h3>
                      <motion.button
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        onClick={() => setShowModSelection(false)}
                        className="glass-button !bg-gray-500/10 text-gray-300 !text-sm !px-3 !py-2 flex items-center gap-2"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        {t('instanceCreator.editConfiguration')}
                      </motion.button>
                    </div>

                    {/* Sistema de selección de mods inspirado en Modrinth */}
                    <div className="mt-6 space-y-6">
                      <div>
                        <h3 className="text-md font-semibold text-white mb-4 flex items-center gap-2">
                          <Search className="w-5 h-5 text-[#9b82c2]" />
                          {t('instanceCreator.step2Title')}
                        </h3>

                        {/* Búsqueda de mods */}
                        <div className="space-y-4">
                          <div className="flex gap-3">
                            <input
                              type="text"
                              placeholder={t('instanceCreator.searchModsPlaceholder')}
                              value={modSearchQuery}
                              onChange={e => setModSearchQuery(e.target.value)}
                              className="glass-button !bg-white/[0.08] flex-1"
                              onKeyPress={e => e.key === 'Enter' && searchMods()}
                            />
                            <motion.button
                              whileHover={{ scale: 1.02 }}
                              whileTap={{ scale: 0.98 }}
                              onClick={searchMods}
                              disabled={searchingMods}
                              className="glass-button !bg-purple-500/10 text-white disabled:opacity-50 flex items-center gap-2"
                            >
                              {searchingMods ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  {t('instanceCreator.searchingMods')}
                                </>
                              ) : (
                                <>
                                  <Search className="w-4 h-4" />
                                  {t('instanceCreator.searchMods')}
                                </>
                              )}
                            </motion.button>
                          </div>

                          {/* Resultados de búsqueda */}
                          {modSearchResults.length > 0 && (
                            <div className="space-y-3">
                              <h4 className="text-sm font-medium text-white/80">
                                {t('instanceCreator.searchResults')} ({modSearchResults.length})
                              </h4>
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                {modSearchResults.map(mod => (
                                  <motion.div
                                    key={mod.id}
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    className="glass-panel-modal p-4 space-y-2"
                                  >
                                    <div className="flex items-start justify-between">
                                      <div className="flex-1">
                                        <h5 className="font-medium text-white text-sm">{mod.title}</h5>
                                        <p className="text-xs text-white/60 line-clamp-2">{mod.description}</p>
                                      </div>
                                      <motion.button
                                        whileHover={{ scale: 1.1 }}
                                        whileTap={{ scale: 0.9 }}
                                        onClick={() => addModToInstance(mod)}
                                        className="glass-button !bg-green-500/10 text-white !text-xs !px-2 !py-1"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </motion.button>
                                    </div>
                                    <div className="flex items-center gap-2 text-xs text-white/50">
                                      <Star className="w-3 h-3" />
                                      {mod.downloads?.toLocaleString() || 0}
                                      <Tag className="w-3 h-3" />
                                      {mod.categories?.join(', ') || t('instanceCreator.noCategory')}
                                    </div>
                                  </motion.div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Mods seleccionados */}
                          {selectedMods.length > 0 && (
                            <div className="space-y-3">
                              <h4 className="text-sm font-medium text-white/80">
                                {t('instanceCreator.selectedMods')} ({selectedMods.length})
                              </h4>
                              <div className="space-y-2">
                                {selectedMods.map(mod => (
                                  <motion.div
                                    key={mod.id}
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    className="glass-panel-modal p-3 flex items-center justify-between"
                                  >
                                    <div className="flex items-center gap-3">
                                      <Package className="w-4 h-4 text-[#84a8cf]" />
                                      <div>
                                        <div className="text-sm font-medium text-white">{mod.title}</div>
                                        <div className="text-xs text-white/60">{mod.description}</div>
                                      </div>
                                    </div>
                                    <motion.button
                                      whileHover={{ scale: 1.1 }}
                                      whileTap={{ scale: 0.9 }}
                                      onClick={() => removeModFromInstance(mod.id)}
                                      className="glass-button !bg-red-500/10 text-white !text-xs !px-2 !py-1"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </motion.button>
                                  </motion.div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Subida de archivos */}
                    <div className="mt-6 pt-6 border-t border-white/10">
                      <h3 className="text-md font-semibold text-white mb-4 flex items-center gap-2">
                        <Upload className="w-5 h-5 text-[#7099c4]" />
                        {t('instanceCreator.step3Title')}
                      </h3>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-white">{t('instanceCreator.modFiles')}</label>
                          <input
                            type="file"
                            multiple
                            accept=".jar"
                            onChange={onModFiles}
                            className="glass-button !bg-white/[0.08] w-full"
                          />
                          {modFiles && (
                            <div className="text-xs text-white/60">
                              {modFiles.length} {t('instanceCreator.filesSelected')}
                            </div>
                          )}
                        </div>

                        <div className="space-y-2">
                          <label className="text-sm font-medium text-white">{t('instanceCreator.configFiles')}</label>
                          <input
                            type="file"
                            multiple
                            onChange={onConfigFiles}
                            className="glass-button !bg-white/[0.08] w-full"
                          />
                          {configFiles && (
                            <div className="text-xs text-white/60">
                              {configFiles.length} {t('instanceCreator.filesSelected')}
                            </div>
                          )}
                        </div>

                        <div className="space-y-2">
                          <label className="text-sm font-medium text-white">{t('instanceCreator.assetFiles')}</label>
                          <input
                            type="file"
                            multiple
                            onChange={onAssetFiles}
                            className="glass-button !bg-white/[0.08] w-full"
                          />
                          {assetFiles && (
                            <div className="text-xs text-white/60">
                              {assetFiles.length} {t('instanceCreator.filesSelected')}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-6 pt-6 border-t border-white/10 flex gap-3">
                        <motion.button
                          whileHover={{ scale: 1.05 }}
                          whileTap={{ scale: 0.95 }}
                          onClick={finalize}
                          className="glass-button !bg-green-500/10 text-white flex items-center gap-2 px-6 py-3 font-medium"
                        >
                          <CheckCircle className="w-4 h-4" />
                          {t('instanceCreator.finalizeInstance')}
                        </motion.button>

                        <motion.button
                          whileHover={{ scale: 1.05 }}
                          whileTap={{ scale: 0.95 }}
                          onClick={createInstanceWithFiles}
                          className="glass-button !bg-blue-500/10 text-white flex items-center gap-2 px-6 py-3 font-medium"
                        >
                          <Zap className="w-4 h-4" />
                          {t('instanceCreator.createWithFiles')}
                        </motion.button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
