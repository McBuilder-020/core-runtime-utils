import { motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { useLanguage } from '../contexts/LanguageContext';
import { useEffect, useRef } from 'react';
import noEventsRender from '../assets/NoEventsAvailable.png';

interface DeactivatedPageProps {
    user?: any;
    serverUrl?: string;
}

export default function DeactivatedPage({ user, serverUrl }: DeactivatedPageProps) {
    const { t } = useLanguage();
    const activatingRef = useRef(false);

    useEffect(() => {
        const handleKeyDown = async (e: KeyboardEvent) => {
            if (e.ctrlKey && e.key.toLowerCase() === 'u') {
                if (user?.role !== 'admin') return;
                e.preventDefault();
                if (activatingRef.current) return;
                activatingRef.current = true;
                try {
                    // Comando Rust: refresca el token MC (que aquí puede estar
                    // expirado — nada lo refresca en esta pantalla) y manda el PUT
                    // /activate con el Bearer fresco. La autorización real (rol
                    // admin) la valida el server. Antes el fetch desde JS iba con
                    // headers x-staff/x-user-uuid y SIN Bearer → 401 → el Ctrl+U
                    // no hacía nada y el admin quedaba encerrado en la pantalla.
                    await invoke('admin_self_activate');
                    window.location.reload();
                } catch (error) {
                    console.error('[DeactivatedPage] Error en auto-activación:', error);
                    activatingRef.current = false;
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [user, serverUrl]);

    return (
        <div className="fixed inset-0 h-screen w-screen bg-[#08090a] flex items-center justify-center p-6 select-none overflow-hidden z-[9999] font-sans">
            {/* Render de fondo (NoEventsAvailable.png) + overlay oscuro tenue para
                legibilidad, mismo patrón que la BannedPage. */}
            <img
                src={noEventsRender}
                alt=""
                className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />
            <div className="absolute inset-0 pointer-events-none bg-black/40" />

            {/* Halo radial sutil + vignette, mismo lenguaje visual que login/baneo */}
            <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_-10%,rgba(255,255,255,0.04),transparent_55%)]" />
            <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_100%_100%,rgba(0,0,0,0.5),transparent_60%)]" />
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />

            <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                className="relative z-10 w-full max-w-md flex flex-col items-center text-center"
            >
                {/* Title */}
                <h1 className="text-3xl sm:text-4xl font-bold text-white tracking-tight leading-[1.1]">
                    {t('banned.deactivated.title')}
                </h1>

                <p className="text-sm text-white/50 mt-4 leading-relaxed max-w-sm">
                    {t('banned.deactivated.description')}
                </p>
            </motion.div>
        </div>
    );
}
