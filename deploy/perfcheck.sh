#!/usr/bin/env bash
# When the bot or the site feels sluggish or stops answering: checks the server itself, then runs
# the bot's own check inside its container (src/ops/perfcheck.ts). Run it as `kili` in
# ~/blakkiskili (RUNBOOK §6). It changes nothing.
#
#   deploy/perfcheck.sh          everything
#   deploy/perfcheck.sh --save   also keep the container check's numbers as its baseline
#
# This part sees what the container can't: every container's CPU, memory, restarts and
# out-of-memory kills, the server's disk space, the logs' recent errors, and the site as the world
# reaches it (through Cloudflare and the tunnel). Lines that look wrong are marked ⚠.
set -uo pipefail
export LC_ALL=C # decimal points in printf and awk, whatever the login's locale

cd "$(dirname "$0")/.."

SAVE=""
for arg in "$@"; do
  case "$arg" in
    --save) SAVE="--save" ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done

WARNINGS=()
warn() { WARNINGS+=("$1"); }
section() { printf '\n%s\n' "$1"; }

echo "Bläkkiskili perfcheck (host), $(date -Is)"

# ---------- The server ----------

section "Server"
echo "  Up $(uptime -p | sed 's/^up //'), load $(cut -d' ' -f1-3 /proc/loadavg) on $(nproc) CPU"
[ -f /var/run/reboot-required ] && echo "  A reboot is pending (security updates; it happens at 12:00 by itself)"

# vmstat's columns: us sy id wa st. Averaged over 5 s, skipping the first line (since boot).
read -r US SY WA ST < <(vmstat 1 6 | awk 'NR > 3 { us += $13; sy += $14; wa += $16; st += $17; n++ } END { printf "%d %d %d %d\n", us / n, sy / n, wa / n, st / n }')
printf '  CPU over 5 s: %s%% user, %s%% system, %s%% waiting for the disk, %s%% stolen by the host\n' "$US" "$SY" "$WA" "$ST"
[ "$((US + SY))" -gt 80 ] && warn "CPU busy ($((US + SY))%)"
[ "$WA" -gt 10 ] && warn "CPU waiting for the disk ($WA%)"
[ "$ST" -gt 10 ] && warn "CPU steal ($ST%): the provider's host is overloaded"

AVAILABLE=$(free -m | awk '/^Mem:/ { print $7 }')
echo "  Memory: ${AVAILABLE} MB available of $(free -m | awk '/^Mem:/ { print $2 }') MB"
[ "$AVAILABLE" -lt 150 ] && warn "server memory low (${AVAILABLE} MB available)"
read -r SWAP_TOTAL SWAP_USED < <(free -m | awk '/^Swap:/ { print $2, $3 }')
if [ "${SWAP_TOTAL:-0}" -gt 0 ]; then
  echo "  Swap: ${SWAP_USED} MB used of ${SWAP_TOTAL} MB"
  # Swap is for pressure only (vm.swappiness=10): much of it in use means memory is short.
  [ "$SWAP_USED" -gt $((SWAP_TOTAL / 4)) ] && warn "swap ${SWAP_USED} MB in use: memory is short"
else
  echo "  Swap: none"
fi

DISK=$(df --output=pcent . | tail -1 | tr -dc '0-9')
echo "  Disk: ${DISK}% used ($(df -h --output=avail . | tail -1 | tr -d ' ') free)"
[ "$DISK" -gt 85 ] && warn "disk ${DISK}% full (old images: docker image prune)"

# ---------- Containers ----------

section "Containers"
IDS=$(docker compose ps -q)
# shellcheck disable=SC2086 # one id per word
[ -n "$IDS" ] && docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' $IDS | sed 's/^/  /'
for id in $(docker compose ps -aq); do
  # One line per container: name, state, health, restarts, OOM-killed, started.
  read -r NAME STATE HEALTH RESTARTS OOM STARTED < <(docker inspect "$id" --format \
    '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{.RestartCount}} {{.State.OOMKilled}} {{.State.StartedAt}}')
  NAME=${NAME#/}
  printf '  %-28s %-8s health %-9s restarts %-3s started %s\n' "$NAME" "$STATE" "$HEALTH" "$RESTARTS" "${STARTED%.*}"
  [ "$STATE" != "running" ] && warn "$NAME is $STATE"
  [ "$OOM" = "true" ] && warn "$NAME was killed for running out of memory (raise mem_limit, RUNBOOK §7, Capacity)"
  [ "$RESTARTS" -gt 0 ] && warn "$NAME has restarted $RESTARTS time(s) (docker compose logs $NAME)"
done

section "Logs, last 15 minutes"
KILI_ERRORS=$(docker compose logs --since 15m kili 2>/dev/null | grep -ciE 'error|failed|fatal')
echo "  kili: ${KILI_ERRORS} line(s) with error/failed/fatal"
[ "$KILI_ERRORS" -gt 20 ] && warn "many errors in the bot's log (docker compose logs --since 15m kili)"
if docker compose ps -q tunnel | grep -q .; then
  # A browser closing a page with a live stream (…/events) logs "canceled by remote": not an error.
  # Every restart of the bot (a deploy) makes the tunnel log errors for a few seconds, until the new
  # container answers: counted only from 30 s after the bot's last start.
  SINCE=$(($(date +%s) - 900))
  KILI_START=$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps -q kili)" 2>/dev/null || true)
  AFTER_START=""
  if [ -n "$KILI_START" ] && [ "$(($(date -d "$KILI_START" +%s) + 30))" -gt "$SINCE" ]; then
    SINCE=$(($(date -d "$KILI_START" +%s) + 30))
    AFTER_START=" since the bot's restart at $(date -d "$KILI_START" +%H:%M)"
  fi
  TUNNEL_ERRORS=$(docker compose logs --since "$(date -u -d "@$SINCE" +%Y-%m-%dT%H:%M:%SZ)" tunnel 2>/dev/null | grep ' ERR ' | grep -cv 'canceled by remote')
  echo "  tunnel: ${TUNNEL_ERRORS} error line(s)${AFTER_START}, not counting closed live streams"
  [ "$TUNNEL_ERRORS" -gt 5 ] && warn "the tunnel is logging errors (docker compose logs --since 15m tunnel)"
fi

# ---------- The site from outside ----------

ORIGIN=$(grep -E '^WEB_ORIGIN=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'"'" | sed 's:/*$::')
if [ -n "$ORIGIN" ]; then
  section "The site through Cloudflare (${ORIGIN}), 5 times"
  # /healthz is answered by Bun alone; / goes through the bot's JavaScript. Slow here but fast in
  # the container's own check below: Cloudflare or the tunnel. Slow in both: the bot.
  for path in /healthz /; do
    TIMES=$(for _ in 1 2 3 4 5; do
      curl -s -o /dev/null --max-time 15 -w '%{http_code} %{time_total}\n' "${ORIGIN}${path}" || echo "000 15"
    done)
    FAILED=$(echo "$TIMES" | awk '$1 != 200' | wc -l)
    MEDIAN=$(echo "$TIMES" | awk '{ print $2 * 1000 }' | sort -n | sed -n 3p)
    printf '  %-9s median %5.0f ms, %s of 5 failed\n' "$path" "$MEDIAN" "$FAILED"
    [ "$FAILED" -gt 0 ] && warn "${ORIGIN}${path} failed $FAILED of 5 times"
    [ "${MEDIAN%.*}" -gt 1500 ] && warn "${ORIGIN}${path} is slow (${MEDIAN%.*} ms)"
  done
fi

# ---------- The bot's own check ----------

section "Inside the bot's container"
if ! docker compose ps --status running -q kili | grep -q .; then
  echo "  The kili container isn't running: skipped."
  warn "kili isn't running"
elif ! docker compose exec -T kili test -f src/ops/perfcheck.ts; then
  echo "  This image has no src/ops/perfcheck.ts yet (deploy a newer one)."
else
  docker compose exec -T kili bun src/ops/perfcheck.ts $SAVE </dev/null | sed '1d'
fi

section "Host summary"
if [ "${#WARNINGS[@]}" -eq 0 ]; then
  echo "  Nothing stands out on the host."
else
  for w in "${WARNINGS[@]}"; do echo "  ⚠ $w"; done
fi
