import React from 'react';

interface IconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * Calabaza Jack-o'-lantern tallada con ojos triangulares, nariz y sonrisa siniestra brillante.
 */
export const PumpkinIcon: React.FC<IconProps> = ({ className = 'w-5 h-5', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    {/* Tallo */}
    <path
      d="M12 2C11.5 2 11 3 11.5 4.5C11.8 5.4 12 6 12 6.5C11 6.5 10 6.7 9 7.1C9.2 6.2 9.5 5 9.2 4.2C8.8 3 7.8 2.5 7.5 2.5C7.2 2.5 7.4 3.2 7.6 4C7.9 5.1 7.6 6.3 7 7.5C4 8.5 2 11 2 14C2 18.4 6.5 22 12 22C17.5 22 22 18.4 22 14C22 11 20 8.5 17 7.5C16.4 6.3 16.1 5.1 16.4 4C16.6 3.2 16.8 2.5 16.5 2.5C16.2 2.5 15.2 3 14.8 4.2C14.5 5 14.8 6.2 15 7.1C14 6.7 13 6.5 12 6.5V2Z"
      fill="currentColor"
      opacity="0.95"
    />
    {/* Ojo izquierdo */}
    <polygon points="7,11 9.5,12 8,14" fill="#0c0a0e" />
    {/* Ojo derecho */}
    <polygon points="17,11 14.5,12 16,14" fill="#0c0a0e" />
    {/* Nariz */}
    <polygon points="12,13 11,15 13,15" fill="#0c0a0e" />
    {/* Sonrisa con dientes */}
    <path
      d="M6.5 16.5C7.5 18.5 9.5 19.5 12 19.5C14.5 19.5 16.5 18.5 17.5 16.5C16.2 17 15.2 16.5 14.5 17.5C13.8 17 13 17 12 17.5C11 17 10.2 17 9.5 17.5C8.8 16.5 7.8 17 6.5 16.5Z"
      fill="#0c0a0e"
    />
  </svg>
);

/**
 * Silueta de murciélago con alas desplegadas.
 */
export const BatIcon: React.FC<IconProps> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <path d="M12 7.5C11.5 6 10.5 5 10 5C10 6 10.5 7 11 8C8.5 7.5 6 8.5 4 11C4.5 13 6 13.5 8 13C6 14.5 5 16.5 5 18C7 17.5 9 16 10.5 14.5C11 16 11.5 17 12 17.5C12.5 17 13 16 13.5 14.5C15 16 17 17.5 19 18C19 16.5 18 14.5 16 13C18 13.5 19.5 13 20 11C18 8.5 15.5 7.5 13 8C13.5 7 14 6 14 5C13.5 5 12.5 6 12 7.5Z" />
  </svg>
);

/**
 * Telaraña decorativa blanca, nítida y detallada para esquinas de contenedores y paneles.
 */
export const CobwebSvg: React.FC<IconProps> = ({ className = 'w-16 h-16', ...props }) => (
  <svg
    viewBox="0 0 100 100"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    {/* Radios principales anclados a la esquina (0,0) */}
    <line x1="0" y1="0" x2="100" y2="0" strokeWidth="1.6" />
    <line x1="0" y1="0" x2="96" y2="24" />
    <line x1="0" y1="0" x2="88" y2="48" />
    <line x1="0" y1="0" x2="72" y2="72" />
    <line x1="0" y1="0" x2="48" y2="88" />
    <line x1="0" y1="0" x2="24" y2="96" />
    <line x1="0" y1="0" x2="0" y2="100" strokeWidth="1.6" />

    {/* Hilos concéntricos de seda (nivel 1) */}
    <path d="M 0,16 Q 10,12 16,0" />
    <path d="M 0,32 Q 22,22 32,0" />
    <path d="M 0,50 Q 35,35 50,0" />
    <path d="M 0,70 Q 50,50 70,0" />
    <path d="M 0,90 Q 64,64 90,0" />

    {/* Hilos intermedios de conexión */}
    <path d="M 12,4 Q 8,8 4,12" strokeWidth="1" opacity="0.9" />
    <path d="M 24,8 Q 16,16 8,24" strokeWidth="1" opacity="0.9" />
    <path d="M 38,12 Q 25,25 12,38" strokeWidth="1" opacity="0.9" />
    <path d="M 54,16 Q 36,36 16,54" strokeWidth="1" opacity="0.9" />
    <path d="M 70,20 Q 46,46 20,70" strokeWidth="1" opacity="0.9" />
    <path d="M 88,24 Q 58,58 24,88" strokeWidth="1" opacity="0.9" />
  </svg>
);

/**
 * Telaraña colgante con hilo de seda vertical y pequeña araña estilizada.
 */
export const HangingCobwebSvg: React.FC<IconProps> = ({ className = 'w-16 h-28', ...props }) => (
  <svg
    viewBox="0 0 60 110"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    {/* Telaraña superior en el techo */}
    <g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
      <line x1="0" y1="0" x2="60" y2="0" strokeWidth="1.5" />
      <line x1="30" y1="0" x2="10" y2="25" />
      <line x1="30" y1="0" x2="30" y2="30" />
      <line x1="30" y1="0" x2="50" y2="25" />
      <path d="M 15,10 Q 30,18 45,10" />
      <path d="M 10,22 Q 30,30 50,22" />
    </g>

    {/* Hilo de seda vertical que cae */}
    <line x1="30" y1="30" x2="30" y2="82" stroke="currentColor" strokeWidth="1" strokeDasharray="3 2" opacity="0.85" />

    {/* Pequeña araña colgante */}
    <g transform="translate(30, 88)" fill="currentColor" stroke="currentColor">
      {/* Cuerpo y cabeza de la araña */}
      <ellipse cx="0" cy="0" rx="3.5" ry="4.5" fill="currentColor" stroke="none" />
      <circle cx="0" cy="-4" r="2.2" fill="currentColor" stroke="none" />
      {/* Patas izquierdas */}
      <path d="M -2,-2 Q -7,-5 -9,-2" strokeWidth="1" fill="none" />
      <path d="M -3,0 Q -9,-1 -10,3" strokeWidth="1" fill="none" />
      <path d="M -3,2 Q -9,4 -8,8" strokeWidth="1" fill="none" />
      <path d="M -2,4 Q -6,8 -5,11" strokeWidth="1" fill="none" />
      {/* Patas derechas */}
      <path d="M 2,-2 Q 7,-5 9,-2" strokeWidth="1" fill="none" />
      <path d="M 3,0 Q 9,-1 10,3" strokeWidth="1" fill="none" />
      <path d="M 3,2 Q 9,4 8,8" strokeWidth="1" fill="none" />
      <path d="M 2,4 Q 6,8 5,11" strokeWidth="1" fill="none" />
    </g>
  </svg>
);

/**
 * Fantasma flotante amigable.
 */
export const GhostIcon: React.FC<IconProps> = ({ className = 'w-4 h-4', ...props }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <path d="M12 2C8.13 2 5 5.13 5 9V19C5 20.1 5.9 21 7 21C7.6 21 8.1 20.7 8.5 20.3L10.5 18.3L12 19.8L13.5 18.3L15.5 20.3C15.9 20.7 16.4 21 17 21C18.1 21 19 20.1 19 19V9C19 5.13 15.87 2 12 2ZM9 9C9 8.17 9.67 7.5 10.5 7.5C11.33 7.5 12 8.17 12 9C12 9.83 11.33 10.5 10.5 10.5C9.67 10.5 9 9.83 9 9ZM15 13C14.3 13 13.5 12.8 12.8 12.4C12.3 12.1 12 11.6 12 11C12 10.4 12.3 9.9 12.8 9.6C13.5 9.2 14.3 9 15 9C15.83 9 16.5 9.67 16.5 10.5C16.5 11.33 15.83 12 15 12V13Z" />
  </svg>
);

/**
 * Gran calabaza Jack-o'-lantern artística e iluminada para el fondo del launcher.
 */
export const BackgroundPumpkin: React.FC<IconProps> = ({ className = 'w-full h-full', ...props }) => (
  <svg
    viewBox="0 0 500 500"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <defs>
      {/* Resplandor ambiental de fuego */}
      <radialGradient id="bgPumpkinHalo" cx="50%" cy="55%" r="50%">
        <stop offset="0%" stopColor="#ff7700" stopOpacity="0.45" />
        <stop offset="50%" stopColor="#ff5500" stopOpacity="0.15" />
        <stop offset="100%" stopColor="#ff3300" stopOpacity="0" />
      </radialGradient>

      {/* Degradado base de la calabaza */}
      <radialGradient id="pumpkinBodyGrad" cx="45%" cy="40%" r="60%">
        <stop offset="0%" stopColor="#ea580c" />
        <stop offset="55%" stopColor="#9a3412" />
        <stop offset="85%" stopColor="#431407" />
        <stop offset="100%" stopColor="#1c0702" />
      </radialGradient>

      {/* Segmentos laterales */}
      <linearGradient id="pumpkinRibLeft" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#431407" />
        <stop offset="50%" stopColor="#c2410c" />
        <stop offset="100%" stopColor="#7c2d12" />
      </linearGradient>

      <linearGradient id="pumpkinRibRight" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#7c2d12" />
        <stop offset="50%" stopColor="#c2410c" />
        <stop offset="100%" stopColor="#431407" />
      </linearGradient>

      {/* Fuego interno de la vela para ojos y boca */}
      <radialGradient id="innerCandleFire" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#fffbeb" />
        <stop offset="25%" stopColor="#fde047" />
        <stop offset="60%" stopColor="#f97316" />
        <stop offset="100%" stopColor="#c2410c" />
      </radialGradient>

      {/* Filtro de desenfoque y resplandor para los ojos/boca */}
      <filter id="jackGlow" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="6" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>

    {/* Resplandor cálido exterior */}
    <circle cx="250" cy="270" r="230" fill="url(#bgPumpkinHalo)" />

    {/* Tallo de madera gnarled */}
    <path
      d="M 235,160 C 230,120 240,75 275,55 C 278,53 285,55 282,62 C 265,95 258,125 265,160 Z"
      fill="#2e3816"
      stroke="#1a220b"
      strokeWidth="3"
    />

    {/* Silueta y costillas de la calabaza */}
    <g>
      {/* Costillas exteriores traseras */}
      <ellipse cx="140" cy="285" rx="90" ry="155" fill="url(#pumpkinRibLeft)" />
      <ellipse cx="360" cy="285" rx="90" ry="155" fill="url(#pumpkinRibRight)" />

      {/* Costillas intermedias */}
      <ellipse cx="190" cy="290" rx="95" ry="165" fill="url(#pumpkinBodyGrad)" />
      <ellipse cx="310" cy="290" rx="95" ry="165" fill="url(#pumpkinBodyGrad)" />

      {/* Costilla central frontal */}
      <ellipse cx="250" cy="295" rx="90" ry="170" fill="url(#pumpkinBodyGrad)" stroke="#270a04" strokeWidth="2" />
    </g>

    {/* Luces y sombras de las hendiduras */}
    <path d="M 250,130 C 235,210 235,390 250,465" stroke="#1c0702" strokeWidth="6" opacity="0.6" fill="none" />
    <path d="M 190,135 C 160,220 160,380 190,455" stroke="#1c0702" strokeWidth="5" opacity="0.6" fill="none" />
    <path d="M 310,135 C 340,220 340,380 310,455" stroke="#1c0702" strokeWidth="5" opacity="0.6" fill="none" />

    {/* Caras talladas brillantes (Jack-o'-lantern) con resplandor */}
    <g filter="url(#jackGlow)" className="animate-pumpkin-flicker">
      {/* Ojo izquierdo tallado */}
      <polygon points="175,225 225,245 190,285" fill="url(#innerCandleFire)" stroke="#ffedd5" strokeWidth="2" />

      {/* Ojo derecho tallado */}
      <polygon points="325,225 275,245 310,285" fill="url(#innerCandleFire)" stroke="#ffedd5" strokeWidth="2" />

      {/* Nariz triangular */}
      <polygon points="250,265 235,305 265,305" fill="url(#innerCandleFire)" stroke="#ffedd5" strokeWidth="1.5" />

      {/* Sonrisa siniestra tallada con dientes irregulares */}
      <path
        d="M 140,325
           C 170,350 180,335 200,345
           L 205,370
           L 225,350
           L 245,355
           L 255,335
           L 275,340
           L 285,375
           L 305,350
           C 325,340 335,350 360,325
           C 340,405 295,430 250,430
           C 205,430 160,405 140,325 Z"
        fill="url(#innerCandleFire)"
        stroke="#ffedd5"
        strokeWidth="2.5"
      />
    </g>
  </svg>
);
