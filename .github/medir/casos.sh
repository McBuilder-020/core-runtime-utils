#!/bin/bash
# uso: casos.sh <carpeta squashfs-root> <segundos por caso>
A=$(readlink -f "$1"); S=${2:-7}; D=$(mktemp -d); T=$(dirname "$(readlink -f "$0")")
gcc -o $D/visor $T/visor.c -ldl || exit 9
cp "$(find ethernal-client/src/assets/login-slideshow -name 'menu*.mp4' | head -1)" $D/v.mp4; magick $A/usr/share/icons/hicolor/128x128/apps/*.png $D/i.png 2>/dev/null || cp "$(find $A -name '*.png' | head -1)" $D/i.png
ev='<script>const m=document.querySelector("#m");document.title="cargada";for(const e of ["loadedmetadata","loadeddata","playing","error","load"])m.addEventListener(e,()=>document.title=e)</script>'
echo "<body><img id=m src=i.png>$ev" > $D/imagen.html
echo "<body><video id=m src=v.mp4 muted playsinline preload=none></video>$ev" > $D/video-sin-precarga.html
echo "<body><video id=m src=v.mp4 muted playsinline preload=metadata></video>$ev" > $D/video-en-pausa.html
echo "<body><video id=m src=v.mp4 muted playsinline autoplay loop></video>$ev" > $D/video-en-marcha.html
echo "<body><img id=m src=v.mp4>$ev" > $D/mp4-como-imagen.html
(cd $D && exec python3 -m http.server 8099 >/dev/null 2>&1) & H=$!; sleep 1
export APPDIR=$A; for h in $A/apprun-hooks/*.sh; do . $h; done; export GDK_BACKEND=x11
caso() { echo "== $1 (medios $2)"; (cd $A/usr && LD_LIBRARY_PATH=$A/usr/lib:$A/usr/lib/x86_64-linux-gnu timeout 40 $D/visor http://127.0.0.1:8099/$1.html $2 $S 2>&1 | grep -aE "^  |autoaudio|not found|NULL|no carga" | sort -u -k1,9 | cut -c1-170); }
caso imagen 1; caso mp4-como-imagen 1; caso video-sin-precarga 1; caso video-en-pausa 1; caso video-en-marcha 1; caso video-en-marcha 0; caso video-en-pausa 0
kill $H
