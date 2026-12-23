#!/bin/bash
# uso: meter-gst.sh <AppDir>   Copia los plugins de GStreamer de Ubuntu 22.04 y sus librerias dentro del AppDir.
set -e; A=$(readlink -f "$1"); SRC=/usr/lib/x86_64-linux-gnu; D=$A/usr/lib/gstreamer-1.0; mkdir -p $D
FF=$2
P="coreelements app audioconvert audioresample volume autodetect playback typefindfunctions videoconvert videoscale videorate isomp4 audioparsers videoparsersbad audiofx deinterlace libav"
[ "$3" = gl ] && P="$P opengl"
for p in $P; do cp -v $SRC/gstreamer-1.0/libgst$p.so $D/ | cut -d"'" -f2; done
cp $SRC/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner $D/
# Dependencias que aun no estan en el AppImage. Nunca glibc, libstdc++, ni las del sistema grafico.
NO='^(ld-linux.*|libz|libwayland-client|libc|libm|libdl|libpthread|librt|libresolv|libstdc\+\+|libgcc_s|libGL|libEGL|libGLX|libGLdispatch|libGLESv2|libOpenGL|libdrm|libgbm|libva|libva-drm|libva-x11|libvdpau|libX11|libX11-xcb|libxcb.*|libXext|libXfixes|libOpenCL)[.-]'
n=0; for f in $(LD_LIBRARY_PATH=$FF/lib ldd $D/*.so $D/gst-plugin-scanner | awk '/=> \//{print $3}' | sort -u); do b=$(basename $f); [[ $b =~ $NO ]] && { echo "$b" >> /tmp/sistema.txt; continue; }; [ -e $A/usr/lib/$b ] || { cp -L $f $A/usr/lib/$b; du -k $A/usr/lib/$b >> /tmp/nuevas.txt; }; done
echo "librerias nuevas: $(wc -l < /tmp/nuevas.txt), $(awk '{s+=$1}END{print int(s/1024)}' /tmp/nuevas.txt) MB"; sort -rn /tmp/nuevas.txt | head -40; echo "del sistema: $(sort -u /tmp/sistema.txt | tr '\n' ' ')"
command -v patchelf >/dev/null && for f in $D/*; do patchelf --set-rpath '$ORIGIN/..' $f; done
H=$A/apprun-hooks/linuxdeploy-plugin-gtk.sh
cat >> $H <<'X'
export GST_PLUGIN_SYSTEM_PATH_1_0="$APPDIR/usr/lib/gstreamer-1.0" GST_PLUGIN_PATH_1_0= GST_PLUGIN_SCANNER_1_0="$APPDIR/usr/lib/gstreamer-1.0/gst-plugin-scanner"
export GST_REGISTRY_1_0="${XDG_CACHE_HOME:-$HOME/.cache}/ethernalclient/gstreamer.bin"
X
