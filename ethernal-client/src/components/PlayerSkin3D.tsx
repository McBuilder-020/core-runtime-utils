import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import * as skin3d from 'skin3d';

interface PlayerSkin3DProps {
  uuid: string;
  gamertag: string;
  size?: number;
}

export default function PlayerSkin3D({ uuid, gamertag, size = 200 }: PlayerSkin3DProps) {
  const containerRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<skin3d.View | null>(null);
  const isInteractingRef = useRef(false);
  const [autoRotate] = useState(true);
  const [skinUrl, setSkinUrl] = useState<string>('');

  // Cargar la skin
  useEffect(() => {
    const primaryUrl = `https://crafatar.com/skins/${uuid}`;
    const fallbackUrl = `https://mc-heads.net/skin/${encodeURIComponent(gamertag)}`;
    
    // Intentar cargar la skin principal
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => setSkinUrl(primaryUrl);
    img.onerror = () => setSkinUrl(fallbackUrl);
    img.src = primaryUrl;
  }, [uuid, gamertag]);

  // Inicializar el viewer 3D
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !skinUrl) return;

    // Limpiar viewer anterior si existe
    if (viewerRef.current) {
      viewerRef.current.dispose();
      viewerRef.current = null;
    }

    // Crear nuevo viewer
    const viewer = new skin3d.View({
      canvas: container,
      width: size,
      height: size,
      skin: skinUrl,
    });

    // Configurar controles
    viewer.controls.enableRotate = true;
    viewer.controls.enableZoom = false; // Deshabilitar zoom para mantener el tamaño
    viewer.controls.enablePan = false;

    // Configurar sin fondo (transparente) - el canvas ya es transparente por defecto

    // Configurar FOV
    viewer.fov = 70;

    // Guardar referencia
    viewerRef.current = viewer;

    // Auto-rotación
    let animationFrame: number;
    let rotationAngle = 0;

    const rotate = () => {
      if (viewerRef.current) {
        // Solo auto-rotar si está habilitado y no hay interacción del usuario
        if (autoRotate && !isInteractingRef.current) {
          // Rotación más lenta
          rotationAngle += 0.002;
          // Cámara más alejada durante auto-rotación
          const radius = 40;
          viewerRef.current.camera.position.x = Math.sin(rotationAngle) * radius;
          viewerRef.current.camera.position.z = Math.cos(rotationAngle) * radius;
          // Cámara más baja para centrar mejor el modelo
          viewerRef.current.camera.position.y = 8;
          viewerRef.current.camera.lookAt(0, 8, 0);
        }
        viewerRef.current.render();
      }
      animationFrame = requestAnimationFrame(rotate);
    };
    rotate();

    // Detectar cuando el usuario interactúa con los controles
    const handleInteractionStart = () => {
      isInteractingRef.current = true;
    };

    const handleInteractionEnd = () => {
      // Reanudar auto-rotación después de un breve delay
      setTimeout(() => {
        isInteractingRef.current = false;
      }, 100);
    };

    // Handler específico para mousemove
    const handleMouseMove = (e: MouseEvent) => {
      if (e.buttons > 0) {
        handleInteractionStart();
      }
    };

    // Agregar listeners para detectar interacción
    container.addEventListener('mousedown', handleInteractionStart);
    container.addEventListener('mousemove', handleMouseMove);
    container.addEventListener('mouseup', handleInteractionEnd);
    container.addEventListener('mouseleave', handleInteractionEnd);
    container.addEventListener('touchstart', handleInteractionStart);
    container.addEventListener('touchend', handleInteractionEnd);
    container.addEventListener('touchcancel', handleInteractionEnd);

    // Cleanup
    return () => {
      cancelAnimationFrame(animationFrame);
      container.removeEventListener('mousedown', handleInteractionStart);
      container.removeEventListener('mousemove', handleMouseMove);
      container.removeEventListener('mouseup', handleInteractionEnd);
      container.removeEventListener('mouseleave', handleInteractionEnd);
      container.removeEventListener('touchstart', handleInteractionStart);
      container.removeEventListener('touchend', handleInteractionEnd);
      container.removeEventListener('touchcancel', handleInteractionEnd);
      if (viewerRef.current) {
        viewerRef.current.dispose();
        viewerRef.current = null;
      }
    };
  }, [skinUrl, size, autoRotate]);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3 }}
      className="relative rounded-lg border-2 border-white/30 shadow-2xl overflow-hidden"
      style={{ width: size, height: size }}
    >
      <canvas
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        style={{ background: 'transparent', display: 'block' }}
      />
    </motion.div>
  );
}
