import ChristmasLights from './components/ChristmasLights';
import { useEffect, useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openPath } from "@tauri-apps/plugin-opener";
import { motion, AnimatePresence } from "framer-motion";
import {
    Settings as SettingsIcon,
    RefreshCw,
    Package,
    Plus,
    Search,
    Shirt,
    LayoutGrid,
    ShieldUser,
    UserStar
} from "lucide-react";
import { StaffIcon } from "./components/RoleIcons";


import "./App.css";
import ethernalLogo from "./assets/logoethernal.png";
import aplaxyHostLogo from "./assets/aplaxyhost-logo.png";
import { renderRichText } from "./utils/RichText";
import { useSkinHead } from "./utils/skinHead";
import { canUseVideo } from "./utils/renderProfile";
import Settings from "./components/Settings";
import InstanceCreator from "./components/InstanceCreator";
import InstanceList from "./components/InstanceList";
import InstanceView from "./components/InstanceView";
import ModSearchModal from "./components/ModSearchModal";
import DebugConsole from "./components/DebugConsole";
import ModManagementModal from "./components/ModManagementModal";
import UserManagement from "./components/UserManagement";
import LanguageSelector from "./components/LanguageSelector";
import Updater from "./components/Updater";
import DownloadModal from "./components/DownloadModal";
import BannedPage from "./components/BannedPage";
import DeactivatedPage from "./components/DeactivatedPage";
import Preloader from "./components/Preloader";
import SkinsManager from "./components/SkinsManager";
import NotificationPanel from "./components/NotificationPanel";
import { useLanguage } from "./contexts/LanguageContext";
import { useNotificationContext } from "./contexts/NotificationContext";
import { useCombinedInstances } from "./hooks/useCombinedInstances";
import { useDiscordRPC } from "./hooks/useDiscordRPC";
import { useHalloween } from "./utils/halloween";
import HalloweenAtmosphere from "./components/HalloweenAtmosphere";
import { CobwebSvg } from "./components/HalloweenIcons";
import { useChristmas } from "./utils/christmas";
import ChristmasAtmosphere from "./components/ChristmasAtmosphere";
import "./christmas.css";
import packageJson from "../package.json";

type InstanceCard = {
    id: string;
    name: string;
    version: string;
    fabric: boolean;
    imageUrl?: string;
    whitelist?: boolean;
    visibility?: 'public' | 'whitelist' | string;
    whitelistUsernames?: string[];
    createdBy?: string;
    minecraft_version?: string;
    fabric_loader_version?: string;
    mods_manifest?: any;
    memoryAllocation?: string | null;
    enabledResourcePacks?: string[] | null;
    blockSingleplayer?: boolean;
    disableModsSingleplayer?: boolean;
    captureMetadataEnabled?: boolean;
};

type DeviceBegin = { user_code: string; verification_uri: string; message: string; interval_secs: number; device_code: string };

// Función helper para mapear instancias de manera consistente
const mapInstance = (inst: any): InstanceCard => {
    const imageUrl = inst.image_url || inst.imageUrl || '';

    let whitelistUsernames: string[] = [];
    if (inst.whitelistUsernames) {
        whitelistUsernames = Array.isArray(inst.whitelistUsernames)
            ? inst.whitelistUsernames
            : (typeof inst.whitelistUsernames === 'string'
                ? inst.whitelistUsernames.split(',').map((s: string) => s.trim()).filter(Boolean)
                : []);
    } else if (inst.whitelist_usernames) {
        whitelistUsernames = Array.isArray(inst.whitelist_usernames)
            ? inst.whitelist_usernames
            : (typeof inst.whitelist_usernames === 'string'
                ? inst.whitelist_usernames.split(',').map((s: string) => s.trim()).filter(Boolean)
                : []);
    }

    const { image_url, ...rest } = inst;
    return {
        ...rest,
        imageUrl: imageUrl,
        whitelistUsernames: whitelistUsernames,
        visibility: inst.visibility || (inst.whitelist ? 'whitelist' : 'public'),
        memoryAllocation: inst.memoryAllocation || inst.memory_allocation || null,
        enabledResourcePacks: inst.enabledResourcePacks || inst.enabled_resource_packs || (inst.enabledResourcePacks || null),
        blockSingleplayer: !!(inst.blockSingleplayer ?? inst.block_singleplayer),
        disableModsSingleplayer: !!(inst.disableModsSingleplayer ?? inst.disable_mods_singleplayer),
        captureMetadataEnabled: inst.captureMetadataEnabled ?? inst.capture_metadata_enabled ?? true
    };
};

// Función helper para abrir URLs externas en Tauri o Navegador
const openExternalUrl = async (url: string) => {
    if (!url) return;
    try { await invoke('open_url', { url }); }
    catch {
        try { await openPath(url); }
        catch {
            try { await invoke('plugin:opener|open_path', { path: url }); }
            catch {
                try { await invoke('plugin:shell|open', { path: url }); }
                catch { window.open(url, '_blank'); }
            }
        }
    }
};

function App() {
    const { t, language, changeLanguage, saveLanguage } = useLanguage();
    const { notifications, removeNotification, addNotification } = useNotificationContext();
    const { instances: combinedInstances, loadInstances: loadCombinedInstances } = useCombinedInstances();
    const discordRPC = useDiscordRPC();
    const { isHalloween } = useHalloween();
    const { isChristmas } = useChristmas();
    const [instances, setInstances] = useState<InstanceCard[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterMode, setFilterMode] = useState<'all' | 'whitelisted' | 'not-whitelisted'>('all');
    const [_isInitializing, setIsInitializing] = useState(true);
    const [isCheckingUpdates, setIsCheckingUpdates] = useState(true);
    const slideshowMedia = (Object.values(import.meta.glob("/src/assets/login-slideshow/*.{png,jpg,jpeg,webp,svg,mp4,webm,ogg}", { eager: true, import: 'default' })) as string[])
        .filter((src) => canUseVideo() || !/\.(mp4|webm|ogg)$/i.test(src));
    const [currentImageIndex, setCurrentImageIndex] = useState(0);

    useEffect(() => {
        if (slideshowMedia.length <= 1) return;
        const interval = setInterval(() => {
            setCurrentImageIndex((prev) => (prev + 1) % slideshowMedia.length);
        }, 8000);
        return () => clearInterval(interval);
    }, [slideshowMedia.length]);

    const [user, setUser] = useState<null | {
        gamertag: string;
        uuid: string;
        role?: string;
        permissions?: {
            can_create_instances: boolean;
            can_manage_users: boolean;
        };
    }>(null);
    const [error, setError] = useState<string | null>(null);
    const [device, setDevice] = useState<DeviceBegin | null>(null);
    const [authLoading, setAuthLoading] = useState(false);
    const [_isStaff, setIsStaff] = useState(false);
    const [_menuOpen, setMenuOpen] = useState(false);
    const [isRefreshingInstances, setIsRefreshingInstances] = useState(false);
    const [currentPage, setCurrentPage] = useState<'instances' | 'create' | 'settings' | 'skins' | 'userManagement'>(() => {
        const savedPage = localStorage.getItem('ethernal.currentPage') as 'instances' | 'create' | 'settings' | 'skins' | 'userManagement' | 'capesManagement';
        // 'capesManagement' fue movido a la web; redirigimos legacy savedPage a instances.
        if (savedPage === 'capesManagement') return 'instances';
        return savedPage || 'instances';
    });
    // Keep-alive de Skins: una vez que se visita Skins, mantenemos el componente
    // MONTADO (oculto con CSS cuando no es la página activa) en vez de
    // desmontarlo. Así el visor 3D de three.js NO se destruye y recrea cada vez
    // que entrás/salís → se acabó el "refresco" del modelo al volver a Skins.
    const [skinsEverVisited, setSkinsEverVisited] = useState(false);
    useEffect(() => {
        if (currentPage === 'skins') setSkinsEverVisited(true);
    }, [currentPage]);
    const [showLanguageSelector, setShowLanguageSelector] = useState(false);
    const [showCreateInstanceModal, setShowCreateInstanceModal] = useState(false);
    const [selectedInstance, setSelectedInstance] = useState<InstanceCard | null>(null);
    const [cardPosition, setCardPosition] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
    const [avatarKey, setAvatarKey] = useState(Date.now());
    // Cabeza del header renderada por NOSOTROS desde la skin fresca (utils/skinHead),
    // así no dependemos de crafatar (caído) ni del caché stale de mc-heads/avatar.
    const headDataUrl = useSkinHead(user?.uuid || '', user?.gamertag || '', 64, avatarKey);


    // Estados para modales globales
    const [editingInstance, setEditingInstance] = useState<any | null>(null);
    const [modSearchInstance, setModSearchInstance] = useState<any | null>(null);
    const [showModManagement, setShowModManagement] = useState(false);
    const [modManagementInstance, setModManagementInstance] = useState<any | null>(null);

    // Estados para el modal de descarga
    const [showDownloadModal, setShowDownloadModal] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState(0);
    const [downloadStatus, setDownloadStatus] = useState<'downloading' | 'completed' | 'error'>('downloading');
    const [downloadMessage, setDownloadMessage] = useState('');
    const [canCloseDownloadModal, setCanCloseDownloadModal] = useState(false);
    const [downloadingInstanceData, setDownloadingInstanceData] = useState<InstanceCard | null>(null);

    const [runningInstances, setRunningInstances] = useState<Set<string>>(new Set());

    // Estados para el sistema de baneo
    const [isBanned, setIsBanned] = useState(false);
    const [banInfo, setBanInfo] = useState<{
        ban_reason?: string;
        banned_at?: string;
        banned_by?: string;
    } | null>(null);

    const getServerUrl = () => {
        const envUrl = (import.meta as any).env?.VITE_SERVER_URL || "https://api.ethernalstudios.com";
        if (envUrl.includes('localhost') || envUrl.includes('127.0.0.1')) {
            return "https://api.ethernalstudios.com";
        }
        return envUrl;
    };
    const SERVER = getServerUrl();
    // Microsoft access token — se carga desde el backend Rust al haber sesión.
    // Es lo que el server valida ahora contra Mojang para autenticar requests.
    const [accessToken, setAccessToken] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        if (!user) {
            setAccessToken(null);
            return;
        }
        (async () => {
            try {
                const tok = await invoke<string | null>('get_access_token');
                if (!cancelled) setAccessToken(tok || null);
            } catch (e) {
                console.warn('[auth] no se pudo obtener access token:', e);
            }
        })();
        return () => { cancelled = true; };
    }, [user?.gamertag, user?.uuid]);

    const staffHeaders = (): Record<string, string> => {
        const headers: Record<string, string> = {};
        if (user?.gamertag) {
            headers["x-staff"] = user.gamertag;
        }
        if (user?.uuid) {
            headers["x-user-uuid"] = user.uuid;
        }
        if (accessToken) {
            headers["Authorization"] = `Bearer ${accessToken}`;
        }
        return headers;
    };

    const checkBanStatus = useCallback(async () => {
        try {
            const banInfo = await invoke("check_user_ban_status") as {
                ban_reason?: string;
                banned_at?: string;
                banned_by?: string;
            } | null;

            if (banInfo) {
                console.log('🚫 Usuario baneado detectado:', banInfo);
                setIsBanned(true);
                setBanInfo(banInfo);
            } else {
                setIsBanned(false);
                setBanInfo(null);
            }
        } catch (error) {
            console.error('Error verificando estado de baneo:', error);
            setIsBanned(false);
            setBanInfo(null);
        }
    }, [invoke]);

    const openMsLoginWindow = async (url: string) => {
        // Linux/webkit2gtk: crear WebviewWindow extras es flaky — la ventana
        // queda en blanco, no enfoca, o falla silenciosa SIN emitir
        // tauri://error (entonces el fallback nunca dispara y el user queda
        // colgado esperando un popup que nunca llega). En vez de pelear con
        // eso, vamos directo al navegador del sistema, que SIEMPRE funciona
        // y donde el flow de device-code de Microsoft está pensado para
        // funcionar. La pantalla del launcher YA muestra el código y el
        // link como fallback, así que UX-wise no se pierde nada.
        const isLinux = typeof navigator !== 'undefined' && /linux/i.test(navigator.userAgent || '');
        if (isLinux) {
            try { await invoke('open_url', { url }); return; }
            catch {
                try { await openPath(url); return; }
                catch {
                    try { await invoke('plugin:opener|open_path', { path: url }); return; }
                    catch {
                        try { await invoke('plugin:shell|open', { path: url }); return; }
                        catch { window.open(url, '_blank'); return; }
                    }
                }
            }
        }

        // Cierra la ventana previa si existía (ej. si el usuario reintenta)
        try {
            const existing = await WebviewWindow.getByLabel('ms-login');
            if (existing) await existing.close();
        } catch { /* ignore */ }

        try {
            const win = new WebviewWindow('ms-login', {
                url,
                title: 'Sign in with Microsoft',
                width: 520,
                height: 720,
                center: true,
                resizable: true,
                decorations: true,
                alwaysOnTop: true,
                focus: true,
                parent: 'main',
            });
            win.once('tauri://error', (e) => {
                console.error('No se pudo abrir la ventana embebida de Microsoft:', e);
                // Fallback al navegador del sistema
                invoke('open_url', { url }).catch(() => {
                    openPath(url).catch(() => window.open(url, '_blank'));
                });
            });
        } catch (err) {
            console.error('Error creando WebviewWindow:', err);
            try { await invoke('open_url', { url }); }
            catch {
                try { await openPath(url); } catch { window.open(url, '_blank'); }
            }
        }
    };

    // Cierra la ventana popup de Microsoft con varios fallbacks por si alguno falla
    const closeMsLoginWindow = async () => {
        // 1. Intento principal: WebviewWindow.getByLabel + .close()
        try {
            const w = await WebviewWindow.getByLabel('ms-login');
            if (w) {
                await w.close();
                console.log('[auth] ventana de Microsoft cerrada vía WebviewWindow');
                return;
            }
        } catch (e) {
            console.warn('[auth] WebviewWindow.close() falló:', e);
        }

        // 2. Fallback: invocar al plugin window directamente
        try {
            await invoke('plugin:webview|close', { label: 'ms-login' });
            console.log('[auth] ventana cerrada vía plugin invoke');
            return;
        } catch (e) {
            console.warn('[auth] plugin:webview|close falló:', e);
        }

        // 3. Fallback final: enviar evento que el listener interno de la ventana atrapa
        try {
            const w = await WebviewWindow.getByLabel('ms-login');
            if (w) await w.destroy();
        } catch (e) {
            console.warn('[auth] destroy() falló:', e);
        }
    };

    // Polla auth_poll en background. El backend hace el long-polling internamente
    // (espera hasta que el usuario complete el login en MS, hasta 10 min).
    // Cuando resuelva exitosamente, redirige automático sin necesidad de clic.
    const pollAuth = async (deviceCode: string) => {
        try {
            const profile = (await invoke("auth_poll", { payload: { device_code: deviceCode } })) as {
                gamertag: string;
                uuid: string;
                role?: string;
                permissions?: {
                    can_create_instances: boolean;
                    can_manage_users: boolean;
                };
            };

            // Cerrar la ventana embebida de Microsoft INMEDIATAMENTE al detectar éxito,
            // antes de cambios de estado que puedan disparar re-renders.
            await closeMsLoginWindow();

            setUser(profile);
            setDevice(null);
            setMenuOpen(false);

            await checkBanStatus();
        } catch (e: any) {
            const errorStr = e?.toString?.() || "";
            let friendlyError = "";

            if (errorStr.toLowerCase().includes("ownership") || errorStr.toLowerCase().includes("not own") || errorStr.toLowerCase().includes("game")) {
                friendlyError = "Minecraft Java Edition was not found on this account. Make sure you logged in with the correct email.";
            } else if (errorStr.toLowerCase().includes("xbox") || errorStr.toLowerCase().includes("profile") || errorStr.toLowerCase().includes("xsts")) {
                friendlyError = "Xbox Profile missing or restricted. You might need to create a Gamertag or adjust Family settings.";
            } else if (errorStr.toLowerCase().includes("expired") || errorStr.toLowerCase().includes("timeout")) {
                friendlyError = "The login session expired. Please go back and generate a new code.";
            } else if (errorStr.toLowerCase().includes("pending")) {
                friendlyError = "You haven't completed the login in your browser yet. Enter the code first!";
            } else {
                friendlyError = `Authentication failed: ${errorStr}`;
            }

            setError(friendlyError);
        }
    };

    const onLogin = async () => {
        setError(null);
        setAuthLoading(true);
        try {
            const device = (await invoke("auth_begin")) as { user_code: string; verification_uri: string; message: string; interval_secs: number; device_code: string };
            setDevice(device);
            setAuthLoading(false);

            // Copiar el código al portapapeles para que el usuario solo pegue.
            try {
                await navigator.clipboard.writeText(device.user_code);
            } catch (clipErr) {
                console.warn('No se pudo copiar el código al portapapeles:', clipErr);
            }

            // Abrir Microsoft en una ventana popup embebida arriba del launcher.
            await openMsLoginWindow(device.verification_uri);

            // Disparar polling automático: cuando el usuario complete el login en MS,
            // el backend resolverá auth_poll y redirigirá sin necesidad de presionar nada.
            // Lo hacemos sin await para no bloquear este handler.
            void pollAuth(device.device_code);
        } catch (e: any) {
            setError(e?.toString?.() || "No se pudo iniciar autenticación");
            console.error(e);
            setAuthLoading(false);
        }
    };

    // Wrapper para el botón manual "I've entered the code" — sigue disponible como fallback
    const onConfirmLogin = async () => {
        if (!device) return;
        await pollAuth(device.device_code);
    };

    const onLogout = async () => {
        try {
            await invoke("clear_auth_session");
            setUser(null);
            setMenuOpen(false);
            setIsBanned(false);
            setBanInfo(null);
            localStorage.removeItem('ethernal.userCapes');
            localStorage.removeItem('ethernal.userCapes.timestamp');
        } catch (error) {
            console.error('Error cerrando sesión:', error);
            setUser(null);
            setMenuOpen(false);
            setIsBanned(false);
            setBanInfo(null);
            localStorage.removeItem('ethernal.userCapes');
            localStorage.removeItem('ethernal.userCapes.timestamp');
        }
    };

    useEffect(() => {
        const root = document.documentElement;
        const body = document.body;

        body.classList.add('no-animations');
        body.style.background = '';
        body.style.backgroundSize = '';
        body.style.animation = '';

        root.style.setProperty('--theme-bg-radial1', 'transparent');
        root.style.setProperty('--theme-bg-radial2', 'transparent');
        root.style.setProperty('--theme-bg-main1', '#000000');
        root.style.setProperty('--theme-bg-main2', '#050505');
        body.style.setProperty('--theme-bg-radial1', 'transparent');
        body.style.setProperty('--theme-bg-radial2', 'transparent');
        body.style.setProperty('--theme-bg-main1', '#000000');
        body.style.setProperty('--theme-bg-main2', '#050505');
    }, []);

    useEffect(() => {
        const checkUpdates = async () => {
            try {
            } catch (error) {
            } finally {
                setIsCheckingUpdates(false);
            }
        };
        checkUpdates();
    }, []);

    useEffect(() => {
        if (isCheckingUpdates) return;

        const checkExistingSession = async () => {
            try {
                const raw = localStorage.getItem('ethernal.user');
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed?.gamertag && parsed?.uuid) {
                        try {
                            const currentProfile = await invoke("get_current_profile") as any;
                            if (currentProfile) {
                                setUser(currentProfile);
                                await checkBanStatus();
                                setIsInitializing(false);
                                return;
                            }
                        } catch (e) {
                            localStorage.removeItem('ethernal.user');
                        }
                    }
                }

                try {
                    const currentProfile = await invoke("get_current_profile") as any;
                    if (currentProfile) {
                        setUser(currentProfile);
                        await checkBanStatus();
                        setIsInitializing(false);
                        return;
                    }
                } catch (e) { }

                try {
                    await invoke("initialize_auth_state_command");
                    const authState = await invoke("get_current_profile") as any;
                    if (authState) {
                        setUser(authState);
                        await checkBanStatus();
                        setIsInitializing(false);
                        return;
                    }
                } catch (e) { }

                const isFirstTime = !localStorage.getItem('ethernal.language');
                if (isFirstTime) {
                    setShowLanguageSelector(true);
                    setIsInitializing(false);
                    return;
                }

                setIsInitializing(false);
            } catch (error) {
                console.error('Error verificando sesión existente:', error);
                setIsInitializing(false);
            }
        };

        checkExistingSession();
    }, [isCheckingUpdates, checkBanStatus]);

    useEffect(() => {
        if (discordRPC.isConnected) {
            discordRPC.setLauncherState("On the Main Menu");
        }
    }, [discordRPC.isConnected, discordRPC.setLauncherState]);

    useEffect(() => {
        if (runningInstances.size === 0) return;

        const checkInstances = async () => {
            const stillRunning = new Set<string>();
            for (const instanceId of runningInstances) {
                try {
                    const isRunning = await invoke<boolean>("check_instance_running", { instanceId });
                    if (isRunning) stillRunning.add(instanceId);
                } catch (error) {
                    console.error(`Error verificando instancia ${instanceId}:`, error);
                }
            }

            if (stillRunning.size !== runningInstances.size) {
                setRunningInstances(stillRunning);
                if (stillRunning.size === 0) {
                    if (discordRPC.isConnected) discordRPC.setLauncherState("On the Main Menu");
                    try {
                        const appWindow = getCurrentWindow();
                        await appWindow.show();
                        await appWindow.setFocus();
                    } catch (error) {
                        console.error('Error al mostrar la ventana:', error);
                    }
                }
            }
        };

        const interval = setInterval(checkInstances, 2000);
        return () => clearInterval(interval);
    }, [runningInstances, discordRPC]);

    const handleLanguageSelected = () => {
        setShowLanguageSelector(false);
    };

    useEffect(() => {
        if (user) localStorage.setItem('ethernal.user', JSON.stringify(user));
        else localStorage.removeItem('ethernal.user');
    }, [user]);

    useEffect(() => {
        localStorage.setItem('ethernal.currentPage', currentPage);
    }, [currentPage]);

    useEffect(() => {
        const handleCustomSkinChange = () => {
            setAvatarKey(Date.now());
        };
        window.addEventListener('skinChanged', handleCustomSkinChange);
        return () => window.removeEventListener('skinChanged', handleCustomSkinChange);
    }, []);

    useEffect(() => {
        if (user) {
            const interval = setInterval(() => {
                setAvatarKey(Date.now());
            }, 300000);
            return () => clearInterval(interval);
        }
    }, [user]);

    useEffect(() => {
        const initializeUser = async () => {
            if (!user?.gamertag) return;
            try {
                loadCombinedInstances(user.gamertag, user.role);
                const updatedProfile = await invoke("refresh_user_info") as any;
                if (updatedProfile) {
                    setUser(prev => prev ? { ...prev, ...updatedProfile } : null);
                    setIsStaff(updatedProfile.permissions?.can_create_instances || false);
                }
                await checkBanStatus();
            } catch (e) {
                console.error("Error en inicialización de usuario:", e);
            }
        };

        if (user?.gamertag) {
            initializeUser();
        }
    }, [user?.gamertag, loadCombinedInstances, checkBanStatus]);

    // Heartbeat: mientras el launcher esté abierto y haya sesión, pingueamos al
    // server cada 5 min. El server tiene throttle de 30min en login_history, así
    // que solo registra cuando la IP cambia o el último registro es viejo. Esto
    // garantiza que aunque alguien deje el launcher abierto, su presencia y
    // ubicación se mantenga actualizada (detección de cambios de red, VPN, etc.).
    useEffect(() => {
        if (!user?.gamertag) return;
        const HEARTBEAT_MS = 5 * 60 * 1000; // 5 minutos

        const ping = async () => {
            try {
                const tok = await invoke<string | null>('get_access_token');
                if (!tok) return;
                await fetch(`${SERVER}/api/auth/heartbeat`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${tok}` },
                });
            } catch (e) {
                // Silencioso — no es crítico
            }
        };

        ping(); // primer ping inmediato al loguear / abrir launcher
        const id = window.setInterval(ping, HEARTBEAT_MS);
        return () => window.clearInterval(id);
    }, [user?.gamertag]);

    // Polling de estado del usuario cada 15s para detectar cambios al instante:
    // - ban / desbaneo
    // - cambio de rol (user → creator → admin)
    // - desactivación del launcher (cuando admin "cierra" el launcher = ban con reason específico)
    // Sin esto, el usuario tenía que reiniciar el launcher o Ctrl+R para que surtieran efecto.
    useEffect(() => {
        if (!user?.gamertag) return;
        const POLL_MS = 15000;

        const tick = async () => {
            try {
                const updatedProfile = await invoke('refresh_user_info') as {
                    gamertag?: string;
                    uuid?: string;
                    role?: string;
                    permissions?: { can_create_instances: boolean; can_manage_users: boolean };
                } | null;

                if (updatedProfile) {
                    setUser(prev => {
                        if (!prev) return prev;
                        const prevRole = prev.role;
                        const newRole = updatedProfile.role;
                        if (newRole && prevRole && newRole !== prevRole) {
                            addNotification({
                                title: t('app.roleUpdatedTitle') || 'Role updated',
                                text: (t('app.roleUpdatedText') || 'Your role is now {role}').replace('{role}', newRole),
                                type: 'info',
                            });
                        }
                        return { ...prev, ...updatedProfile };
                    });
                    if (updatedProfile.permissions?.can_create_instances !== undefined) {
                        setIsStaff(updatedProfile.permissions.can_create_instances);
                    }
                }
            } catch (e) {
                // Silencioso — la próxima iteración reintentará
                console.warn('[poll user-status] error refrescando perfil:', e);
            }

            try {
                await checkBanStatus();
            } catch (e) {
                console.warn('[poll user-status] error checkBanStatus:', e);
            }
        };

        const id = window.setInterval(tick, POLL_MS);
        return () => window.clearInterval(id);
    }, [user?.gamertag, checkBanStatus, addNotification, t]);

    useEffect(() => {
        if (combinedInstances && Array.isArray(combinedInstances)) {
            const mapped = combinedInstances.map(mapInstance);
            setInstances(mapped);
        }
    }, [combinedInstances]);

    useEffect(() => {
        if (currentPage === 'instances' && user?.gamertag) {
            loadCombinedInstances(user.gamertag, user?.role);
        }
    }, [currentPage, user?.gamertag, loadCombinedInstances]);

    useEffect(() => {
        const handleKeyDown = async (e: KeyboardEvent) => {
            if (e.ctrlKey && e.key.toLowerCase() === 'u') {
                if (user?.role === 'admin' && user?.gamertag) {
                    e.preventDefault();
                    try {
                        // Comando Rust: refresca el token MC (puede estar expirado) y hace
                        // el DELETE con el Bearer fresco. Reemplaza el fetch directo, que
                        // mandaba un token stale → 401 → el atajo "no hacía nada".
                        await invoke('admin_self_unban');
                        addNotification({ title: t('app.autoUnbanTitle'), text: t('app.autoUnbanSuccess'), type: 'success' });
                        await checkBanStatus();
                    } catch (err) {
                        // Antes fallaba en SILENCIO. Ahora el admin ve el motivo (401 token,
                        // 403 no-admin, red, etc.).
                        const msg = typeof err === 'string' ? err : (err as any)?.message || String(err);
                        addNotification({
                            title: t('app.autoUnbanTitle'),
                            text: msg.includes('401')
                                ? 'Sesión expirada — cierra sesión, vuelve a iniciar y reintenta.'
                                : `No se pudo desbanear: ${msg}`,
                            type: 'error'
                        });
                    }
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [user, SERVER, staffHeaders, addNotification, checkBanStatus]);

    // El onLogout se ha movido arriba de los efectos

    // Función para manejar el play desde InstanceView
    const handlePlayInstance = async (instance: InstanceCard) => {
        let aborted = false;
        let unlisten: (() => void) | undefined;
        let launchAnim: number | undefined;
        const stopLaunchAnim = () => {
            if (launchAnim !== undefined) {
                window.clearInterval(launchAnim);
                launchAnim = undefined;
            }
        };
        const onAbort = () => {
            aborted = true;
            stopLaunchAnim();
            unlisten?.();
            unlisten = undefined;
        };
        window.addEventListener('launch-aborted', onAbort);
        try {
            setDownloadingInstanceData(instance);
            setShowDownloadModal(true);
            setCanCloseDownloadModal(false);
            setDownloadProgress(0);
            setDownloadStatus('downloading');
            setDownloadMessage(t('instanceList.startingDownload'));
            console.log(`🚀 [Installation] Iniciando instalación para: ${instance.name} (${instance.id})`);

            // Verificación silenciosa de primera vez + servidor (no toca la barra).
            // La barra solo refleja eventos reales del backend, sin pasos falsos.
            invoke('check_instance_first_time', { instanceId: instance.id }).catch(() => { });
            fetch(`${SERVER}/api/health`, { method: 'GET', headers: { ...staffHeaders() } }).catch(() => { });

            // Una sola barra para TODO el launch, repartida por porciones de tiempo real:
            //   00-05  setup inicial (sin eventos)
            //   05-65  descarga de mods/configs (struct backend, percent real)
            //   65-72  verificación cliente jar (string legacy)
            //   72-80  iniciando entorno Java (string legacy)
            //   80-97  "Lanzando Minecraft" + arranque JVM real (animación gradual
            //          porque la JVM es opaca y no emite progreso interno)
            //   100    launch_instance retorna OK (Minecraft confirmado vivo)
            // (Declarado afuera del try interno para que el catch pueda llamar stopLaunchAnim.)
            let lastUiPct = 0;
            const bumpTo = (target: number) => {
                if (aborted) return;
                if (target > lastUiPct) {
                    lastUiPct = target;
                    setDownloadProgress(target);
                }
            };
            const startLaunchAnimation = () => {
                if (aborted || launchAnim) return;
                // Sube 1% cada ~500ms hasta 97. Estimación realista del arranque JVM
                // (asset loading, mixin transform, mod init, world create...). Si Minecraft
                // arranca antes, el cleanup del invoke salta a 100% directo.
                launchAnim = window.setInterval(() => {
                    if (aborted) { stopLaunchAnim(); return; }
                    if (lastUiPct < 97) bumpTo(lastUiPct + 1);
                    else { window.clearInterval(launchAnim!); launchAnim = undefined; }
                }, 500);
            };
            try {
                unlisten = await listen<unknown>('download-progress', (event) => {
                    if (aborted) return;
                    const p: any = event.payload;
                    if (p && typeof p === 'object') {
                        // Struct con percent real de descarga (0-100) → UI 5-65
                        const realPct = typeof p.percent === 'number' && !isNaN(p.percent) ? p.percent : 0;
                        const uiPct = 5 + Math.round(realPct * 0.60);
                        const msgBase = typeof p.message === 'string' ? p.message : '';
                        let display = msgBase;
                        if (typeof p.total === 'number' && p.total > 0 && typeof p.current === 'number') {
                            const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
                            display = `${msgBase} (${mb(p.current)}/${mb(p.total)} MB)`;
                        }
                        bumpTo(uiPct);
                        setDownloadMessage(display);
                        console.log(`[Install] [${p.stage || '-'}] real=${realPct}% ui=${uiPct}% ${msgBase}`);
                    } else {
                        // String legacy: actualizar texto siempre, mover la barra solo si
                        // identificamos la fase. El (X%) interno del mensaje NO se interpreta.
                        const text = typeof p === 'string' ? p : String(p ?? '');
                        if (!text) return;
                        setDownloadMessage(text);
                        const low = text.toLowerCase();
                        if (low.includes('lanzando minecraft') || low.includes('launching minecraft')) {
                            bumpTo(80);
                            startLaunchAnimation();
                        } else if (low.includes('java') || low.includes('jvm') || low.includes('runtime')) {
                            bumpTo(72);
                        } else if (low.includes('client') && (low.includes('verif') || low.includes('jar'))) {
                            bumpTo(65);
                        }
                        console.log(`[Install] [legacy] ${text}`);
                    }
                });

                if (aborted) return;
                const launchResult = await invoke('launch_instance', {
                    instanceId: instance.id,
                    version: instance.version,
                    useFabric: instance.fabric,
                    memoryMB: instance.memoryAllocation ? parseInt(instance.memoryAllocation) || 4096 : 4096
                });

                // Dejar de escuchar una vez que termina el lanzamiento
                unlisten?.();
                unlisten = undefined;
                stopLaunchAnim();
                if (aborted) return;

                console.log('✅ [Installation] Resultado del lanzamiento:', launchResult);

                // Verificar que el lanzamiento fue exitoso
                if (launchResult && typeof launchResult === 'string' && launchResult.includes('launched:')) {
                    try {
                        const saved = localStorage.getItem('ethernal.lastPlayedMap');
                        const map = saved ? JSON.parse(saved) : {};
                        map[instance.id] = Date.now();
                        localStorage.setItem('ethernal.lastPlayedMap', JSON.stringify(map));
                    } catch (e) {
                        console.error('Error saving last played in App.tsx:', e);
                    }

                    setDownloadProgress(100);
                    setDownloadStatus('completed');
                    setCanCloseDownloadModal(true);
                    setDownloadMessage(t('instanceList.minecraftStartedSuccessfully'));

                    // Marcar la instancia como ejecutándose
                    setRunningInstances(prev => new Set([...prev, instance.id]));

                    // Actualizar Discord RPC
                    if (discordRPC.isConnected) {
                        discordRPC.setPlayingState(instance.name, instance.version || '1.20.2');
                    }

                    // Refrescar la lista de instancias para mostrar cambios
                    loadCombinedInstances(user?.gamertag, user?.role);

                    // Verificar si se debe cerrar el launcher al lanzar
                    const closeOnLaunch = localStorage.getItem('ethernal.closeOnLaunch');
                    const shouldClose = closeOnLaunch ? JSON.parse(closeOnLaunch) : false;


                    // Esperar un poco más para que el usuario vea el mensaje de éxito y luego ocultar
                    setTimeout(async () => {
                        setShowDownloadModal(false);
                        setDownloadProgress(0);
                        setDownloadStatus('downloading');
                        setDownloadMessage('');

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
                setDownloadProgress(0);
                setDownloadStatus('error');
                setDownloadMessage(`${t('instanceList.errorLaunchingMinecraft')}: ${launchError.toString()}`);

                // Cerrar la barra de progreso después de mostrar el error
                setTimeout(() => {
                    setShowDownloadModal(false);
                    setDownloadProgress(0);
                    setDownloadStatus('downloading');
                    setDownloadMessage('');
                }, 3000);
            }
        } catch (error: any) {
            if (aborted) return;
            // Si llegamos aquí es por un error antes del setup del launch — la
            // animación de launch ni siquiera empezó, así que no hay cleanup.
            console.error('Error general en handlePlayInstance:', error);
            setDownloadProgress(0);
            setDownloadStatus('error');
            setDownloadMessage(`Error: ${error.toString()}`);

            setTimeout(() => {
                setShowDownloadModal(false);
                setDownloadProgress(0);
                setDownloadStatus('downloading');
                setDownloadMessage('');
            }, 3000);
        } finally {
            stopLaunchAnim();
            unlisten?.();
            window.removeEventListener('launch-aborted', onAbort);
        }
    };

    // Función para manejar los ajustes desde InstanceView
    const handleInstanceSettings = () => {
        setSelectedInstance(null);
        setCurrentPage('settings');
        localStorage.setItem('ethernal.currentPage', 'settings');
    };

    return (
        <div className="h-screen flex flex-col text-white animate-fade-in-up relative overflow-hidden bg-no-animation bg-[#0e0e10] isolate">
            {/* Capa ambiental del glassmorphism.
                Sin algo detrás, `backdrop-filter` no desenfoca nada y el cristal
                es invisible. El fondo se genera entero en CSS (ver `.app-ambient`
                en index.css), así que no hay imagen que cargar ni que dependa de
                qué instancias tenga cada usuario.
                Se apaga sola en `html.low-effects` (compositing por CPU). */}
            <div className="app-ambient" aria-hidden="true" />
            {isHalloween && <HalloweenAtmosphere />}
            {isChristmas && <ChristmasAtmosphere />}
            {/* Vista de instancia seleccionada */}
            <AnimatePresence>
                {selectedInstance && user && (
                    <InstanceView
                        instance={selectedInstance}
                        allInstances={instances}
                        user={user}
                        cardPosition={cardPosition}
                        onBack={() => {
                            setSelectedInstance(null);
                            setCardPosition(null);
                            if (user?.gamertag) {
                                loadCombinedInstances(user.gamertag, user?.role);
                            }
                        }}
                        onPlay={() => handlePlayInstance(selectedInstance)}
                        onSettings={handleInstanceSettings}
                        onOpenModSearch={setModSearchInstance}
                        onOpenModManagement={(instance) => {
                            setModManagementInstance(instance);
                            setShowModManagement(true);
                        }}
                        onInstanceChange={(newInstance) => {
                            const updatedInstance = newInstance as InstanceCard;
                            setSelectedInstance(updatedInstance);
                            setCardPosition(null);
                            setInstances(prev => prev.map(inst =>
                                inst.id === updatedInstance.id
                                    ? {
                                        ...inst,
                                        memoryAllocation: updatedInstance.memoryAllocation,
                                        blockSingleplayer: updatedInstance.blockSingleplayer,
                                        disableModsSingleplayer: updatedInstance.disableModsSingleplayer,
                                        captureMetadataEnabled: updatedInstance.captureMetadataEnabled
                                    }
                                    : inst
                            ));
                        }}
                        server={SERVER}
                        staffHeaders={staffHeaders()}
                        userRole={user?.role}
                        onShowDownloadModal={(show, progress, status, message, instanceId) => {
                            setShowDownloadModal(show);
                            setDownloadProgress(progress);
                            setDownloadStatus(status);
                            setDownloadMessage(message);
                            if (instanceId) {
                                const instance = instances.find(i => i.id === instanceId);
                                if (instance) setDownloadingInstanceData(instance);
                            }
                        }}
                        onInstanceLaunched={(instanceId) => {
                            setRunningInstances(prev => new Set([...prev, instanceId]));
                        }}
                        launchBusy={showDownloadModal}
                    />
                )}
            </AnimatePresence>


            {/* Updater que se muestra solo si hay actualizaciones disponibles */}
            {!isCheckingUpdates && (
                <Updater
                    onUpdateComplete={() => setIsCheckingUpdates(false)}
                    onSkipUpdate={() => setIsCheckingUpdates(false)}
                />
            )}

            {_isInitializing ? (
                <Preloader isLoading={true} />
            ) : showLanguageSelector ? (
                <LanguageSelector onLanguageSelected={handleLanguageSelected} />
            ) : isBanned && banInfo ? (
                banInfo.ban_reason === "No hay eventos Disponibles" ? (
                    <DeactivatedPage user={user} serverUrl={SERVER} />
                ) : (
                    <BannedPage
                        banReason={banInfo.ban_reason}
                        bannedAt={banInfo.banned_at}
                        bannedBy={banInfo.banned_by}
                        user={user}
                        serverUrl={SERVER}
                    />
                )
            ) : !user ? (
                <div className="fixed inset-0 h-screen w-screen bg-[#0e0e10] flex select-none overflow-hidden z-[9999] font-sans">
                    {/* El login va siempre en negro, también cuando la temática de Halloween está activa. */}
                    {/* Halo radial muy sutil desde arriba-izquierda */}
                    <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_15%_-10%,rgba(255,255,255,0.05),transparent_55%)]" />
                    {/* Vignette desde abajo-derecha */}
                    <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_100%_100%,rgba(0,0,0,0.6),transparent_60%)]" />
                    {/* Línea horizontal de acento muy tenue */}
                    <div className="absolute top-0 left-0 right-0 h-px pointer-events-none bg-gradient-to-r from-transparent via-white/10 to-transparent" />

                    {/* Lado izquierdo: Slideshow y mensaje de bienvenida */}
                    <div className="flex-[2] lg:flex-[2.5] flex flex-col relative overflow-hidden min-w-[50%]">
                        {/* Background Slideshow */}
                        <div className="absolute inset-0 z-0">
                            <AnimatePresence mode="wait">
                                {(() => {
                                    const currentMedia = slideshowMedia[currentImageIndex];
                                    if (!currentMedia) return null;
                                    const isVideo = currentMedia.match(/\.(mp4|webm|ogg)$/i);

                                    return (
                                        <motion.div
                                            key={currentImageIndex}
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                            transition={{ duration: 1.5 }}
                                            className="absolute inset-0"
                                        >
                                            {isVideo ? (
                                                <video
                                                    src={currentMedia}
                                                    className="w-full h-full object-cover"
                                                    style={{ filter: 'brightness(0.6)' }}
                                                    autoPlay
                                                    muted
                                                    loop
                                                    playsInline
                                                />
                                            ) : (
                                                <img
                                                    src={currentMedia}
                                                    alt=""
                                                    draggable={false}
                                                    className="w-full h-full object-cover select-none"
                                                    style={{ filter: 'brightness(0.6)', imageRendering: 'auto' }}
                                                />
                                            )}
                                        </motion.div>
                                    );
                                })()}
                            </AnimatePresence>
                            {/* Overlay para mejorar legibilidad */}
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/60" />
                        </div>

                        <div className="relative z-10 flex flex-col justify-center items-center h-full p-12 lg:p-16">
                            {/* Center: Welcome text */}
                            <div className="flex flex-col gap-6 max-w-2xl items-center text-center">

                                <motion.h1
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.7, duration: 0.8 }}
                                    className="text-6xl lg:text-7xl font-bold text-white leading-[1] tracking-tight drop-shadow-2xl text-center"
                                >
                                    {renderRichText(t('auth.slideshow_title'))}
                                </motion.h1>
                                <motion.p
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    transition={{ delay: 1, duration: 1 }}
                                    className="text-lg text-white/70 leading-relaxed max-w-md drop-shadow-md text-center mx-auto"
                                >
                                    {t('auth.slideshow_description')}
                                </motion.p>
                            </div>
                        </div>
                        {/* Línea de división estilizada */}
                        <div className="absolute top-0 right-0 bottom-0 w-px bg-gradient-to-b from-transparent via-white/10 to-transparent" />
                    </div>

                    {/* Lado derecho: autenticación */}
                    <div className="flex-1 flex flex-col items-center justify-center p-8 lg:p-16 relative min-w-[350px] shrink-0">
                        {/* Redes Sociales: posicionado absoluto arriba de Powered by */}
                        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 flex items-center justify-center gap-5">
                            <a
                                href="https://x.com/EthernalDevs"
                                onClick={(e) => { e.preventDefault(); openExternalUrl(e.currentTarget.href); }}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="!text-white/40 hover:!text-white transition-colors p-1"
                                title="X (Twitter)"
                            >
                                <svg viewBox="0 0 24 24" fill="currentColor" className="w-4.5 h-4.5">
                                    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                                </svg>
                            </a>
                            <a
                                href="https://discord.gg/RbGN7dzBPV"
                                onClick={(e) => { e.preventDefault(); openExternalUrl(e.currentTarget.href); }}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="!text-white/40 hover:!text-white transition-colors p-1"
                                title="Discord"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" className="bi bi-discord" viewBox="0 0 16 16">
                                    <path d="M13.545 2.907a13.2 13.2 0 0 0-3.257-1.011.05.05 0 0 0-.052.025c-.141.25-.297.577-.406.833a12.2 12.2 0 0 0-3.658 0 8 8 0 0 0-.412-.833.05.05 0 0 0-.052-.025c-1.125.194-2.22.534-3.257 1.011a.04.04 0 0 0-.021.018C.356 6.024-.213 9.047.066 12.032q.003.022.021.037a13.3 13.3 0 0 0 3.995 2.02.05.05 0 0 0 .056-.019q.463-.63.818-1.329a.05.05 0 0 0-.01-.059l-.018-.011a9 9 0 0 1-1.248-.595.05.05 0 0 1-.02-.066l.015-.019q.127-.095.248-.195a.05.05 0 0 1 .051-.007c2.619 1.196 5.454 1.196 8.041 0a.05.05 0 0 1 .053.007q.121.1.248.195a.05.05 0 0 1-.004.085 8 8 0 0 1-1.249.594.05.05 0 0 0-.03.03.05.05 0 0 0 .003.041c.24.465.515.909.817 1.329a.05.05 0 0 0 .056.019 13.2 13.2 0 0 0 4.001-2.02.05.05 0 0 0 .021-.037c.334-3.451-.559-6.449-2.366-9.106a.03.03 0 0 0-.02-.019m-8.198 7.307c-.789 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.45.73 1.438 1.613 0 .888-.637 1.612-1.438 1.612m5.316 0c-.788 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.451.73 1.438 1.613 0 .888-.631 1.612-1.438 1.612" />
                                </svg>
                            </a>
                        </div>
                        {/* Powered by AplaxyHost: posicionado absoluto en el footer del lado
                            derecho para que se vea siempre (login form + device code screen).
                            brightness(0) invert(1) convierte cualquier color del logo a blanco
                            puro — el PNG ya tiene fondo transparente, así que solo el logo
                            mismo se ilumina. opacity-60 lo mantiene discreto. */}
                        <a
                            href="https://aplaxy.com/"
                            onClick={(e) => { e.preventDefault(); openExternalUrl(e.currentTarget.href); }}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2.5 cursor-pointer hover:opacity-90 transition-opacity"
                        >
                            <span className="text-xs uppercase tracking-widest text-white/40 font-medium">Powered by</span>
                            <img
                                src={aplaxyHostLogo}
                                alt="AplaxyHost"
                                className="h-10 w-auto object-contain opacity-60 hover:opacity-80 transition-opacity"
                                style={{ filter: 'brightness(0) invert(1)' }}
                            />
                        </a>
                        <div className="w-full max-w-sm flex flex-col">
                            {!device ? (
                                <motion.div
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.5 }}
                                    className="flex flex-col"
                                >
                                    <div className="flex items-center justify-center gap-2.5 mb-8 w-full">
                                        <img src={ethernalLogo} alt="Ethernal" className="h-5 w-auto object-contain opacity-90" />
                                        <span className="text-sm font-semibold text-white/80 tracking-tight">Ethernal Studio</span>
                                    </div>
                                    <h2 className="text-3xl font-bold text-white tracking-tight">{t('auth.welcomeBack')}</h2>
                                    <p className="text-sm text-white/50 mt-2 leading-relaxed mb-8">
                                        {t('auth.continueWithMicrosoftAccount')}
                                    </p>

                                    {error && (
                                        <div className="flex items-start gap-3 text-xs text-[#cf8f8f] bg-red-500/10 rounded-md px-4 py-3 mb-6">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
                                                <circle cx="12" cy="12" r="10" />
                                                <line x1="12" y1="8" x2="12" y2="12" />
                                                <line x1="12" y1="16" x2="12.01" y2="16" />
                                            </svg>
                                            <span className="leading-relaxed">{error}</span>
                                        </div>
                                    )}

                                    <button
                                        onClick={onLogin}
                                        disabled={authLoading}
                                        className="w-full h-12 bg-white !text-black hover:bg-white/90 disabled:opacity-50 disabled:cursor-not-allowed rounded-md font-semibold text-sm flex items-center justify-center gap-3 transition-colors"
                                    >
                                        {authLoading ? (
                                            <RefreshCw className="w-4 h-4 animate-spin" />
                                        ) : (
                                            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                                                <path d="M6.555 1.375 0 2.237v5.45h6.555zM0 13.795l6.555.933V8.313H0zm7.278-5.4.026 6.378L16 16V8.395zM16 0 7.33 1.244v6.414H16z" />
                                            </svg>
                                        )}
                                        <span className="!text-black">{authLoading ? t('auth.opening') : t('auth.loginWithMicrosoft')}</span>
                                    </button>

                                    <div className="flex items-center justify-between mt-12 text-xs text-white/40 font-medium">
                                        <span
                                            className="cursor-pointer hover:text-white transition-colors"
                                            onClick={() => openExternalUrl("https://help.minecraft.net/hc/en-us/articles/4408948974989")}
                                        >
                                            {t('auth.needHelpSigningIn')}
                                        </span>
                                        <div className="flex items-center gap-4">
                                            <button
                                                onClick={() => { changeLanguage('en'); saveLanguage('en'); }}
                                                className={`transition-colors hover:text-white ${language === 'en' ? 'text-white' : 'text-white/30'}`}
                                            >EN</button>
                                            <div className="w-px h-3 bg-white/20"></div>
                                            <button
                                                onClick={() => { changeLanguage('es'); saveLanguage('es'); }}
                                                className={`transition-colors hover:text-white ${language === 'es' ? 'text-white' : 'text-white/30'}`}
                                            >ES</button>
                                        </div>
                                    </div>
                                </motion.div>
                            ) : (
                                <motion.div
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.5 }}
                                    className="flex flex-col"
                                >

                                    <h2 className="text-3xl font-bold text-white tracking-tight">{t('auth.enterYourCode')}</h2>
                                    <p className="text-sm text-white/50 mt-2 leading-relaxed mb-8">
                                        {t('auth.openLinkToComplete')}
                                    </p>

                                    <div
                                        className="cursor-pointer rounded-md bg-white/[0.02] hover:bg-white/[0.04] transition-colors p-6 mb-4 flex flex-col items-center"
                                        onClick={() => {
                                            navigator.clipboard.writeText(device.user_code);
                                            addNotification({ title: 'Copied', text: 'Code copied to clipboard.', type: 'success' });
                                        }}
                                        title="Click to copy"
                                    >
                                        <span className="text-[10px] uppercase tracking-[0.3em] text-white/40 font-semibold mb-3">{t('auth.code')}</span>
                                        <span className="font-mono text-3xl font-bold text-white tracking-[0.2em] select-text">{device.user_code}</span>
                                        <span className="text-[10px] text-white/30 mt-3">{t('auth.clickToCopy')}</span>
                                    </div>

                                    <button
                                        className="text-xs text-white/60 hover:text-white text-center mb-6 truncate transition-colors"
                                        onClick={async () => {
                                            if (!device) return;
                                            try { await invoke('open_url', { url: device.verification_uri }); }
                                            catch {
                                                try { await openPath(device.verification_uri); }
                                                catch {
                                                    try { await invoke('plugin:opener|open_path', { path: device.verification_uri }); }
                                                    catch {
                                                        try { await invoke('plugin:shell|open', { path: device.verification_uri }); }
                                                        catch { window.open(device.verification_uri, '_blank'); }
                                                    }
                                                }
                                            }
                                        }}
                                    >
                                        {device.verification_uri}
                                    </button>

                                    {/* Indicador de espera: el polling se dispara automáticamente
                                        en cuanto se muestra el código. No requiere clic. */}
                                    <div className="w-full h-12 flex items-center justify-center gap-3 rounded-md bg-white/[0.02] mb-3">
                                        <RefreshCw className="w-4 h-4 animate-spin text-white/60" />
                                        <span className="text-sm text-white/70 font-medium">
                                            {t('auth.waitingForSignIn') || 'Waiting for sign-in...'}
                                        </span>
                                    </div>

                                    <button
                                        onClick={onConfirmLogin}
                                        className="w-full h-10 text-white/40 hover:text-white/70 text-xs font-medium transition-colors"
                                    >
                                        {t('auth.iveEnteredTheCode')}
                                    </button>

                                    <button
                                        onClick={() => {
                                            setDevice(null);
                                            setError(null);
                                        }}
                                        className="w-full h-12 bg-white/[0.06] text-white hover:bg-white/10 rounded-md font-semibold text-sm transition-colors mt-3"
                                    >
                                        {t('auth.back')}
                                    </button>

                                    {error && (
                                        <div className="flex items-start gap-3 text-xs text-[#cf8f8f] bg-red-500/10 rounded-md px-4 py-3 mt-6">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
                                                <circle cx="12" cy="12" r="10" />
                                                <line x1="12" y1="8" x2="12" y2="12" />
                                                <line x1="12" y1="16" x2="12.01" y2="16" />
                                            </svg>
                                            <span className="leading-relaxed">{error}</span>
                                        </div>
                                    )}
                                </motion.div>
                            )}
                        </div>
                    </div>
                </div>

            ) : (
                <>
                    {/* Ocultamos el header (título + nav + avatar) cuando hay una
                        instancia abierta: el InstanceView es un overlay fixed inset-0
                        z-50 y el header — que desde 0.9.48 también es z-[50] y va
                        DESPUÉS en el DOM — le ganaba el empate y se quedaba pintado
                        encima. Con la instancia abierta el header no aporta nada
                        (su contenido queda tapado), así que no lo renderizamos. */}
                    {!selectedInstance && (
                        <header className="px-6 sm:px-8 py-3.5 relative z-[50] w-full flex justify-between items-center backdrop-blur-xl">
                            <div className="flex items-center gap-2 bg-white/[0.04] rounded-lg p-1 backdrop-blur-md stitch-glass-panel">
                                <div className="flex items-center gap-3 px-3 py-1">
                                    <span className="text-base sm:text-lg font-bold text-white tracking-tight">{t('app.title') || 'Ethernal Client'}</span>
                                    <span className="text-xs text-white/60 bg-white/5 px-2 py-0.5 rounded-md">v{packageJson.version}</span>

                                </div>
                                <div className="w-[1px] h-4 bg-white/10" />
                                <div className="flex items-center gap-1">
                                    <button
                                        className={`relative px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-2 outline-none ${currentPage === 'instances'
                                            ? 'text-white bg-white/10 shadow-sm'
                                            : 'text-white/60 hover:text-white hover:bg-white/5'
                                            }`}
                                        onClick={() => {
                                            setCurrentPage('instances');
                                            setSelectedInstance(null);
                                            setCardPosition(null);
                                            localStorage.setItem('ethernal.currentPage', 'instances');
                                            if (user?.gamertag) {
                                                loadCombinedInstances(user.gamertag, user?.role);
                                            }
                                        }}
                                    >
                                        <LayoutGrid className="w-4 h-4" />
                                        <span>{t('nav.instances')}</span>
                                    </button>
                                    <button
                                        className={`relative px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-2 outline-none ${currentPage === 'skins'
                                            ? 'text-white bg-white/10 shadow-sm'
                                            : 'text-white/60 hover:text-white hover:bg-white/5'
                                            }`}
                                        onClick={() => {
                                            setCurrentPage('skins');
                                            setSelectedInstance(null);
                                            setCardPosition(null);
                                            localStorage.setItem('ethernal.currentPage', 'skins');
                                        }}
                                    >
                                        <Shirt className="w-4 h-4" />
                                        <span>{t('nav.skins')}</span>
                                    </button>
                                    {(user.permissions?.can_manage_users || user.role === 'admin') && (
                                        <button
                                            className={`relative px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-2 outline-none ${currentPage === 'userManagement'
                                                ? 'text-white bg-white/10 shadow-sm'
                                                : 'text-white/60 hover:text-white hover:bg-white/5'
                                                }`}
                                            onClick={() => {
                                                setCurrentPage('userManagement');
                                                setSelectedInstance(null);
                                                setCardPosition(null);
                                                localStorage.setItem('ethernal.currentPage', 'userManagement');
                                                setMenuOpen(false);
                                            }}
                                        >
                                            <ShieldUser className="w-4 h-4" />
                                            <span>{t('nav.users')}</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center gap-2 sm:gap-3">
                                <div className="flex items-center gap-2 bg-white/[0.04] rounded-lg p-1 stitch-glass-panel">
                                    <button
                                        title="Settings"
                                        className={`p-2 rounded-lg transition-all outline-none flex items-center justify-center cursor-pointer ${currentPage === 'settings' ? 'text-white bg-white/15 shadow-sm' : 'text-white/60 hover:text-white hover:bg-white/10'}`}
                                        onClick={() => {
                                            setCurrentPage('settings');
                                            setSelectedInstance(null);
                                            setCardPosition(null);
                                            localStorage.setItem('ethernal.currentPage', 'settings');
                                        }}
                                    >
                                        <SettingsIcon className="w-4 h-4" />
                                    </button>
                                    <div className="w-[1px] h-4 bg-white/10" />
                                    <div className="flex items-center gap-2.5 px-2 py-0.5">
                                        {/* Sin relleno de mc-heads mientras carga: mc-heads
                                            cachea en su servidor y sirve la skin VIEJA (un
                                            Steve, en el caso de Tcborder, desde hace meses),
                                            así que el header enseñaba un instante una skin
                                            equivocada. Si useSkinHead no puede con el proxy,
                                            ya cae a mc-heads él solo, por dentro. */}
                                        {headDataUrl ? (
                                            <img
                                                key={avatarKey}
                                                className="w-7 h-7 rounded-lg object-cover flex-shrink-0"
                                                style={{ imageRendering: 'pixelated' }}
                                                src={headDataUrl}
                                                alt="head"
                                            />
                                        ) : (
                                            <div className="w-7 h-7 rounded-lg flex-shrink-0 bg-white/[0.08]" />
                                        )}
                                        <span className="text-xs sm:text-sm font-semibold text-white/90">{user.gamertag}</span>
                                        {(user.role === 'admin' || user.role === 'staff') && (
                                            <span className={`text-[10px] px-2.5 py-0.5 rounded-lg font-semibold uppercase tracking-wider flex items-center gap-1 ${user.role === 'admin'
                                                ? 'bg-red-500/20 text-white'
                                                : 'bg-purple-500/20 text-white'
                                                }`}>
                                                {user.role === 'admin' && <UserStar className="w-3 h-3" />}
                                                {user.role === 'staff' && <StaffIcon className="w-3 h-3" />}
                                                <span>{user.role}</span>
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </header>
                    )}
                    <main className="flex-1 min-h-0 px-6 sm:px-8 pb-8 pt-4 flex flex-col overflow-hidden">
                        {currentPage === 'instances' && !selectedInstance && (
                            <section
                                key="instances-list"
                                className="flex-1 flex flex-col h-full rounded-lg shadow-2xl relative overflow-hidden bg-white/[0.045] backdrop-blur-[18px]"
                            >
                                <ChristmasLights />
                                {isHalloween && (
                                    <>
                                        {/* Telarañas blancas nítidas en las 4 esquinas del panel de instancias */}
                                        <div className="absolute top-0 left-0 w-24 h-24 sm:w-28 sm:h-28 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 select-none">
                                            <CobwebSvg className="w-full h-full" />
                                        </div>
                                        <div className="absolute top-0 right-0 w-24 h-24 sm:w-28 sm:h-28 pointer-events-none text-white/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-x-[-1] select-none">
                                            <CobwebSvg className="w-full h-full" />
                                        </div>
                                        <div className="absolute bottom-0 left-0 w-20 h-20 sm:w-24 sm:h-24 pointer-events-none text-white/70 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-y-[-1] select-none">
                                            <CobwebSvg className="w-full h-full" />
                                        </div>
                                        <div className="absolute bottom-0 right-0 w-20 h-20 sm:w-24 sm:h-24 pointer-events-none text-white/70 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] z-20 scale-[-1] select-none">
                                            <CobwebSvg className="w-full h-full" />
                                        </div>
                                    </>
                                )}
                                {/* Header Section */}
                                <div className="p-6 md:p-8 border-b border-white/5 flex flex-col gap-6 bg-white/[0.05] relative z-10">
                                    <div className="flex flex-row items-center justify-between gap-4 w-full text-left">
                                        <div className="flex flex-col text-left items-start">
                                            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight text-left">{t('instances.title')}</h1>
                                            <p className="text-xs sm:text-sm text-[#8b91a0] mt-1 font-normal text-left">{t('instances.subtitle')}</p>
                                        </div>

                                        <div className="flex items-center gap-3 flex-shrink-0">
                                            <div className="h-9 flex items-center gap-1.5 bg-white/[0.075] border border-transparent rounded-lg px-4 focus-within:border-white/20 w-64">
                                                <Search className="w-4 h-4 text-[#8b91a0] flex-shrink-0" />
                                                <input
                                                    type="text"
                                                    value={searchQuery}
                                                    onChange={(e) => setSearchQuery(e.target.value)}
                                                    placeholder={t('instances.searchPlaceholder')}
                                                    className="bg-transparent text-sm text-white placeholder-[#8b91a0]/50 focus:outline-none focus:ring-0 outline-0 ring-0 w-full shadow-none appearance-none border-none"
                                                />
                                            </div>

                                            <button
                                                className="h-9 bg-white/[0.075] hover:bg-white/[0.11] flex items-center gap-2 px-4 rounded-lg text-sm text-white font-medium cursor-pointer transition-all active:scale-95"
                                                onClick={async (e) => {
                                                    (e.currentTarget as HTMLButtonElement).blur();
                                                    if (!user?.gamertag) {
                                                        console.log("No hay usuario autenticado para refrescar instancias");
                                                        return;
                                                    }
                                                    try {
                                                        setIsRefreshingInstances(true);
                                                        console.log("Refrescando instancias para usuario:", user.gamertag);
                                                        const data = (await invoke("get_instances", { username: user.gamertag, role: user?.role || null })) as any[];
                                                        const mapped = data.map(mapInstance);
                                                        setInstances(mapped);
                                                        console.log("Instancias refrescadas:", mapped);
                                                        setTimeout(() => {
                                                            setIsRefreshingInstances(false);
                                                        }, 100);
                                                    } catch (e) {
                                                        console.error("Error refrescando:", e);
                                                        setIsRefreshingInstances(false);
                                                    }
                                                }}
                                            >
                                                <RefreshCw className={`w-4 h-4 text-white/70 ${isRefreshingInstances ? 'animate-spin' : ''}`} />
                                                <span>{t('instances.refreshInstances')}</span>
                                            </button>

                                            {(user?.role === 'admin' || user?.role === 'staff') && (
                                                <button
                                                    className="h-9 flex items-center gap-2 px-5 rounded-lg text-sm font-semibold cursor-pointer transition-all active:scale-95 shadow-md bg-white/[0.11] hover:bg-white/[0.15] text-white"
                                                    onClick={() => {
                                                        setShowCreateInstanceModal(true);
                                                        setSelectedInstance(null);
                                                        setCardPosition(null);
                                                        if (user?.gamertag) {
                                                            loadCombinedInstances(user.gamertag, user?.role);
                                                        }
                                                    }}
                                                >
                                                    <Plus className="w-4 h-4" />
                                                    <span>{t('instances.createInstance')}</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Filters — solo admin: la lógica de filtrado en
                                        InstanceList está gateada por userRole === 'admin' */}
                                    {user?.role === 'admin' && (
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={() => setFilterMode('all')}
                                                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${filterMode === 'all' ? 'bg-white/[0.15] text-white shadow-sm' : 'text-[#8b91a0] hover:text-white bg-white/[0.075] hover:bg-white/[0.11]'}`}
                                            >
                                                {t('instances.all')}
                                            </button>
                                            <button
                                                onClick={() => setFilterMode('whitelisted')}
                                                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${filterMode === 'whitelisted' ? 'bg-white/[0.15] text-white shadow-sm' : 'text-[#8b91a0] hover:text-white bg-white/[0.075] hover:bg-white/[0.11]'}`}
                                            >
                                                {t('instances.whitelistedOnly')}
                                            </button>
                                            <button
                                                onClick={() => setFilterMode('not-whitelisted')}
                                                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${filterMode === 'not-whitelisted' ? 'bg-white/[0.15] text-white shadow-sm' : 'text-[#8b91a0] hover:text-white bg-white/[0.075] hover:bg-white/[0.11]'}`}
                                            >
                                                {t('instances.notWhitelisted')}
                                            </button>
                                        </div>
                                    )}

                                    {error && (
                                        <motion.div
                                            initial={{ opacity: 0, y: -10 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            className="text-xs text-[#cf8f8f] bg-red-500/10 rounded-lg px-4 py-2 backdrop-blur-sm"
                                        >
                                            {error}
                                        </motion.div>
                                    )}
                                </div>

                                {instances.length === 0 ? (
                                    <div
                                        className="text-center py-16 text-white/60"
                                    >
                                        <Package className="w-16 h-16 mx-auto mb-4 text-white/30" />
                                        <div className="text-xl font-medium mb-2">{t('instances.noInstances')}</div>
                                        <div className="text-sm">{t('instances.noInstancesDescription')}</div>
                                    </div>
                                ) : (
                                    <div className="instances-list-wrapper flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar p-6 md:p-8">
                                        <InstanceList
                                            instances={instances}
                                            filterMode={filterMode}
                                            staffHeaders={staffHeaders()}
                                            server={SERVER}
                                            userRole={user?.role}
                                            canEditAll={user?.permissions?.can_manage_users || user?.role === 'admin'}
                                            user={user}
                                            searchQuery={searchQuery}
                                            isRefreshing={isRefreshingInstances}
                                            launchBusy={showDownloadModal}
                                            onInstanceLaunched={(instanceId) => {
                                                setRunningInstances(prev => new Set([...prev, instanceId]));
                                            }}
                                            onShowDownloadModal={(show, progress, status, message, instanceId) => {
                                                setShowDownloadModal(show);
                                                setDownloadProgress(progress);
                                                setDownloadStatus(status);
                                                setDownloadMessage(message);

                                                if (instanceId) {
                                                    const instance = instances.find(i => i.id === instanceId);
                                                    if (instance) {
                                                        setDownloadingInstanceData(instance);
                                                    }
                                                }
                                            }}
                                            onChanged={async () => {
                                                if (!user?.gamertag) {
                                                    console.log("No hay usuario autenticado para refrescar instancias");
                                                    return;
                                                }
                                                try {
                                                    const data = (await invoke("get_instances", { username: user.gamertag, role: user?.role || null })) as any[];
                                                    const mapped = data.map(mapInstance);
                                                    setInstances(mapped);
                                                    console.log("Instancias actualizadas después de cambio:", mapped);

                                                    if (editingInstance) {
                                                        const updatedInstance = mapped.find(inst => inst.id === editingInstance.id);
                                                        if (updatedInstance) {
                                                            setEditingInstance(updatedInstance);
                                                        }
                                                    }
                                                } catch (e) {
                                                    console.error("Error refrescando después de cambio:", e);
                                                }
                                            }}
                                            onEditInstance={setEditingInstance}
                                            onOpenModSearch={setModSearchInstance}
                                            onOpenModManagement={(instance) => {
                                                setModManagementInstance(instance);
                                                setShowModManagement(true);
                                            }}
                                            onInstanceClick={(instance, cardInfo) => {
                                                if (cardInfo) {
                                                    setCardPosition(cardInfo);
                                                }
                                                setSelectedInstance(instance);
                                            }}
                                        />
                                    </div>
                                )}
                            </section>
                        )}



                        {currentPage === 'settings' && (
                            <Settings
                                onLogout={onLogout}
                                isAdmin={user?.role === 'admin'}
                            />
                        )}
                        {skinsEverVisited && user && (
                            <div style={{ display: currentPage === 'skins' ? 'contents' : 'none' }}>
                                <SkinsManager
                                    user={user}
                                    server={SERVER}
                                    isActive={currentPage === 'skins'}
                                    onBack={() => {
                                        setCurrentPage('instances');
                                        localStorage.setItem('ethernal.currentPage', 'instances');
                                    }}
                                />
                            </div>
                        )}

                        {currentPage === 'userManagement' && (user?.permissions?.can_manage_users || user?.role === 'admin') && (
                            <UserManagement
                                isOpen={true}
                                onClose={() => {
                                    setCurrentPage('instances');
                                    localStorage.setItem('ethernal.currentPage', 'instances');
                                }}
                                server={SERVER}
                                staffHeaders={staffHeaders}
                                user={user}
                            />
                        )}

                        {/* CapesManager movido a la web — ethernalstudios.com/admin/capes */}



                    </main>
                </>
            )
            }

            {/* Modales globales que cubren toda la pantalla */}

            <DebugConsole isAdmin={user?.role === 'admin'} />

            <ModSearchModal
                isOpen={!!modSearchInstance}
                instance={modSearchInstance}
                server={SERVER}
                staffHeaders={staffHeaders()}
                onClose={() => setModSearchInstance(null)}
                onAddMod={(mod) => {
                    console.log('Mod agregado:', mod);
                    setModSearchInstance(null);
                    addNotification({
                        title: t('instanceList.modDownloadedSuccessfully').replace('{title}', mod.title).replace('{name}', modSearchInstance?.name || ''),
                        type: 'success'
                    });
                }}
            />

            <ModManagementModal
                isOpen={showModManagement}
                userRole={user?.role}
                instance={modManagementInstance}
                server={SERVER}
                staffHeaders={staffHeaders()}
                onClose={() => {
                    setShowModManagement(false);
                    setModManagementInstance(null);
                }}
                onOpenModSearch={() => {
                    if (modManagementInstance) {
                        setModSearchInstance(modManagementInstance);
                    }
                }}
            />


            <DownloadModal
                isVisible={showDownloadModal}
                progress={downloadProgress}
                status={downloadStatus}
                message={downloadMessage}
                onClose={() => {
                    setShowDownloadModal(false);
                    setDownloadingInstanceData(null);
                    setDownloadProgress(0);
                    setDownloadStatus('downloading');
                    setDownloadMessage('');
                    setCanCloseDownloadModal(false);
                }}
                canClose={canCloseDownloadModal || downloadStatus === 'error'}
                imageUrl={downloadingInstanceData?.imageUrl}
                instanceId={downloadingInstanceData?.id}
                instanceName={downloadingInstanceData?.name}
                serverUrl={SERVER}
                staffHeaders={staffHeaders()}
                user={user}
                avatarUrl={headDataUrl}
            />

            <InstanceCreator
                isOpen={showCreateInstanceModal || !!editingInstance}
                onClose={() => {
                    setShowCreateInstanceModal(false);
                    setEditingInstance(null);
                }}
                staffHeaders={staffHeaders()}
                server={SERVER}
                editingInstance={editingInstance}
                allInstances={instances}
                user={user}
                onChanged={async () => {
                    if (!user?.gamertag) {
                        console.log("No hay usuario autenticado para refrescar instancias");
                        return;
                    }
                    console.log("Refrescando instancias después de cambio...");
                    try {
                        const data = (await invoke("get_instances", { username: user.gamertag, role: user?.role || null })) as any[];
                        const mapped = data.map(mapInstance);
                        console.log("Instancias actualizadas:", mapped);
                        setInstances(mapped);
                        setShowCreateInstanceModal(false);
                        localStorage.setItem('ethernal.currentPage', 'instances');
                    } catch (e) {
                        console.error("Error refrescando después de cambio:", e);
                    }
                }}
            />

            <NotificationPanel
                notifications={notifications}
                onDismiss={removeNotification}
            />

        </div >
    );
}

export default App;
