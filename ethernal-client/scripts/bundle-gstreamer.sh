#!/bin/bash
# Mete en el AppImage lo que WebKitGTK necesita para reproducir los vídeos de la interfaz (portadas mp4 y pantalla de
# entrada). linuxdeploy copia las librerías de GStreamer pero NINGÚN plugin, y sin ellos crear un <video> hace abortar
# al WebKitWebProcess. No sirve usar los del sistema: el GStreamer empaquetado es el 1.20 de Ubuntu 22.04 y rechaza los
# plugins de una versión más nueva.
#
#   bundle-gstreamer.sh <AppDir extraído> <carpeta de FFmpeg>
#
# Quien fija las variables GST_* es el launcher (src-tauri/src/video_server.rs), no el AppRun.
#
# El FFmpeg de Ubuntu no vale: es GPL y arrastra 113 MB. Se compila uno con SOLO los decodificadores que usa el launcher
# (H.264, AAC y MP3), LGPL 2.1, de la misma serie 4.4 para que encaje con el plugin gst-libav de Ubuntu.
# Fuente y opciones: las de abajo (se copian también dentro del AppImage, en usr/share/doc/ffmpeg).
set -euo pipefail
APP=$(readlink -f "$1"); FF=$(realpath -m "$2")
VERSION=4.4.9
SHA256=c85dc1f9f35c34bcd1bbba3fdbb44ece296e13769f822534b28b7b1c7be302a1
OPTIONS=(--enable-shared --disable-static --disable-programs --disable-doc --disable-debug --disable-everything
  --disable-autodetect --disable-network --enable-decoder=h264,aac,mp3 --enable-parser=h264,aac,mpegaudio)
PLUGINS="coreelements app playback typefindfunctions autodetect audioconvert audioresample volume audiofx videoconvert
  videoscale videorate deinterlace isomp4 audioparsers videoparsersbad libav"
SYS=/usr/lib/x86_64-linux-gnu

fail() { echo "::error::GStreamer: $*"; exit 1; }

if [ ! -f "$FF/lib/libavcodec.so.58" ]; then
  tmp=$(mktemp -d)
  curl -fsSL --connect-timeout 10 --max-time 120 --retry 4 --retry-all-errors -o "$tmp/ffmpeg.tar.xz" "https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz"
  echo "$SHA256  $tmp/ffmpeg.tar.xz" | sha256sum -c -
  tar -xf "$tmp/ffmpeg.tar.xz" -C "$tmp"
  (cd "$tmp/ffmpeg-$VERSION" && ./configure --prefix="$FF" "${OPTIONS[@]}" > "$tmp/configure.log" || { tail -20 "$tmp/configure.log"; exit 1; }
   grep -q "^#define CONFIG_GPL 0" config.h && grep -q "^#define CONFIG_NONFREE 0" config.h || { echo "FFmpeg no ha salido LGPL"; exit 1; }
   make -j"$(nproc)" > "$tmp/make.log" 2>&1 || { tail -30 "$tmp/make.log"; exit 1; }
   make install > /dev/null && cp COPYING.LGPLv2.1 "$FF/") || fail "no se pudo compilar FFmpeg"
  rm -rf "$tmp"
fi

# gst-libav sin instalarlo: instalarlo traería el FFmpeg de Ubuntu entero.
libav=$(mktemp -d)
(cd "$libav" && apt-get download -qq gstreamer1.0-libav && dpkg -x gstreamer1.0-libav*.deb x) || fail "no se pudo bajar gstreamer1.0-libav"

DEST="$APP/usr/lib/gstreamer-1.0"
mkdir -p "$DEST"
for p in $PLUGINS; do
  src="$SYS/gstreamer-1.0/libgst$p.so"
  [ "$p" = libav ] && src="$libav/x$SYS/gstreamer-1.0/libgstlibav.so"
  cp "$src" "$DEST/" || fail "falta el plugin $p en el runner"
done
cp "$SYS/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner" "$DEST/"
chmod +x "$DEST/gst-plugin-scanner"

# Librerías que aún no están en el AppImage. Solo se admiten estas: si un plugin empieza a pedir otra (un controlador de
# vídeo, algo de OpenGL...) el build falla aquí y no en el equipo de un jugador.
ALLOWED='^(libgst[a-z]+-1\.0|liborc-0\.4|libavcodec|libavformat|libavfilter|libavutil|libswresample|libswscale|libgraphene-1\.0)\.so'
# De la distribución de cada uno, como hace linuxdeploy.
SYSTEM='^(ld-linux.*|libc|libm|libdl|libpthread|librt|libz|libstdc\+\+|libgcc_s)\.so'
export LD_LIBRARY_PATH="$FF/lib:$APP/usr/lib"
deps=$(ldd "$DEST"/*.so "$DEST/gst-plugin-scanner")
echo "$deps" | grep "not found" && fail "hay librerías sin resolver"
while read -r lib; do
  name=$(basename "$lib")
  [[ $name =~ $SYSTEM ]] && continue
  [ -e "$APP/usr/lib/$name" ] && continue
  [[ $name =~ $ALLOWED ]] || fail "librería inesperada: $name"
  cp -L "$lib" "$APP/usr/lib/$name"
  echo "  + $name ($(du -k "$APP/usr/lib/$name" | cut -f1) KB)"
done < <(echo "$deps" | awk '/=> \//{print $3}' | sort -u)
grep -aq "GPL version 2 or later" "$APP"/usr/lib/libavcodec.so.58 && ! grep -aq "LGPL version 2.1 or later" "$APP"/usr/lib/libavcodec.so.58 && fail "se ha colado un FFmpeg GPL"
for f in "$DEST"/*; do patchelf --set-rpath '$ORIGIN/..' "$f"; done
for f in "$APP"/usr/lib/libav*.so.* "$APP"/usr/lib/libsw*.so.*; do [ -e "$f" ] && patchelf --set-rpath '$ORIGIN' "$f"; done

# Puente para los sistemas sin libGLESv2.so.2: WebKit la exige para pintar un vídeo (y para componer con la GPU) y aborta
# si no está. Meter la de Ubuntu no vale: tiene que ser de la misma versión que el resto de OpenGL del sistema. Esta
# librería está vacía y solo depende de libGL.so.1, que Minecraft ya necesita: al pedirle una función, dlsym la encuentra
# en la del sistema. El launcher la usa únicamente si falta la de verdad (video_server.rs, bridge_gles).
BRIDGE="$APP/usr/lib/gles-bridge"; mkdir -p "$BRIDGE"
echo 'const int ethernal_gles_bridge = 1;' | gcc -shared -nostdlib -o "$BRIDGE/libGLESv2.so.2" -x c - \
  -Wl,-soname,libGLESv2.so.2 -Wl,--no-as-needed -l:libGL.so.1 || fail "no se pudo crear el puente de libGLESv2"
readelf -d "$BRIDGE/libGLESv2.so.2" | grep -q "NEEDED.*libGL\.so\.1" || fail "el puente de libGLESv2 no depende de libGL.so.1"

DOC="$APP/usr/share/doc/ffmpeg"; mkdir -p "$DOC"
cp "$FF/COPYING.LGPLv2.1" "$DOC/"
printf 'FFmpeg %s, LGPL 2.1 o posterior, sin modificar.\nFuente: https://ffmpeg.org/releases/ffmpeg-%s.tar.xz\nsha256: %s\nconfigure: %s\n' \
  "$VERSION" "$VERSION" "$SHA256" "${OPTIONS[*]}" > "$DOC/README"
# Licencias de lo copiado de Ubuntu (linuxdeploy hace lo mismo con lo que copia él).
for pkg in gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad libgstreamer1.0-0 libgstreamer-plugins-bad1.0-0 gstreamer1.0-libav; do
  src="/usr/share/doc/$pkg/copyright"; [ "$pkg" = gstreamer1.0-libav ] && src="$libav/x$src"
  mkdir -p "$APP/usr/share/doc/$pkg"
  cp -L "$src" "$APP/usr/share/doc/$pkg/copyright" || fail "falta la licencia de $pkg"
done

# Prueba de carga, con las mismas variables que pone el launcher: los plugins se registran y saben abrir un mp4 H.264.
unset LD_LIBRARY_PATH
if command -v gst-inspect-1.0 > /dev/null; then
  for element in autoaudiosink playbin qtdemux h264parse avdec_h264 avdec_aac videoconvert appsink scaletempo; do
    env LD_LIBRARY_PATH="$APP/usr/lib" GST_PLUGIN_SYSTEM_PATH_1_0="$DEST" GST_PLUGIN_SCANNER_1_0="$DEST/gst-plugin-scanner" \
      GST_REGISTRY_1_0="$libav/registry.bin" gst-inspect-1.0 --exists "$element" || fail "no carga el elemento $element"
  done
fi
rm -rf "$libav"
echo "GStreamer listo: $(ls "$DEST" | wc -l) ficheros, $(du -sk "$DEST" | cut -f1) KB de plugins"
