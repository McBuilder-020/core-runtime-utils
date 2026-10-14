import { motion, AnimatePresence } from 'framer-motion';
import { createPortal } from 'react-dom';
import { Bell, XCircle, AlertTriangle, Info, X } from 'lucide-react';
import { Notification } from '../hooks/useNotifications';
import { useLanguage } from '../hooks/useLanguage';

interface NotificationPanelProps {
  notifications: Notification[];
  onDismiss: (id: string) => void;
}

const iconMap = {
  success: Bell,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

const badgeStyleMap = {
  success: 'bg-emerald-500/20 text-white',
  error: 'bg-red-500/20 text-white',
  warning: 'bg-amber-500/20 text-white',
  info: 'bg-[#3e90ff]/20 text-white',
};

export default function NotificationPanel({ notifications, onDismiss }: NotificationPanelProps) {
  const { t, language } = useLanguage();

  return createPortal(
    <div className="fixed top-6 right-6 z-[99999] flex flex-col gap-2.5 pointer-events-none" style={{ maxWidth: '400px', width: 'calc(100% - 3rem)' }}>
      <AnimatePresence>
        {notifications.map((notification) => {
          const Icon = iconMap[notification.type] || Info;
          const badgeClass = badgeStyleMap[notification.type] || badgeStyleMap.info;

          return (
            <motion.div
              key={notification.id}
              initial={{ opacity: 0, y: -16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 80, scale: 0.95 }}
              transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
              className="pointer-events-auto"
            >
              <div
                className="overlay-surface flex items-start gap-3 p-3.5 bg-white/[0.075] rounded-lg shadow-2xl backdrop-blur-md relative group"
                lang={language}
              >
                <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${badgeClass}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0 pr-4">
                  <div className="font-semibold text-white text-xs leading-tight">
                    {t(notification.title)}
                  </div>
                  {notification.text && (
                    <div className="text-[#8b91a0] text-[11px] mt-1 leading-relaxed">
                      {t(notification.text)}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => onDismiss(notification.id)}
                  className="absolute top-2.5 right-2.5 w-6 h-6 rounded-md bg-transparent hover:bg-white/[0.11] text-white/40 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>,
    document.body
  );
}
