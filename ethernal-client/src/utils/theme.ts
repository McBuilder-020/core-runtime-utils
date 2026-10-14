/**
 * Tema visual del launcher.
 *
 *   'solid'  — clásico, y el que viene por defecto: superficies opacas, sin
 *              fondo ambiental y sin desenfoque. El de antes del rediseño.
 *   'glass'  — cristal (0.10.x): superficies translúcidas sobre el fondo de
 *              obsidiana, con `backdrop-filter` en paneles, menús y modales.
 *
 * Se aplica como clase en <html> (`theme-solid`), igual que hace
 * `renderProfile` con `low-effects`, y el CSS hace el resto. Los componentes
 * NO consultan el tema: están escritos con la escala de blanco translúcido y
 * es `index.css` quien la reinterpreta como opaca. Por eso añadir un tema no
 * obligó a tocar ni un `.tsx`.
 *
 * Ojo: `low-effects` (CPU compositing en Linux) apaga el cristal por su cuenta
 * sin cambiar el tema elegido. Son cosas distintas — una es preferencia del
 * usuario, la otra una salvaguarda de rendimiento.
 */

export type Theme = 'glass' | 'solid';

export const THEME_KEY = 'ethernal.theme';

/**
 * Por defecto va el CLÁSICO: el cristal salió en 0.10.1 y no gustó. Quien lo
 * prefiera lo elige en Ajustes y se le recuerda.
 *
 * Nadie tiene todavía preferencia guardada (el selector es nuevo), así que al
 * actualizar TODO el mundo pasa a sólido, que es justo lo que se busca.
 */
const DEFAULT: Theme = 'solid';

let current: Theme = DEFAULT;

/** Tema activo ahora mismo. */
export const getTheme = (): Theme => current;

function apply(theme: Theme) {
  current = theme;
  document.documentElement.classList.toggle('theme-solid', theme === 'solid');
}

/**
 * Lee la preferencia guardada y la aplica. Se llama ANTES del primer render
 * para que no se vea un parpadeo de cristal antes de pasar a sólido.
 */
export function initTheme(): Theme {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch {
    // localStorage puede fallar (modo privado, storage bloqueado). Sin
    // preferencia guardada se usa el tema por defecto, que es lo correcto.
  }
  apply(saved === 'solid' || saved === 'glass' ? saved : DEFAULT);
  return current;
}

/** Cambia el tema y lo recuerda. Surte efecto al instante, sin reiniciar. */
export function setTheme(theme: Theme) {
  apply(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Si no se puede guardar, al menos el cambio se ve en esta sesión.
  }
}
