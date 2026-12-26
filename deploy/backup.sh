#!/bin/sh
# Off-site backup loop (runs in the `backup` compose service as uid 1000).
#
# The bot writes a consistent snapshot to /backups/kili-snapshot.sqlite (see src/ops/backup.ts).
# This ships it to a restic repository: encrypted client-side with RESTIC_PASSWORD before
# upload, deduplicated, with a retention policy. Optionally pings a dead-man's switch
# (e.g. healthchecks.io) so a silently broken backup gets noticed.
#
# Two repositories take turns, RESTIC_REPOSITORY and the same with "-b" after it. Only new files are
# added to the one in use. After TURN_DAYS the other one, untouched for as long, is emptied and taken
# into use. So nothing younger than TURN_DAYS is ever deleted, and the storage can be set to refuse
# deletions (RUNBOOK §2), which nobody holding this server's key gets around.
# Don't add `restic prune` for the one in use: it also merges small files and deletes the originals,
# however young, and restic tries a refused deletion again for 15 minutes, file by file.
#
# Retention: every backup of the last 43 to 86 days. A deleted account is gone from the backups within
# ~3 months; the privacy text in src/strings.ts says so. Keep them in sync.
#
# With arguments it runs restic on the repository in use: docker compose run --rm backup snapshots
set -u

: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY in backup.env}"
: "${RESTIC_PASSWORD:?set RESTIC_PASSWORD in backup.env}"
INTERVAL="${BACKUP_INTERVAL_SECONDS:-21600}"
MAX_AGE_MIN="${BACKUP_MAX_SNAPSHOT_AGE_MINUTES:-180}"
TURN_DAYS="${BACKUP_TURN_DAYS:-43}" # more than the days the storage refuses deletions
SNAPSHOT=/backups/kili-snapshot.sqlite

ping() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  wget -q -T 10 -O /dev/null "${BACKUP_PING_URL}$1" || echo "warning: could not ping $BACKUP_PING_URL$1"
}

# Time of the oldest (min) or newest (max) snapshot in repository $1, 0 if it has none or doesn't exist.
snapshot_time() {
  list="$(restic -r "$1" snapshots --json 2>/tmp/restic-error)"
  case $? in
    0) echo "$list" | jq -er "[.[].time[0:19] + \"Z\" | fromdateiso8601] | $2 // 0" ;;
    10) echo 0 ;; # no such repository
    *) cat /tmp/restic-error >&2; return 1 ;;
  esac
}

# Sets `current`, the repository with the newest snapshot, and `other`.
find_current() {
  first="$(snapshot_time "$RESTIC_REPOSITORY" max)" && second="$(snapshot_time "$RESTIC_REPOSITORY-b" max)" || return 1
  if [ "$second" -gt "$first" ]; then
    current="$RESTIC_REPOSITORY-b" other="$RESTIC_REPOSITORY"
  else
    current="$RESTIC_REPOSITORY" other="$RESTIC_REPOSITORY-b"
  fi
}

create_if_missing() {
  restic -r "$1" cat config >/dev/null 2>&1
  [ $? = 10 ] || return 0
  echo "No restic repository found at $1, initialising"
  restic -r "$1" init
}

# Empties the other repository and takes it into use, when the current one has been used for TURN_DAYS.
switch_if_due() {
  since="$(snapshot_time "$current" min)" || return 1
  [ "$since" -gt 0 ] && [ $(($(date +%s) - since)) -ge $((TURN_DAYS * 86400)) ] || return 0
  echo "$(date -Iseconds) switching to $other"
  # The time limit is for deletions the storage refuses. The tiny snapshot "start" makes it the current
  # one before any real upload, so an upload that breaks off is never taken for something to empty.
  create_if_missing "$other" \
    && restic -r "$other" unlock --quiet \
    && timeout 1800 restic -r "$other" forget --quiet --host kili --unsafe-allow-remove-all \
    && timeout 1800 restic -r "$other" prune --quiet \
    && echo "Taken into use" | restic -r "$other" backup --quiet --host kili --tag start --stdin --stdin-filename start \
    && current="$other"
}

# Backs up even when switching fails, but then counts as failed.
back_up() {
  find_current || return 1
  switched=0
  switch_if_due || switched=1
  # Removes only the stale locks of a run that was cut off: `check` would refuse to start.
  restic -r "$current" unlock --quiet \
    && restic -r "$current" backup --quiet --host kili --tag db "$SNAPSHOT" \
    && restic -r "$current" check --quiet \
    && return "$switched"
}

if [ $# -gt 0 ]; then
  find_current || exit 1
  echo "Repository in use: $current" >&2
  exec restic -r "$current" "$@"
fi

create_if_missing "$RESTIC_REPOSITORY" || { echo "restic init failed (wrong password or unreachable repository?)"; exit 1; }

while true; do
  if [ ! -s "$SNAPSHOT" ]; then
    echo "$(date -Iseconds) FAILED: no snapshot at $SNAPSHOT (is BACKUP_DIR set for the bot?)"
    ping /fail
  elif [ -z "$(find "$SNAPSHOT" -mmin "-$MAX_AGE_MIN")" ]; then
    echo "$(date -Iseconds) FAILED: snapshot is older than $MAX_AGE_MIN minutes, the bot isn't writing new ones"
    ping /fail
  elif back_up; then
    echo "$(date -Iseconds) backup ok"
    ping ""
  else
    echo "$(date -Iseconds) FAILED: restic error, see above"
    ping /fail
  fi
  sleep "$INTERVAL"
done
