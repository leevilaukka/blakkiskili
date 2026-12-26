#!/usr/bin/env bash
# Tells the admins on Telegram of every SSH login to the server, as it happens: whoever is on it can
# copy the database, which no log of the bot would show. Run by kili-ssh-alert.service (RUNBOOK §5).
#
#   deploy/sshalert.sh          follow the journal and tell of logins
#   deploy/sshalert.sh --test   send a test message
#
# It covers sshd and Tailscale SSH (which bypasses sshd). The same person from the same address is
# told of once in ten minutes.
# Changes nothing, and writes the token nowhere: not even to curl's arguments.
set -euo pipefail

ENV_FILE="${ENV_FILE:-$(dirname "$0")/../.env}"
QUIET_S=600

setting() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d "\"' \r"; }
TOKEN="$(setting BOT_TOKEN)"
# Telegram ids only: ADMIN_IDS may also have Discord's (discord:<id>).
read -ra ADMINS <<<"$(setting ADMIN_IDS | tr ',' '\n' | grep -xE '[0-9]+' | tr '\n' ' ' || true)"
[ -n "$TOKEN" ] && [ "${#ADMINS[@]}" -gt 0 ] || { echo "BOT_TOKEN or a Telegram id in ADMIN_IDS is missing from $ENV_FILE" >&2; exit 1; }

tell() {
  local id failed=0
  for id in "${ADMINS[@]}"; do
    # curl's config comes on stdin, as arguments are visible to every process.
    printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TOKEN" |
      curl -fsS -m 10 --retry 5 --retry-connrefused -o /dev/null -K - \
        --data-urlencode "chat_id=$id" --data-urlencode "text=$1" || { echo "Could not tell an admin of a login" >&2; failed=1; }
  done
  return "$failed"
}

HOST="$(hostname)"
if [ "${1:-}" = --test ]; then
  tell "🔑 $HOST: SSH-kirjautumisten ilmoitukset toimivat."
  echo "Sent."
  exit 0
fi

SSHD='^Accepted ([a-z/-]+) for ([^ ]+) from ([^ ]+) port [0-9]+( ssh2: (.+))?'
TAILSCALE='handling new SSH connection from ([^ ]+) \(([^)]+)\) to ssh-user "([^"]+)"'
declare -A TOLD=()

# Only new lines (-n 0): a restart doesn't repeat old logins.
while IFS= read -r line; do
  if [[ "$line" =~ $SSHD ]]; then
    user="${BASH_REMATCH[2]}" from="${BASH_REMATCH[3]}" how="${BASH_REMATCH[5]:-${BASH_REMATCH[1]}}"
  elif [[ "$line" =~ $TAILSCALE ]]; then
    user="${BASH_REMATCH[3]}" from="${BASH_REMATCH[2]}" how="Tailscale, ${BASH_REMATCH[1]}"
  else
    continue
  fi
  key="$user|$from|$how"
  now="$(date +%s)"
  if [ $((now - ${TOLD[$key]:-0})) -lt "$QUIET_S" ]; then continue; fi
  TOLD[$key]="$now"
  tell "🔑 $HOST: SSH-kirjautuminen

Käyttäjä: $user
Osoite: $from
Tapa: $how

Jos tämä et ollut sinä tai toinen ylläpitäjä, toimi heti (RUNBOOK, kohta 6)." || true
done < <(journalctl -f -n 0 -o cat -t sshd -t sshd-session -t tailscaled)
