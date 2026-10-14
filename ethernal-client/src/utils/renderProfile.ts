import { invoke } from '@tauri-apps/api/core';

/**
 * Modo de efectos reducidos.
 *
 * En Linux, cuando el launcher detecta un entorno donde el compositing acelerado
 * falla (Xwayland, NVIDIA propietario, VM, container), arranca WebKit con
 * `WEBKIT_DISABLE_COMPOSITING_MODE=1`. A partir de ahí **todo lo pinta la CPU con
 * cairo**: lo que cambia en cada fotograma pasa de ser gratis (GPU) a fundir el
 * equipo. Los peores son los banners de instancia en vídeo, los GIF animados y el
 * blur que va encima de ellos, porque obligan a recomponer el área entera 30-60
 * veces por segundo.
 *
 * Este módulo pregunta al backend cómo está compositando y, si es por CPU, pone
 * la clase `low-effects` en <html> (ver index.css) y deja el flag disponible para
 * que los componentes no arranquen vídeos solos.
 */

let lowEffects = false;
let reason: string | null = null;

/** ¿Toca ahorrar? true = el WebView compone por CPU (o el usuario lo forzó). */
export const isLowEffects = () => lowEffects;

/** Por qué se activó, para poder enseñarlo en ajustes o en soporte. */
export const lowEffectsReason = () => reason;

/** Clave de override manual: 'true' fuerza ahorro, 'false' fuerza efectos completos. */
export const LOW_EFFECTS_KEY = 'ethernal.lowEffects';

function apply(value: boolean) {
  lowEffects = value;
  document.documentElement.classList.toggle('low-effects', value);
}

/**
 * Resuelve el perfil de render. Se llama UNA vez antes del primer render, para
 * que los componentes ya nazcan sabiendo si pueden gastar.
 *
 * Nunca lanza y nunca se queda colgado: si el backend no contesta en 1,5 s se
 * sigue con efectos completos. Un launcher que no arranca es peor que uno feo.
 */
export async function initRenderProfile(): Promise<void> {
  // Override del usuario, por encima de todo: sirve para que alguien con GPU
  // buena recupere los efectos, y para que alguien con un portátil viejo los
  // apague aunque esté en Windows.
  const manual = localStorage.getItem(LOW_EFFECTS_KEY);
  if (manual === 'true' || manual === 'false') {
    reason = 'ajuste manual';
    apply(manual === 'true');
    return;
  }

  try {
    const profile = await Promise.race([
      invoke<{ cpu_compositing: boolean; reason: string | null }>('get_render_profile'),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (profile) {
      reason = profile.reason ?? null;
      apply(!!profile.cpu_compositing);
      return;
    }
  } catch {
    /* backend viejo o comando no registrado: efectos completos, como siempre */
  }
  apply(false);
}

/** Cambia el modo en caliente desde ajustes y lo recuerda para el próximo arranque. */
export function setLowEffectsOverride(value: boolean | null) {
  if (value === null) localStorage.removeItem(LOW_EFFECTS_KEY);
  else localStorage.setItem(LOW_EFFECTS_KEY, String(value));
  if (value !== null) apply(value);
}
