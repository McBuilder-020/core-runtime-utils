import { useEffect, useState } from 'react';
import { applyHalloween, isHalloweenActive } from './halloween';

const CHANGE_EVENT = 'ethernal-christmas-change';

/** Fechas locales, inclusive: del 8 al 31 de diciembre de cada año. */
export function isChristmasSeason(date = new Date()): boolean {
  return date.getMonth() === 11 && date.getDate() >= 8;
}

export function isChristmasActive(): boolean {
  return isChristmasSeason();
}

export function initChristmas(): boolean {
  const active = isChristmasActive();
  document.documentElement.classList.toggle('christmas-theme', active);
  // Sincroniza la otra temática estacional al cambiar la fecha.
  applyHalloween(isHalloweenActive());
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return active;
}

export function useChristmas() {
  const [active, setActive] = useState(isChristmasActive);

  useEffect(() => {
    const refresh = () => {
      setActive(isChristmasActive());
    };
    const synchronize = () => initChristmas();
    // Reevalúa la fecha si el launcher sigue abierto al cambiar de día.
    const timer = window.setInterval(synchronize, 60_000);
    window.addEventListener(CHANGE_EVENT, refresh);
    window.addEventListener('focus', synchronize);
    document.addEventListener('visibilitychange', synchronize);
    synchronize();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(CHANGE_EVENT, refresh);
      window.removeEventListener('focus', synchronize);
      document.removeEventListener('visibilitychange', synchronize);
    };
  }, []);

  return { isChristmas: active };
}
