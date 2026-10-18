/**
 * Lo que ve el WebView de la gráfica, para el informe gráfico del arranque (panel «Gráficos» del admin).
 *
 * WebGL da el nombre real de la GPU en Windows (ANGLE con el modelo y Direct3D) y en Linux (Mesa/NVIDIA); en macOS
 * WebKit puede devolverlo genérico. Se pide DESPUÉS del primer fotograma y se suelta el contexto enseguida: crear uno
 * cuesta poco, pero no debe retrasar que se vea la interfaz.
 */
export function collectGraphicsInfo(paintMs: number): Record<string, unknown> {
  const info: Record<string, unknown> = {
    paint_ms: Math.round(paintMs),
    dpr: window.devicePixelRatio,
    screen: `${window.screen.width}x${window.screen.height}`,
    ua: navigator.userAgent.slice(0, 300),
    low_effects: document.documentElement.classList.contains('low-effects'),
  };
  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2') as WebGLRenderingContext | null;
    const gl = gl2 || (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) {
      info.webgl = 0;
      return info;
    }
    info.webgl = gl2 ? 2 : 1;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    info.renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, 255);
    info.vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR)).slice(0, 120);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    info.webgl = 0;
  }
  return info;
}
