import ChristmasLights from './ChristmasLights';
import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLanguage } from '../contexts/LanguageContext';
import { Language } from '../i18n';
import { useNotificationContext } from '../contexts/NotificationContext';
import LanguageDropdown from './LanguageDropdown';
import { getTheme, setTheme, type Theme } from '../utils/theme';
import { useHalloween } from '../utils/halloween';
import { CobwebSvg } from './HalloweenIcons';
import {
  X,
  Check,
  LogOut,
  Sliders,
  Settings as SettingsIcon,
  Terminal,
  Coffee,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

export const JavaIcon = ({ className }: { className?: string }) => (
  <svg fill="currentColor" version="1.1" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 512 512" className={className}>
    <path d="M193.918,208.369c-4.729-10.456-6.849-22.652-3.236-33.731c3.612-11.327,11.703-20.413,19.794-28.878
      c22.525-22.531,50.285-39.085,72.316-61.986c12.197-12.573,22.278-27.634,25.762-44.937c2.864-12.695,1.496-25.764-1.117-38.337
      c11.7,13.319,15.559,32.363,12.197,49.541c-3.608,19.292-14.316,36.344-26.886,51.031c-10.081,11.827-21.659,22.282-33.731,31.993
      c-14.065,11.327-27.88,23.524-36.716,39.457c-7.472,12.943-9.215,28.876-4.11,42.942c8.341,24.146,27.756,42.071,38.338,64.848
      c-11.703-10.332-23.152-21.036-33.86-32.361C211.471,236.001,200.889,223.307,193.918,208.369z M257.398,189.448
      c-2.115,19.792,8.213,38.462,20.539,53.151c5.972,6.596,11.076,14.687,11.323,23.899c0.251,12.318-6.716,23.774-15.684,31.861
      c2.119-0.246,3.612-2.115,5.355-3.11c13.443-8.589,26.385-19.418,32.982-34.227c4.357-10.083,3.362-22.034-2.362-31.371
      c-6.724-10.953-15.559-20.662-20.786-32.61c-2.867-6.721-3.862-14.562-1.496-21.657c3.114-9.583,9.834-17.426,16.93-24.272
      c19.54-18.544,43.189-31.743,65.844-46.179c-28.629,8.214-56.883,19.542-81.03,37.343
      C273.702,153.727,259.515,169.658,257.398,189.448z M393.447,283.052c13.568,0.748,26.882,10.704,29.374,24.397
      c2.366,11.825-3.358,23.524-10.705,32.485c-12.075,14.438-28.382,24.771-44.807,33.609c-1.622,0.991-2.99,2.237-4.235,3.608
      c21.659-5.478,43.314-13.689,60.867-27.756c9.705-8.091,18.294-18.799,20.163-31.619c1.743-11.076-2.86-22.528-11.077-29.871
      c-9.96-9.09-24.021-12.448-37.218-10.704c-7.593,0.995-15.931,2.613-21.158,8.961C380.877,284.921,386.971,282.429,393.447,283.052
      z M123.22,318.647c16.303,4.357,33.108,5.603,49.787,6.724c14.936,0.995,29.875,1.246,44.937,1.12
      c38.833-0.619,77.916-3.236,116.003-11.699c3.608-0.87,7.593-1.493,10.833-3.733c6.347-4.11,13.313-7.347,20.162-10.583
      c-30.995,4.979-62.113,9.215-93.478,11.205c-31.74,1.991-63.731,3.236-95.593,1.121c-9.086-0.87-18.423-1.371-26.886-4.858
      c-1.994-0.87-4.733-2.609-3.738-5.227c1.869-3.361,5.603-4.977,8.839-6.72c13.694-6.473,28.629-10.081,43.193-14.313
      c-25.021-0.376-49.916,5.971-72.814,15.806c-5.105,2.491-10.83,4.481-14.936,8.714c-1.622,1.739-1.622,4.732,0.247,6.222
      C113.511,315.787,118.487,317.28,123.22,318.647z M324.864,352.88c-21.784,3.859-43.694,7.472-65.726,8.589
      c-24.147,1.618-48.294,0.247-72.191-2.241c-4.604-0.623-9.211-1.368-13.317-3.483c-2.116-1.246-4.231-3.236-4.106-5.854
      c0.247-4.106,3.73-6.967,6.222-9.956c-7.715,2.739-15.434,5.599-21.906,10.708c-2.742,2.116-5.478,5.474-4.733,9.208
      c1.125,4.356,5.356,6.97,9.09,8.96c9.208,4.733,19.54,6.846,29.625,8.714c25.511,4.11,51.527,4.235,77.167,2.488
      c27.141-2.115,54.148-6.594,80.411-14.313C337.932,362.342,330.836,358.479,324.864,352.88z M188.068,395.951
      c-6.97,1.99-14.066,4.357-19.79,8.957c-2.868,2.241-5.105,6.104-3.734,9.713c1.743,4.604,6.1,7.347,10.203,9.705
      c10.708,5.854,22.78,8.589,34.604,10.708c26.765,4.229,54.27,3.608,80.908-1.12c15.806-2.989,31.615-7.221,46.301-13.815
      c-9.584-3.984-18.917-8.467-27.878-13.693c-15.559,2.738-31.246,5.603-47.178,6.598c-21.032,1.618-42.319-0.125-63.355-2.738
      c-4.98-1.121-11.202-1.618-14.563-5.976C181.847,400.677,185.828,398.063,188.068,395.951z M358.345,475.982
      c17.424-3.604,34.977-7.719,50.908-15.806c4.976-2.867,11.076-5.979,12.698-11.95c0.87-5.725-5.105-8.714-9.337-11.08
      c2.613,2.993,4.356,7.347,1.74,10.83c-4.357,5.853-11.821,8.091-18.42,10.332c-20.66,5.85-42.072,8.216-63.355,10.582
      c-56.385,5.102-113.146,6.348-169.528,1.618c-18.92-1.994-38.217-4.109-56.264-10.829c-2.86-1.246-7.217-2.492-7.217-6.352
      c1.117-3.354,4.357-5.227,7.217-6.845c12.945-6.595,27.384-10.207,41.822-11.077c-4.228-2.491-9.208-2.738-14.062-2.613
      c-12.076,0.373-23.9,3.483-35.349,7.347c-9.834,3.604-19.916,7.59-27.76,14.811c-3.111,2.735-5.971,7.962-2.739,11.699
      c4.98,5.353,12.699,6.72,19.54,8.338c38.338,6.599,77.171,10.328,116.011,11.699C255.781,488.184,307.684,485.942,358.345,475.982z
       M409.378,482.706c-23.402,7.468-47.672,11.574-71.822,14.936c-41.696,5.227-83.769,6.845-125.716,5.603
      c-25.515-0.995-51.03-2.738-76.176-6.974c5.85,3.984,13.071,5.227,19.794,7.096c28.257,5.976,57.255,7.096,86.01,7.966
      c42.19,0.748,84.387-0.87,125.962-7.468c19.669-3.48,39.459-7.715,57.13-16.927c9.215-4.854,18.552-12.326,20.163-23.152
      C435.391,473.741,421.951,478.349,409.378,482.706z"/>
  </svg>
);

interface SettingsProps {
  onLogout: () => void;
  /** Los metadatos de capturas externas solo se configuran y se ven como administrador. */
  isAdmin?: boolean;
}

interface LauncherConfig {
  java: {
    executable_path: string | null;
    auto_detect: boolean;
    detected_paths: string[];
  };
  memory: {
    min_memory: string;
    max_memory: string;
    auto_calculate: boolean;
    available_ram: number;
  };
  advanced: {
    jvm_args: string[];
    game_args: string[];
    custom_java_args: boolean;
    custom_game_args?: boolean;
    close_on_launch?: boolean;
    capture_directories?: string[];
  };
}

const Settings: React.FC<SettingsProps> = ({ onLogout, isAdmin = false }) => {
  const { isHalloween } = useHalloween();
  const { t, language, changeLanguage, saveLanguage } = useLanguage();
  const { addNotification } = useNotificationContext();
  const [activeSection, setActiveSection] = useState<'general' | 'java' | 'advanced'>('general');
  const [config, setConfig] = useState<LauncherConfig | null>(null);
  const [initialConfig, setInitialConfig] = useState<LauncherConfig | null>(null);
  const [captureStatus, setCaptureStatus] = useState<{ native_video_available: boolean; directories: string[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectedJavaPaths, setDetectedJavaPaths] = useState<string[]>([]);
  // El tema no pasa por `config` pero sí por el botón de Guardar, igual que el
  // idioma: elegir una opción solo la marca (`pendingTheme`); se aplica y se
  // recuerda al guardar, y Cancelar la deshace. Si se sale de Ajustes sin
  // guardar, no se aplica nada.
  const [initialTheme, setInitialTheme] = useState<Theme>(getTheme());
  const [pendingTheme, setPendingTheme] = useState<Theme>(getTheme());
  const [showJavaModal, setShowJavaModal] = useState(false);
  const [downloadingJava, setDownloadingJava] = useState(false);

  const [initialLanguage, setInitialLanguage] = useState<Language>(language);
  const [pendingLanguage, setPendingLanguage] = useState<Language>(language);
  const isSavedRef = useRef(false);

  useEffect(() => {
    if (!config || !isAdmin) return;
    let active = true;
    setCaptureStatus(null);
    const timer = setTimeout(() => {
      invoke<{ native_video_available: boolean; directories: string[] }>('get_capture_metadata_status', {
        directories: config.advanced.capture_directories ?? [],
      }).then(status => { if (active) setCaptureStatus(status); }).catch(() => { if (active) setCaptureStatus(null); });
    }, 500);
    return () => { active = false; clearTimeout(timer); };
  }, [config?.advanced.capture_directories, isAdmin]);

  useEffect(() => {
    setInitialLanguage(language);
    setPendingLanguage(language);
  }, [language]);

  useEffect(() => {
    loadConfig();
    loadSystemInfo();
    loadRAMInfo();
  }, []);

  const handleLanguageChange = (newLanguage: Language) => {
    setPendingLanguage(newLanguage);
  };

  const loadConfig = async () => {
    try {
      setLoading(true);
      setError(null);
      const loadedConfig = await invoke<LauncherConfig>('get_launcher_config');
      setConfig(loadedConfig);
      setInitialConfig(JSON.parse(JSON.stringify(loadedConfig)));
    } catch (err) {
      setError(`${t('settings.errorLoading')}: ${err}`);
      console.error('Error cargando configuración:', err);
    } finally {
      setLoading(false);
    }
  };

  const cancelChanges = () => {
    setPendingLanguage(initialLanguage);
    setPendingTheme(initialTheme);
    if (initialConfig) {
      setConfig(JSON.parse(JSON.stringify(initialConfig)));
    }
    addNotification({
      type: 'info',
      title: t('settings.changesDiscarded') || 'Cambios descartados',
    });
  };

  const loadSystemInfo = async () => {
    try {
      const javaPaths = await invoke<string[]>('detect_java_installations_command');
      setDetectedJavaPaths(javaPaths);
    } catch (err) {
      console.error('Error cargando información del sistema:', err);
    }
  };

  const loadRAMInfo = async () => {
    try {
      const ram = await invoke<number>('get_available_ram');
      setConfig(prev => {
        if (!prev) return null;
        return {
          ...prev,
          memory: {
            ...prev.memory,
            available_ram: ram
          }
        };
      });
    } catch (err) {
      console.error('Error cargando información de RAM:', err);
    }
  };

  const saveConfig = async () => {
    if (!config) return;

    setSaving(true);
    setError(null);

    try {
      isSavedRef.current = true;
      changeLanguage(pendingLanguage);
      saveLanguage(pendingLanguage);
      await invoke('save_launcher_config', { config });
      setInitialConfig(JSON.parse(JSON.stringify(config)));
      setTheme(pendingTheme);
      setInitialTheme(pendingTheme);

      addNotification({
        type: 'success',
        title: t('settings.configSavedSuccessfully') || 'Configuración guardada correctamente',
      });
    } catch (err) {
      setError(`${t('settings.errorSaving')}: ${err}`);
      console.error('Error guardando configuración:', err);
    } finally {
      setSaving(false);
    }
  };

  const updateJavaConfig = (updates: Partial<LauncherConfig['java']>) => {
    if (!config) return;
    setConfig(prev => {
      if (!prev) return null;
      return {
        ...prev,
        java: {
          ...prev.java,
          ...updates
        }
      };
    });
  };

  const updateAdvancedConfig = (updates: Partial<LauncherConfig['advanced']>) => {
    if (!config) return;
    setConfig(prev => {
      if (!prev) return null;
      return {
        ...prev,
        advanced: {
          ...prev.advanced,
          ...updates
        }
      };
    });
  };

  const menuItems = [
    { id: 'general' as const, label: t('settings.general') || 'General', icon: SettingsIcon },
    { id: 'java' as const, label: t('settings.javaConfig') || 'Java', icon: Terminal },
    { id: 'advanced' as const, label: t('settings.advancedConfig') || 'Advanced', icon: Sliders },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-white text-sm">{t('settings.loadingConfig')}</div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-[#c47a7a] text-sm">{t('settings.errorLoadingConfig')}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 overflow-hidden h-full gap-4 w-full">
      {/* Settings Sidebar */}
      <aside className="w-64 flex-shrink-0 flex flex-col p-3.5 bg-white/[0.05] rounded-lg shadow-xl relative overflow-hidden">
        <ChristmasLights corners={['top-left', 'bottom-left']} />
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
        <div className="mb-3 px-3">
          <h1 className="text-xl font-bold tracking-tight text-white">
            {t('settings.title') || 'Settings'}
          </h1>
        </div>

        <nav className="flex-1 space-y-2">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isSelected = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveSection(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-150 text-left outline-none cursor-pointer active:scale-95 shadow-sm group ${
                  isSelected
                    ? 'bg-white/[0.15] text-white font-semibold'
                    : 'bg-white/[0.075] text-[#8b91a0] hover:text-white hover:bg-white/[0.11]'
                }`}
              >
                <div className={`w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-white/[0.15] text-white'
                    : 'bg-white/[0.04] text-[#8b91a0] group-hover:text-white'
                }`}>
                  <Icon className="w-4 h-4" />
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Logout Button */}
        <div className="mt-auto pt-3 border-t border-white/10">
          <button
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-white hover:text-white transition-all text-xs font-semibold shadow-sm outline-none active:scale-95 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('settings.logout') || 'Logout'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 p-2 md:p-3 overflow-y-auto h-full flex flex-col justify-between relative overflow-hidden">
        <ChristmasLights corners={['top-right', 'bottom-right']} />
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
        <div className="w-full space-y-4 pb-16">
          {error && (
            <div className="bg-red-500/20 rounded-lg p-3">
              <p className="text-[#cf8f8f] text-xs">{error}</p>
            </div>
          )}

          <motion.div layout transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}>
            <AnimatePresence mode="wait">
              {activeSection === 'general' && (
                <motion.div
                  key="general"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-4"
                >
                  {/* Section Header */}
                  <header className="flex items-center gap-3 bg-white/[0.05] p-4 rounded-lg shadow-sm">
                    <div className="w-10 h-10 rounded-lg bg-white/[0.075] flex items-center justify-center flex-shrink-0">
                      <SettingsIcon className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-tight">
                        {t('settings.general') || 'General'}
                      </h2>
                      <p className="text-xs text-[#8b91a0] mt-0.5">
                        {t('settings.general_desc') || 'Configure basic application preferences.'}
                      </p>
                    </div>
                  </header>

                  {/* Settings Group: Appearance.
                      Las miniaturas van con estilo EN LÍNEA a propósito: tienen
                      que enseñar su propio aspecto aunque el tema activo sea el
                      otro, así que no pueden usar las clases de cristal. */}
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">
                      {t('settings.appearance_title') || 'Apariencia'}
                    </h3>
                    <div className="bg-white/[0.05] rounded-lg p-3.5 shadow-sm">
                      <div className="grid grid-cols-2 gap-3">
                        {([
                          {
                            id: 'solid' as Theme,
                            name: t('settings.themeSolid') || 'Clásico',
                            desc: t('settings.themeSolid_desc') || 'Negro plano, sin transparencias ni desenfoque.',
                            canvas: '#070708',
                            surface: '#222222',
                            blur: 'none',
                          },
                          {
                            id: 'glass' as Theme,
                            name: t('settings.themeGlass') || 'Cristal',
                            desc: t('settings.themeGlass_desc') || 'Superficies translúcidas sobre un fondo con luz.',
                            canvas: 'linear-gradient(135deg,#1b1b22 0%,#101014 55%,#23201d 100%)',
                            surface: 'rgba(255,255,255,.14)',
                            blur: 'blur(1px)',
                          },
                        ]).map((opt) => {
                          const active = pendingTheme === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setPendingTheme(opt.id)}
                              className={`text-left p-2.5 rounded-lg transition-colors cursor-pointer active:scale-[0.99] ${
                                active ? 'bg-white/[0.16]' : 'bg-white/[0.07] hover:bg-white/[0.12]'
                              }`}
                            >
                              {/* Miniatura */}
                              <div
                                className="h-16 w-full rounded-md overflow-hidden flex flex-col justify-end gap-1 p-1.5"
                                style={{ background: opt.canvas }}
                              >
                                <div style={{ background: opt.surface, backdropFilter: opt.blur, height: 7, borderRadius: 3, width: '72%' }} />
                                <div style={{ background: opt.surface, backdropFilter: opt.blur, height: 7, borderRadius: 3, width: '46%' }} />
                              </div>

                              <div className="flex items-center gap-1.5 mt-2">
                                <span className="text-xs font-semibold text-white">{opt.name}</span>
                                {active && <Check className="w-3 h-3 text-white flex-shrink-0" />}
                              </div>
                              <p className="text-[11px] text-[#8b91a0] leading-snug mt-0.5">{opt.desc}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Settings Group: Language */}
                  <section className="space-y-1.5 relative z-30">
                    <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">
                      {t('settings.language_title') || 'Language'}
                    </h3>
                    <div className="bg-white/[0.05] rounded-lg p-3.5 shadow-sm relative z-30">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-medium text-white/70 ml-1">
                          {t('settings.selectLanguage') || 'Select Language'}
                        </label>
                        <LanguageDropdown
                          value={pendingLanguage}
                          onChange={handleLanguageChange}
                        />
                      </div>
                    </div>
                  </section>

                  {/* Settings Group: Launcher Behavior */}
                  <section className="space-y-1.5 relative z-10">
                    <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">
                      {t('settings.closeLauncherOnLaunch') || 'Close Launcher On Launch'}
                    </h3>
                    <div className="bg-white/[0.05] rounded-lg p-4 shadow-sm">
                      <div className="flex items-center justify-between gap-4">
                        <div className="pr-4">
                          <p className="text-sm font-normal text-white">
                            {t('settings.closeLauncherOnLaunchDescription') || 'Automatically close the launcher when Minecraft starts'}
                          </p>
                        </div>
                        <label className="liquid-glass-switch scale-90 flex-shrink-0">
                          <input
                            type="checkbox"
                            checked={config.advanced.close_on_launch ?? false}
                            onChange={(e) => updateAdvancedConfig({ close_on_launch: e.target.checked })}
                          />
                          <span className="liquid-glass-switch-slider"></span>
                        </label>
                      </div>
                    </div>
                  </section>
                  {isAdmin && (
                    <section className="space-y-1.5 relative z-10">
                      <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">{t('settings.captureMetadata')}</h3>
                      <div className="bg-white/[0.05] rounded-lg p-4 shadow-sm space-y-4">
                        <p className="text-xs text-white/70">{t('settings.captureMetadataDescription')}</p>
                        <p className="text-xs text-white/50">{t('settings.captureMetadataScope')}</p>
                        <label className="block text-xs text-white/70 space-y-2">
                          <span>{t('settings.captureDirectories')}</span>
                          <textarea rows={3} className="block w-full bg-black/20 rounded-md p-2 text-white" spellCheck={false}
                            value={(config.advanced.capture_directories ?? []).join('\n')}
                            onChange={e => updateAdvancedConfig({ capture_directories: e.target.value.split('\n') })} />
                        </label>
                        <p role="status" className="text-xs text-white/60">{t(captureStatus ? (captureStatus.native_video_available ? 'settings.captureVideoReady' : 'settings.captureVideoMissing') : 'settings.captureChecking')}</p>
                        {captureStatus && <details className="text-xs text-white/50">
                          <summary className="cursor-pointer">{t('settings.captureDetectedDirectories')}</summary>
                          <ul className="mt-2 space-y-1 break-all">{captureStatus.directories.map(path => <li key={path}>{path}</li>)}</ul>
                        </details>}
                      </div>
                    </section>
                  )}
                </motion.div>
              )}

              {activeSection === 'java' && (
                <motion.div
                  key="java"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-4"
                >
                  {/* Section Header */}
                  <header className="flex items-center gap-3 bg-white/[0.05] p-4 rounded-lg shadow-sm">
                    <div className="w-10 h-10 rounded-lg bg-white/[0.075] flex items-center justify-center flex-shrink-0">
                      <Terminal className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-tight">
                        {t('settings.javaConfig') || 'Java Configuration'}
                      </h2>
                      <p className="text-xs text-[#8b91a0] mt-0.5">
                        {t('settings.javaConfig_desc') || 'Manage Java execution and memory settings.'}
                      </p>
                    </div>
                  </header>

                  {/* Java Path */}
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">
                      {t('settings.javaPath') || 'Java Executable'}
                    </h3>
                    <div className="bg-white/[0.05] rounded-lg p-4 shadow-sm space-y-3.5">
                      <div>
                        <label className="block text-white/70 mb-1.5 text-xs font-medium">{t('settings.javaPath')}</label>
                        <div
                          onClick={() => setShowJavaModal(true)}
                          className="w-full p-2.5 flex items-center justify-between rounded-lg bg-white/[0.075] hover:bg-white/[0.11] transition-all cursor-pointer group"
                        >
                          <span className={config.java.executable_path ? 'text-white text-xs font-mono break-all' : 'text-[#8b91a0] text-xs'}>
                            {config.java.executable_path || t('settings.selectJava')}
                          </span>
                          <JavaIcon className="w-4 h-4 text-[#8b91a0] group-hover:text-white transition-colors flex-shrink-0 ml-2" />
                        </div>
                      </div>

                      {/* Detected Java */}
                      <div className="bg-black/20 rounded-lg p-3">
                        <h4 className="text-white/80 text-xs font-semibold mb-2 flex items-center gap-2">
                          {t('settings.detectedInstallations')}
                        </h4>
                        {detectedJavaPaths.length > 0 ? (
                          <ul className="space-y-1.5">
                            {detectedJavaPaths.map((path, index) => (
                              <li key={index}>
                                <button
                                  onClick={() => updateJavaConfig({ executable_path: path })}
                                  className={`w-full text-left text-xs font-mono px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                                    config.java.executable_path === path
                                      ? 'bg-white/[0.15] text-white shadow-sm'
                                      : 'bg-white/[0.075] text-white/70 hover:bg-white/[0.11] hover:text-white'
                                  }`}
                                >
                                  {path}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[#8b91a0] text-xs">{t('settings.noJavaDetected')}</p>
                        )}
                      </div>

                      {/* Java 21 Recommendation / Download.
                          El botón de descarga solo aparece si el launcher NO
                          encuentra ningún Java: el instalador ya deja uno
                          puesto, así que en el caso normal sobra. Queda como
                          salida de emergencia si la detección falla o el
                          usuario borró la instalación. */}
                      <div className="pt-1 flex flex-col gap-2">
                        <p className="text-[11px] text-[#8b91a0] text-center">
                          {t('settings.javaRecommended') || 'Se recomienda usar Java 21 para mejor compatibilidad.'}
                        </p>
                        {detectedJavaPaths.length === 0 && !config.java.executable_path && (
                        <motion.button
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.99 }}
                          onClick={async () => {
                            setDownloadingJava(true);
                            try {
                              addNotification({ type: 'info', title: 'Descargando Java 21...', text: 'Esto puede tardar unos minutos.' });
                              await invoke<string>('ensure_java_command');
                              await loadSystemInfo();
                              addNotification({ type: 'success', title: 'Java 21 instalado correctamente' });
                            } catch (e: any) {
                              addNotification({ type: 'error', title: 'Error instalando Java', text: String(e) });
                            } finally {
                              setDownloadingJava(false);
                            }
                          }}
                          disabled={downloadingJava}
                          className="w-full py-2.5 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white text-xs font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {downloadingJava ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                              <span>Descargando...</span>
                            </>
                          ) : (
                            <>
                              <Coffee className="w-3.5 h-3.5" />
                              <span>Descargar Java 21</span>
                            </>
                          )}
                        </motion.button>
                        )}
                      </div>
                    </div>
                  </section>
                </motion.div>
              )}

              {activeSection === 'advanced' && (
                <motion.div
                  key="advanced"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-4"
                >
                  {/* Section Header */}
                  <header className="flex items-center gap-3 bg-white/[0.05] p-4 rounded-lg shadow-sm">
                    <div className="w-10 h-10 rounded-lg bg-white/[0.075] flex items-center justify-center flex-shrink-0">
                      <Sliders className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-tight">
                        {t('settings.advancedConfig') || 'Advanced Options'}
                      </h2>
                      <p className="text-xs text-[#8b91a0] mt-0.5">
                        {t('settings.customJavaArgs') || 'Configure custom JVM and launch parameters.'}
                      </p>
                    </div>
                  </header>

                  {/* Advanced settings */}
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold text-white/40 tracking-widest uppercase ml-2">
                      {t('settings.customJavaArgs') || 'JVM & Game Arguments'}
                    </h3>
                    <div className="bg-white/[0.05] rounded-lg p-4 shadow-sm space-y-4">
                      {/* JVM Args */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <div>
                            <h4 className="text-xs font-semibold text-white">{t('settings.customJavaArgs') || 'Custom Java Args'}</h4>
                          </div>
                          <label className="liquid-glass-switch scale-90">
                            <input
                              type="checkbox"
                              checked={config.advanced.custom_java_args}
                              onChange={(e) => updateAdvancedConfig({ custom_java_args: e.target.checked })}
                            />
                            <span className="liquid-glass-switch-slider"></span>
                          </label>
                        </div>

                        <AnimatePresence>
                          {config.advanced.custom_java_args && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.18 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-1.5">
                                <label className="block text-white/60 mb-1.5 text-xs">{t('settings.jvmArgs')}</label>
                                <textarea
                                  value={config.advanced.jvm_args.join(' ')}
                                  onChange={(e) => updateAdvancedConfig({
                                    jvm_args: e.target.value.split(' ').filter(arg => arg.trim() !== '')
                                  })}
                                  rows={3}
                                  className="w-full p-2.5 bg-white/[0.075] border border-transparent rounded-lg text-white text-xs focus:ring-1 focus:ring-[#3e90ff] focus:border-[#3e90ff] font-mono resize-none outline-none"
                                  placeholder={t('settings.jvmArgsPlaceholder')}
                                />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Game Args */}
                      <div className="pt-3 border-t border-white/10">
                        <div className="flex items-center justify-between mb-2">
                          <div>
                            <h4 className="text-xs font-semibold text-white">{t('settings.customGameArgs') || 'Custom Game Args'}</h4>
                          </div>
                          <label className="liquid-glass-switch scale-90">
                            <input
                              type="checkbox"
                              checked={config.advanced.custom_game_args ?? false}
                              onChange={(e) => updateAdvancedConfig({ custom_game_args: e.target.checked })}
                            />
                            <span className="liquid-glass-switch-slider"></span>
                          </label>
                        </div>

                        <AnimatePresence>
                          {config.advanced.custom_game_args && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.18 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-1.5">
                                <label className="block text-white/60 mb-1.5 text-xs">{t('settings.gameArgs') || 'Game Args'}</label>
                                <textarea
                                  value={config.advanced.game_args.join(' ')}
                                  onChange={(e) => updateAdvancedConfig({
                                    game_args: e.target.value.split(' ').filter(arg => arg.trim() !== '')
                                  })}
                                  rows={2}
                                  className="w-full p-2.5 bg-white/[0.075] border border-transparent rounded-lg text-white text-xs focus:ring-1 focus:ring-[#3e90ff] focus:border-[#3e90ff] font-mono resize-none outline-none"
                                  placeholder={t('settings.gameArgsPlaceholder') || 'Enter game arguments...'}
                                />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  </section>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>

        {/* Action Buttons (Bottom Bar) */}
        <div className="flex justify-end gap-3 pt-3 border-t border-white/10 mt-2 z-50">
          <button
            onClick={cancelChanges}
            className="px-4 py-2.5 rounded-lg font-medium text-white/80 hover:text-white transition-all bg-white/[0.09] hover:bg-white/[0.14] backdrop-blur-md saturate-150 flex items-center gap-1.5 text-xs active:scale-95 cursor-pointer outline-none shadow-md"
          >
            <X className="w-3.5 h-3.5" />
            <span>{t('app.cancel') || 'Cancel'}</span>
          </button>
          <button
            onClick={saveConfig}
            disabled={saving}
            className="px-5 py-2.5 rounded-lg font-semibold text-white transition-all bg-white/[0.16] hover:bg-white/[0.22] backdrop-blur-md saturate-150 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 text-xs active:scale-95 cursor-pointer outline-none shadow-md"
          >
            {saving ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                <span>{t('settings.saving') || 'Saving...'}</span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>{t('app.save') || 'Save'}</span>
              </>
            )}
          </button>
        </div>
      </main>

      {/* Modal de selección de Java */}
      <AnimatePresence>
        {showJavaModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0e0e10]/85 backdrop-blur-md flex items-center justify-center z-50 p-4"
            onClick={() => setShowJavaModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.18 }}
              className="bg-[#17171b] rounded-lg w-full max-w-2xl max-h-[80vh] overflow-hidden flex flex-col shadow-2xl p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-white">{t('settings.selectJava')}</h2>
                <button
                  onClick={() => setShowJavaModal(false)}
                  className="text-[#8b91a0] hover:text-white transition-colors p-1 hover:bg-white/[0.11] rounded-lg outline-none cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto overflow-x-hidden pr-2 space-y-2">
                <button
                  onClick={() => {
                    updateJavaConfig({ executable_path: null });
                    setShowJavaModal(false);
                  }}
                  className={`w-full p-3 flex items-center justify-between transition-all rounded-lg text-left cursor-pointer ${
                    !config.java.executable_path
                      ? 'bg-white/[0.15] text-white'
                      : 'bg-white/[0.075] text-white/80 hover:bg-white/[0.11]'
                  }`}
                >
                  <span className="text-xs font-medium">{t('settings.selectJava')}</span>
                  {!config.java.executable_path && (
                    <Check className="w-4 h-4 text-white" />
                  )}
                </button>

                {detectedJavaPaths.map((path, index) => (
                  <button
                    key={index}
                    onClick={() => {
                      updateJavaConfig({ executable_path: path });
                      setShowJavaModal(false);
                    }}
                    className={`w-full p-3 flex items-center justify-between transition-all rounded-lg text-left cursor-pointer ${
                      config.java.executable_path === path
                        ? 'bg-white/[0.15] text-white'
                        : 'bg-white/[0.075] text-white/80 hover:bg-white/[0.11]'
                    }`}
                  >
                    <span className="text-xs font-mono break-all">{path}</span>
                    {config.java.executable_path === path && (
                      <Check className="w-4 h-4 text-white flex-shrink-0 ml-2" />
                    )}
                  </button>
                ))}

                {detectedJavaPaths.length === 0 && (
                  <div className="text-center py-6">
                    <p className="text-[#8b91a0] text-xs">{t('settings.noJavaDetected')}</p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Settings;
