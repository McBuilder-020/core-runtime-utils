# Metadatos de capturas externas

El launcher modifica únicamente archivos locales nuevos de las carpetas configuradas durante una sesión de Minecraft. Este módulo no tiene conexiones de red, endpoints de subida, almacenamiento de medios en el servidor ni una biblioteca adicional de imágenes o videos. La carpeta `screenshots` de la instancia queda excluida: las capturas F2 ya las etiqueta Ethernal Watermark.

Los metadatos están activados por defecto, incluso si la API todavía no responde o no incluye el campo. El administrador puede desactivarlos en **Instancia → Ajustes → Controles de la instancia**, junto a los controles de singleplayer. El servidor guarda `captureMetadataEnabled` por instancia. El launcher consulta esa política cada tres segundos y respeta un `false` explícito; si después falla la conexión, mantiene la última decisión para esa sesión. El permiso no se guarda ni se restaura desde una configuración o caché local: un lanzamiento sin respuesta de la API empieza activado. La caché de singleplayer sigue funcionando para sus otros controles. Desactivar una instancia no cambia la configuración de otras ni borra metadatos previamente escritos. No afecta las capturas F2 del mod.

En **Ajustes → General → Metadatos de capturas externas** solo se configuran carpetas locales; se toman al iniciar la siguiente sesión. El antiguo interruptor global y la ruta antigua de FFmpeg se ignoran. Se deben actualizar servidor y launcher para disponer del nuevo control por instancia. La migración de servidor añade `capture_metadata_enabled` a MySQL con valor predeterminado 1; no guarda medios.

## Carpetas y programas

- OBS: lee las rutas de grabación de los perfiles `basic/profiles/*/basic.ini` en la configuración habitual de OBS Studio. Las instalaciones portables requieren agregar su carpeta de salida.
- NVIDIA y Xbox Game Bar: busca en Videos y sus subcarpetas habituales; en Windows también consulta la ubicación redirigida de Captures y Screenshots.
- Windows: Imágenes/Screenshots y ubicaciones redirigidas. macOS: Escritorio y la ubicación configurada con `com.apple.screencapture`. Linux: directorios XDG de imágenes/capturas y videos.
- Gyazo y otros programas: cubre PNG/JPEG guardados en las carpetas vigiladas, incluyendo Imágenes/Gyazo. Agregar una ruta absoluta por línea para cualquier otra ubicación. No intercepta las subidas directas de Gyazo ni las imágenes que solo están en el portapapeles.

La exploración tiene un límite de 20.000 entradas y tres niveles de subcarpetas. Para bibliotecas grandes o rutas más profundas conviene agregar directamente la carpeta de salida. No sigue enlaces simbólicos dentro de las carpetas. Las rutas se detectan al iniciar el juego; los cambios realizados en el grabador requieren volver a iniciar Minecraft.

## Datos y formatos

Se insertan jugador de la sesión activa, UUID de Minecraft, instancia, inicio de sesión y fecha de atribución UTC. `session_player` identifica la sesión del launcher: no demuestra quién pulsó el botón de captura ni verifica si el archivo muestra Minecraft. También se etiquetarán capturas de otras aplicaciones guardadas en esas carpetas durante la sesión. Si hay varias sesiones de Minecraft abiertas, se omite la atribución para evitar elegir un jugador incorrecto.

- PNG: bloque iTXt `Ethernal Capture` con JSON UTF-8. Conserva los chunks originales, incluyendo los píxeles comprimidos.
- JPEG: metadato Comment con JSON UTF-8. Conserva la imagen comprimida y los bloques EXIF/XMP existentes.
- MP4/MOV/MKV/WebM: `artist` contiene el jugador y `comment` contiene el JSON. El editor nativo de Bigotes conserva los bytes comprimidos de las pistas, los tiempos y los offsets de medios/capítulos. MP4/MOV recibe un `moov` actualizado al final; Matroska recibe `Tags` actualizados y una actualización del índice `SeekHead`. Los campos de atribución se actualizan conservando los demás metadatos.

Las imágenes tienen un límite de 128 MiB. Se espera a que los archivos dejen de cambiar; para videos, al menos 15 segundos. En Windows se rechaza un archivo con un escritor abierto. En Unix se comprueba estabilidad y estructura finalizada del contenedor; no se puede impedir atómicamente que una aplicación externa vuelva a abrirlo. Solo se aceptan MP4/MOV normales y Matroska/WebM finitos con `SeekHead` y espacio suficiente para actualizarlo. Se rechazan MP4 fragmentados/comprimidos, EBML en vivo de tamaño desconocido, CRC global de Segment y estructuras no admitidas, conservando el original. El launcher debe seguir abierto; tras salir Java se intenta terminar solamente los archivos pendientes durante una ventana de 30 segundos.

## Bigotes y archivos temporales

El usuario no instala FFmpeg, lsof ni herramientas adicionales. El mismo editor C++ de Bigotes se compila y enlaza estáticamente dentro del launcher mediante una interfaz C. No depende de que exista un ejecutable actualizado del guardián para etiquetar videos. El compilador de desarrollo utiliza `cc` (dependencia solo de compilación, ya presente transitivamente en el proyecto); no añade bibliotecas multimedia ni descargas en ejecución. El código se comparte desde `bigotes/src/capture/metadata.cpp` y `ffi.cpp`. No modifica el funcionamiento del anticheat. Se verificó con una grabación real de OBS en Windows, incluyendo Autores/Comentarios en las propiedades del sistema; falta validación de macOS/Linux y de cada grabador real.

Se escribe un archivo temporal junto al original. El editor procesa los datos en el proceso del launcher, sin inicializar el anticheat ni conectarse a la red. Solo después de finalizar correctamente, comprobar que el original no cambió y confirmar que la función sigue activada, se reemplaza el original. Los errores dejan intacto el original y eliminan el temporal. Se realizan como máximo tres intentos por archivo y se registra el motivo del fallo. La copia del video consulta un callback de cancelación por bloques; desactivar la función detiene la escritura. Los límites estructurales y de memoria se aplican al contenido. Un cierre forzado del launcher o del sistema puede dejar un temporal `.ethmeta-*`, que se puede borrar manualmente cuando el launcher esté cerrado. No se conserva un índice de medios entre sesiones.

## Lectura

Las etiquetas se pueden consultar con un lector de metadatos como ExifTool. Para videos:

```sh
ffprobe -v error -show_entries format_tags -of json captura.mp4
```

Los metadatos se pueden editar, eliminar o perder al recodificar y compartir. No constituyen una firma ni una prueba de autoría.

## Prueba automática mientras se juega, sin política API

En desarrollo, ejecutar `npm run tauri:dev:captures`, abrir una instancia desde ese launcher y guardar una captura externa PNG/JPEG mientras Minecraft está abierto. Se usa el watcher habitual, con jugador/UUID/instancia reales de esa sesión; no hace falta ejecutar manualmente el editor de Bigotes. La captura debe guardarse en una carpeta detectada o en una carpeta adicional configurada antes de iniciar Minecraft. Después de unos segundos se podrá leer `Ethernal Capture` (PNG) o `Comment` (JPEG).

Para el comportamiento normal ya basta `npm run tauri:dev`: los metadatos empiezan activados. El comando de prueba sigue disponible y activa `ETH_CAPTURE_METADATA_TEST=1` únicamente para desarrollo, forzando el etiquetado incluso si el API devuelve false. Las compilaciones release ignoran ese override y respetan la política API con el valor predeterminado activado. Volver a iniciar normalmente termina la prueba. No se guarda este permiso en disco. El modo de prueba no cambia las políticas de singleplayer, el login, la descarga de archivos ni los requisitos para iniciar la instancia.

F2 sigue siendo responsabilidad de Ethernal Watermark. Las grabaciones nuevas deben finalizar y permanecer sin cambios al menos 15 segundos, manteniendo el launcher abierto. Los archivos anteriores al inicio de la sesión no se atribuyen retroactivamente.
