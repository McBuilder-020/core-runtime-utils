import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, AlertCircle, RefreshCw, X, CircleArrowUp, ArrowRight } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { useLanguage } from '../hooks/useLanguage';

// Polling cada 10 min para detectar nuevas versiones sin reiniciar el launcher.
const UPDATE_POLL_INTERVAL_MS = 10 * 60 * 1000;

interface UpdaterProps {
  onUpdateComplete: () => void;
  onSkipUpdate: () => void;
}

const Updater: React.FC<UpdaterProps> = ({ onUpdateComplete, onSkipUpdate }) => {
  const { t } = useLanguage();
  const [updateObj, setUpdateObj] = useState<Update | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [contentLength, setContentLength] = useState<number>(0);

  const updateObjRef = useRef<Update | null>(null);
  const isDownloadingRef = useRef(false);
  useEffect(() => { updateObjRef.current = updateObj; }, [updateObj]);
  useEffect(() => { isDownloadingRef.current = isDownloading; }, [isDownloading]);

  useEffect(() => {
    checkForUpdates();

    const intervalId = setInterval(() => {
      pollForUpdates();
    }, UPDATE_POLL_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, []);

  const checkForUpdates = async () => {
    try {
      setIsChecking(true);
      setError(null);

      try {
        const version = await invoke('get_app_version') as string;
        if (version) setCurrentVersion(version);
      } catch { /* fallback */ }

      const update = await check();

      if (update) {
        updateObjRef.current = update;
        setUpdateObj(update);
        if (update.currentVersion) {
          setCurrentVersion(update.currentVersion);
        }
      } else {
        onUpdateComplete();
      }
    } catch (err) {
      console.warn('[Updater] Error verificando actualizaciones con tauri-plugin-updater:', err);
      // No bloqueamos el arranque del launcher si falla la verificación
      onUpdateComplete();
    } finally {
      setIsChecking(false);
    }
  };

  const pollForUpdates = async () => {
    if (updateObjRef.current || isDownloadingRef.current) return;
    try {
      const update = await check();
      if (update && !updateObjRef.current && !isDownloadingRef.current) {
        updateObjRef.current = update;
        setUpdateObj(update);
        if (update.currentVersion) {
          setCurrentVersion(update.currentVersion);
        }
      }
    } catch (err) {
      console.debug('[Updater] polling check failed:', err);
    }
  };

  const downloadUpdate = async () => {
    const update = updateObjRef.current;
    if (!update || isDownloadingRef.current) return;

    try {
      isDownloadingRef.current = true;
      setIsDownloading(true);
      setIsInstalling(false);
      setError(null);
      setDownloadProgress(0);
      setContentLength(0);

      let downloaded = 0;
      let total = 0;

      await update.download((event) => {
        switch (event.event) {
          case 'Started':
            total = event.data.contentLength ?? 0;
            if (total > 0) setContentLength(total);
            break;
          case 'Progress':
            downloaded += event.data.chunkLength;
            if (total > 0) {
              setDownloadProgress(Math.min(100, (downloaded / total) * 100));
            }
            break;
          case 'Finished':
            setDownloadProgress(100);
            break;
        }
      });

      setIsInstalling(true);

      // Cerrar los auxiliares justo antes de instalar, con la descarga verificada.
      await invoke('prepare_for_update');
      // Windows instala sin ventana y relanza el launcher automáticamente.
      await update.install();
      // macOS/Linux necesitan relanzar la app tras instalar.
      await relaunch();

    } catch (err: any) {
      console.error('Error descargando actualización:', err);
      setError(err?.message || 'Error descargando actualización');
      isDownloadingRef.current = false;
      setIsDownloading(false);
      setIsInstalling(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  if (isChecking && !updateObj) {
    return null;
  }

  if (!updateObj && !error) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-[#0a0b0e]/70 backdrop-blur-md p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
        className="bg-[#141417]/93 backdrop-blur-2xl saturate-150 p-6 rounded-lg max-w-lg w-full shadow-2xl flex flex-col overflow-hidden relative"
      >
        <AnimatePresence mode="wait">
          {updateObj && !isDownloading && !error && (
            <motion.div
              key="update-available"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
              className="flex flex-col gap-4"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-white/[0.11] flex items-center justify-center text-white">
                    <CircleArrowUp className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-white tracking-tight">
                      {t('updater.updateAvailable')}
                    </h2>
                    <p className="text-xs text-[#8b91a0]">
                      {t('updater.subtitle')}
                    </p>
                  </div>
                </div>
              </div>

              {/* Version & Size Card */}
              <div className="bg-white/[0.075] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8b91a0]">{t('updater.currentVersion')}</span>
                  <span className="font-semibold text-white/80">{currentVersion ? `v${currentVersion}` : '---'}</span>
                </div>
                
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8b91a0]">{t('updater.newVersion')}</span>
                  <span className="font-bold text-white bg-white/[0.12] px-2.5 py-0.5 rounded-lg">
                    v{updateObj.version}
                  </span>
                </div>

                {contentLength > 0 && (
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-white/5">
                    <span className="text-[#8b91a0]">{t('updater.size')}</span>
                    <span className="font-medium text-white/90">{formatFileSize(contentLength)}</span>
                  </div>
                )}
              </div>

              {/* Release Notes */}
              {updateObj.body && (
                <div className="bg-white/[0.075] rounded-lg p-4 text-left">
                  <h3 className="text-xs font-semibold text-white mb-2 flex items-center gap-1.5">
                    <span>{t('updater.releaseNotes')}</span>
                  </h3>
                  <div className="text-xs text-[#8b91a0] leading-relaxed max-h-36 overflow-y-auto pr-1 whitespace-pre-line">
                    {updateObj.body}
                  </div>
                </div>
              )}

              {/* Modal Footer / Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
                <button
                  onClick={downloadUpdate}
                  className="py-2.5 px-5 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md active:scale-[0.98]"
                >
                  <Download className="w-4 h-4" />
                  <span>{t('updater.download')}</span>
                  <ArrowRight className="w-3.5 h-3.5 opacity-80" />
                </button>
              </div>
            </motion.div>
          )}

          {isDownloading && (
            <motion.div
              key="downloading"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
              className="flex flex-col gap-4"
            >
              {/* Header */}
              <div className="flex items-center gap-3 pb-4 border-b border-white/10">
                <div className="w-9 h-9 rounded-lg bg-white/[0.11] flex items-center justify-center text-white">
                  {isInstalling ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5 animate-pulse" />}
                </div>
                <div>
                  <h2 className="text-base font-bold text-white tracking-tight">
                    {t(isInstalling ? 'updater.installing' : 'updater.downloading')}
                  </h2>
                  <p className="text-xs text-[#8b91a0]">
                    v{updateObj?.version || ''}
                  </p>
                </div>
              </div>

              {/* Progress Container */}
              <div className="bg-white/[0.075] rounded-lg p-5 space-y-3">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-[#8b91a0] font-medium">{t('updater.progress')}</span>
                  <span className="font-bold text-white text-sm">
                    {contentLength > 0 || downloadProgress === 100 ? `${Math.floor(downloadProgress)}%` : t('updater.downloading')}
                  </span>
                </div>

                <div className="w-full h-2.5 bg-black/20 rounded-lg overflow-hidden p-0.5">
                  <motion.div
                    className={`h-full bg-white/90 rounded-lg relative overflow-hidden ${contentLength === 0 && downloadProgress < 100 ? 'animate-pulse' : ''}`}
                    initial={{ width: 0 }}
                    animate={{ width: contentLength === 0 && downloadProgress < 100 ? '35%' : `${downloadProgress}%` }}
                    transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
                  >
                    <span className="absolute inset-0 progress-shimmer" />
                  </motion.div>
                </div>
              </div>

              <p className="text-xs text-white/40 text-center">
                {t('updater.restarting')}
              </p>
            </motion.div>
          )}

          {error && (
            <motion.div
              key="error"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
              className="flex flex-col gap-4"
            >
              {/* Header */}
              <div className="flex items-center gap-3 pb-4 border-b border-white/10">
                <div className="w-9 h-9 rounded-lg bg-red-500/20 flex items-center justify-center text-white">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white tracking-tight">
                    {t('updater.error')}
                  </h2>
                  <p className="text-xs text-[#8b91a0]">
                    {error}
                  </p>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  onClick={onSkipUpdate}
                  className="py-2.5 px-4 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                >
                  <X className="w-4 h-4" />
                  <span>{t('updater.continue')}</span>
                </button>

                <button
                  onClick={checkForUpdates}
                  className="py-2.5 px-4 rounded-lg bg-white/[0.16] hover:bg-white/[0.22] text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md active:scale-[0.98]"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t('updater.retry')}</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
};

export default Updater;

