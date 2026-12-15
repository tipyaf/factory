#!/bin/bash
# Capacity test (run in the box as dev): run N independent clones of the factory repo through the same steps at once;
# print wall time per clone and the peak CPU use and lowest free memory seen. Clones: ~/factory, ~/factory2, ~/factory3.
# Usage: STEPS=unit|gate N=3 VARGS="--maxWorkers=2" parallel-capacity.sh   (gate = lint + typecheck + unit; integ = integration)
set -u
steps="${STEPS:-${1:-unit}}"; n="${N:-${2:-3}}"; vargs="${VARGS:-}"; out=/tmp/box-par; rm -rf "$out"; mkdir -p "$out"
dirs=("$HOME/factory" "$HOME/factory2" "$HOME/factory3" "$HOME/factory4")
sample() { # peak CPU % (from /proc/stat deltas) and min MemAvailable (MB), every 0.5 s
  local pi pt peak=0 minm=999999 i t idle cpu m
  read -r _ u1 n1 s1 i1 w1 q1 sq1 _ < /proc/stat; pi=$i1; pt=$((u1+n1+s1+i1+w1+q1+sq1))
  while [ -e "$out/running" ]; do
    sleep 0.5; read -r _ u1 n1 s1 i1 w1 q1 sq1 _ < /proc/stat; t=$((u1+n1+s1+i1+w1+q1+sq1))
    cpu=$(( 100 * ( (t-pt) - (i1-pi) ) / (t-pt) )); [ $cpu -gt $peak ] && peak=$cpu; pi=$i1; pt=$t
    m=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo); [ "$m" -lt "$minm" ] && minm=$m
  done
  echo "peak_cpu_percent=$peak min_mem_available_mb=$minm total_mb=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo) cpus=$(nproc)" > "$out/peaks"
}
run_one() { # dir idx
  cd "$1" || exit 1; local s e; s=$(date +%s.%N)
  case "$steps" in gate) { pnpm lint && pnpm typecheck && pnpm exec vitest run $vargs; } ;; integ) pnpm exec vitest run -c vitest.integration.config.ts $vargs ;; *) pnpm exec vitest run $vargs ;; esac > "$out/clone$2.log" 2>&1; local rc=$?
  e=$(date +%s.%N); echo "clone$2 rc=$rc wall=$(printf '%.1f' "$(echo "$e - $s" | bc)")s" >> "$out/walls"
}
touch "$out/running"; sample & sp=$!
start=$(date +%s.%N)
for i in $(seq 1 "$n"); do run_one "${dirs[$((i-1))]}" "$i" & done; wait $(jobs -p | grep -v "^$sp$") 2>/dev/null
end=$(date +%s.%N); rm -f "$out/running"; wait $sp 2>/dev/null
echo "steps=$steps parallel=$n total_wall=$(printf '%.1f' "$(echo "$end - $start" | bc)")s"; sort "$out/walls"; cat "$out/peaks"
