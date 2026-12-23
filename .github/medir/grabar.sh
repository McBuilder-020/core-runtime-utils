#!/usr/bin/env bash
# Grabadora de diagnostico para Ethernal Client.
# Solo LEE el estado del equipo y lo apunta en un archivo. No cambia nada, no
# usa internet, no pide contrasena y no guarda contrasenas ni lineas de comando.
#
# Uso:  bash grabar.sh
# Para: Ctrl+C, o reiniciar el PC: lo apuntado se queda en el disco.

export LC_ALL=C
OUT="$HOME/diagnostico-ethernal-$(date +%Y%m%d-%H%M%S).txt"
TMPD="$HOME/.diagnostico-ethernal.tmp"
CADA=2
MAXIMO=$((20 * 60))
mkdir -p "$TMPD"
: > "$OUT" || { echo "No puedo escribir en $OUT"; exit 1; }

w() { printf '%s\n' "$*" >> "$OUT"; }
existe() { command -v "$1" >/dev/null 2>&1; }

HIJOS=()
fin() {
  trap - EXIT INT TERM
  for p in "${HIJOS[@]}"; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; done
  w "=== FIN $(date +%H:%M:%S)"
  rm -rf "$TMPD"
  echo
  echo "Listo. Manda este archivo:"
  echo "  $OUT"
  exit 0
}
trap fin EXIT INT TERM

# ---------------------------------------------------------------- equipo
w "=== EQUIPO $(date '+%Y-%m-%d %H:%M:%S')"
w "kernel: $(uname -r)"
w "encendido hace: $(cut -d. -f1 /proc/uptime) s"
w "driver: $(head -1 /proc/driver/nvidia/version 2>/dev/null)"
w "planificador: $(cat /sys/kernel/sched_ext/state 2>/dev/null) $(cat /sys/kernel/sched_ext/root/ops 2>/dev/null)"
w "sesion: ${XDG_SESSION_TYPE:-?} ${XDG_CURRENT_DESKTOP:-?}"
w "memoria intermedia: swappiness=$(cat /proc/sys/vm/swappiness 2>/dev/null)"
cat /proc/swaps >> "$OUT" 2>/dev/null
df -h /tmp /dev/shm "$HOME" >> "$OUT" 2>/dev/null
if existe pacman; then
  w "--- paquetes"
  pacman -Q 2>/dev/null | grep -E '^(linux-cachyos|linux |nvidia|lib32-nvidia|egl-|kwin|plasma-workspace|plasma-desktop|xorg-xwayland|mesa|webkit2gtk|scx|qt6-base )' >> "$OUT"
fi
w "--- estado grafico del launcher"
for f in graphics.json boot-probe.json; do
  [ -f "$HOME/.local/share/ethernalclient/$f" ] && w "$f: $(head -c 600 "$HOME/.local/share/ethernalclient/$f")"
done

# ------------------------------------------------- avisos del sistema en vivo
if existe journalctl; then
  w "--- avisos del kernel desde el encendido"
  timeout 8 journalctl -k -b --no-pager -o short-monotonic 2>/dev/null \
    | grep -iE 'nvrm|xid|nvidia|out of memory|oom|blocked for more|hung|soft lockup|call trace|BUG:|zram' \
    | cut -c1-240 | tail -40 >> "$OUT"
  ( journalctl -k -f -n 0 --no-pager -o short-monotonic 2>/dev/null \
      | grep --line-buffered -iE 'nvrm|xid|nvidia|drm|out of memory|oom|blocked for more|hung|lockup|call trace|BUG:|zram' \
      | sed -u -E 's/^(.{0,240}).*/KERNEL \1/' >> "$OUT" ) &
  HIJOS+=($!)
  ( journalctl -b -f -n 0 --no-pager -o short-monotonic _COMM=kwin_wayland + _COMM=Xwayland 2>/dev/null \
      | sed -u -E 's/^(.{0,240}).*/ESCRITORIO \1/' >> "$OUT" ) &
  HIJOS+=($!)
fi

# ------------------------------------------------------------ una medida
SMI_PID=""
SMI_DESDE=0
grafica() {
  existe nvidia-smi || return
  # nvidia-smi se puede quedar colgado si falla el driver: nunca se le espera.
  if [ -n "$SMI_PID" ] && kill -0 "$SMI_PID" 2>/dev/null; then
    w "GRAFICA nvidia-smi SIN RESPUESTA desde hace $((SECONDS - SMI_DESDE)) s"
    return
  fi
  [ -s "$TMPD/smi" ] && sed 's/^/GRAFICA /' "$TMPD/smi" >> "$OUT"
  ( nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,clocks.gr,pstate --format=csv,noheader \
      > "$TMPD/smi.n" 2>&1
    mv -f "$TMPD/smi.n" "$TMPD/smi" ) &
  SMI_PID=$!
  SMI_DESDE=$SECONDS
}

procesos() {
  # CPU real entre dos medidas y memoria (RAM + intercambio) por programa.
  cat /proc/[0-9]*/stat 2>/dev/null > "$TMPD/stat"
  cat /proc/[0-9]*/status 2>/dev/null > "$TMPD/status"
  local ahora hz
  ahora=$(cut -d' ' -f1 /proc/uptime)
  hz=$(getconf CLK_TCK 2>/dev/null || echo 100)
  awk -v ahora="$ahora" -v hz="$hz" -v prev="$TMPD/prev" '
    BEGIN {
      if ((getline l < prev) > 0) antes = l
      while ((getline l < prev) > 0) { split(l, a, " "); t[a[1]] = a[2] }
      close(prev)
      printf "%s\n", ahora > prev
    }
    FILENAME ~ /stat$/ {
      i = index($0, "("); r = 0
      for (j = length($0); j > 0; j--) if (substr($0, j, 1) == ")") { r = j; break }
      pid = substr($0, 1, i - 2); nom = substr($0, i + 1, r - i - 1)
      split(substr($0, r + 2), c, " ")
      tick = c[12] + c[13]
      printf "%s %s\n", pid, tick > prev
      n[nom]++; total++
      if (c[1] == "D") { d[nom]++; nd++ }
      if (pid in t && ahora > antes) cpu[nom] += (tick - t[pid]) / hz / (ahora - antes) * 100
      next
    }
    /^Name:/   { x = $0; sub(/^Name:[ \t]*/, "", x) }
    /^VmRSS:/  { ram[x] += $2 }
    /^VmSwap:/ { sw[x] += $2 }
    END {
      printf "PROCESOS total=%d bloqueados=%d", total, nd
      for (k in d) printf " [%s x%d]", k, d[k]
      printf "\n"
      for (v = 1; v <= 8; v++) { m = 1; q = ""
        for (k in cpu) if (cpu[k] > m) { m = cpu[k]; q = k }
        if (q == "") break
        printf "%s %s x%d %.0f%%", (v == 1 ? "CPU" : " |"), q, n[q], cpu[q]; delete cpu[q] }
      printf "\n"
      for (v = 1; v <= 10; v++) { m = 0; q = ""
        for (k in ram) if (ram[k] + sw[k] > m) { m = ram[k] + sw[k]; q = k }
        if (q == "") break
        printf "%s %s x%d %d+%d MB", (v == 1 ? "RAM" : " |"), q, n[q], ram[q] / 1024, sw[q] / 1024; delete ram[q] }
      printf "\n"
    }' "$TMPD/stat" "$TMPD/status" >> "$OUT"
}

SYNC_PID=""
guardar() {
  # Al disco en cada medida, para no perder nada si hay que reiniciar.
  if [ -z "$SYNC_PID" ] || ! kill -0 "$SYNC_PID" 2>/dev/null; then
    sync "$OUT" 2>/dev/null &
    SYNC_PID=$!
  fi
}

echo "Grabando en: $OUT"
echo
echo "  1. Espera 10 segundos."
echo "  2. Abre el launcher y usalo hasta que el PC vaya mal."
echo "  3. Cierra el launcher y espera 30 segundos."
echo "  4. Vuelve aqui y pulsa Ctrl+C. Si no puedes, reinicia: el archivo queda guardado."
echo

INICIO=$SECONDS
ULTIMA=$SECONDS
while [ $((SECONDS - INICIO)) -lt "$MAXIMO" ]; do
  RETRASO=$((SECONDS - ULTIMA - CADA)); [ "$RETRASO" -lt 0 ] && RETRASO=0
  ULTIMA=$SECONDS
  w ""
  w "### $(date +%H:%M:%S) segundo=$((SECONDS - INICIO)) retraso=$RETRASO carga=$(cut -d' ' -f1-4 /proc/loadavg)"
  awk '/^(MemFree|MemAvailable|SwapTotal|SwapFree|Shmem|SUnreclaim|PageTables|Dirty|AnonPages):/ { printf "%s%d ", $1, $2 / 1024 } END { print "(MB)" }' /proc/meminfo | sed 's/^/MEMORIA /' >> "$OUT"
  for r in cpu memory io; do
    [ -r "/proc/pressure/$r" ] && w "PRESION $r $(tr '\n' ' ' < "/proc/pressure/$r" | sed -E 's/avg(60|300)=[^ ]+ //g; s/total=[0-9]+//g')"
  done
  procesos
  grafica
  guardar
  sleep "$CADA"
done
