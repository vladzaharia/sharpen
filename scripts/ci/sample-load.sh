#!/usr/bin/env bash
# Samples runner load every 5 s into the file given as $1 until it is killed. Never fails the job.
out=${1:-reports/load.log}
mkdir -p "$(dirname "$out")" 2>/dev/null || exit 0
cpu() { awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8+$9, $5, $9}' /proc/stat; }
read -r t0 i0 s0 < <(cpu)
while sleep 5; do
  read -r t1 i1 s1 < <(cpu)
  dt=$((t1 - t0)); [ "$dt" -gt 0 ] || dt=1
  procs=$(ps -eo rss=,comm= | awk '$2=="workerd"{w++;wr+=$1} $2=="node"{n++;nr+=$1} END{printf "workerd=%d/%dMB node=%d/%dMB", w, wr/1024, n, nr/1024}')
  printf '%s load=%s steal=%d%% idle=%d%% memfree=%dMB %s\n' "$(date -u +%T)" "$(cut -d' ' -f1-3 /proc/loadavg)" \
    $((100 * (s1 - s0) / dt)) $((100 * (i1 - i0) / dt)) "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" "$procs" >>"$out" 2>/dev/null
  t0=$t1; i0=$i1; s0=$s1
done
exit 0
