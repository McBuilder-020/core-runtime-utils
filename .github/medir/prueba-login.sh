#!/bin/bash
# Dentro de un contenedor: abre el launcher de /w, entra a la pantalla de login y mira 50 s si el proceso web sigue vivo.
if command -v pacman >/dev/null; then pacman -Syu --noconfirm --needed ca-certificates xorg-server-xvfb dbus imagemagick mesa gtk3 ttf-dejavu fontconfig procps-ng xdotool >/dev/null 2>&1
elif command -v dnf >/dev/null; then dnf install -y -q ca-certificates xorg-x11-server-Xvfb dbus-x11 ImageMagick mesa-dri-drivers mesa-libGL mesa-libEGL gtk3 dejavu-sans-fonts procps-ng findutils xdotool >/dev/null 2>&1
elif command -v zypper >/dev/null; then zypper -n -q install curl ca-certificates xorg-x11-server-Xvfb dbus-1 ImageMagick Mesa-dri Mesa-libGL1 Mesa-libEGL1 libgtk-3-0 dejavu-fonts fontconfig file procps gawk xdotool >/dev/null 2>&1
else apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ca-certificates xvfb dbus-x11 imagemagick libgl1 libegl1 libgl1-mesa-dri $(apt-cache show libgtk-3-0t64 >/dev/null 2>&1 && echo libgtk-3-0t64 || echo libgtk-3-0) fonts-dejavu-core procps xdotool >/dev/null 2>&1; fi
[ "$MODO" = gpu ] && { rm -f /.dockerenv; echo ASUSTeK > /tmp/v; mount --bind /tmp/v /sys/class/dmi/id/sys_vendor; }
echo "127.0.0.1 api.ethernalstudios.com" >> /etc/hosts; ulimit -c 0
export ETH_GRAPHICS_REPORT=0 HOME=$(mktemp -d) XDG_RUNTIME_DIR=$(mktemp -d) DISPLAY=:99; chmod 700 $XDG_RUNTIME_DIR; dbus-uuidgen --ensure 2>/dev/null; if command -v dbus-launch >/dev/null; then eval $(dbus-launch --sh-syntax); else export DBUS_SESSION_BUS_ADDRESS=$(dbus-daemon --session --fork --print-address); fi
echo "libGLESv2 del sistema: $(ldconfig -p | grep -c libGLESv2.so.2)"; rm -f $(ldconfig -p | awk '/libGLESv2.so.2/{print $NF}')
[ -n "$PUENTE" ] && cp /shim/libGLESv2.so.2 /w/squashfs-root/usr/lib/
Xvfb :99 -screen 0 1366x800x24 >/dev/null 2>&1 & sleep 2
(cd /w/squashfs-root && exec ./AppRun) > /s/$N.log 2>&1 & sleep 12
W=$(xdotool search --name "Ethernal Client" | tail -1); eval $(xdotool getwindowgeometry --shell $W); I=$(command -v magick)
for p in "640 365" "640 568"; do set -- $p; xdotool mousemove $((X+$1)) $((Y+$2)); sleep 0.5; xdotool click 1; sleep 1; done
r="AGUANTA 60 s"; m=""; cpu=""
for i in $(seq 1 ${SEG:-60}); do
  T=$(date +%s%N); pgrep WebKitWebProces >/dev/null || { r="SE CAE a los $i s"; break; }
  $I import -window root /tmp/f.ppm 2>/dev/null; $I ${I:+convert} /tmp/f.ppm -crop 560x760+0+0 +repage -resize 25% /tmp/n.ppm 2>/dev/null || convert /tmp/f.ppm -crop 560x760+0+0 +repage -resize 25% /tmp/n.ppm
  h=$(md5sum < /tmp/n.ppm); [ "$h" = "$ant" ] && m="$m." || m="$m#"; ant=$h
  case $i in 27|30|51|54|57) $I ${I:+convert} /tmp/f.ppm -resize 50% /s/$N-$i.jpg 2>/dev/null || convert /tmp/f.ppm -resize 50% /s/$N-$i.jpg;; esac
  c=$(ps -eo pid,comm | awk "/WebKitWebP/{print \$1;exit}"); u=$(awk "{print \$14+\$15}" /proc/$c/stat 2>/dev/null); cpu="$cpu $((${u:-0}-${v:-0}))"; v=$u
  q=$(( 1000 - ($(date +%s%N)-T)/1000000 )); [ $q -gt 0 ] && sleep $(printf '0.%03d' $((q>999?999:q)))
done
echo "RESULTADO $N modo=$MODO: $r"; echo "  movimiento por segundo (# cambia, . quieto): $m"; echo "  CPU por segundo:$cpu"; echo "  $(ps -eo pcpu,rss,comm | grep WebKitWebP)"; echo "  plugins cargados: $(grep -o 'libgst[a-z]*\.so' /proc/$c/maps | sort -u | tr '\n' ' ')"
grep -iE "GLES|gst|GStreamer|NULL|panic|media" /s/$N.log | sort | uniq -c | head -8 | cut -c1-200; grep -hE "graphics\]|\[video|\[webview" $HOME/.local/share/ethernalclient/debug.log | tail -6
