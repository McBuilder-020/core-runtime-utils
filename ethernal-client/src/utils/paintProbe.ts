import { invoke } from '@tauri-apps/api/core';

/**
 * Comprueba que lo que pinta el WebView llega a la ventana (solo Linux).
 *
 * Pone una marca de 16x16 px en la esquina, casi negra para que no se note, le va
 * cambiando el color y pide al backend que lea ese píxel de la ventana real. El
 * veredicto lo da `paint_probe.rs`: dos colores seguidos bien leídos = se ve;
 * varios segundos sin verlos con la ventana activa = está vacía o congelada, y el
 * próximo arranque baja a compositing por CPU.
 */
const COLORS = [[36, 10, 10], [10, 10, 36]] as const;

/** Espera entre cambiar el color y leerlo. Crece para no condenar a un equipo lento. */
const WAITS_MS = [100, 250, 600, 1200, 2000, 2500];

/** Unos 2 minutos. Solo se agota si la ventana nunca llega a estar activa: no se juzga. */
const MAX_TRIES = 50;

export async function verifyPaint(): Promise<'painted' | 'blank' | 'skip'> {
  if (!document.documentElement.classList.contains('linux-webview')) return 'skip';
  const mark = document.createElement('div');
  mark.setAttribute('aria-hidden', 'true');
  mark.style.cssText =
    'position:fixed;left:0;top:0;width:16px;height:16px;z-index:2147483647;pointer-events:none';
  try {
    for (let i = 0; i < MAX_TRIES; i++) {
      const color = COLORS[i % 2];
      mark.style.backgroundColor = `rgb(${color.join(',')})`;
      if (!mark.isConnected) document.documentElement.appendChild(mark);
      await new Promise((r) => setTimeout(r, WAITS_MS[Math.min(i, WAITS_MS.length - 1)]));
      const verdict = await invoke<string>('paint_probe', { color });
      if (verdict !== 'again') return verdict as 'painted' | 'blank' | 'skip';
    }
  } catch {
    /* sin comprobación: como siempre */
  } finally {
    mark.remove();
  }
  return 'skip';
}
