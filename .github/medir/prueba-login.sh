#!/bin/bash
# Dentro de un contenedor: abre el launcher de /w, entra a la pantalla de login y mira 50 s si el proceso web sigue vivo.
if command -v pacman >/dev/null; then pacman -Syu --noconfirm --needed ca-certificates xorg-server-xvfb dbus imagemagick mesa gtk3 ttf-dejavu fontconfig procps-ng xdotool >/dev/null 2>&1
elif command -v dnf >/dev/null; then dnf install -y -q ca-certificates xorg-x11-server-Xvfb dbus-x11 ImageMagick mesa-dri-drivers mesa-libGL mesa-libEGL libglvnd-gles gtk3 dejavu-sans-fonts procps-ng findutils xdotool >/dev/null 2>&1
else apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ca-certificates xvfb dbus-x11 imagemagick libgl1 libegl1 libgles2 libgl1-mesa-dri $(apt-cache show libgtk-3-0t64 >/dev/null 2>&1 && echo libgtk-3-0t64 || echo libgtk-3-0) fonts-dejavu-core procps xdotool >/dev/null 2>&1; fi
[ "$MODO" = gpu ] && { rm -f /.dockerenv; echo ASUSTeK > /tmp/v; mount --bind /tmp/v /sys/class/dmi/id/sys_vendor; }
echo "127.0.0.1 api.ethernalstudios.com" >> /etc/hosts; ulimit -c 0
export ETH_GRAPHICS_REPORT=0 HOME=$(mktemp -d) XDG_RUNTIME_DIR=$(mktemp -d) DISPLAY=:99; chmod 700 $XDG_RUNTIME_DIR; eval $(dbus-launch --sh-syntax)
Xvfb :99 -screen 0 1366x800x24 >/dev/null 2>&1 & sleep 2
(cd /w/squashfs-root && exec ./AppRun) > /s/$N.log 2>&1 & sleep 12
W=$(xdotool search --name "Ethernal Client" | tail -1); eval $(xdotool getwindowgeometry --shell $W); I=$(command -v magick)
for p in "640 365" "640 568"; do set -- $p; xdotool mousemove $((X+$1)) $((Y+$2)); sleep 0.5; xdotool click 1; sleep 1; done
r="AGUANTA 50 s"; for i in $(seq 1 50); do pgrep WebKitWebProces >/dev/null || { r="SE CAE a los $i s"; break; }; case $i in 4|8|12|16|20|24|28|32|36|40|44|48) $I import -window root /s/$N-$i.png 2>/dev/null;; esac; c=$(ps -eo pid,comm | awk "/WebKitWebP/{print \$1;exit}"); u=$(awk "{print \$14+\$15}" /proc/$c/stat 2>/dev/null); echo "$i $((${u:-0}-${v:-0}))" >> /tmp/cpu; v=$u; sleep 1; done
echo "  CPU por segundo: $(awk "NR>1{printf \"%s \",\$2}" /tmp/cpu)"
echo "RESULTADO $N modo=$MODO: $r"; echo "  $(ps -eo pcpu,rss,comm | grep WebKitWebP)"; grep -iE "gst|GStreamer|NULL|panic" /s/$N.log | sort | uniq -c | head -8 | cut -c1-200; grep -h "graphics\]" $HOME/.local/share/ethernalclient/debug.log | tail -4
