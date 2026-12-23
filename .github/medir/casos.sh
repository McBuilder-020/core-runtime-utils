#!/bin/bash
# uso: casos.sh <carpeta squashfs-root> <segundos por caso>
A=$(readlink -f "$1"); S=${2:-9}; D=$(mktemp -d); T=$(dirname "$(readlink -f "$0")")
gcc -o $D/visor $T/visor.c -ldl || exit 9
cp "$(find ethernal-client/src/assets/login-slideshow -name 'menu*.mp4' | head -1)" $D/v.mp4; magick $A/usr/share/icons/hicolor/128x128/apps/*.png $D/i.png 2>/dev/null || cp "$(find $A -name '*.png' | head -1)" $D/i.png
ev='<script>const m=document.querySelector("#m");document.title="cargada";for(const e of ["loadedmetadata","loadeddata","playing","error","load"])m.addEventListener(e,()=>document.title=e)</script>'
echo "<body><img id=m src=i.png>$ev" > $D/imagen.html
echo "<body><video id=m src=v.mp4 muted playsinline preload=none></video>$ev" > $D/video-sin-precarga.html
echo "<body><video id=m src=v.mp4 muted playsinline preload=metadata></video>$ev" > $D/video-en-pausa.html
echo "<body><video id=m src=v.mp4 muted playsinline autoplay loop></video>$ev" > $D/video-en-marcha.html
echo "<body><img id=m src=v.mp4>$ev" > $D/mp4-como-imagen.html
cp .github/medir/portada.mp4 $D/p.mp4
echo "<body><video id=m src=p.mp4 muted playsinline autoplay loop style='width:900px;height:380px;object-fit:cover'></video>$ev" > $D/portada.html
echo "<body style='margin:0;background:#000'><video id=m src=p.mp4 muted playsinline autoplay loop style='position:fixed;inset:0;width:100%;height:100%;object-fit:cover;filter:brightness(.62) saturate(1.1) blur(30px);transform:scale(1.08)'></video><video src=p.mp4 muted autoplay loop style='position:relative;width:900px;height:380px;object-fit:cover'></video>$ev" > $D/blur.html
echo "<body><video id=m muted playsinline autoplay loop style='width:900px'></video><script>document.title='mp4: '+document.querySelector('#m').canPlayType('video/mp4; codecs=\"avc1.640033\"')+' hevc: '+document.querySelector('#m').canPlayType('video/mp4; codecs=\"hvc1.1.6.L93.B0\"');setTimeout(()=>fetch('v.mp4').then(r=>r.blob()).then(b=>document.querySelector('#m').src=URL.createObjectURL(b)),300)</script>$ev" > $D/blob.html
(cd $D && exec python3 -m http.server 8099 >/dev/null 2>&1) & H=$!; sleep 1
export APPDIR=$A; for h in $A/apprun-hooks/*.sh; do . $h; done; export GDK_BACKEND=x11
mkdir -p "$HOME/.cache/ethernalclient"
caso() { echo "== $1 modo=$2"; [ $2 = cpu ] && export WEBKIT_DISABLE_COMPOSITING_MODE=1 || unset WEBKIT_DISABLE_COMPOSITING_MODE; export WEBKIT_DISABLE_DMABUF_RENDERER=1
 (cd $A/usr && LD_LIBRARY_PATH=$A/usr/lib:$A/usr/lib/x86_64-linux-gnu timeout 40 $D/visor http://127.0.0.1:8099/$1.html 1 $S > $D/o.txt 2>&1) & V=$!; sleep $((S-4)); P=$(pgrep -n WebKitWebProces); t0=$(awk '{print $14+$15}' /proc/$P/stat 2>/dev/null); sleep 3; t1=$(awk '{print $14+$15}' /proc/$P/stat 2>/dev/null); R=$(awk '/VmRSS/{print int($2/1024)}' /proc/$P/status 2>/dev/null); I=$(command -v magick || command -v import); $I $([[ $I = *magick ]] && echo import) -window root /s/$N-$1-$2.png 2>/dev/null; wait $V
 grep -aE "^  |autoaudio|not found|NULL|no carga|rror|missing" $D/o.txt | sort -u | cut -c1-170 | head -9; echo "  CPU del proceso web: $(( (${t1:-0}-${t0:-0})/3 ))%  RAM: ${R} MB"; }
caso imagen gpu
caso imagen cpu
caso video-en-pausa gpu
caso video-en-pausa cpu
caso video-en-marcha gpu
caso video-en-marcha cpu
caso portada gpu
caso portada cpu
caso blur gpu
caso blur cpu
caso blob gpu
caso blob cpu
kill $H
