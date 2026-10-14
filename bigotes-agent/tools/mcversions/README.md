# Tablas de nombres por versión de Minecraft

El agente (`bigotes-agent`) engancha clases y métodos de Minecraft por NOMBRE, y los nombres cambian entre versiones.
`McTables.java` NO se escribe a mano: lo genera `gen.py` a partir de los mapeos oficiales de cada versión.

- `fetch.py`: descarga de las versiones 1.20.1 → la última release: `client.jar`, los mapeos de Mojang, los de Fabric
  (intermediary) y `tiny-remapper`. Destino: `ETH_MCVERS` (por defecto `X:\DOWNLOADS\_mcvers`; **no** en C:, que va justo
  de espacio). Después hay que remapear cada `client.jar` a `client-int.jar` con `tiny-remapper` (official → intermediary).
- `mm.py`: compone los mapeos Mojang ↔ intermediary de una versión.
- `gen.py`: spec de los ganchos en nombres de Mojang; los resuelve a los nombres de ejecución de cada versión. Los campos
  sin resolver se informan y desactivan esa parte del control en esa versión. `python gen.py --emit` reescribe `McTables.java`.
- `survey.py <ClaseMojang> <regex>`: compara las firmas de unos métodos entre todas las versiones (para ver qué cambió).

Las versiones 26.x no están ofuscadas (nombres de Mojang tal cual): `mm26.py` lee el `client.jar` con un lector mínimo de `.class` y ofrece la misma interfaz que `mm.py`.

Verificación: `MultiVersionPatchTest` aplica todos los parches a las clases REALES de cada versión
(`ETH_MC_JARS=<carpeta de _mcvers> ./gradlew test`). Una versión solo se engancha en producción si está en
`McTable.VERIFIED` (probada en vivo); las demás exigen `-Dethernal.sp.experimental=true`.

## Banco de pruebas por versión (`rig/`)

Arranca el juego REAL de cualquier versión (Fabric Loader + Fabric API + el agente) y comprueba el ciclo de vida del control
de singleplayer. Todo en `ETH_MCVERS` (por defecto `X:\DOWNLOADS\_mcvers`, no en C:). Necesita los Java del launcher
(`%APPDATA%\.ethernalclient\runtime\java21` y `java25`) y red la primera vez.

- `rig/mkrig.py <ver>`: baja librerías, Fabric Loader, Fabric API (Modrinth), los assets reales (sin sonidos; sin ellos las
  versiones nuevas se quedan en la carga) y crea un mundo vanilla con el `server.jar` de esa versión.
- `rig/runrig.py <ver> [--mods off|on] [--hot S] [--block] [--stay S] [--world W] [--fresh] [--testhide]`: lanza con el agente,
  cierra la ventana como un jugador (`CloseMainWindow`) y resume: arranque, líneas `[sp]` del agente, errores de Java, crash
  reports, si el mundo se guardó y, con `--testhide`, qué contenido de prueba queda en el disco.
- `rig/all.py <vers...>`: cuatro escenarios por versión: `off` (mods apagados desde el inicio = modo estricto), `hot` (mods
  activos y apagados con el mundo abierto), `block` (singleplayer bloqueado) y `on` (mods activos). Resumen en `rigs/summary.jsonl`.
- `rig/mkcontent.py <ver>` y `rig/all2.py <vers...>`: crean con el servidor de esa versión un mundo con bloques, un cofre con
  items y una entidad de Minecraft y lo abren con `-Dethernal.sp.testhide=minecraft:glass,minecraft:diamond,minecraft:cow`
  (trata esos ids como contenido de un mod) para comprobar que el nivel 1 y el nivel 2 los quitan de verdad, sin tener un mod
  compilado para cada versión. La comprobación es un escaneo de las regiones del mundo guardado (`rig/anvil.py`).

Se copia el jar del agente al empezar cada tanda: se puede recompilar mientras corre sin que las JVM pierdan clases.
