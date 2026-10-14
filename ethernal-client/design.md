# 🎨 Ethernal Client — Design System & Style Guide (`design.md`)

Este documento establece las especificaciones visuales, la paleta de colores oficial unificada, la jerarquía tipográfica, los componentes y las reglas de diseño para todas las interfaces de **Ethernal Client**.

---

## 1. 🌟 Filosofía y Principios de Diseño

1. **Dark Obsidian Theme**: Interfaz puramente oscura inspirada en obsidian/charcoal de alto contraste, diseñada para evitar fatiga visual en sesiones de juego.
2. **Separación por relleno, no por contorno**: la jerarquía la marca la **escalera de
   elevación** de §2.1, no una raya de 1px alrededor de cada cosa. El borde queda reservado a
   foco y a selección sobre imagen. Ver §2.5 — **es la regla más importante de este documento**.
3. **Glassmorphism Refinado & Apple HIG**: radios limpios (`rounded-lg`), desenfoques suaves
   de fondo (`backdrop-filter: blur()`) y capas translúcidas. Sin contornos de relleno.
4. **Consistencia Visual Absoluta**: Ningún componente debe inventar colores fuera de la paleta definida en este documento.
5. **Micro-interacciones Fluidas**: Transiciones sutiles (200–300ms) en estados *hover*, *focus* y *active*, con soporte de *Framer Motion*.

---

## 2. 🎨 Paleta de Colores Oficial Unificada

Todos los componentes deben utilizar rigurosamente los siguientes valores cromáticos.

> Los cinco niveles de §2.1 no son decorativos: son la **herramienta de separación** del
> sistema. Cada superficie se distingue de la de debajo subiendo un peldaño. Si dos elementos
> anidados comparten peldaño, uno de los dos desaparece — ver la comprobación de colisión
> en §2.5.

### 2.1 Superficies y Capas de Fondo

| Nivel de Superficie | Color HEX | RGBA / Tailwind Equivalente | Uso Principal |
| :--- | :--- | :--- | :--- |
| **Canvas / Background Base** | `#0e0e10` | `bg-[#0e0e10]` | Fondo general de la aplicación y pozos profundos (terminal, visor) **solo si se ve superficie del padre alrededor**. Nunca a ancho completo dentro de una tarjeta: le borra los laterales. |
| **Card / Container Background** | `#131315` | `bg-[#131315]` | Paneles principales, contenedores de secciones, tarjetas de instancias y managers. |
| **Elevated / Input / Header Background** | `#1a1a1d` | `bg-[#1a1a1d]` | Encabezados de paneles, barras de búsqueda, inputs de texto, items inactivos. |
| **Hover & Active Surface** | `#222225` | `bg-[#222225]` | Estado hover en tarjetas, botones secundarios, items seleccionables. |
| **Surface Accent Hover** | `#2c2c31` | `bg-[#2c2c31]` | Hover elevado secundario y estados activos presionados. |
| **Modal Backdrop** | `#0a0b0e` | `rgba(10, 11, 14, 0.85)` + `backdrop-blur-md` | Fondo oscurecido para modales y diálogos superpuestos. |

---

### 2.2 Colores de Acento y Marca

| Nombre del Token | HEX | Tailwind Class | Uso |
| :--- | :--- | :--- | :--- |
| **Ethernal Primary Blue** | `#3e90ff` | `bg-[#3e90ff]` / `text-[#3e90ff]` | Botón principal de acción, pestañas activas, bordes de foco, acentos activos. |
| **Ethernal Blue Hover** | `#2b7cee` | `hover:bg-[#2b7cee]` | Estado hover de botones primarios de acción. |
| **Ethernal Blue Soft Glow** | `#3e90ff` (15-20%) | `bg-[#3e90ff]/20` / `border-[#3e90ff]/30` | Badges de acento, fondos de elementos activos, selecciones activas. |
| **Ethernal Blue Shadow** | `#3e90ff` (30%) | `shadow-[0_0_20px_rgba(62,144,255,0.3)]` | Resplandor de botones primarios destacados y lanzamiento de juego. |

---

### 2.3 Colores Semánticos y de Estado — **apagados, nunca neón**

> Los tonos claros por defecto de Tailwind (`-200`, `-300`, `-400`) están pensados para
> fondos claros. Sobre el casi-negro `#131315` van a plena saturación y **brillan como
> neón**: `emerald-300` es `#6ee7b7`, un menta fluorescente. Por eso el sistema no usa
> esas clases para texto — usa la paleta apagada de abajo, que conserva el tono (el rojo
> se sigue leyendo como peligro) pero baja saturación y luminosidad hasta el peso visual
> del gris secundario `#8b91a0`.

| Estado | Relleno (tinte) | **Texto / icono** | Uso |
| :--- | :--- | :--- | :--- |
| **Éxito / Activo / Whitelist** | `bg-emerald-500/20` | `text-[#6fae8f]` | Instancia corriendo, usuario verificado, guardado correcto. |
| **Éxito (énfasis)** | `bg-emerald-500/25` | `text-[#5fa07f]` | Acción principal positiva (p. ej. *Open Launcher*). |
| **Peligro / Eliminar / Admin** | `bg-red-500/20` | `text-[#cf8f8f]` | Rol Admin, borrar, errores. |
| **Peligro (énfasis)** | `bg-red-500/25` | `text-[#c47a7a]` | Iconos de error, texto de fallo. |
| **Aviso / Pendiente** | `bg-amber-500/20` | `text-[#c9a765]` | Advertencias de memoria, beta, mod oculto. |
| **Staff / Especial** | `bg-purple-500/20` | `text-[#ab93cf]` | Rol Staff, cosméticos. |
| **Info / Usuario** | `bg-blue-500/20` | `text-[#84a8cf]` | Rol User, informativo. |
| **Naranja** | `bg-orange-500/20` | `text-[#c9a075]` | Estados intermedios. |
| **Punto de estado (relleno sólido)** | — | `bg-[#4f9e79]` / `bg-[#c06a6a]` | Indicadores de conectado / baneado. |

**Reglas:**

- El **relleno tintado** (`bg-<color>-500/20`) sí usa las clases de Tailwind: al 20% sobre
  `#131315` se compone en un tono oscuro y sobrio, no brilla. El problema nunca fue el
  relleno, era el texto.
- **Nunca** `text-emerald-300`, `text-red-300`, `text-amber-300` y compañía. Si necesitas
  un tono que no está en la tabla, derívalo bajando saturación, no cogiendo el `-300` de
  Tailwind.
- **Sin contorno de color.** Un badge o botón semántico se define por su tinte y su texto;
  `border-red-500/30` y similares están prohibidos igual que el resto de contornos (§2.5).
  La única excepción sigue siendo el **foco**: `border border-transparent
  focus:border-[#c47a7a]` en un input de contexto destructivo.
- Nada de resplandores: `shadow-[0_0_20px_rgba(52,211,153,0.5)]` y similares son neón por
  otra vía.

### 2.4 Tipografía y Colores de Texto

| Nivel de Texto | Color HEX / RGBA | Tailwind Class | Propósito |
| :--- | :--- | :--- | :--- |
| **Texto Primario** | `#ffffff` | `text-white` | Títulos, etiquetas principales, valores seleccionados, botones. |
| **Texto Secundario** | `#8b91a0` | `text-[#8b91a0]` | Subtítulos, descripciones, placeholders, iconos inactivos, metadata. |
| **Texto Terciario / Muted** | `rgba(255, 255, 255, 0.4)` | `text-white/40` | Textos de ayuda pequeños, atajos de teclado, estados deshabilitados. |
| **Texto Destacado** | `#3e90ff` | `text-[#3e90ff]` | Enlaces interactivos, números destacados, versiones activas. |

---

### 2.5 Bordes y Contornos — **la regla del outline**

> **Separar por RELLENO, no por CONTORNO.** Este es el principio que gobierna todo lo demás
> de esta sección. Antes cada botón, icono, tarjeta y fila llevaba su propio contorno de 1px
> `border-white/10`. El resultado eran cuatro cajas anidadas con idéntico tratamiento —
> contenedor, tarjeta, botón, icono— sin ninguna jerarquía y con todo compitiendo por la
> atención. Se lee como plantilla genérica. **No lo reintroduzcas.**

Un botón se lee como botón porque es **más claro** que la superficie donde vive, no porque
lleve una raya alrededor. Para eso existe la escalera de elevación de §2.1.

#### ❌ Nunca lleva contorno

Tarjetas, paneles, filas de lista, botones (primario, secundario, de peligro, de icono),
badges, pastillas, contenedores de icono, barras de progreso, menús desplegables.
Todos ellos se separan de su fondo **subiendo un peldaño de relleno**.

#### ✅ Los dos únicos trabajos que le quedan al borde

| Trabajo | Cómo se escribe | Por qué el relleno no sirve |
| :--- | :--- | :--- |
| **Foco** | `border border-transparent focus:border-[#3e90ff]` (o `focus-within:`) | El foco tiene que ser visible sin cambiar la superficie, y debe aparecer solo al enfocar. Por eso el borde nace **transparente**: si lo quitas del todo, no hay nada que colorear. |
| **Selección sobre imagen** | `border-2 border-[#3e90ff]` + `ring-1` | Cuando el contenido es una **imagen que cubre la superficie** (tarjeta de skin, mosaico de capa), no queda relleno visible que pueda indicar la selección. Es la única excepción. |

**Selección sobre superficie normal** (pestañas, filtros, opciones de una lista, nav lateral):
va **por relleno**, sin borde. Sube dos peldaños respecto al contenedor y pon el texto en
blanco frente al `#8b91a0` de los inactivos.

```tsx
{/* Pestaña / filtro seleccionado — sin contorno */}
<button className={isActive
  ? 'bg-[#2c2c31] text-white shadow-sm'
  : 'text-[#8b91a0] hover:text-white bg-[#1a1a1d] hover:bg-[#222225]'}>
```

#### ⚠️ Comprobación de colisión (obligatoria)

Al quitar un contorno, el relleno pasa a ser lo **único** que separa. Antes de dar por bueno
un elemento, compara su `bg-*` con el de su **padre**, incluido el `hover:bg-*` del padre.
Si coinciden, el elemento **desaparece** en ese estado.

Caso real: una fila era `bg-[#131315] hover:bg-[#1a1a1d]` y sus botones de acción
`bg-[#1a1a1d]`. Al pasar el ratón por la fila, los botones se volvían invisibles.
Se arregló subiéndolos a `bg-[#222225] hover:bg-[#2c2c31]`.

Reglas derivadas:
- Un hijo **nunca** debe ser más oscuro que su padre salvo que sea un *pozo* deliberado
  (visor, terminal) **y** se vea superficie del padre alrededor.
- Un elemento que flota sobre una **imagen** (banner de instancia) necesita relleno opaco:
  `/85`–`/95`, no `/50`.
- Un panel cuyo contenido cubre todo su ancho no puede usar el color del lienzo `#0e0e10`,
  o los laterales de la tarjeta se desvanecen.

#### Divisores: eso no es un contorno

`border-b`, `border-t`, `border-l`, `border-r`, `divide-x`, `divide-y` **sí se usan**. Son
líneas estructurales que separan secciones dentro de una superficie, no cajas alrededor de
un elemento. Van en `border-white/5` o `border-white/10`.

Tampoco son contornos y se conservan: los anillos de spinner (`border-2 border-t-transparent
animate-spin`), los recortes que despegan un punto de estado de un avatar
(`border-2 border-[#131315]`) y las zonas de arrastrar-y-soltar (`border-2 border-dashed`,
donde la línea discontinua **es** la señal de "suelta aquí").

---

## 3. 🔤 Tipografía y Jerarquía

### 3.1 Fuentes

- **Fuente Primaria (UI general)**: `Montserrat`, `-apple-system`, `BlinkMacSystemFont`, `sans-serif`.
- **Fuente de Acento Retro / Minecraft**: `'bundled-minecraft-font-mrapp', monospace` (usada en la clase `.font-minecraft`).

### 3.2 Escala Tipográfica Estandarizada

```
H1 (Títulos de Página):     text-2xl sm:text-3xl font-bold text-white tracking-tight
H2 (Títulos de Sección):    text-lg sm:text-xl font-bold text-white
H3 (Títulos de Tarjeta):    text-sm sm:text-base font-semibold text-white
Body (Texto Principal):     text-sm font-normal text-white/90
Body Small / Subtítulos:    text-xs font-normal text-[#8b91a0]
Micro-labels / Badges:      text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider
```

---

## 4. 📐 Geometría, Radios y Espaciado (Apple HIG)

Siguiendo las directrices del proyecto y Apple Human Interface Guidelines:

- **Radio Estándar Unificado**: `rounded-lg` (8px aprox.) para botones, tarjetas, inputs, badges y modales.
- **Espaciados Internos (Padding)**:
  - Tarjetas / Paneles: `p-4` a `p-6`
  - Encabezados de Paneles: `px-6 py-4` o `p-6`
  - Inputs & Botones: `px-4 py-2.5` o `px-3.5 py-2`
  - Badges: `px-2.5 py-0.5` o `px-2.5 py-1`
- **Gaps y Espaciados de Cuadrícula**: `gap-3`, `gap-4` o `gap-6` según la densidad de la sección.

---

## 5. 🧩 Componentes y Patrones UI Estandarizados

### 5.1 Contenedor Principal / Panel de Vista

```tsx
<section className="flex-1 flex flex-col h-full rounded-lg bg-[#131315] overflow-hidden shadow-2xl">
  {/* Header de la sección */}
  <div className="p-6 border-b border-white/10 bg-[#1a1a1d] flex items-center justify-between">
    <div>
      <h1 className="text-2xl font-bold text-white tracking-tight">Título de la Sección</h1>
      <p className="text-xs text-[#8b91a0] mt-0.5">Descripción o subtítulo explicativo.</p>
    </div>
    <div className="flex items-center gap-3">
      {/* Acciones del header */}
    </div>
  </div>

  {/* Contenido principal */}
  <div className="flex-1 p-6 bg-[#0e0e10] overflow-y-auto">
    {/* Grid de contenido */}
  </div>
</section>
```

---

### 5.2 Botones

#### Botón Primario (Acción Principal / Guardar / Jugar)
```tsx
<button className="py-2.5 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md">
  <span>Acción Principal</span>
</button>
```

#### Botón Secundario (Cancelar / Secundario)
```tsx
<button className="py-2.5 px-4 rounded-lg bg-[#222225] hover:bg-[#2c2c31] disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer">
  <span>Secundario</span>
</button>
```

#### Botón de Peligro (Eliminar / Desconectar)
```tsx
<button className="py-2.5 px-4 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 hover:text-white font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer">
  <span>Eliminar</span>
</button>
```

#### Botón de Icono / Acción Rápida (32x32px)
```tsx
<button className="w-8 h-8 rounded-lg bg-[#222225] hover:bg-[#2c2c31] text-white flex items-center justify-center transition-colors cursor-pointer">
  <Icon className="w-4 h-4 text-[#8b91a0] group-hover:text-white" />
</button>
```

---

### 5.3 Inputs y Barras de Búsqueda

```tsx
<div className="h-9 flex items-center gap-2 bg-[#1a1a1d] border border-transparent focus-within:border-[#3e90ff] rounded-lg px-3 transition-all">
  <Search className="w-4 h-4 text-[#8b91a0] flex-shrink-0" />
  <input
    type="text"
    placeholder="Buscar..."
    className="bg-transparent text-xs text-white placeholder-[#8b91a0] focus:outline-none w-full"
  />
</div>
```

---

### 5.4 Tarjetas Interactivas (Skins, Instancias, Mods)

```tsx
<div className="rounded-lg bg-[#1a1a1d] hover:bg-[#222225] transition-all flex flex-col overflow-hidden group cursor-pointer">
  {/* Zona visual / Previsualización */}
  <div className="flex-1 p-4 bg-[#0e0e10] flex items-center justify-center relative">
    {/* Preview o imagen */}
  </div>

  {/* Pie de tarjeta con info */}
  <div className="p-3 border-t border-white/10 bg-[#1a1a1d] flex items-center justify-between">
    <div className="min-w-0">
      <h3 className="text-xs font-semibold text-white truncate">Nombre del Item</h3>
      <p className="text-[11px] text-[#8b91a0]">Subinfo / Versión</p>
    </div>
  </div>
</div>
```

---

### 5.5 Badges y Roles

```tsx
{/* Rol Admin */}
<span className="text-[10px] px-2.5 py-0.5 rounded-lg font-semibold uppercase tracking-wider flex items-center gap-1 bg-red-500/20 text-red-300">
  <AdminRoleIcon className="w-3 h-3" />
  <span>Admin</span>
</span>

{/* Rol Staff */}
<span className="text-[10px] px-2.5 py-0.5 rounded-lg font-semibold uppercase tracking-wider flex items-center gap-1 bg-purple-500/20 text-purple-300">
  <StaffIcon className="w-3 h-3" />
  <span>Staff</span>
</span>

{/* Badge Activo / Éxito */}
<span className="text-[10px] px-2.5 py-0.5 rounded-lg font-semibold uppercase tracking-wider bg-emerald-500/20 text-emerald-300">
  Activo
</span>
```

---

### 5.6 Modales y Diálogos Superpuestos

```tsx
<div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0b0e]/85 backdrop-blur-md p-4">
  <motion.div
    initial={{ opacity: 0, scale: 0.95 }}
    animate={{ opacity: 1, scale: 1 }}
    exit={{ opacity: 0, scale: 0.95 }}
    className="bg-[#131315] p-6 rounded-lg max-w-2xl w-full shadow-2xl flex flex-col overflow-hidden"
  >
    {/* Modal Header */}
    <div className="flex items-center justify-between pb-4 border-b border-white/10">
      <h2 className="text-lg font-bold text-white">Título del Modal</h2>
      <button className="w-8 h-8 rounded-lg bg-[#222225] hover:bg-[#2c2c31] text-white flex items-center justify-center transition-colors">
        <X className="w-4 h-4" />
      </button>
    </div>

    {/* Modal Body */}
    <div className="py-4 text-xs text-[#8b91a0]">
      {/* Contenido del modal */}
    </div>

    {/* Modal Footer */}
    <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
      <button className="py-2 px-4 rounded-lg bg-[#222225] hover:bg-[#2c2c31] text-white text-xs font-medium">
        Cancelar
      </button>
      <button className="py-2 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] text-white text-xs font-medium">
        Guardar Cambios
      </button>
    </div>
  </motion.div>
</div>
```

---

## 6. ⚡ Animaciones y Estados Interactivos

- **Duración estándar**: `transition-all duration-200` o `duration-300` con `ease-in-out` o `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- **Micro-escala en Click**: `active:scale-[0.98]` para botones y tarjetas interactivas.
- **Transiciones Framer Motion**:
  ```tsx
  transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
  ```
- **Shimmer de Carga**: Usar `.progress-shimmer` para barras de progreso activas durante descargas de recursos o inicio del juego.

---

## 7. 📌 Resumen Rápido de Clases Tailwind para Desarrolladores

| Elemento | Clases Recomendadas |
| :--- | :--- |
| **Lienzo / Background Profundo** | `bg-[#0e0e10]` |
| **Contenedor / Tarjeta Principal** | `bg-[#131315] rounded-lg` *(sin contorno)* |
| **Sub-panel / Header Bar** | `bg-[#1a1a1d] rounded-lg` *(sin contorno)* |
| **Input** | `bg-[#1a1a1d] border border-transparent focus:border-[#3e90ff] rounded-lg` |
| **Hover de Elementos** | `hover:bg-[#222225] transition-all` *(sube un peldaño, no cambies el borde)* |
| **Botón Primario** | `bg-[#3e90ff] hover:bg-[#2b7cee] text-white rounded-lg text-xs font-medium` |
| **Botón Secundario** | `bg-[#222225] hover:bg-[#2c2c31] text-white rounded-lg text-xs` |
| **Texto Principal** | `text-white font-medium` |
| **Texto Muted** | `text-[#8b91a0]` |
| **Seleccionado** | `bg-[#2c2c31] text-white` *(relleno, no borde)* |
| **Foco** | `border border-transparent focus:border-[#3e90ff]` |

---

## 8. 🔧 Reglas técnicas que no se pueden romper

Cosas que no son estética pero que **rompen el launcher** si se ignoran.

### 8.1 CSS sin `@layer` gana a Tailwind

Las utilidades de Tailwind v4 viven en `@layer utilities`. El CSS **sin capa** de
`index.css` / `App.css` les gana en la cascada, sin necesidad de `!important`.

- Se usa a propósito para los cursores y para `color-scheme: dark`.
- Es una **trampa** si no lo sabes: una regla como
  `.stitch-bento-panel { border: 1px solid … !important }` anula cualquier limpieza que
  hagas en los `className` de los componentes. Si un estilo "no se quita", búscalo en el CSS
  antes de pelearte con el TSX.

### 8.2 `html.low-effects` — compositing por CPU

`utils/renderProfile.ts` pone la clase `low-effects` en `<html>` cuando el WebView compone
por CPU (Linux sin GPU acelerada). **Toda clase nueva que use `backdrop-filter` tiene que
añadirse a esa lista** de `index.css`, o revive el congelamiento de Linux que se arregló en
0.9.58.

### 8.3 `color-scheme: dark` en `:root`

Está en `App.css` y es el arreglo de 0.9.51. Sin él, en Windows con tema claro los controles
nativos (scrollbars, spinners de `input[type=number]`, selects) se pintan en claro. **No lo
borres.**

### 8.4 Cursores propios

`index.css` define flecha, manita e I-beam en SVG negro con perfil blanco (estilo macOS),
porque el cursor blanco del sistema se pierde sobre el fondo `#0e0e10`.

Además, **el preflight de Tailwind v4 pone `cursor: default` en `<button>`**: sin esas reglas
globales, cualquier botón que no lleve `cursor-pointer` explícito se queda con la flecha. Por
eso las reglas cubren `button, a, label, [role="button"], .cursor-pointer` de una vez, y **no
hace falta** poner `cursor-pointer` en cada botón nuevo.

Si tocas los data URI: hay que percent-encodear **todo**, comillas dobles incluidas
(`quote(svg, safe='')`). Si dejas una `"` sin escapar, la cadena CSS se corta ahí, la
declaración se descarta **en silencio** y el build sigue pasando.

### 8.5 Iconos

- Se usa `lucide-react` como **componentes**: `import { ShieldUser } from 'lucide-react'`.
  Los snippets de la web de lucide con `createIcons()` y `<i data-lucide="…">` son para HTML
  plano y **no valen aquí**.
- Verifica el nombre antes de importarlo: lucide reordena las palabras. El icono de escudo con
  persona es `shield-user` → `ShieldUser`, **no** `UserShield`.
- Prefiere iconos SVG a `<img>` de PNG: un PNG forzado a blanco con `brightness-0 invert` no
  puede tomar `text-*`, así que no se tiñe con los estados de hover ni de selección.
