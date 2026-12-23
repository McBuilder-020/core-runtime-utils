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

/**
 * ¿Se puede montar un `<video>`? En Linux NO, ni siquiera parado.
 *
 * El AppImage lleva dentro GStreamer pero ninguno de sus plugins, y los busca en
 * una ruta que solo existe en Debian/Ubuntu. Al crear cualquier `<video>` (con
 * autoplay o sin él, hasta con preload="none") WebKit no encuentra
 * `autoaudiosink` y aborta: la ventana se queda congelada o vacía y el sistema
 * se pone a guardar un volcado de varios GB. Comprobado en Arch, Fedora y Ubuntu
 * sin plugins. El backend además apaga los medios en el WebView (lib.rs), pero
 * hay que preguntar aquí para enseñar otra cosa en vez de un hueco.
 */
export const canUseVideo = () => !document.documentElement.classList.contains('linux-webview');

/** Por qué se activó, para poder enseñarlo en ajustes o en soporte. */
export const lowEffectsReason = () => reason;

/** Clave de override manual: 'true' fuerza ahorro, 'false' fuerza efectos completos. */
export const LOW_EFFECTS_KEY = 'ethernal.lowEffects';

function apply(value: boolean) {
  lowEffects = value;
  document.documentElement.classList.toggle('low-effects', value);
}

/**
 * Memoria del vigilante de fotogramas: timestamp (ms) del arranque en que midió
 * que este equipo no puede con los efectos. Distinta de LOW_EFFECTS_KEY porque
 * no es una decisión del usuario y caduca sola (ver AUTO_RETRY_MS).
 */
export const AUTO_LOW_EFFECTS_KEY = 'ethernal.lowEffects.auto';

/** Pasado este tiempo se vuelven a probar los efectos (driver nuevo, equipo nuevo…). */
const AUTO_RETRY_MS = 14 * 24 * 60 * 60 * 1000;

/** Por debajo de esto la interfaz se nota a tirones: toca bajar efectos. */
const LOW_FPS = 20;

/** Cuánto dura cada medición y cada cuánto se repite mientras los efectos estén puestos. */
const SAMPLE_MS = 3000;
const RECHECK_MS = 30000;

let watchdogStarted = false;

function debugLog(msg: string) {
  invoke('debug_log_from_js', { msg }).catch(() => { /* backend viejo: da igual */ });
}

/**
 * Cuenta fotogramas reales durante `ms`. Devuelve null si la ventana no está a
 * la vista o no tiene el foco: una ventana minimizada, tapada (p. ej. por
 * Minecraft) o en segundo plano recibe los rAF frenados aunque
 * `visibilityState` siga diciendo 'visible', y la cifra no mide los efectos.
 */
function measureFps(ms: number): Promise<number | null> {
  return new Promise((resolve) => {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return resolve(null);
    let frames = 0;
    let start = 0;
    let done = false;
    let hidden = false;
    const onVisibility = () => { if (document.visibilityState !== 'visible') hidden = true; };
    const onBlur = () => { hidden = true; };
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      resolve(hidden || !document.hasFocus() ? null : value);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    // Si en 3× el tiempo no ha llegado ni un fotograma, la ventana está oculta
    // o congelada por otra cosa: no es una medida de los efectos.
    setTimeout(() => finish(null), ms * 3);
    const tick = (t: number) => {
      if (done) return;
      if (!start) start = t;
      else frames++;
      if (t - start < ms) requestAnimationFrame(tick);
      else finish((frames * 1000) / (t - start));
    };
    requestAnimationFrame(tick);
  });
}

/** Baja los efectos en caliente porque se ha medido que el equipo no puede. */
function activateAutoLowEffects(fps: number) {
  reason = `rendimiento bajo medido (${fps.toFixed(1)} fps)`;
  apply(true);
  try { localStorage.setItem(AUTO_LOW_EFFECTS_KEY, String(Date.now())); } catch { /* sin storage */ }
  // Los banners en vídeo que ya están montados nacieron con autoPlay/loop; la
  // clase CSS no los para, así que se paran aquí. Solo los mudos (banners):
  // uno con sonido lo ha puesto el usuario a propósito.
  document.querySelectorAll('video').forEach((v) => {
    if (v.muted) {
      v.loop = false;
      v.autoplay = false;
      v.pause();
    }
  });
  debugLog(`[render] efectos reducidos ACTIVADOS automáticamente: ${fps.toFixed(1)} fps medidos`);
}

/**
 * Vigilante de fotogramas.
 *
 * `get_render_profile` solo sabe si WebKit compone por CPU, pero en Linux hay
 * equipos donde compone "por GPU" y aun así no puede con los efectos: KDE/GNOME
 * en Wayland pintan por Xwayland con el renderer DMABUF apagado, y ahí cada
 * fotograma vuelve a la CPU. Con el blur a pantalla completa, los banners en
 * vídeo y la nieve de Navidad encima, el WebProcess se queda al 100 % de un
 * núcleo y el launcher va a 2-5 fps. Ninguna sonda de entorno lo predice bien,
 * así que se mide: si dos muestras seguidas bajan de LOW_FPS, se bajan los
 * efectos y se recuerda para los próximos arranques.
 */
function startFrameWatchdog() {
  if (watchdogStarted) return;
  watchdogStarted = true;

  const check = async () => {
    // Si el usuario ha elegido a mano, o ya estamos en efectos reducidos, nada.
    if (lowEffects || localStorage.getItem(LOW_EFFECTS_KEY) !== null) {
      watchdogStarted = false; // setLowEffectsOverride(null) lo puede rearrancar
      return;
    }
    const first = await measureFps(SAMPLE_MS);
    if (first !== null && first < LOW_FPS) {
      // Confirmar: una carga puntual (lista de instancias, imágenes) no cuenta.
      const second = await measureFps(SAMPLE_MS);
      if (second !== null && second < LOW_FPS && !lowEffects
          && localStorage.getItem(LOW_EFFECTS_KEY) === null) {
        activateAutoLowEffects(Math.max(first, second));
        watchdogStarted = false;
        return;
      }
    }
    setTimeout(check, RECHECK_MS);
  };

  // Margen para que pase el arranque (React montando, primeras imágenes).
  setTimeout(check, 4000);
}

/**
 * Resuelve el perfil de render. Se llama UNA vez antes del primer render, para
 * que los componentes ya nazcan sabiendo si pueden gastar.
 *
 * Nunca lanza y nunca se queda colgado: si el backend no contesta en 1,5 s se
 * sigue con efectos completos. Un launcher que no arranca es peor que uno feo.
 */
export async function initRenderProfile(): Promise<void> {
  // En Linux (WebKitGTK) cualquier animación continua obliga a recomponer la
  // ventana entera en cada fotograma, con GPU o sin ella: medido en KDE Wayland
  // (Xwayland, DMABUF apagado) sobre una Radeon integrada, la nieve de Navidad y
  // el parpadeo de las bombillas tenían el WebProcess al 99 % de un núcleo y el
  // launcher a tirones; sin esas dos animaciones baja al 0-1 %. El desenfoque y
  // los vídeos no influían. Va aparte de low-effects porque no hace falta
  // quitarle el cristal a nadie: solo los adornos que se mueven sin parar
  // (ver `html.linux-webview` en christmas.css e index.css).
  const isLinuxWebview = /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
  if (isLinuxWebview) {
    document.documentElement.classList.add('linux-webview');
  }

  // Override del usuario, por encima de todo: sirve para que alguien con GPU
  // buena recupere los efectos, y para que alguien con un portátil viejo los
  // apague aunque esté en Windows.
  const manual = localStorage.getItem(LOW_EFFECTS_KEY);
  if (manual === 'true' || manual === 'false') {
    reason = 'ajuste manual';
    apply(manual === 'true');
    return;
  }

  // En Linux, efectos reducidos por defecto. Quitadas las animaciones continuas
  // la CPU en reposo ya baja a ~0, pero al interactuar (scroll, hover, abrir
  // menús, vista de instancia) el cristal (backdrop-filter), las sombras y la
  // capa ambiental siguen dando tirones en WebKitGTK: probado en KDE Wayland con
  // Radeon integrada, con efectos completos va "regular" y con low-effects
  // fluido. El rAF no lo refleja (marca ~40 fps), así que el vigilante no lo
  // detecta: se decide por plataforma. Quien tenga GPU de sobra puede volver a
  // los efectos completos con el override manual ('false').
  if (isLinuxWebview) {
    reason = 'Linux (WebKitGTK): efectos reducidos por defecto';
    apply(true);
    return;
  }

  // El vigilante ya midió en un arranque anterior que este equipo no puede con
  // los efectos. Se respeta hasta que caduque; luego se vuelve a medir.
  const autoAt = Number(localStorage.getItem(AUTO_LOW_EFFECTS_KEY) || 0);
  if (autoAt && Date.now() - autoAt < AUTO_RETRY_MS) {
    reason = 'rendimiento bajo medido en un arranque anterior';
    apply(true);
    return;
  }
  if (autoAt) localStorage.removeItem(AUTO_LOW_EFFECTS_KEY);

  try {
    const profile = await Promise.race([
      invoke<{ cpu_compositing: boolean; reason: string | null }>('get_render_profile'),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (profile) {
      reason = profile.reason ?? null;
      apply(!!profile.cpu_compositing);
      if (!profile.cpu_compositing) startFrameWatchdog();
      return;
    }
  } catch {
    /* backend viejo o comando no registrado: efectos completos, como siempre */
  }
  apply(false);
  startFrameWatchdog();
}

/** Cambia el modo en caliente desde ajustes y lo recuerda para el próximo arranque. */
export function setLowEffectsOverride(value: boolean | null) {
  // Cualquier elección explícita (incluido volver a "automático") borra lo que
  // midió el vigilante: o manda el usuario, o se vuelve a medir desde cero.
  localStorage.removeItem(AUTO_LOW_EFFECTS_KEY);
  if (value === null) {
    localStorage.removeItem(LOW_EFFECTS_KEY);
    startFrameWatchdog();
  } else localStorage.setItem(LOW_EFFECTS_KEY, String(value));
  if (value !== null) apply(value);
}
