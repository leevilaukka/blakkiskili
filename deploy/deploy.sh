#!/usr/bin/env bash
# Deploys the latest main on the server: run it as `kili` in ~/blakkiskili (RUNBOOK §5).
#
#   deploy/deploy.sh            pull main, wait for CI's image of that commit, restart, check it started
#   deploy/deploy.sh --build    build the image here instead of waiting for CI
#   deploy/deploy.sh --yes      don't ask before deploying
#
# CI (.github/workflows/image.yml) publishes :latest only after the tests pass, labelled with the
# commit it was built from, so the script pulls until :latest carries the commit just pulled. If CI
# fails it never does: the wait ends after DEPLOY_WAIT_MINUTES (default 20) and nothing is restarted.
#
# The image that was running is kept as :previous. Rolling back to it is printed at the end; it is
# safe only if the deploy added no migration (the script says when one did).
set -euo pipefail

cd "$(dirname "$0")/.."

BUILD=0
YES=0
for arg in "$@"; do
  case "$arg" in
    --build) BUILD=1 ;;
    -y | --yes) YES=1 ;;
    -h | --help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done
WAIT_MINUTES="${DEPLOY_WAIT_MINUTES:-20}"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mDeploy failed: %s\033[0m\n' "$*" >&2; exit 1; }

[ -f .env ] || fail "no .env here: run this in the server's checkout (~/blakkiskili)"
git diff --quiet HEAD -- || fail "tracked files have local changes (git status): commit or discard them first"
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || fail "the checkout isn't on main"

IMAGE="$(docker compose config --images kili)"
REPO="${IMAGE%:*}"
revision() { docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1" 2>/dev/null || true; }
running_container() { docker compose ps -q kili 2>/dev/null || true; }

say "Fetching"
git fetch --quiet origin
OLD="$(git rev-parse HEAD)"
NEW="$(git rev-parse '@{u}')"
CID="$(running_container)"
RUNNING_REV=""
[ -n "$CID" ] && RUNNING_REV="$(revision "$(docker inspect --format '{{.Image}}' "$CID")")"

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
  migrations() { git show "$1:src/db/index.ts" | grep -cE '^[[:space:]]*/\* [0-9]+:' || true; }
  if [ "$(migrations "$NEW")" != "$(migrations "$OLD")" ]; then
    printf '\n\033[33mThis adds database migrations (%s → %s): once it has run, going back to the old image needs a restore (RUNBOOK §4).\033[0m\n' "$(migrations "$OLD")" "$(migrations "$NEW")"
  fi
  for f in .env.example backup.env.example docker-compose.yml Dockerfile deploy/backup.sh; do
    if grep -qx "$f" <<<"$changed"; then
      printf '\033[33m%s changed: check whether the server needs anything (git diff %s %s -- %s).\033[0m\n' "$f" "${OLD:0:7}" "${NEW:0:7}" "$f"
    fi
  done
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
  docker compose build --pull kili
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

say "Restarting"
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker compose up -d
# An unchanged image (--build with nothing new) leaves the container as it was: restart it anyway,
# so the check below sees a fresh start.
kili_started="$(docker inspect --format '{{.State.StartedAt}}' "$(running_container)" 2>/dev/null || true)"
if [[ "${kili_started%%.*}" < "${started%Z}" ]]; then
  docker compose restart kili
fi

say "Checking that the bot started"
CID="$(running_container)"
[ -n "$CID" ] || fail "the kili container isn't running"
ok=0
for _ in $(seq 1 60); do
  status="$(docker inspect --format '{{.State.Status}}' "$CID")"
  if [ "$status" = exited ] || [ "$status" = restarting ] || [ "$status" = dead ]; then break; fi
  if docker logs --since "$started" "$CID" 2>&1 | grep -qE '^@[^ ]+ (started|listening)'; then ok=1; break; fi
  sleep 2
done

rollback_hint() {
  if docker image inspect "$REPO:previous" >/dev/null 2>&1; then
    printf '\nTo go back to the image that ran before (%s), unless this deploy added a migration:\n  docker tag %s %s && docker compose up -d kili\n' \
      "$(revision "$REPO:previous" | cut -c1-7)" "$REPO:previous" "$IMAGE"
  fi
}

if [ "$ok" = 0 ]; then
  echo "Last log lines:"
  docker logs --since "$started" --tail 40 "$CID" 2>&1 || true
  rollback_hint
  fail "the bot didn't report starting within 2 minutes (state: $(docker inspect --format '{{.State.Status}}' "$CID"))"
fi

# The website, if on: the same /healthz the tunnel reaches.
web="$(docker exec "$CID" bun -e '
  if (!["1","true","yes"].includes((process.env.WEB_ENABLED ?? "").trim().toLowerCase())) { console.log("off"); process.exit(0); }
  const r = await fetch(`http://127.0.0.1:${process.env.WEB_PORT || 8081}/healthz`).catch(() => null);
  console.log(r?.ok ? "ok" : "down");
' 2>/dev/null || echo "down")"
if [ "$web" = down ]; then
  rollback_hint
  fail "the bot started but the website's /healthz doesn't answer"
fi

docker image prune -f >/dev/null

say "Deployed ${NEW:0:7}"
docker logs --since "$started" "$CID" 2>&1 | tail -n 5
echo
docker compose ps --format '{{.Service}}\t{{.Status}}'
if [ "$web" = ok ]; then echo "Website: /healthz ok"; fi
