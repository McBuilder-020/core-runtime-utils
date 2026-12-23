import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import CoverVideo from './CoverVideo';
import { canUseVideo } from '../utils/videoPolicy';

const MEDIA = Object.values(
  import.meta.glob('/src/assets/login-slideshow/*.{png,jpg,jpeg,webp,svg,mp4,webm,ogg}', { eager: true, import: 'default' }),
) as string[];
const isVideo = (src: string) => /\.(mp4|webm|ogg)$/i.test(src);

/** Pase de imágenes y vídeos de la pantalla de entrada. */
export default function LoginSlideshow() {
  const [broken, setBroken] = useState<readonly string[]>([]);
  const [index, setIndex] = useState(0);
  const slides = MEDIA.filter((src) => !isVideo(src) || (canUseVideo() && !broken.includes(src)));
  const current = slides[index % Math.max(1, slides.length)];

  useEffect(() => {
    if (slides.length <= 1) return;
    const interval = setInterval(() => setIndex((i) => (i + 1) % slides.length), 8000);
    return () => clearInterval(interval);
  }, [slides.length]);

  const fail = useCallback((src: string) => setBroken((b) => [...b, src]), []);

  return (
    <AnimatePresence mode="wait">
      {current && (
        <motion.div
          key={current}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.5 }}
          className="absolute inset-0"
        >
          {isVideo(current) ? (
            <>
              <CoverVideo src={current} onFail={() => fail(current)} className="w-full h-full object-cover" />
              {/* Mismo oscurecido que brightness(0.6), sin pasar cada fotograma por un filtro. */}
              <div className="absolute inset-0 bg-black/40" />
            </>
          ) : (
            <img src={current} alt="" draggable={false} className="w-full h-full object-cover select-none"
              style={{ filter: 'brightness(0.6)', imageRendering: 'auto' }} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
