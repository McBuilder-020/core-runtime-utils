#!/bin/bash
# uso: casos.sh <squashfs-root> <gpu|cpu> <caso>...
A=$(readlink -f "$1"); M=$2; shift 2; D=$(mktemp -d); T=$(dirname "$(readlink -f "$0")")
gcc -o $D/visor $T/visor.c -ldl || exit 9
cp ethernal-client/src/assets/login-slideshow/menu*.mp4 $D/login.mp4; cp $T/videos/*.mp4 $D/
[ $M = cpu ] && export WEBKIT_DISABLE_COMPOSITING_MODE=1; export WEBKIT_DISABLE_DMABUF_RENDERER=1
pag() { cat > $D/$1.html <<X
<!doctype html><body style="margin:0;background:#000;color:#fff">$2<script>
const v=document.querySelector('#m'),t0=performance.now();let s='inicio',vueltas=0,ant=0,vistos=0;
if(!v.canPlayType){document.title='elemento '+v.constructor.name}else{
document.title='h264: '+v.canPlayType('video/mp4; codecs="avc1.640033"');
for(const e of ['playing','error'])v.addEventListener(e,()=>{s=e;document.title=e+' '+(v.error?v.error.code+' '+v.error.message:v.videoWidth+'x'+v.videoHeight)},{once:true});
setInterval(()=>{if(v.currentTime<ant)vueltas++;ant=v.currentTime},100);
if(v.requestVideoFrameCallback){const f=()=>{vistos++;v.requestVideoFrameCallback(f)};v.requestVideoFrameCallback(f)}
setInterval(()=>{const q=v.getVideoPlaybackQuality();document.title='t='+Math.round((performance.now()-t0)/1000)+' vueltas='+vueltas+' pos='+v.currentTime.toFixed(1)+' vistos='+vistos+' total='+q.totalVideoFrames+' perdidos='+q.droppedVideoFrames},$((${CADA:-10}*1000)))}
</script>
X
}
V="muted playsinline autoplay loop"; H="style='width:900px;height:380px;object-fit:cover'"
VM="muted playsinline autoplay onended='this.currentTime=0;this.play()'"
ffmpeg -loglevel error -y -i $D/p1080x30.mp4 -c copy $D/final30.mp4 2>/dev/null
ffmpeg -loglevel error -y -i $D/login.mp4 -c copy -movflags +faststart $D/loginfs.mp4 2>/dev/null
for f in $D/*.mp4; do n=$(basename $f .mp4); pag $n "<video id=m src=$n.mp4 $V $H></video>"; pag man-$n "<video id=m src=$n.mp4 $VM $H></video>"; done
pag lienzo "<video id=m src=p1080x60.mp4 $VM $H></video><canvas id=c width=64 height=36 style='position:fixed;inset:0;width:100%;height:100%;z-index:-1;filter:brightness(.62)'></canvas><script>const cx=c.getContext('2d');setInterval(()=>cx.drawImage(document.querySelector('#m'),0,0,64,36),125);setInterval(()=>{const d=cx.getImageData(0,0,64,36).data;let k=0;for(let i=0;i<d.length;i+=4)k=(k*31+d[i])>>>0;document.title='lienzo='+k},5000)</script>"
pag blur "<video id=m src=p1440x60.mp4 $V style='position:fixed;inset:0;width:100%;height:100%;object-fit:cover;filter:brightness(.62) saturate(1.1) blur(30px);transform:scale(1.08)'></video><video src=p1440x60.mp4 $V style='position:relative;width:900px;height:380px;object-fit:cover'></video>"
pag blob "<video id=m $V $H></video><script>fetch('login.mp4').then(r=>r.blob()).then(b=>document.querySelector('#m').src=URL.createObjectURL(b))</script>"
cp -r $T/pagina/assets $D/assets; for c in lista clasico cristal; do cp $T/pagina/prueba-video.html $D/real-$c.html; done; sed -i "s/<head>/<head><script>addEventListener('error',e=>console.log(e.message))<\/script>/" $D/real-*.html
echo "<!doctype html><body><img id=m src=p1440x60.mp4><script>document.title='cargada'</script>" > $D/como-imagen.html
python3 $T/servidor.py $D $D/bytes & H1=$!; sleep 1
export APPDIR=$A; for h in $A/apprun-hooks/*.sh; do . $h; done; export GDK_BACKEND=x11
for c in "$@"; do n=${c%:*}; S=${c#*:}; : > $D/bytes; echo "== $n ($M, $S s)"
 (cd $A/usr && LD_LIBRARY_PATH=$A/usr/lib:$A/usr/lib/x86_64-linux-gnu timeout $((S+20)) $D/visor http://127.0.0.1:8099/$n.html 1 $S > $D/o.txt 2>&1) & W=$!
 sleep 5; P=$(pgrep -n WebKitWebProces); t0=$(awk '{print $14+$15}' /proc/$P/stat 2>/dev/null); X=0; for i in $(seq 1 $((S-7))); do sleep 1; case $n-$i in real-*-4|real-*-12|real-*-13|real-*-20) magick import -window root -resize 50% /s/$n-$M-$i.jpg 2>/dev/null;; esac; r=$(awk '/VmRSS/{print int($2/1024)}' /proc/$P/status 2>/dev/null); [ "${r:-0}" -gt $X ] && X=$r; done; t1=$(awk '{print $14+$15}' /proc/$P/stat 2>/dev/null)
 magick import -window root /s/$n-$M.png 2>/dev/null; grep -aE "libEGL|libGL|libgbm|libva|libnvidia" /proc/$P/maps 2>/dev/null | awk '{print $6}' | sort -u | xargs -r -n1 basename | tr '\n' ' ' > $D/gl; wait $W
 grep -aE "^  |autoaudio|not found|NULL|rror|missing" $D/o.txt | grep -av "DRI3\|libproxy\|libcurl" | awk '!v[$0]++' | cut -c1-150 | tail -9; echo "  CPU: $(( (${t1:-0}-${t0:-0})/(S-7) ))%  RAM max: ${X} MB  servido: $(awk '{s+=$1}END{printf "%.1f MB en %d peticiones",s/1e6,NR}' $D/bytes)  graficas: $(cat $D/gl)"; done
kill $H1
