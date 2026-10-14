// Modal de debug accesible solo para admins via F12.
//
// Linux-focused. En Windows/macOS muestra placeholder. Tres tabs:
//   - Logs: read del debug.log persistente (`~/.local/share/ethernalclient/debug.log`)
//   - DevTools: botón para abrir la consola del WebView
//   - Acciones: limpiar log, refresh, etc.
//
// Activación: F12 si el user actual tiene role === 'admin'. Cualquier otro
// user que apriete F12 no hace nada (Tauri intercepta el evento aún sin role).

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { RefreshCw, Download, Trash2, Terminal, Wrench, X } from 'lucide-react';

type Props = {
    isAdmin: boolean;
};

export default function DebugConsole({ isAdmin }: Props) {
    const [open, setOpen] = useState(false);
    const [logs, setLogs] = useState<string>('');
    const [tab, setTab] = useState<'logs' | 'actions'>('logs');
    const [loading, setLoading] = useState(false);
    const preRef = useRef<HTMLPreElement>(null);

    // F12 listener — global. Si NO admin, no abre.
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (e.key !== 'F12') return;
            if (!isAdmin) return;
            e.preventDefault();
            setOpen((o) => !o);
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [isAdmin]);

    // Al abrir el modal, recarga el log.
    const refreshLogs = async () => {
        setLoading(true);
        try {
            const txt = await invoke<string>('read_debug_log');
            setLogs(txt);
            // Scroll al final.
            setTimeout(() => {
                if (preRef.current) preRef.current.scrollTop = preRef.current.scrollHeight;
            }, 50);
        } catch (e) {
            setLogs(`error: ${e}`);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open) refreshLogs();
    }, [open]);

    const clearLogs = async () => {
        try {
            await invoke('clear_debug_log');
            await refreshLogs();
        } catch (e) {
            console.error(e);
        }
    };

    const openDevtools = async () => {
        try {
            await invoke('open_devtools', { isAdmin });
        } catch (e) {
            console.error('open_devtools failed:', e);
        }
    };

    const downloadLogs = () => {
        const blob = new Blob([logs], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `ethernalclient-debug-${new Date().toISOString().replace(/:/g, '-')}.log`;
        a.click();
        URL.revokeObjectURL(a.href);
    };

    if (!open) return null;

    return (
        <div
            className="fixed inset-0 z-[99999] flex items-center justify-center bg-[#0a0b0e]/85 backdrop-blur-md p-6"
            onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
            <div className="bg-[#17171b] rounded-lg shadow-2xl w-[90%] max-w-5xl h-[85%] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/[0.075]">
                    <div className="flex items-center gap-2.5">
                        <Terminal className="w-4 h-4 text-[#3e90ff]" />
                        <div className="font-bold text-sm text-white">
                            Ethernal Debug Console <span className="text-[#8b91a0] font-normal text-xs">(admin) — F12 para cerrar</span>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setTab('logs')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                tab === 'logs'
                                    ? 'bg-[#3e90ff]/20 text-white'
                                    : 'bg-white/[0.11] text-white/70 hover:text-white'
                            }`}
                        >
                            Logs
                        </button>
                        <button
                            onClick={() => setTab('actions')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                tab === 'actions'
                                    ? 'bg-[#3e90ff]/20 text-white'
                                    : 'bg-white/[0.11] text-white/70 hover:text-white'
                            }`}
                        >
                            Actions
                        </button>
                        <button
                            onClick={() => setOpen(false)}
                            className="w-8 h-8 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-[#8b91a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer ml-2"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                </div>

                {tab === 'logs' && (
                    <>
                        <div className="px-6 py-3 border-b border-white/10 bg-white/[0.05] flex items-center gap-2.5">
                            <button
                                onClick={refreshLogs}
                                disabled={loading}
                                className="py-1.5 px-3 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98] disabled:opacity-50"
                            >
                                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                                <span>{loading ? 'Cargando…' : 'Refresh'}</span>
                            </button>
                            <button
                                onClick={downloadLogs}
                                className="py-1.5 px-3 rounded-lg bg-white/[0.11] hover:bg-white/[0.15] text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98]"
                            >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download</span>
                            </button>
                            <button
                                onClick={clearLogs}
                                className="py-1.5 px-3 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.98]"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Clear</span>
                            </button>
                            <span className="ml-auto text-xs text-[#8b91a0]">
                                {logs.length.toLocaleString()} caracteres
                            </span>
                        </div>
                        <pre
                            ref={preRef}
                            className="flex-1 m-0 p-6 overflow-auto whitespace-pre-wrap break-all bg-black/20 text-[#8b91a0] font-mono text-xs leading-relaxed"
                        >
                            {logs || '(no logs yet — Linux-only feature)'}
                        </pre>
                    </>
                )}

                {tab === 'actions' && (
                    <div className="p-8 bg-black/20 flex-1 flex flex-col gap-3.5 overflow-y-auto">
                        <button
                            onClick={openDevtools}
                            className="p-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.075] text-white font-semibold text-xs flex items-center gap-3 transition-colors cursor-pointer text-left group"
                        >
                            <div className="w-8 h-8 rounded-lg bg-[#3e90ff]/20 text-white flex items-center justify-center flex-shrink-0">
                                <Wrench className="w-4 h-4" />
                            </div>
                            <div>
                                <div className="text-white text-xs font-semibold">Abrir DevTools del WebView</div>
                                <div className="text-[#8b91a0] text-[11px] font-normal mt-0.5">Inspeccionar el DOM, consola de JavaScript y estilos</div>
                            </div>
                        </button>

                        <button
                            onClick={clearLogs}
                            className="p-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.075] text-white font-semibold text-xs flex items-center gap-3 transition-colors cursor-pointer text-left group"
                        >
                            <div className="w-8 h-8 rounded-lg bg-red-500/20 text-white flex items-center justify-center flex-shrink-0">
                                <Trash2 className="w-4 h-4" />
                            </div>
                            <div>
                                <div className="text-white text-xs font-semibold">Limpiar debug.log</div>
                                <div className="text-[#8b91a0] text-[11px] font-normal mt-0.5">Vacía el archivo local de logs persistentes</div>
                            </div>
                        </button>

                        <button
                            onClick={downloadLogs}
                            className="p-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.075] text-white font-semibold text-xs flex items-center gap-3 transition-colors cursor-pointer text-left group"
                        >
                            <div className="w-8 h-8 rounded-lg bg-white/[0.11] text-white flex items-center justify-center flex-shrink-0">
                                <Download className="w-4 h-4 text-[#8b91a0]" />
                            </div>
                            <div>
                                <div className="text-white text-xs font-semibold">Descargar debug.log como archivo</div>
                                <div className="text-[#8b91a0] text-[11px] font-normal mt-0.5">Guarda una copia descargable en tu disco</div>
                            </div>
                        </button>

                        <div className="bg-white/[0.05] rounded-lg p-4 text-xs text-[#8b91a0] mt-4 space-y-2">
                            <div className="font-semibold text-white">Path del log (Linux):</div>
                            <code className="block bg-white/[0.075] px-3 py-2 rounded-lg text-white/90 font-mono text-[11px]">
                                ~/.local/share/ethernalclient/debug.log
                            </code>
                            <div className="text-[11px] text-[#8b91a0] leading-relaxed pt-1">
                                El log captura: variables de entorno de boot, spawn del sistema de seguridad, open folder handlers, launch instance y errores del sistema.
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
