import { useState, useEffect, useCallback } from 'react';
import confetti from 'canvas-confetti';

export type HalloweenMode = 'auto' | 'force_on' | 'force_off';

export const HALLOWEEN_STORAGE_KEY = 'ethernal.halloween_mode';

/**
 * Devuelve true si el mes actual es Octubre (mes 9 en base 0 en JavaScript).
 */
export function isOctober(): boolean {
  return new Date().getMonth() === 9;
}

/**
 * Obtiene el modo de Halloween configurado ('auto', 'force_on', 'force_off').
 * Por defecto es 'auto', el cual se activa automáticamente si es Octubre.
 */
export function getHalloweenMode(): HalloweenMode {
  try {
    const saved = localStorage.getItem(HALLOWEEN_STORAGE_KEY);
    if (saved === 'auto' || saved === 'force_on' || saved === 'force_off') {
      return saved;
    }
  } catch {
    // Si localStorage no está disponible, cae en auto por defecto
  }
  return 'auto';
}

/**
 * Determina si la temática de Halloween debe estar activa en este momento.
 */
export function isHalloweenActive(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('christmas-theme')) return false;
  const mode = getHalloweenMode();
  if (mode === 'force_on') return true;
  if (mode === 'force_off') return false;
  return isOctober();
}

/**
 * Aplica o retira la clase `halloween-theme` en <html> y notifica a los oyentes.
 */
export function applyHalloween(active: boolean) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.classList.toggle('halloween-theme', active);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ethernal-halloween-change', { detail: { active } }));
  }
}

/**
 * Establece el modo de Halloween, lo guarda en localStorage y actualiza el DOM al instante.
 */
export function setHalloweenMode(mode: HalloweenMode) {
  try {
    localStorage.setItem(HALLOWEEN_STORAGE_KEY, mode);
  } catch {}
  applyHalloween(isHalloweenActive());
}

/**
 * Se llama antes del primer render en main.tsx para aplicar la temática sin parpadeos.
 */
export function initHalloween(): boolean {
  const active = isHalloweenActive();
  applyHalloween(active);
  return active;
}

/**
 * Hook de React para reaccionar a la temática de Halloween en cualquier componente.
 */
export function useHalloween() {
  const [isActive, setIsActive] = useState<boolean>(() => isHalloweenActive());
  const [mode, setModeState] = useState<HalloweenMode>(() => getHalloweenMode());

  useEffect(() => {
    const handler = () => {
      setIsActive(isHalloweenActive());
      setModeState(getHalloweenMode());
    };
    window.addEventListener('ethernal-halloween-change', handler);
    return () => window.removeEventListener('ethernal-halloween-change', handler);
  }, []);

  const updateMode = useCallback((newMode: HalloweenMode) => {
    setHalloweenMode(newMode);
    setIsActive(isHalloweenActive());
    setModeState(newMode);
  }, []);

  return {
    isHalloween: isActive,
    mode,
    setMode: updateMode,
    isOctober: isOctober(),
  };
}

/**
 * Lanza confeti temático de Halloween (naranja calabaza, morado bruja, dorado y negro).
 */
export function fireHalloweenConfetti(originX = 0.5, originY = 0.3) {
  try {
    confetti({
      particleCount: 50,
      spread: 70,
      origin: { x: originX, y: originY },
      colors: ['#ff6b00', '#ffa500', '#9333ea', '#c084fc', '#1f2937', '#ffffff'],
      shapes: ['circle', 'square'],
      scalar: 1.1,
      zIndex: 99999,
    });
  } catch (err) {
    console.warn('No se pudo lanzar el confeti de Halloween:', err);
  }
}
