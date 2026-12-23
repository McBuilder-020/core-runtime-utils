import { motion, AnimatePresence, animate, useMotionValue, useDragControls, type PanInfo } from 'framer-motion';
import { XCircle, X, ArrowLeft, Maximize2 } from 'lucide-react';
import { useLanguage } from '../hooks/useLanguage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import CoverVideo from './CoverVideo';
import { isVideoUrl } from '../utils/videoPolicy';

interface DownloadModalProps {
  isVisible: boolean;
  progress: number;
  status: 'downloading' | 'completed' | 'error';
  message: string;
  onClose: () => void;
  title?: string;
  instanceId?: string;
  instanceName?: string;
  showLogs?: boolean;
  canClose?: boolean;
  imageUrl?: string;
  serverUrl?: string;
  staffHeaders?: Record<string, string>;
  user?: { gamertag: string; uuid: string; role?: string } | null;
  avatarUrl?: string;
}

const LoadingDots = () => {
  const [count, setCount] = useState(1);

  useEffect(() => {
    const interval = setInterval(() => {
      setCount((prev) => (prev >= 3 ? 1 : prev + 1));
    }, 500);
    return () => clearInterval(interval);
  }, []);

  return (
    <span className="inline-flex items-center gap-1.5 ml-3 mb-1.5 sm:mb-2">
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-current transition-opacity duration-200 ${
            i <= count ? 'opacity-100' : 'opacity-20'
          }`}
        />
      ))}
    </span>
  );
};

type Corner = 'tl' | 'tr' | 'bl' | 'br';

const CORNER_KEY = 'ethernal.downloadCardCorner';
// Clases completas (no armadas por pedazos) para que Tailwind las vea.
const CORNER_CLASS: Record<Corner, string> = {
  tl: 'top-6 left-6',
  tr: 'top-6 right-6',
  bl: 'bottom-6 left-6',
  br: 'bottom-6 right-6',
};
// Lo que hay que arrastrar en un eje para que la tarjeta cambie de lado en ese eje.
// Es por DIRECCIÓN, no por posición: un empujón corto a la izquierda ya la manda a la izquierda.
const SNAP_THRESHOLD = 32;
// velocity 0: el spring arranca desde reposo. Sin eso hereda la velocidad del arrastre (o la del
// salto de compensación de abajo) y la tarjeta sale disparada antes de asentarse.
const SNAP_SPRING = { type: 'spring' as const, stiffness: 420, damping: 36, velocity: 0 };

// Los botones de la tarjeta mini comparten esta clase: mismo tamaño siempre, sin que uno
// pueda crecer por llevar texto. Solo icono (el nombre va en title/aria-label).
const MINI_BTN =
  'w-7 h-7 rounded-lg bg-white/[0.075] hover:bg-white/[0.12] text-white/60 hover:text-white flex items-center justify-center flex-shrink-0 transition-all duration-200 cursor-pointer active:scale-[0.98]';

const readCorner = (): Corner => {
  try {
    const v = localStorage.getItem(CORNER_KEY);
    if (v === 'tl' || v === 'tr' || v === 'bl' || v === 'br') return v;
  } catch {
    // sin storage: esquina por defecto
  }
  return 'br';
};

interface MiniDownloadCardProps {
  imageUrl?: string;
  name: string;
  message: string;
  status: 'downloading' | 'completed' | 'error';
  progress: number;
  isAborting: boolean;
  onExpand: () => void;
  onCancel: () => void;
}

// Tarjeta flotante de la descarga minimizada. Se arrastra y al soltar se pega a la esquina
// que toque; la esquina se recuerda entre descargas.
function MiniDownloadCard({ imageUrl, name, message, status, progress, isAborting, onExpand, onCancel }: MiniDownloadCardProps) {
  const { t } = useLanguage();
  const [corner, setCorner] = useState<Corner>(readCorner);
  const cardRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const controls = useDragControls();
  // Dónde soltó el usuario la tarjeta (rect visual), pendiente de re-anclar a la esquina nueva.
  const droppedAt = useRef<{ left: number; top: number } | null>(null);

  // Al cambiar de esquina el ancla CSS salta de sitio. Aquí se compensa con x/y para que la
  // tarjeta se quede donde se soltó y luego se anima a 0 (= la esquina nueva). Corre antes de
  // pintar, así no hay fotograma con la tarjeta en el sitio equivocado.
  useLayoutEffect(() => {
    const el = cardRef.current;
    const from = droppedAt.current;
    if (!el || !from) return;
    droppedAt.current = null;
    const now = el.getBoundingClientRect();
    // jump() y no set(): set() contaría el salto como velocidad
    x.jump(x.get() + (from.left - now.left));
    y.jump(y.get() + (from.top - now.top));
    animate(x, 0, SNAP_SPRING);
    animate(y, 0, SNAP_SPRING);
  }, [corner, x, y]);

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    const el = cardRef.current;
    if (!el) return;
    const side = Math.abs(info.offset.x) > SNAP_THRESHOLD ? (info.offset.x < 0 ? 'l' : 'r') : corner[1];
    const row = Math.abs(info.offset.y) > SNAP_THRESHOLD ? (info.offset.y < 0 ? 't' : 'b') : corner[0];
    const next = (row + side) as Corner;
    if (next === corner) {
      // Arrastre corto: vuelve a su esquina
      animate(x, 0, SNAP_SPRING);
      animate(y, 0, SNAP_SPRING);
      return;
    }
    const r = el.getBoundingClientRect();
    droppedAt.current = { left: r.left, top: r.top };
    try {
      localStorage.setItem(CORNER_KEY, next);
    } catch {
      // sin storage: solo no se recuerda
    }
    setCorner(next);
  };

  return (
    <motion.div
      ref={cardRef}
      drag
      dragControls={controls}
      dragListener={false}
      dragMomentum={false}
      dragElastic={0}
      onDragEnd={handleDragEnd}
      // El arrastre arranca en cualquier parte de la tarjeta menos en sus botones
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        controls.start(e);
      }}
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
      // glass-panel y no stitch-bento-panel: es una tarjeta FLOTANTE sobre contenido arbitrario
      // (portadas claras) y el bento pierde el blur en tema sólido y low-effects, quedando
      // translúcido sin desenfoque. glass-panel tiene tinte oscuro propio (opaco en sólido).
      // Su `transition: all` pelea con framer-motion, de ahí el style.
      style={{ x, y, transition: 'none', touchAction: 'none' }}
      className={`glass-panel fixed ${CORNER_CLASS[corner]} z-[100] w-[22rem] p-3 flex flex-col gap-3 antialiased select-none cursor-grab active:cursor-grabbing`}
    >
      <div className="flex items-center gap-3">
        {isVideoUrl(imageUrl) ? (
          <div className="w-11 h-11 rounded-lg bg-white/[0.11] flex-shrink-0 overflow-hidden">
            <CoverVideo src={imageUrl!} className="w-full h-full object-cover" />
          </div>
        ) : imageUrl ? (
          <img src={imageUrl} alt="" draggable={false} className="w-11 h-11 rounded-lg object-cover bg-white/[0.11] flex-shrink-0" />
        ) : (
          <div className="w-11 h-11 rounded-lg bg-white/[0.11] flex-shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-white tracking-tight truncate">
            {(name || t('downloadModal.downloading')).replace(/\.+$/, '')}
          </p>
          <p
            className={`text-xs font-medium ${
              status === 'error' ? 'text-[#c47a7a] line-clamp-2' : 'text-[#8b91a0] truncate'
            }`}
          >
            {message}
          </p>
        </div>
        {/* Ampliar y Cancel: mismo tamaño (MINI_BTN), uno junto al otro */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={onExpand}
            title={t('downloadModal.expand')}
            aria-label={t('downloadModal.expand')}
            className={MINI_BTN}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          {status === 'downloading' && (
            <button
              disabled={isAborting}
              onClick={onCancel}
              title={isAborting ? t('downloadModal.cancelling') : t('downloadModal.cancel')}
              aria-label={t('downloadModal.cancel')}
              className={`${MINI_BTN} ${isAborting ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {(status === 'downloading' || status === 'completed') && (
        <div className="flex items-center gap-3">
          <div className="flex-1 h-1.5 bg-white/[0.075] rounded-lg overflow-hidden">
            <motion.div
              className={`h-full rounded-lg transition-colors duration-500 ${
                status === 'completed' ? 'bg-[#4f9e79]' : 'download-mini-progress bg-white/90'
              }`}
              initial={false}
              animate={{ width: `${progress}%` }}
              transition={{ ease: 'linear', duration: 0.2 }}
            />
          </div>
          <span className="text-xs text-[#8b91a0] font-mono font-bold flex-shrink-0">
            {Math.round(progress)}%
          </span>
        </div>
      )}
    </motion.div>
  );
}

export default function DownloadModal({
  isVisible,
  progress,
  status,
  message,
  onClose,
  title,
  instanceId,
  instanceName,
  showLogs = false,
  canClose: explicitCanClose,
  imageUrl,
  serverUrl,
  staffHeaders,
  user,
  avatarUrl
}: DownloadModalProps) {
  const { t } = useLanguage();
  const [logs, setLogs] = useState<string[]>([]);
  const [eventLog, setEventLog] = useState<{ ts: number; text: string }[]>([]);
  const [hiddenModNames, setHiddenModNames] = useState<string[]>([]);
  const [dynamicTitle, setDynamicTitle] = useState<string>('');
  const [isAborting, setIsAborting] = useState(false);
  // Minimizado: la descarga sigue igual (vive en App/InstanceList/InstanceView, no aquí);
  // solo cambia lo que se pinta. El componente sigue montado para no perder el log.
  const [minimized, setMinimized] = useState(false);
  const logsEndRef = useRef<HTMLDivElement>(null);
  const logsIntervalRef = useRef<number | null>(null);

  // Reset del log de eventos cuando el modal se abre/cierra
  useEffect(() => {
    if (!isVisible) {
      setEventLog([]);
      setHiddenModNames([]);
      setMinimized(false);
    }
  }, [isVisible]);

  // Cargar nombres de mods ocultos para filtrarlos del log (solo no-admins reciben lista no vacía)
  useEffect(() => {
    if (!isVisible || !instanceId || !serverUrl) {
      setHiddenModNames([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(
          `${serverUrl}/api/instances/${encodeURIComponent(instanceId)}/hidden-mods`,
          { headers: staffHeaders || {} }
        );
        if (!r.ok) return;
        const data = await r.json();
        if (cancelled) return;
        const names = Array.isArray(data?.hidden) ? data.hidden.map(String) : [];
        setHiddenModNames(names);
      } catch (err) {
        console.warn('[DownloadModal] no se pudo cargar lista de mods ocultos:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [isVisible, instanceId, serverUrl, staffHeaders]);

  // Escuchar eventos `download-progress` en tiempo real y acumular en el log visible.
  type ProgressPayload = string | {
    stage?: string;
    message?: string;
    current?: number;
    total?: number;
    percent?: number;
  };
  useEffect(() => {
    if (!isVisible || status !== 'downloading') return;
    let unlisten: (() => void) | undefined;
    let mounted = true;

    listen<ProgressPayload>('download-progress', (event) => {
      if (!mounted) return;
      const p = event.payload;
      let text: string;
      if (p && typeof p === 'object') {
        const msg = p.message || '';
        if (p.total && p.total > 0 && typeof p.current === 'number') {
          const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
          text = `${msg} (${mb(p.current)}/${mb(p.total)} MB)`;
        } else {
          text = msg;
        }
      } else {
        text = String(p || '').trim();
      }
      if (!text) return;

      // Log a la consola (F12) para depuración detallada de la instalación
      console.log(`[Installation Log] ${new Date().toLocaleTimeString()}: ${text}`);

      // Filtrar eventos que mencionan mods ocultos
      if (hiddenModNames.length > 0) {
        const lower = text.toLowerCase();
        const mentionsHidden = hiddenModNames.some((name) => {
          const n = name.toLowerCase();
          const stem = n.endsWith('.jar') ? n.slice(0, -4) : n;
          return lower.includes(n) || (stem.length > 3 && lower.includes(stem));
        });
        if (mentionsHidden) return;
      }

      setEventLog((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.text === text) return prev;
        const next = [...prev, { ts: Date.now(), text }];
        return next.length > 200 ? next.slice(-200) : next;
      });
    }).then((fn) => {
      if (!mounted) fn();
      else unlisten = fn;
    });

    return () => {
      mounted = false;
      if (unlisten) unlisten();
    };
  }, [isVisible, status, hiddenModNames]);

  // Función para extraer un título descriptivo de los logs
  const extractTitleFromLogs = (logLines: string[]): string => {
    if (logLines.length === 0) return t('downloadModal.downloading');

    const recentLogs = logLines.slice(-10).join(' ').toLowerCase();

    if (recentLogs.includes('fabric') || recentLogs.includes('loader')) {
      return 'Descargando Fabric Loader...';
    }
    if (recentLogs.includes('asset') || recentLogs.includes('texture') || recentLogs.includes('sound')) {
      return 'Descargando assets...';
    }
    if (recentLogs.includes('library') || recentLogs.includes('dependency') || recentLogs.includes('.jar')) {
      return 'Descargando librerías...';
    }
    if (recentLogs.includes('mod') || recentLogs.includes('downloading')) {
      return 'Descargando mods...';
    }
    if (recentLogs.includes('java') || recentLogs.includes('jvm') || recentLogs.includes('launch')) {
      return 'Iniciando Minecraft...';
    }
    if (recentLogs.includes('config') || recentLogs.includes('configuration')) {
      return 'Configurando instancia...';
    }
    if (recentLogs.includes('extract') || recentLogs.includes('unzip')) {
      return 'Extrayendo archivos...';
    }
    if (recentLogs.includes('verify') || recentLogs.includes('validat')) {
      return 'Verificando archivos...';
    }

    return t('downloadModal.downloading');
  };

  useEffect(() => {
    if (showLogs && instanceId && status === 'downloading' && progress >= 95) {
      const readLogs = async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const logContent = await invoke<string>('read_launch_logs', { instanceId });

          if (logContent) {
            const lines = logContent.split('\n').filter(line => line.trim().length > 0);
            setLogs(lines);
            const newTitle = extractTitleFromLogs(lines);
            setDynamicTitle(newTitle);
          }
        } catch (error) {
          console.error('Error leyendo logs:', error);
        }
      };

      readLogs();
      logsIntervalRef.current = window.setInterval(readLogs, 500);
    } else {
      if (logsIntervalRef.current) {
        clearInterval(logsIntervalRef.current);
        logsIntervalRef.current = null;
      }
      setDynamicTitle('');
    }

    return () => {
      if (logsIntervalRef.current) {
        clearInterval(logsIntervalRef.current);
      }
    };
  }, [showLogs, instanceId, status, progress]);

  useEffect(() => {
    if (logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs]);

  const getActualProgress = () => {
    if (status === 'completed') return 100;
    return progress;
  };

  const actualProgress = getActualProgress();

  // Cancelar de verdad: lo usan el botón de la pantalla completa y el de la tarjeta mini
  const handleCancel = async () => {
    if (isAborting) return;
    setIsAborting(true);
    window.dispatchEvent(new CustomEvent('launch-aborted'));
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('abort_launch');
      onClose();
    } catch (err) {
      console.error('Error aborting launch:', err);
      onClose();
    } finally {
      setIsAborting(false);
    }
  };

  const canClose = explicitCanClose !== undefined ? explicitCanClose : status === 'error';
  // El log de eventos solo manda mientras se descarga; en error/completado el texto real
  // es `message` (el log guarda el último evento, ya viejo).
  const currentMessage = status === 'downloading' && eventLog.length > 0
    ? eventLog[eventLog.length - 1].text
    : (message || t('instanceList.startingDownload') || 'Iniciando descarga...');

  return (
    <>
    <AnimatePresence>
      {isVisible && !minimized && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4 }}
          className="fixed inset-0 z-[101] bg-[#0e0e10] flex flex-col justify-end overflow-hidden antialiased select-none"
        >
          {/* Background Image Layer */}
          <div className="absolute inset-0 z-0 overflow-hidden">
            <AnimatePresence mode="wait">
              {isVideoUrl(imageUrl) ? (
                <CoverVideo key={imageUrl} front src={imageUrl!} className="w-full h-full object-cover" style={{ opacity: 0.55 }} />
              ) : imageUrl ? (
                <motion.img
                  key={imageUrl}
                  initial={{ opacity: 0, scale: 1.05 }}
                  animate={{ opacity: 0.55, scale: 1 }}
                  transition={{ duration: 1.2, ease: "easeOut" }}
                  src={imageUrl}
                  className="w-full h-full object-cover"
                  alt="Background"
                />
              ) : (
                <div className="w-full h-full bg-[radial-gradient(circle_at_50%_50%,_rgba(26,27,31,0.6)_0%,_transparent_70%)]" />
              )}
            </AnimatePresence>

            {/* Atmospheric Vignette & Gradients for High Contrast & Text Readability */}
            <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_center,_transparent_0%,_#0d0e12_90%)] opacity-80" />
            <div className="absolute inset-0 pointer-events-none bg-gradient-to-t from-[#0d0e12] via-[#0d0e12]/75 to-transparent" />
            <div className="absolute inset-0 pointer-events-none bg-gradient-to-r from-[#0d0e12]/80 via-transparent to-transparent" />
          </div>

          {/* Top Header / Actions */}
          <header className="w-full pt-6 px-6 sm:px-10 flex justify-between items-center z-50 absolute top-0 left-0 right-0">
            <div className="flex items-center gap-2">
              {/* Back: solo oculta la pantalla, NO cancela. La descarga sigue en la tarjeta mini. */}
              {status === 'downloading' && (
                <button
                  onClick={() => setMinimized(true)}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.11] hover:bg-white/[0.16] backdrop-blur-md text-[#c0c6d6] hover:text-[#e3e2e7] font-medium text-xs sm:text-sm transition-all duration-200 cursor-pointer active:scale-[0.98] group"
                >
                  <ArrowLeft className="w-4 h-4 text-[#c0c6d6] group-hover:-translate-x-0.5 transition-transform duration-200" />
                  <span>{t('downloadModal.back')}</span>
                </button>
              )}

              {/* User / Brand Profile Pill */}
              {user?.gamertag && (
                <div className="flex items-center gap-3 px-3.5 py-1.5 bg-white/[0.075] backdrop-blur-md rounded-lg shadow-sm">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt={user.gamertag} className="w-7 h-7 rounded-lg object-cover bg-white/[0.11]" />
                  ) : (
                    <div className="w-7 h-7 rounded-lg bg-white/[0.11] flex items-center justify-center text-xs font-bold text-[#e3e2e7]">
                      {user.gamertag.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <span className="text-xs sm:text-sm text-[#e3e2e7] font-bold tracking-tight">{user.gamertag}</span>
                </div>
              )}
            </div>

            {/* Actions: Cancel or Close Button */}
            <div className="flex items-center gap-2">
              {status === 'downloading' && (
                <button
                  disabled={isAborting}
                  onClick={handleCancel}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.11] hover:bg-white/[0.16] backdrop-blur-md text-[#c0c6d6] hover:text-[#e3e2e7] font-medium text-xs sm:text-sm transition-all duration-200 cursor-pointer active:scale-[0.98] group ${
                    isAborting ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  <X className="w-4 h-4 text-[#c0c6d6] group-hover:scale-90 transition-transform duration-200" />
                  <span>{isAborting ? t('downloadModal.cancelling') : t('downloadModal.cancel')}</span>
                </button>
              )}

              {canClose && (
                <button
                  onClick={onClose}
                  className="w-9 h-9 rounded-lg bg-white/[0.11] hover:bg-white/[0.16] backdrop-blur-md text-[#c0c6d6] hover:text-[#e3e2e7] flex items-center justify-center transition-all duration-200 cursor-pointer active:scale-[0.98]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </header>

          {/* Download Status Area (Bottom Left) */}
          <div className="relative z-20 w-full p-6 sm:p-10 md:p-12 pb-10 md:pb-16 flex flex-col justify-end">
            <div className="w-full max-w-xl md:max-w-2xl flex flex-col gap-5">
              {/* Title */}
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
                className="flex items-end gap-3"
              >
                {status === 'error' && <XCircle className="w-8 h-8 md:w-10 md:h-10 text-[#c47a7a] mb-1 flex-shrink-0" />}

                <h1
                  className="text-3xl sm:text-4xl md:text-[44px] lg:text-[48px] font-extrabold text-[#e3e2e7] tracking-tight leading-tight flex items-end"
                  style={{ textShadow: '0 4px 24px rgba(0, 0, 0, 0.6)' }}
                >
                  {(() => {
                    let baseTitle = title || '';
                    if (!baseTitle) {
                      if (status === 'downloading') {
                        baseTitle = (showLogs && progress >= 90 && dynamicTitle) ? dynamicTitle : t('downloadModal.downloading');
                      } else if (status === 'completed') {
                        baseTitle = t('downloadModal.completed');
                      } else {
                        baseTitle = t('downloadModal.error');
                      }
                    }
                    return baseTitle.replace(/\.+$/, '');
                  })()}
                  {status === 'downloading' && <LoadingDots />}
                </h1>
              </motion.div>

              {/* Progress Section */}
              {(status === 'downloading' || status === 'completed') && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.15 }}
                  className="w-full flex flex-col gap-2.5"
                >
                  {/* Progress Bar Track */}
                  <div className="w-full h-2 md:h-2.5 bg-black/20 backdrop-blur-sm rounded-lg overflow-hidden shadow-inner relative">
                    {/* Fill */}
                    <motion.div
                      className={`h-full rounded-lg relative transition-colors duration-500 ${
                        status === 'completed'
                          ? 'bg-[#4f9e79] shadow-[0_0_14px_rgba(79,158,121,0.35)]'
                          : 'bg-[#aac7ff] shadow-[0_0_15px_rgba(170,199,255,0.4)]'
                      }`}
                      initial={false}
                      animate={{ width: `${actualProgress}%` }}
                      transition={{ ease: "linear", duration: 0.2 }}
                    >
                      {/* Subtle Top Highlight */}
                      <div className="absolute top-0 left-0 w-full h-[1px] bg-white/40 rounded-lg" />
                    </motion.div>
                  </div>

                  {/* Status Message and Percentage Row */}
                  <div className="flex justify-between items-center w-full mt-0.5 gap-4">
                    <p className="text-sm md:text-base text-[#c0c6d6] tracking-wide font-medium truncate">
                      {currentMessage}
                    </p>
                    <p className="text-sm md:text-base text-[#8b91a0] font-mono font-bold flex-shrink-0">
                      {Math.round(actualProgress)}%
                    </p>
                  </div>
                </motion.div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>

    {/* Tarjeta mini: la descarga sigue mientras se navega el launcher. Se arrastra a cualquier esquina. */}
    <AnimatePresence>
      {isVisible && minimized && (
        <MiniDownloadCard
          imageUrl={imageUrl}
          name={instanceName || ""}
          message={currentMessage}
          status={status}
          progress={actualProgress}
          isAborting={isAborting}
          onExpand={() => setMinimized(false)}
          onCancel={handleCancel}
        />
      )}
    </AnimatePresence>
    </>
  );
}
