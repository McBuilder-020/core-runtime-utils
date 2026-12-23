import { useEffect, useRef, type RefObject } from 'react';
import CoverVideo from './CoverVideo';
import { isLinuxWebview } from '../utils/videoPolicy';
import { getTheme } from '../utils/theme';

const COLUMNS = 64;
const BLUR_PX = 30;
const FPS = 8;

/**
 * Fondo de la vista de instancia cuando la portada es un vídeo: la misma imagen, muy desenfocada.
 *
 * En Linux `filter: blur(30px)` sobre un vídeo a pantalla completa lo hace la CPU en cada fotograma (medido: más de tres
 * núcleos). Ahí se copia el vídeo de la cabecera a un lienzo de 64 celdas, se le da una gaussiana pequeña y el escalado
 * hace el resto: mismo resultado a la vista (error medio de 1 sobre 255) por una fracción del trabajo.
 */
export default function AmbientVideo({ src, hero, heroMounted, onReady, onFail }: {
  src: string;
  hero: RefObject<HTMLVideoElement | null>;
  /** ¿Está puesta la cabecera, de la que copiar? Si no, se carga el vídeo aparte. */
  heroMounted: boolean;
  onReady: () => void;
  onFail: () => void;
}) {
  if (!isLinuxWebview) {
    return (
      <CoverVideo src={src} onReady={onReady} onFail={onFail} className="absolute inset-0 w-full h-full object-cover"
        style={{ filter: 'brightness(0.62) saturate(1.1) blur(30px)', transform: 'scale(1.08)' }} />
    );
  }
  // El tema clásico no enseña este fondo (index.css): ni se monta.
  return getTheme() === 'solid' ? null : <BlurredCanvas src={src} hero={hero} heroMounted={heroMounted} />;
}

function BlurredCanvas({ src, hero, heroMounted }: {
  src: string; hero: RefObject<HTMLVideoElement | null>; heroMounted: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mini = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const out = canvas.current;
    if (!out) return;
    const [big, mid, small, pass] = [4, 2, 1, 1].map((k) => {
      const c = document.createElement('canvas');
      c.width = COLUMNS * k;
      return { c, k };
    });
    let last = -1;

    const draw = (v: HTMLVideoElement) => {
      const rows = Math.max(1, Math.round((COLUMNS * v.videoHeight) / v.videoWidth));
      if (out.height !== rows || out.width !== COLUMNS) {
        out.width = COLUMNS;
        out.height = rows;
        for (const { c, k } of [big, mid, small, pass]) c.height = rows * k;
      }
      let from: CanvasImageSource = v;
      for (const { c } of [big, mid, small]) {
        const x = c.getContext('2d')!;
        x.globalCompositeOperation = 'copy';
        x.drawImage(from, 0, 0, c.width, c.height);
        from = c;
      }
      const cell = Math.max(out.clientWidth / COLUMNS, out.clientHeight / rows) || 20;
      const sigma = Math.sqrt(Math.max(0.05, (BLUR_PX / cell) ** 2 - 0.25)); // 0,25: lo que ya desenfoca el escalado
      const reach = Math.ceil(3 * sigma);
      const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
      const total = weights.reduce((a, b) => a + b, 0);
      const blur = (a: HTMLCanvasElement, b: HTMLCanvasElement, dx: number, dy: number) => {
        const x = b.getContext('2d')!;
        weights.forEach((w, i) => {
          x.globalCompositeOperation = i ? 'lighter' : 'copy';
          x.globalAlpha = w / total;
          x.drawImage(a, (i - reach) * dx, (i - reach) * dy);
        });
        x.globalAlpha = 1;
      };
      blur(small.c, pass.c, 1, 0);
      blur(pass.c, out, 0, 1);
    };

    const timer = setInterval(() => {
      const v = heroMounted ? hero.current : mini.current;
      if (!v || v.readyState < 2 || !v.videoWidth || v.currentTime === last) return;
      last = v.currentTime;
      draw(v);
    }, 1000 / FPS);
    return () => clearInterval(timer);
  }, [src, heroMounted, hero]);

  return (
    <>
      {!heroMounted && <CoverVideo src={src} videoRef={mini} className="absolute left-0 top-0 w-px h-px" />}
      <canvas ref={canvas} aria-hidden className="absolute inset-0 w-full h-full object-cover" style={{ transform: 'scale(1.08)' }} />
      <div className="absolute inset-0 bg-black/[0.38]" />
    </>
  );
}
