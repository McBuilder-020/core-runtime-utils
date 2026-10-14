import { motion, AnimatePresence } from 'framer-motion';
import { useLanguage } from '../contexts/LanguageContext';
import { invoke } from '@tauri-apps/api/core';
import { openPath } from '@tauri-apps/plugin-opener';
import { useState, useEffect, useRef } from 'react';
import { LogOut, FileText, X, ChevronDown } from 'lucide-react';
import banpageRender from '../assets/Banpage.png';

interface BannedPageProps {
  banReason?: string;
  bannedAt?: string;
  bannedBy?: string;
  user?: any;
  serverUrl?: string;
}

// Los Términos y Condiciones viven en i18n (banned.terms) y se renderizan según
// el idioma del launcher. El botón "View Terms" abre este contenido en un modal
// in-app (NO redirige a la web).

export default function BannedPage({ banReason, user }: BannedPageProps) {
  const { t, translations } = useLanguage();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [unbanning, setUnbanning] = useState(false);
  const [unbanError, setUnbanError] = useState<string | null>(null);
  const unbanningRef = useRef(false);
  // Gate de aceptación de Términos: no se pueden cerrar hasta scrollear al final.
  const [scrolledToBottom, setScrolledToBottom] = useState(false);
  const termsBodyRef = useRef<HTMLDivElement>(null);

  const displayReason = banReason === 'Se han infringido las normas de la comunidad' || banReason === 'Community rules have been violated.'
    ? null
    : banReason;

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await invoke('clear_auth_session');
      window.location.reload();
    } catch (error) {
      console.error('Error logging out:', error);
      setIsLoggingOut(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'u') {
        if (user?.role !== 'admin') return;
        e.preventDefault();
        if (unbanningRef.current) return;
        unbanningRef.current = true;
        setUnbanning(true);
        setUnbanError(null);
        try {
          // Comando Rust: refresca el token MC (que en la BannedPage puede estar
          // expirado — nada lo refresca aquí) y manda el DELETE con el Bearer
          // fresco. La autorización real (rol admin) la valida el server. Antes
          // el fetch desde JS mandaba un token stale / sin Bearer → 401 → la
          // pestaña "Access Denied" nunca se quitaba.
          await invoke('admin_self_unban');
          window.location.reload();
        } catch (err) {
          const msg = typeof err === 'string' ? err : (err as any)?.message || String(err);
          setUnbanError(
            msg.includes('401')
              ? 'Sesión expirada. Cierra sesión, vuelve a iniciar y reintenta Ctrl+U.'
              : `No se pudo desbanear: ${msg}`
          );
          unbanningRef.current = false;
          setUnbanning(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user]);

  // Al entrar a la pantalla de ban, abrir los Términos automáticamente.
  useEffect(() => {
    setShowTerms(true);
  }, []);

  // Cada vez que se abren los Términos, resetear el gate de scroll. Si el
  // contenido entra sin necesidad de scroll, habilitar el cierre de una.
  useEffect(() => {
    if (!showTerms) return;
    setScrolledToBottom(false);
    const id = requestAnimationFrame(() => {
      const el = termsBodyRef.current;
      if (el && el.scrollHeight - el.clientHeight <= 24) setScrolledToBottom(true);
    });
    return () => cancelAnimationFrame(id);
  }, [showTerms]);

  // Solo se pueden cerrar los Términos tras llegar al final.
  const closeTerms = () => { if (scrolledToBottom) setShowTerms(false); };

  return (
    <div className="fixed inset-0 h-screen w-screen bg-[#08090a] flex items-center justify-center p-6 select-none overflow-hidden z-[9999] font-sans">
      {/* Render de fondo (Banpage.png) + overlay oscuro tenue para legibilidad.
          El render ya es oscuro y el personaje va a la izquierda, mientras el
          contenido va centrado sobre la zona oscura → texto legible sin tapar el arte. */}
      <img
        src={banpageRender}
        alt=""
        className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      />
      <div className="absolute inset-0 pointer-events-none bg-black/40" />

      {/* Halo radial sutil arriba y vignette abajo, igual que el login */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_-10%,rgba(255,255,255,0.04),transparent_55%)]" />
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_100%_100%,rgba(0,0,0,0.5),transparent_60%)]" />
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-md flex flex-col text-center -translate-y-10"
      >
        {/* Heading */}
        <h1 className="text-3xl font-bold text-white tracking-tight">
          {t('banned.accessDenied') || 'Account suspended'}
        </h1>
        <p className="text-sm text-white/50 mt-2 leading-relaxed mb-8">
          {t('banned.accountSuspendedDescription')}
        </p>

        {/* Reason box */}
        {displayReason && (
          <div className="rounded-md bg-white/[0.05] p-4 mb-8">
            <span className="text-[10px] uppercase tracking-[0.2em] text-white/40 font-semibold">
              {t('banned.reasonLabel') || 'Reason'}
            </span>
            <p className="text-sm text-white/80 mt-1 leading-snug break-words">
              {displayReason}
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-col gap-3">
          <button
            onClick={handleLogout}
            disabled={isLoggingOut}
            className="w-full h-12 bg-white !text-black hover:bg-white/90 disabled:opacity-50 disabled:cursor-not-allowed rounded-md font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors"
          >
            {isLoggingOut ? (
              <div className="w-4 h-4 border-2 border-black/30 border-t-black rounded-full animate-spin" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
            <span>{isLoggingOut ? t('app.processing') : t('banned.continue')}</span>
          </button>

          <button
            onClick={() => setShowTerms(true)}
            className="w-full h-11 bg-white/[0.075] hover:bg-white/[0.11] text-white/80 hover:text-white rounded-lg font-medium text-xs flex items-center justify-center gap-2.5 transition-colors cursor-pointer active:scale-[0.98]"
          >
            <FileText className="w-4 h-4" />
            <span>{t('banned.viewTerms')}</span>
          </button>
        </div>

        {/* Feedback del auto-desbaneo (Ctrl+U). Inline porque los toasts quedan
            detrás de este overlay z-[9999] y el admin no los vería. */}
        {(unbanning || unbanError) && (
          <p className={`mt-4 text-xs leading-relaxed ${unbanError ? 'text-[#c47a7a]/80' : 'text-white/40'}`}>
            {unbanning ? 'Desbaneando…' : unbanError}
          </p>
        )}

        {/* Footer — solo "Privacy", abre la política de privacidad en el navegador. */}
        <div className="flex items-center justify-center mt-12 text-xs text-white/30">
          <button
            type="button"
            onClick={async () => {
              const url = 'https://ethernalstudios.com/privacy';
              // Misma cascada que App.tsx: el comando Rust `open_url` abre vía la
              // API del SO (ShellExecute) y es el que SÍ funciona. `openPath` es
              // para rutas de archivo (no URLs) y `window.open` no abre el
              // navegador externo dentro del webview de Tauri — por eso el botón
              // antes no hacía nada.
              try { await invoke('open_url', { url }); }
              catch {
                try { await openPath(url); }
                catch { window.open(url, '_blank'); }
              }
            }}
            className="hover:text-white/60 transition-colors cursor-pointer"
          >
            Privacy
          </button>
        </div>
      </motion.div>

      {/* Modal de Términos y Condiciones — in-app, fondo oscuro sólido, sin neon
          y SIN el render dentro (el render es solo el fondo de la pantalla de ban). */}
      <AnimatePresence>
        {showTerms && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[10000] flex items-center justify-center bg-[#0a0b0e]/85 backdrop-blur-md p-6"
            onClick={closeTerms}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 10 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-2xl max-h-[85vh] rounded-lg bg-[#17171b] overflow-hidden flex flex-col shadow-2xl"
            >
              {/* Header */}
              <div className="flex items-center justify-between px-6 py-5 border-b border-white/10 bg-white/[0.075]">
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-white/70" />
                  <div>
                    <h2 className="text-lg font-semibold text-white tracking-tight leading-none">
                      {t('banned.terms.title')}
                    </h2>
                    <p className="text-[11px] text-white/40 mt-1.5">
                      {t('banned.terms.lastUpdated')}
                    </p>
                  </div>
                </div>
                {scrolledToBottom && (
                  <button
                    onClick={() => setShowTerms(false)}
                    aria-label={t('banned.terms.close')}
                    className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white/60 hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Cuerpo scrollable — alineado a la izquierda y justificado (formal,
                  como un documento legal). El texto sale de i18n según el idioma. */}
              <div
                ref={termsBodyRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (el.scrollHeight - el.scrollTop - el.clientHeight <= 24) setScrolledToBottom(true);
                }}
                className="overflow-y-auto px-6 py-5 space-y-5 text-left"
              >
                <p className="text-sm text-white/70 leading-relaxed text-justify">
                  {t('banned.terms.intro')}
                </p>

                {translations.banned.terms.sections.map((s) => (
                  <div key={s.title}>
                    <h3 className="text-sm font-semibold text-white mb-1.5">{s.title}</h3>
                    <p className="text-sm text-white/65 leading-relaxed text-justify">{s.body}</p>
                    {s.bullets && (
                      <ul className="mt-2 space-y-1.5">
                        {s.bullets.map((b) => (
                          <li key={b} className="flex gap-2 text-sm text-white/55 leading-relaxed text-justify">
                            <span className="select-none text-white/35 leading-relaxed">•</span>
                            <span className="flex-1">{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>

              {/* Footer */}
              <div className="px-6 py-4 border-t border-white/10">
                {scrolledToBottom ? (
                  <button
                    onClick={() => setShowTerms(false)}
                    className="w-full h-11 bg-white !text-black hover:bg-white/90 rounded-md font-semibold text-sm transition-colors"
                  >
                    {t('banned.terms.close')}
                  </button>
                ) : (
                  <div className="w-full h-11 rounded-md bg-white/[0.075] text-white/35 flex items-center justify-center gap-2 cursor-not-allowed select-none">
                    <ChevronDown className="w-5 h-5 animate-bounce" />
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
