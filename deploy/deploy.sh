#!/usr/bin/env bash
# Deploys the latest main on the server: run it as `kili` in ~/blakkiskili (RUNBOOK §5).
#
#   deploy/deploy.sh            pull main, wait for CI's image of that commit, restart, check it started
#   deploy/deploy.sh --build    build the image here instead of waiting for CI (checked as CI checks it)
#   deploy/deploy.sh --yes      don't ask before deploying
#   deploy/deploy.sh --auto     unattended, for the kili-deploy timer (deploy/systemd/, RUNBOOK §5)
#
# CI (.github/workflows/image.yml) publishes :latest only after the tests pass, labelled with the
# commit it was built from, so the script pulls until :latest carries the commit just pulled. If CI
# fails it never does: the wait ends after DEPLOY_WAIT_MINUTES (default 20) and nothing is restarted.
#
# The image that was running is kept as :previous. Rolling back to it is printed at the end; it is
# safe only if the deploy added no migration (the script says when one did). Before a deploy that
# adds a migration, the database is snapshotted to backups/pre-deploy-<old commit>.sqlite (kept 7 days).
#
# --auto never waits and never asks. Nothing reaches in to start it: the server polls GitHub, so
# deploying takes a push to main that CI has built, as by hand. It:
#   - deploys only once :latest is CI's image of origin/main, else exits and tries on the next run;
#   - holds, for a deploy by hand, any change to .env.example, backup.env.example,
#     docker-compose.yml, deploy/backup.sh or deploy/systemd/ (the server may need editing first);
#   - rolls back to :previous by itself if the new image doesn't start, unless it added a migration;
#   - checks the site through Cloudflare and the tunnel too, restarting the tunnel once if it can't
#     reach the new container (the image isn't to blame then: no rollback, but the run fails);
#   - doesn't retry a commit that failed (.deploy-failed) until a newer one or a deploy by hand;
#   - pings DEPLOY_PING_URL (healthchecks.io style: /fail on failure or hold) after every run.
set -euo pipefail

cd "$(dirname "$0")/.."

BUILD=0
YES=0
AUTO=0
for arg in "$@"; do
  case "$arg" in
    --build) BUILD=1 ;;
    -y | --yes) YES=1 ;;
    --auto) AUTO=1; YES=1 ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done
WAIT_MINUTES="${DEPLOY_WAIT_MINUTES:-20}"
FAILED_FILE=.deploy-failed
SNAPSHOT_KEEP_DAYS=7

if [ -t 1 ]; then BOLD=$'\033[1m' RED=$'\033[31m' YELLOW=$'\033[33m' RESET=$'\033[0m'; else BOLD="" RED="" YELLOW="" RESET=""; fi
say() { printf '\n%s==> %s%s\n' "$BOLD" "$*" "$RESET"; }
warn() { printf '%s%s%s\n' "$YELLOW" "$*" "$RESET"; }
fail() { printf '\n%sDeploy failed: %s%s\n' "$RED" "$*" "$RESET" >&2; exit 1; }

# The timer's dead man's switch. The URL is a secret (anyone with it can ping), so it is never printed.
ping_result() {
  [ "$AUTO" = 1 ] && [ -n "${DEPLOY_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 2 -o /dev/null "${DEPLOY_PING_URL}$1" || echo "warning: could not ping DEPLOY_PING_URL"
}
on_exit() { if [ "$1" = 0 ]; then ping_result ""; else ping_result /fail; fi; }
trap 'on_exit $?' EXIT

[ "$AUTO" = 1 ] && [ "$BUILD" = 1 ] && fail "--auto deploys CI's image only, not with --build"
[ -f .env ] || fail "no .env here: run this in the server's checkout (~/blakkiskili)"

# One deploy at a time: the timer and someone deploying by hand mustn't overlap.
exec 9>>.deploy.lock
if ! flock -n 9; then
  [ "$AUTO" = 1 ] && { echo "Another deploy is running."; exit 0; }
  fail "another deploy is running (the kili-deploy timer?): try again in a minute"
fi

git diff --quiet HEAD -- || fail "tracked files have local changes (git status): commit or discard them first"
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || fail "the checkout isn't on main"

IMAGE="$(docker compose config --images kili)"
REPO="${IMAGE%:*}"
revision() { docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1" 2>/dev/null || true; }
running_container() { docker compose ps -q kili 2>/dev/null || true; }

# Pre-deploy snapshots older than a week go, so they stay well inside the backup retention the
# privacy text promises. Done in the container: backups/ belongs to its user.
prune_snapshots() {
  [ -n "$(running_container)" ] || return 0
  docker compose exec -T kili find /app/backups -maxdepth 1 -name 'pre-deploy-*.sqlite' \
    -mtime "+$SNAPSHOT_KEEP_DAYS" -exec rm -f {} \; >/dev/null 2>&1 || true
}

say "Fetching"
git fetch --quiet origin
OLD="$(git rev-parse HEAD)"
NEW="$(git rev-parse '@{u}')"
CID="$(running_container)"
RUNNING_REV=""
[ -n "$CID" ] && RUNNING_REV="$(revision "$(docker inspect --format '{{.Image}}' "$CID")")"
prune_snapshots

FAILED_REV="$(cat "$FAILED_FILE" 2>/dev/null || true)"
if [ "$FAILED_REV" = "$NEW" ]; then
  if [ "$AUTO" = 1 ]; then
    fail "${NEW:0:7} failed to deploy before (see the journal: journalctl -u kili-deploy). Not retrying it: push a fix, or run deploy/deploy.sh by hand."
  fi
  warn "The last deploy of ${NEW:0:7} failed. Deploying it again."
fi

MIGRATION=0
if [ "$OLD" = "$NEW" ]; then
  if [ "$RUNNING_REV" = "$NEW" ] && [ "$BUILD" = 0 ]; then
    echo "Already running ${NEW:0:7}, nothing to deploy."
    exit 0
  fi
  echo "The checkout is at ${NEW:0:7} but the running image is $([ -n "$RUNNING_REV" ] && echo "${RUNNING_REV:0:7}" || echo "unknown"): deploying ${NEW:0:7}."
else
  git merge-base --is-ancestor "$OLD" "$NEW" || fail "origin/main isn't ahead of the checkout (force-pushed?): sort it out by hand"
  echo "Commits to deploy:"
  git log --oneline --no-decorate "$OLD..$NEW"
  changed="$(git diff --name-only "$OLD" "$NEW")"
  # Each entry of MIGRATIONS starts with a /* N: … */ comment.
  # They were in index.ts before migrations.ts: read both, as $1 may be a commit from either time.
  migrations() {
    { for f in index migrations; do git show "$1:src/db/$f.ts" 2>/dev/null || true; done; } | grep -cE '^[[:space:]]*/\* [0-9]+:' || true
  }
  if [ "$(migrations "$NEW")" != "$(migrations "$OLD")" ]; then
    MIGRATION=1
    printf '\n%sThis adds database migrations (%s → %s): once it has run, going back to the old image needs a restore (RUNBOOK §4). The database is snapshotted first.%s\n' \
      "$YELLOW" "$(migrations "$OLD")" "$(migrations "$NEW")" "$RESET"
  fi
  held=()
  for f in .env.example backup.env.example docker-compose.yml Dockerfile deploy/backup.sh; do
    if grep -qx "$f" <<<"$changed"; then
      warn "$f changed: check whether the server needs anything (git diff ${OLD:0:7} ${NEW:0:7} -- $f)."
      [ "$f" = Dockerfile ] || held+=("$f")
    fi
  done
  if grep -q '^deploy/systemd/' <<<"$changed"; then
    warn "deploy/systemd/ changed: reinstall the units (RUNBOOK §5)."
    held+=(deploy/systemd/)
  fi
  if [ "$AUTO" = 1 ] && [ "${#held[@]}" -gt 0 ]; then
    printf '\n%sHeld: %s changed, which may need the server edited first. Check, then run deploy/deploy.sh by hand.%s\n' \
      "$YELLOW" "${held[*]}" "$RESET" >&2
    exit 3
  fi
fi

if [ "$AUTO" = 1 ]; then
  # Look once; the timer comes back. Pulling only moves the local tag, nothing restarts.
  docker compose pull --quiet kili || fail "couldn't pull $IMAGE (network or GHCR)"
  rev="$(revision "$IMAGE")"
  if [ "$rev" != "$NEW" ]; then
    rev="${rev:-unlabelled}"
    echo "CI's image of ${NEW:0:7} isn't ready yet (:latest is ${rev:0:7}): trying again on the next run."
    exit 0
  fi
fi

if [ "$YES" = 0 ]; then
  [ -t 0 ] || fail "not a terminal: pass --yes to deploy without asking"
  read -r -p $'\nDeploy '"${NEW:0:7}"'? [y/N] ' answer
  [[ "$answer" =~ ^[yY] ]] || { echo "Nothing done."; exit 0; }
fi

# Keep what runs now, so it can be started again if the new one won't.
if [ -n "$CID" ]; then
  docker tag "$(docker inspect --format '{{.Image}}' "$CID")" "$REPO:previous"
fi

say "Updating the checkout to ${NEW:0:7}"
git merge --ff-only --quiet "$NEW"

if [ "$BUILD" = 1 ]; then
  say "Building the image here"
  docker compose build --pull --build-arg GIT_COMMIT="$NEW" \
    --build-arg GIT_COMMIT_DATE="$(TZ=Europe/Helsinki git log -1 --format=%cd --date=format-local:%Y-%m-%d "$NEW")" kili
  # CI checks its images the same way before publishing them.
  say "Checking that it starts as in production"
  if ! deploy/imagecheck.sh "$IMAGE"; then
    if [ -n "$CID" ]; then docker tag "$REPO:previous" "$IMAGE"; fi
    git reset --quiet --keep "$OLD" || true
    fail "the new image didn't start under docker-compose.yml's restrictions (above). Nothing was restarted; the checkout is back at ${OLD:0:7}."
  fi
else
  say "Waiting for CI's image of ${NEW:0:7}"
  deadline=$((SECONDS + WAIT_MINUTES * 60))
  while :; do
    docker compose pull --quiet kili || echo "Pull failed (network or GHCR), trying again"
    rev="$(revision "$IMAGE")"
    [ "$rev" = "$NEW" ] && break
    if [ -n "$rev" ] && git merge-base --is-ancestor "$NEW" "$rev" 2>/dev/null; then
      git reset --quiet --keep "$OLD" || true
      fail ":latest is already a newer commit (${rev:0:7}): run the script again to deploy that. Nothing was restarted."
    fi
    if ((SECONDS >= deadline)); then
      git reset --quiet --keep "$OLD" || true
      fail "no image of ${NEW:0:7} after $WAIT_MINUTES min (:latest is ${rev:0:7}). Did CI fail? Check GitHub Actions. The checkout is back at ${OLD:0:7}, nothing was restarted."
    fi
    echo "$(date +%H:%M:%S) :latest is ${rev:0:7}${rev:+, }not yet ${NEW:0:7}; checking again in 30 s"
    sleep 30
  done
fi

SNAPSHOT=""
if [ "$MIGRATION" = 1 ]; then
  say "Snapshotting the database before the migration"
  if [ -n "$CID" ]; then
    SNAPSHOT="pre-deploy-${OLD:0:7}.sqlite"
    # The same consistent online copy as src/ops/backup.ts, from the running (old) container.
    docker compose exec -T -e SNAPSHOT_NAME="$SNAPSHOT" kili bun -e '
      import { Database } from "bun:sqlite";
      import { chmodSync, renameSync, rmSync } from "node:fs";
      const dir = process.env.BACKUP_DIR, name = process.env.SNAPSHOT_NAME;
      const tmp = `${dir}/.${name}.tmp`;
      rmSync(tmp, { force: true });
      const db = new Database(process.env.DB_PATH, { readonly: true });
      db.run("VACUUM INTO ?", [tmp]);
      db.close();
      chmodSync(tmp, 0o600);
      const check = new Database(tmp, { readonly: true });
      const { integrity_check } = check.query("PRAGMA integrity_check").get();
      check.close();
      if (integrity_check !== "ok") throw new Error(`integrity check: ${integrity_check}`);
      renameSync(tmp, `${dir}/${name}`);
    ' || {
      git reset --quiet --keep "$OLD" || true
      fail "couldn't snapshot the database. The checkout is back at ${OLD:0:7}, nothing was restarted."
    }
    echo "Saved backups/$SNAPSHOT (drinks logged from now until the restart aren't in it)."
  elif [ "$AUTO" = 1 ]; then
    git reset --quiet --keep "$OLD" || true
    fail "kili isn't running, so the database can't be snapshotted before the migration: deploy by hand."
  else
    warn "kili isn't running: no snapshot. Take one by hand (RUNBOOK §4) if you want one."
  fi
fi

say "Restarting"
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker compose up -d
# An unchanged image (--build with nothing new) leaves the container as it was: restart it anyway,
# so the check below sees a fresh start.
kili_started="$(docker inspect --format '{{.State.StartedAt}}' "$(running_container)" 2>/dev/null || true)"
if [[ "${kili_started%%.*}" < "${started%Z}" ]]; then
  docker compose restart kili
fi
# The backup service runs the script it was started with: compose doesn't notice a changed one.
if grep -qx deploy/backup.sh <<<"${changed:-}" && [ -n "$(docker compose ps -q backup 2>/dev/null)" ]; then
  docker compose up -d --force-recreate --no-deps backup
fi

rollback_hint() {
  if docker image inspect "$REPO:previous" >/dev/null 2>&1; then
    printf '\nTo go back to the image that ran before (%s), unless this deploy added a migration:\n  docker tag %s %s && docker compose up -d kili\n' \
      "$(revision "$REPO:previous" | cut -c1-7)" "$REPO:previous" "$IMAGE"
  fi
  if [ -n "$SNAPSHOT" ]; then
    printf 'This deploy added a migration: going back needs the database from before it, backups/%s (restore as in RUNBOOK §4).\n' "$SNAPSHOT"
  fi
}

# The new image didn't come up: remember the commit so the timer doesn't retry it, and in --auto go
# back to the old image when that is safe (no migration ran).
start_failed() {
  echo "$NEW" >"$FAILED_FILE"
  if [ "$AUTO" = 1 ] && [ "$MIGRATION" = 0 ] && [ -n "$CID" ] && docker image inspect "$REPO:previous" >/dev/null 2>&1; then
    say "Rolling back to $(revision "$REPO:previous" | cut -c1-7)"
    docker tag "$REPO:previous" "$IMAGE"
    docker compose up -d kili
    fail "$1. Rolled back to the image that ran before; ${NEW:0:7} won't be retried automatically."
  fi
  rollback_hint
  fail "$1"
}

say "Checking that the bot started"
CID_NEW="$(running_container)"
[ -n "$CID_NEW" ] || start_failed "the kili container isn't running"
ok=0
for _ in $(seq 1 60); do
  status="$(docker inspect --format '{{.State.Status}}' "$CID_NEW")"
  if [ "$status" = exited ] || [ "$status" = restarting ] || [ "$status" = dead ]; then break; fi
  # Not a pipe: with pipefail, grep -q quitting early can fail the pipeline (SIGPIPE) after a match.
  if grep -qE '^@[^ ]+ (started|listening)' <<<"$(docker logs --since "$started" "$CID_NEW" 2>&1)"; then ok=1; break; fi
  sleep 2
done

if [ "$ok" = 0 ]; then
  echo "Last log lines:"
  docker logs --since "$started" --tail 40 "$CID_NEW" 2>&1 || true
  start_failed "the bot didn't report starting within 2 minutes (state: $(docker inspect --format '{{.State.Status}}' "$CID_NEW"))"
fi

# The website, if on: the same /healthz the tunnel reaches.
web="$(docker exec "$CID_NEW" bun -e '
  if (!["1","true","yes"].includes((process.env.WEB_ENABLED ?? "").trim().toLowerCase())) { console.log("off"); process.exit(0); }
  const r = await fetch(`http://127.0.0.1:${process.env.WEB_PORT || 8081}/healthz`).catch(() => null);
  console.log(r?.ok ? "ok" : "down");
' 2>/dev/null || echo "down")"
if [ "$web" = down ]; then
  start_failed "the bot started but the website's /healthz doesn't answer"
fi

# The site as people reach it: through Cloudflare and the tunnel, which has to find the new
# container (it gets a new address). cloudflared retries by itself, and its log shows a few seconds
# of "Unable to reach the origin" around every restart; a tunnel stuck on the old container is
# fixed by restarting it. A failure here isn't the image's fault, so it doesn't roll back.
ORIGIN="$(grep -E '^WEB_ORIGIN=' .env | tail -1 | cut -d= -f2- | tr -d "\"'" | sed 's:/*$::' || true)"
through_tunnel() {
  for _ in $(seq 1 20); do
    curl -fsS -m 10 -o /dev/null "$ORIGIN/healthz" 2>/dev/null && return 0
    sleep 3
  done
  return 1
}
tunnel=""
if [ "$web" = ok ] && [ -n "$ORIGIN" ] && [ -n "$(docker compose ps -q tunnel 2>/dev/null)" ]; then
  if through_tunnel; then
    tunnel=ok
  else
    warn "$ORIGIN/healthz doesn't answer through the tunnel after a minute: restarting the tunnel"
    docker compose restart tunnel || true
    if through_tunnel; then tunnel=ok; else tunnel=down; fi
  fi
fi

rm -f "$FAILED_FILE"
docker image prune -f >/dev/null

say "Deployed ${NEW:0:7}"
docker logs --since "$started" "$CID_NEW" 2>&1 | tail -n 5
echo
docker compose ps --format '{{.Service}}\t{{.Status}}'
if [ "$web" = ok ]; then echo "Website: /healthz ok"; fi
if [ "$tunnel" = ok ]; then echo "Through the tunnel: $ORIGIN/healthz ok"; fi
if [ "$tunnel" = down ]; then
  fail "${NEW:0:7} is deployed and running, but $ORIGIN doesn't answer through the tunnel even after restarting it: docker compose logs tunnel (RUNBOOK §7)"
fi
