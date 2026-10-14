import React, { useMemo } from 'react';
import { isLowEffects } from '../utils/renderProfile';
import { BatIcon } from './HalloweenIcons';

interface Particle {
  id: number;
  left: number; // porcentaje 0-100
  size: number; // px 2-5
  duration: number; // s 7-16
  delay: number; // s 0-10
  color: string; // color del resplandor
  opacity: number;
}

export const HalloweenAtmosphere: React.FC = () => {
  const lowEffects = isLowEffects();

  // Generamos partículas fijas en el montaje para que no re-generen en re-renders
  const particles = useMemo<Particle[]>(() => {
    if (lowEffects) return [];
    const count = 16;
    const colors = [
      'rgba(255, 120, 0, 0.7)',
      'rgba(255, 160, 20, 0.65)',
      'rgba(217, 70, 239, 0.55)',
      'rgba(168, 85, 247, 0.5)',
      'rgba(255, 90, 0, 0.75)',
    ];

    return Array.from({ length: count }, (_, i) => ({
      id: i,
      left: Math.round((i / count) * 96 + Math.random() * 4),
      size: Math.round(2 + Math.random() * 3),
      duration: Math.round(8 + Math.random() * 8),
      delay: Math.round(Math.random() * 6),
      color: colors[i % colors.length],
      opacity: 0.3 + Math.random() * 0.45,
    }));
  }, [lowEffects]);

  return (
    <div
      className="fixed inset-0 pointer-events-none overflow-hidden z-[1] select-none"
      aria-hidden="true"
    >
      {/* Murciélago sutil animado que sobrevuela suavemente */}
      {!lowEffects && (
        <div className="halloween-bat-flight absolute text-white/20">
          <BatIcon className="w-6 h-6 transform -rotate-12 animate-pulse" />
        </div>
      )}

      {/* Partículas / Ascuas flotantes de Halloween */}
      {!lowEffects &&
        particles.map((p) => (
          <span
            key={p.id}
            className="halloween-ember-particle"
            style={{
              left: `${p.left}%`,
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              boxShadow: `0 0 ${p.size * 3}px ${p.color}`,
              animationDuration: `${p.duration}s`,
              animationDelay: `${p.delay}s`,
              opacity: p.opacity,
            }}
          />
        ))}
    </div>
  );
};

export default HalloweenAtmosphere;
