import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, XCircle, Loader2, X } from 'lucide-react';

interface DownloadProgressProps {
  isVisible: boolean;
  progress: number;
  status: 'downloading' | 'completed' | 'error';
  message: string;
  onClose: () => void;
  title?: string;
}

export default function DownloadProgress({ 
  isVisible, 
  progress, 
  status, 
  message, 
  onClose,
  title
}: DownloadProgressProps) {
  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 30, scale: 0.95 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          className="fixed bottom-6 right-6 w-96 bg-[#131315] border border-white/10 rounded-lg p-5 shadow-2xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <div className="flex items-center gap-2.5">
              {status === 'downloading' && (
                <Loader2 className="w-4 h-4 animate-spin text-[#3e90ff]" />
              )}
              {status === 'completed' && (
                <CheckCircle className="w-4 h-4 text-[#5fa07f]" />
              )}
              {status === 'error' && (
                <XCircle className="w-4 h-4 text-[#c47a7a]" />
              )}
              <h3 className="text-xs font-bold text-white tracking-tight">
                {title || (
                  <>
                    {status === 'downloading' && 'Descargando mods...'}
                    {status === 'completed' && 'Descarga completada'}
                    {status === 'error' && 'Error en descarga'}
                  </>
                )}
              </h3>
            </div>
            <button
              onClick={onClose}
              className="w-7 h-7 rounded-lg bg-[#1a1a1d] hover:bg-[#222225] border border-white/10 text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-3 space-y-3">
            <p className="text-xs text-[#8b91a0] leading-relaxed line-clamp-2">{message}</p>
            
            {status === 'downloading' && (
              <div className="space-y-2">
                <div className="flex justify-between items-center text-[11px] text-[#8b91a0]">
                  <span>Progreso</span>
                  <span className="font-bold text-[#3e90ff]">{Math.round(progress)}%</span>
                </div>
                <div className="w-full bg-[#0e0e10] border border-white/10 rounded-lg h-2.5 overflow-hidden p-0.5">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${progress}%` }}
                    transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
                    className="h-full bg-[#3e90ff] rounded-lg relative overflow-hidden"
                  >
                    <span className="absolute inset-0 progress-shimmer" />
                  </motion.div>
                </div>
              </div>
            )}

            {status === 'completed' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex items-center gap-2 p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-lg text-[#6fae8f] text-xs"
              >
                <CheckCircle className="w-4 h-4 flex-shrink-0" />
                <span>Mods descargados y actualizados</span>
              </motion.div>
            )}

            {status === 'error' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex items-center gap-2 p-2.5 bg-red-500/10 border border-red-500/20 rounded-lg text-[#cf8f8f] text-xs"
              >
                <XCircle className="w-4 h-4 flex-shrink-0" />
                <span>Error al descargar los mods</span>
              </motion.div>
            )}
          </div>

          {status === 'completed' && (
            <button
              onClick={onClose}
              className="w-full mt-3 py-2 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] text-white font-medium text-xs flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
            >
              Continuar
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
