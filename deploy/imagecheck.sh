#!/usr/bin/env bash
# Starts an image the way production runs it and checks that the bot comes up:
#
#   deploy/imagecheck.sh <image>        e.g. deploy/imagecheck.sh ghcr.io/leevilaukka/blakkiskili:latest
#
# It uses docker-compose.yml's own kili service (read-only, a noexec /tmp, no capabilities, its
# memory limit), so a restriction added there is checked too, with placeholder secrets and a fresh
# database, in a compose project of its own ("imagecheck") in a temporary folder, removed after.
# It checks that the website and /metrics answer, that a link-preview PNG renders (resvg, the native addon:
# the compiled bot once couldn't load it with /tmp noexec) and that the container never restarted.
# Telegram refuses the placeholder token, and the bot keeps retrying: that is expected.
# CI runs it on every amd64 image before publishing (.github/workflows/image.yml).
set -euo pipefail

IMAGE="${1:?usage: deploy/imagecheck.sh <image>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
PROJECT=imagecheck
compose() { docker compose -p "$PROJECT" --project-directory "$WORK" -f "$WORK/docker-compose.yml" -f "$WORK/override.yml" "$@"; }
cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

cp "$ROOT/docker-compose.yml" "$WORK/"
cat >"$WORK/override.yml" <<EOF
services:
  kili:
    image: $IMAGE
    pull_policy: never
    # Checked from inside: on the server the running bot has the published ports.
    ports: !reset []
EOF
cat >"$WORK/.env" <<EOF
BOT_TOKEN=123456:imagecheck-placeholder
APP_SECRET=$(head -c 36 /dev/urandom | base64 | tr -d '\n')
MAINTAINER=imagecheck
WEB_ENABLED=1
WEB_ORIGIN=http://localhost:8080
EOF
# The container runs as uid 1000, which may not be ours.
mkdir -m 777 "$WORK/data" "$WORK/backups"

fail() {
  echo "imagecheck: FAILED: $*" >&2
  echo "--- last log lines" >&2
  compose logs --no-log-prefix --tail 30 kili >&2 || true
  exit 1
}
state() { docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$(compose ps -aq kili)"; }

echo "imagecheck: starting $IMAGE as docker-compose.yml's kili service"
compose up -d --no-build kili >/dev/null 2>&1 || fail "docker compose up failed"

for _ in $(seq 1 60); do
  read -r status restarts <<<"$(state)"
  [ "$status" = running ] && [ "$restarts" = 0 ] || fail "the container is $status after $restarts restarts"
  compose logs --no-log-prefix kili 2>/dev/null | grep -q "^Web: listening" && break
  sleep 1
done
compose logs --no-log-prefix kili 2>/dev/null | grep -q "^Web: listening" || fail "the website didn't start within 60 s"

health="$(compose exec -T kili wget -qO- http://127.0.0.1:8081/healthz 2>&1)" || fail "/healthz: $health"
[ "$health" = ok ] || fail "/healthz answered: $health"
signature="$(compose exec -T kili sh -c 'wget -qO- http://127.0.0.1:8081/api/og/site | head -c 4 | tail -c 3' 2>&1)" || fail "/api/og/site: $signature"
[ "$signature" = PNG ] || fail "/api/og/site isn't a PNG: $signature"

metrics="$(compose exec -T kili wget -qO- http://127.0.0.1:9464/metrics 2>&1)" || fail "/metrics: $metrics"
grep -q "^process_resident_memory_bytes [0-9]" <<<"$metrics" || fail "/metrics has no memory in it: $metrics"

sleep 3 # a crash right after the first chart would show as a restart
read -r status restarts <<<"$(state)"
[ "$status" = running ] && [ "$restarts" = 0 ] || fail "the container is $status after $restarts restarts"
echo "imagecheck: ok (website up, metrics there, link-preview PNG rendered, no restarts; $(compose exec -T kili sh -c 'tr "\0" " " </proc/1/cmdline'))"
