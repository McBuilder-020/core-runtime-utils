import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { canUseVideo, isLinuxWebview, playableUrl, useMayPlay, usePlaySlot } from '../utils/videoPolicy';

interface Props {
  src: string;
  className?: string;
  style?: CSSProperties;
  /** Lo que se ve si el vídeo no se puede reproducir. */
  fallback?: ReactNode;
  videoRef?: RefObject<HTMLVideoElement | null>;
  /** Está en una capa que tapa el resto: en Linux solo se mueven los que van delante. */
  front?: boolean;
  onReady?: () => void;
  onFail?: () => void;
}

/** Fuera de la vista este tiempo, se suelta el decodificador (100-300 MB por vídeo en Linux). */
const RELEASE_MS = 5000;
/** Cada cuánto se mira si un vídeo que debería moverse avanza, y cuántas veces seguidas se le empuja si no. */
const STALL_CHECK_MS = 1000;
const MAX_NUDGES = 10;

/** Vídeo mudo que se repite: portadas y pantalla de entrada. Otra URL es otro vídeo: empieza de cero. */
export default function CoverVideo(props: Props) {
  return <Player key={props.src} {...props} />;
}

function Player({ src, className, style, fallback = null, videoRef, front = false, onReady, onFail }: Props) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? own;
  const [near, setNear] = useState(!isLinuxWebview);
  const [wanted, setWanted] = useState(!isLinuxWebview);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const playing = usePlaySlot(useMayPlay() && near && status !== 'failed', front);
  const callbacks = useRef({ onReady, onFail });
  callbacks.current = { onReady, onFail };

  // En Linux solo se carga lo que está a la vista. WebView2 y WKWebView ya se lo reparten solos con la GPU.
  useEffect(() => {
    const v = ref.current;
    if (!v || !isLinuxWebview) return;
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting));
    io.observe(v);
    return () => io.disconnect();
  }, [ref, status === 'failed']);
  useEffect(() => {
    if (!isLinuxWebview) return;
    const timer = setTimeout(() => setWanted(near), near ? 0 : RELEASE_MS);
    return () => clearTimeout(timer);
  }, [near]);

  useEffect(() => {
    const v = ref.current;
    if (!v || !wanted) return;
    let gone = false;
    let loaded = false;
    let tries = 0;
    let timer = 0;
    setStatus('loading');
    const load = async () => {
      try {
        const url = await playableUrl(src);
        if (gone) return;
        v.src = url;
        v.load();
      } catch {
        if (!gone) failed();
      }
    };
    const ready = () => { loaded = true; setStatus('ready'); callbacks.current.onReady?.(); };
    const failed = () => {
      // Un corte de red se arregla insistiendo. Si pasa antes de cargar nada, el navegador lo da como «formato no
      // válido», así que ahí también se insiste; con el vídeo ya cargado, un error de formato es definitivo.
      const retry = !v.error || v.error.code === MediaError.MEDIA_ERR_NETWORK || !loaded;
      if (retry && tries < 2) {
        setStatus('loading'); // para que al volver a cargar se reanude la reproducción
        timer = window.setTimeout(load, 2000 * ++tries);
        return;
      }
      setStatus('failed');
      callbacks.current.onFail?.();
    };
    v.muted = true;
    v.addEventListener('loadeddata', ready);
    v.addEventListener('error', failed);
    load();
    return () => {
      gone = true;
      clearTimeout(timer);
      v.removeEventListener('loadeddata', ready);
      v.removeEventListener('error', failed);
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
  }, [src, wanted, ref]);

  useEffect(() => {
    const v = ref.current;
    if (!v || status !== 'ready') return;
    if (!playing) { v.pause(); return; }
    const play = () => { v.play().catch(() => { /* lo ha interrumpido un pause() */ }); };
    play();
    if (!isLinuxWebview) return;
    // El atributo `loop` de WebKitGTK repite con saltos internos que se quedan enganchados: el vídeo deja de verse y
    // vuelve a pedirse entero varias veces por segundo. Volver al principio a mano no falla.
    const again = () => { v.currentTime = 0; play(); };
    v.addEventListener('ended', again);
    // Red de seguridad: WebKitGTK pausa por dentro «para cargar» y a veces no reanuda, aunque diga que reproduce. Con
    // pausar y volver a dar al play sigue; con solo play() no se entera.
    let last = -1;
    let nudges = 0;
    const watch = setInterval(() => {
      if (v.currentTime !== last) nudges = 0;
      else if (nudges < MAX_NUDGES) { nudges++; v.pause(); play(); }
      last = v.currentTime;
    }, STALL_CHECK_MS);
    return () => { clearInterval(watch); v.removeEventListener('ended', again); };
  }, [playing, status, ref]);

  if (!canUseVideo() || status === 'failed') return <>{fallback}</>;
  return (
    <video
      ref={ref}
      className={className}
      style={{ ...style, opacity: status === 'ready' ? style?.opacity ?? 1 : 0 }}
      muted
      loop={!isLinuxWebview}
      playsInline
      preload="auto"
    />
  );
}
