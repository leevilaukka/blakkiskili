#!/usr/bin/env bash
# Checks that commit subjects follow Conventional Commits: type(scope)!: description
# (https://www.conventionalcommits.org). Merges and git's own Revert "…" pass.
# CI runs it on new commits (.github/workflows/commits.yml); before a push:
#
#   scripts/check-commits.sh [range]    (origin/main..HEAD by default)
set -euo pipefail

range="${1:-origin/main..HEAD}"
types="feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert"
pattern="^($types)(\([^()]+\))?!?: [^ ]"
commits="$(git log --no-merges --format='%h %s' "$range")"

bad=0
while read -r hash subject; do
  [ -n "$hash" ] || continue
  if ! [[ "$subject" =~ $pattern || "$subject" == 'Revert "'* ]]; then
    printf 'Not a conventional commit: %s %s\n' "$hash" "$subject"
    bad=1
  fi
done <<<"$commits"

if [ "$bad" = 1 ]; then
  echo "Expected: type(scope): description, the scope optional. Types: ${types//|/, }"
  exit 1
fi
echo "Commit messages OK ($range)"
