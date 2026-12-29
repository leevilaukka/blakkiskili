#!/usr/bin/env bash
# Gives Prometheus the usage counts' history from before it collected them (RUNBOOK §14): accounts,
# groups, drinks and active accounts, worked out from the bot's database. Run it once, on a computer
# that reaches both the server and the Pi, a day after the bot began to serve them:
#
#   deploy/grafana/backfill.sh [days]        (365 by default)
#
# The bot isn't touched: src/ops/metricsbackfill.ts reads its database read-only, beside it, and only
# totals leave the server. Prometheus keeps running, and shows them in some minutes. Again is safe:
# the same moments are written over. SERVER, PI, INSTANCE: when they are elsewhere.
set -euo pipefail

cd "$(dirname "$0")/../.."
DAYS="${1:-365}"
SERVER="${SERVER:-kili@blakkiskili}"
PI="${PI:-leevi@pi5}"
INSTANCE="${INSTANCE:-100.64.143.114:9464}" # the target in prometheus.yml
[[ "$DAYS" =~ ^[1-9][0-9]*$ ]] || { echo "Usage: $0 [days]" >&2; exit 2; }
[[ "$INSTANCE" =~ ^[A-Za-z0-9_.:-]+$ ]] || { echo "Not an instance: $INSTANCE" >&2; exit 2; }

file="$(mktemp)"
trap 'rm -f "$file"' EXIT

echo "==> Counting on $SERVER"
ssh "$SERVER" "cd ~/blakkiskili && docker compose exec -T kili nice -n 19 bun run - --days $DAYS --instance $INSTANCE" <src/ops/metricsbackfill.ts | gzip -1 >"$file"
[ "$(gunzip -c "$file" | tail -n 1)" = "# EOF" ] || { echo "The counts were cut short: nothing was changed." >&2; exit 1; }
echo "$(gunzip -c "$file" | grep -vc '^#') values"

echo "==> Adding them to Prometheus on $PI"
# In its container, as its own user. Without the block duration (promtool's hidden flag) the whole
# file would be read again for every two hours of it.
ssh "$PI" 'cd ~/grafana && docker compose exec -T prometheus sh -c '"'"'
  set -e
  data=$(wget -qO- http://127.0.0.1:9090/api/v1/status/flags | sed -n "s/.*\"storage.tsdb.path\":\"\([^\"]*\)\".*/\1/p")
  [ -d "$data/wal" ] || { echo "No Prometheus data in: $data" >&2; exit 1; }
  # Beside the data, as the container may be read-only elsewhere. Prometheus leaves other folders alone.
  tmp="$data/backfill"
  trap "rm -rf \"$tmp\"" EXIT
  rm -rf "$tmp"; mkdir "$tmp"
  gunzip -c > "$tmp/history.om"
  TMPDIR="$tmp" promtool tsdb create-blocks-from openmetrics --quiet --max-block-duration=744h "$tmp/history.om" "$data"
  echo "Added. Prometheus keeps data for: $(wget -qO- http://127.0.0.1:9090/api/v1/status/runtimeinfo | sed -n "s/.*\"storageRetention\":\"\([^\"]*\)\".*/\1/p") (what is older goes again)"
'"'"'' <"$file"
