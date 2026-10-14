# ethernal-client

Launcher de Minecraft (Tauri + React + Tailwind) con autenticación Microsoft, soporte de Fabric y protección de mods en memoria.

## Requisitos
- Node 18+
- Rust (toolchain estable)

## Comandos
```bash
# instalar deps
npm i

# desarrollo (lanza Vite + Tauri)
npm run tauri dev

# build final
yarn tauri build || npm run tauri build
```

## Server de instancias (demo)
- Backend de ejemplo en `server/`.
- Ejecutar: `cd server && npm i && npm run dev`
- Panel web admin: `http://localhost:5178/admin` (crear/actualizar instancias y subir bundles).

## Variables útiles
- `ETHERNAL_SERVER_URL` (por defecto `http://localhost:5178`)

## Notas
- Autenticación Microsoft/Mojang implementada con `minecraft-msa-auth` (device code).
- Fabric: descarga del profile compatible por versión y cache por instancia.
- Mods: flujo de descarga cifrada + descifrado en memoria (sin escribir JARs). Integraremos el wrapper/agent en el arranque de Java en siguientes pasos.
