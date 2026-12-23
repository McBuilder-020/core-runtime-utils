import { useEffect, useState, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isLowEffects, LOW_EFFECTS_KEY } from './renderProfile';

/**
 * Vídeos de la interfaz: portadas de instancia y pase de la pantalla de entrada.
 *
 * Se ven igual en los tres sistemas. Lo único propio de Linux (WebKitGTK, que reproduce con GStreamer) es de dónde sale
 * el fichero y cómo se repite; está todo aquí y en CoverVideo.
 */

export const isLinuxWebview = /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);

/** ¿La portada es un vídeo? Entonces va en <CoverVideo>, NUNCA en <img> ni en `new Image()`: WebKitGTK decodifica el
 *  mp4 entero como si fuera un GIF y guarda todos los fotogramas en memoria (medido: 12 GB con uno de 6 segundos). */
export const isVideoUrl = (u?: string | null): boolean =>
  !!u && (/\.mp4(\?|#|$)/i.test(u.trim()) || u.startsWith('data:video'));

let supported: boolean | null = null;

/**
 * ¿Se puede reproducir vídeo aquí? Pregunta por la capacidad real, no por el sistema: si el backend apagó los medios
 * del WebView (faltan plugins, o se cayó con un vídeo) WebKit crea un elemento sin `canPlayType`, y preguntarlo así no
 * toca GStreamer.
 */
export function canUseVideo(): boolean {
  if (supported === null) {
    const v = document.createElement('video') as Partial<HTMLVideoElement>;
    supported = typeof v.canPlayType === 'function' && v.canPlayType('video/mp4; codecs="avc1.640028"') !== '';
  }
  return supported;
}

let gameRunning = false;
const subscribers = new Set<() => void>();
const emit = () => subscribers.forEach((f) => f());

/** Con el juego abierto y el launcher detrás, en Linux los vídeos se paran: gastan CPU que hace falta en Minecraft. */
export function setGameRunning(on: boolean) {
  if (gameRunning === on) return;
  gameRunning = on;
  emit();
}

function mayPlay(): boolean {
  if (!isLinuxWebview) return !isLowEffects();
  // En Linux los efectos reducidos van puestos por defecto y no hablan de los vídeos: solo los para el ajuste a mano.
  if (localStorage.getItem(LOW_EFFECTS_KEY) === 'true') return false;
  return !document.hidden && !(gameRunning && !document.hasFocus());
}

function subscribe(f: () => void) {
  subscribers.add(f);
  document.addEventListener('visibilitychange', f);
  for (const e of ['focus', 'blur', 'ethernal:low-effects']) window.addEventListener(e, f);
  return () => {
    subscribers.delete(f);
    document.removeEventListener('visibilitychange', f);
    for (const e of ['focus', 'blur', 'ethernal:low-effects']) window.removeEventListener(e, f);
  };
}

export const useMayPlay = () => useSyncExternalStore(subscribe, mayPlay);

/** Vídeos moviéndose a la vez en Linux, donde decodifica la CPU. Los demás enseñan su primer fotograma. */
const MAX_PLAYING = 3;
const waiting = new Map<symbol, boolean>();

function hasSlot(id: symbol): boolean {
  const front = waiting.get(id);
  if (front === undefined) return false;
  const anyFront = [...waiting.values()].includes(true);
  if (anyFront && !front) return false;
  return [...waiting].filter(([, f]) => f === front).findIndex(([other]) => other === id) < MAX_PLAYING;
}

/**
 * Turno para moverse: por orden de llegada, hasta MAX_PLAYING. Si hay alguno `front` (en una capa que tapa la
 * pantalla), los de detrás esperan: nadie los ve. Fuera de Linux siempre hay turno.
 */
export function usePlaySlot(wanted: boolean, front: boolean): boolean {
  const [id] = useState(() => Symbol());
  const granted = useSyncExternalStore(subscribe, () => hasSlot(id));
  useEffect(() => {
    if (!isLinuxWebview || !wanted) return;
    waiting.set(id, front);
    emit();
    return () => {
      waiting.delete(id);
      emit();
    };
  }, [id, wanted, front]);
  return wanted && (!isLinuxWebview || granted);
}

/**
 * URL que este WebView puede reproducir. En Linux la sirve el propio launcher (video_server.rs): GStreamer no lee los
 * ficheros de dentro de la aplicación, y las portadas https las volvería a descargar en cada vuelta.
 */
export async function playableUrl(url: string): Promise<string> {
  const clean = url.trim();
  if (!isLinuxWebview || /^(data|blob):/i.test(clean)) return clean;
  return invoke<string>('playable_video_url', { url: clean });
}
