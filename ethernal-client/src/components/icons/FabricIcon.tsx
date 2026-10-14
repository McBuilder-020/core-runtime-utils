import React from 'react';

/**
 * Marca de Fabric redibujada como vector.
 *
 * Sustituye a `assets/fabric-loader.png`, que era un raster de 256px con
 * contorno negro y halo blanco: a 16px se veía como un borrón con flecos
 * grises, y el halo chocaba con el fondo oscuro del launcher.
 *
 * El logo original es pixel art, así que esto también lo es. La forma se
 * rasteriza desde la geometría —un paralelogramo con un extremo enrollado—,
 * medida sobre el PNG original.
 *
 * Va HUECO, solo contorno más la línea del pliegue, por dos razones: es como
 * está dibujado el logo real, y así el color entra por `currentColor` y se
 * tiñe igual que el icono de Minecraft de la tarjeta de al lado.
 *
 * SOBRE EL TAMAÑO, que costó tres intentos:
 *   - El dibujo ocupa 10x11 dentro de un viewBox de 14x15, o sea deja un 27%
 *     de aire. Sin ese margen llenaba la caja de borde a borde y se veía un
 *     tercio más grande que sus vecinos, que reservan ~25% (el de Minecraft
 *     dibuja 6 unidades en una caja de 8).
 *   - La rejilla es de 10 y no de 14 porque el contorno mide una celda: a 16px
 *     con rejilla de 14 la celda caía a 0.55px, por debajo de un píxel de
 *     pantalla, y `crispEdges` se comía medio contorno dejándolo punteado.
 *     Con 10 la celda queda en 1.07px y aguanta entera.
 *
 * `shape-rendering="crispEdges"` desactiva el suavizado: los bordes caen en
 * píxeles enteros y por eso no se ensucia a tamaño pequeño.
 */
const FabricIcon: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg
    viewBox="-2 -2 14 15"
    fill="currentColor"
    shapeRendering="crispEdges"
    aria-hidden="true"
    {...props}
  >
    {/* Contorno de la tela */}
    <g>
      <rect x="5" y="0" width="2" height="1" />
      <rect x="4" y="1" width="1" height="1" />
      <rect x="7" y="1" width="1" height="1" />
      <rect x="3" y="2" width="1" height="1" />
      <rect x="8" y="2" width="1" height="1" />
      <rect x="2" y="3" width="1" height="1" />
      <rect x="9" y="3" width="1" height="1" />
      <rect x="1" y="4" width="1" height="1" />
      <rect x="9" y="4" width="1" height="1" />
      <rect x="1" y="5" width="1" height="1" />
      <rect x="8" y="5" width="1" height="1" />
      <rect x="0" y="6" width="1" height="1" />
      <rect x="7" y="6" width="1" height="1" />
      <rect x="0" y="7" width="1" height="1" />
      <rect x="6" y="7" width="1" height="1" />
      <rect x="1" y="8" width="1" height="1" />
      <rect x="6" y="8" width="1" height="1" />
      <rect x="2" y="9" width="1" height="1" />
      <rect x="5" y="9" width="1" height="1" />
      <rect x="3" y="10" width="2" height="1" />
    </g>
    {/* Pliegue: separa el extremo enrollado del resto de la tela */}
    <g>
      <rect x="5" y="2" width="1" height="1" />
      <rect x="6" y="3" width="1" height="1" />
      <rect x="7" y="4" width="1" height="1" />
    </g>
  </svg>
);

export default FabricIcon;
