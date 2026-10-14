// Librería propia de "cabezas" (avatar 2D) del jugador.
//
// Por qué existe: los servicios de cabeza de terceros nos fallaban —
//   - crafatar.com: caído seguido (HTTP 521).
//   - mc-heads.net/avatar y minotar: cachean la cabeza renderizada por su cuenta y
//     quedan STALE (mostraban el Steve viejo aunque el usuario ya hubiera aplicado
//     su skin nueva; el endpoint /skin SÍ estaba fresco).
//
// Solución: bajamos la SKIN del jugador (que sí está fresca) y renderizamos la
// cabeza NOSOTROS recortando la cara + la capa de sombrero en un canvas. Así la
// cabeza SIEMPRE refleja la skin actual y no dependemos de ningún render externo.
//
// Carga vía fetch→blob→createImageBitmap (mismo patrón que utils/skin-rendering.ts):
// esquiva el taint de <img crossOrigin> en WebView2/WKWebView y el caché envenenado.

import { useEffect, useState } from 'react';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

const headCache = new Map<string, string>(); // `${skinUrl}|${size}` -> dataURL PNG

// Cache-buster por sesión: el WebView (WebView2) cachea la skin agresivamente y
// `cache:'reload'` no siempre lo evita → servía la skin VIEJA (ej. el Steve de antes
// de aplicar el suit). Una query única por arranque (+ `version`) fuerza una URL
// nueva → miss del caché viejo → skin fresca. mc-heads/minotar ignoran el query.
const SESSION_CB = String(Date.now());

// Proxy de skin de NUESTRA API: el server baja la skin fresca (server-side, como curl)
// y la sirve con CORS. La app consume su propia API sin el CORS/caché del WebView que
// rompía mc-heads (servía la skin VIEJA/Steve). Fallbacks directos por si el proxy cae.
const SKIN_PROXY = 'https://api.ethernalstudios.com/api/skin';

/** Fuentes de la SKIN completa (NO la cabeza pre-renderizada). Proxy primero. */
export function skinSourcesFor(uuid: string, gamertag: string): string[] {
  const clean = (uuid || '').replace(/-/g, '');
  const name = encodeURIComponent(gamertag || 'Steve');
  const id = clean || '00000000000000000000000000000000';
  return [
    `${SKIN_PROXY}/${id}?name=${name}`,                  // ← PRIMERO: proxy de nuestra API
    clean ? `https://mc-heads.net/skin/${clean}` : '',   // fallbacks directos
    `https://mc-heads.net/skin/${name}`,
    `https://minotar.net/skin/${name}`,
  ].filter(Boolean);
}

const BMP_OPTS = { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const;

async function fetchSkinBitmap(url: string): Promise<ImageBitmap | null> {
  // 1) HTTP de Tauri (request por Rust) — NO pasa por el CORS ni el caché del WebView,
  //    así que trae la skin FRESCA (curl-like). Esto es lo que arregla el "Steve viejo".
  try {
    const resp = await tauriFetch(url, { method: 'GET' });
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      const blob = new Blob([buf], { type: 'image/png' });
      return await createImageBitmap(blob, BMP_OPTS);
    }
  } catch { /* el plugin puede no estar disponible (web/preview) → fallback */ }
  // 2) Fallback: fetch del navegador.
  try {
    const resp = await fetch(url, { mode: 'cors', cache: 'reload' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await createImageBitmap(blob, BMP_OPTS);
  } catch {
    return null;
  }
}

/**
 * Renderiza la cabeza del jugador (cara + capa de sombrero) desde su skin y
 * devuelve un data URL PNG de `size`x`size`, pixelado (nearest). null si no se
 * pudo bajar la skin de ninguna fuente.
 */
export async function renderSkinHead(uuid: string, gamertag: string, size = 64, version: number | string = 0): Promise<string | null> {
  const urls = skinSourcesFor(uuid, gamertag);
  if (urls.length === 0) return null;
  // `version` (ej. avatarKey al aplicar una skin nueva) entra en la clave del caché
  // para forzar un re-render fresco cuando el usuario cambia su skin.
  const key = `${urls[0]}|${size}|${version}`;
  const cached = headCache.get(key);
  if (cached) return cached;

  for (const url of urls) {
    const sep = url.includes('?') ? '&' : '?'; // el proxy ya trae ?name= → usar &
    const bmp = await fetchSkinBitmap(`${url}${sep}cb=${SESSION_CB}_${version}`);
    if (!bmp) continue;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d');
      if (!ctx) { bmp.close?.(); continue; }
      ctx.imageSmoothingEnabled = false; // pixel-art, sin blur
      // Cara base: bloque (8,8) 8x8 de la skin → escalado a size.
      ctx.drawImage(bmp, 8, 8, 8, 8, 0, 0, size, size);
      // Capa de sombrero (hat overlay): bloque (40,8) 8x8, encima (respeta alpha).
      ctx.drawImage(bmp, 40, 8, 8, 8, 0, 0, size, size);
      const dataUrl = c.toDataURL('image/png');
      bmp.close?.();
      headCache.set(key, dataUrl);
      return dataUrl;
    } catch {
      bmp.close?.();
    }
  }
  return null;
}

/**
 * Hook React: devuelve el data URL de la cabeza renderizada (o '' mientras carga
 * / si falla). Úsalo como `src` de un <img>, con un fallback opcional mientras es ''.
 */
export function useSkinHead(uuid: string, gamertag: string, size = 64, version: number | string = 0): string {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    setUrl('');
    if (!uuid && !gamertag) return;
    renderSkinHead(uuid, gamertag, size, version).then((u) => { if (alive && u) setUrl(u); });
    return () => { alive = false; };
  }, [uuid, gamertag, size, version]);
  return url;
}
