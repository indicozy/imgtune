#!/usr/bin/env bash
# Finds the newest imgtune base artifact of a commit, or of its nearest ancestor that has one, and unpacks it. The artifact of a
# commit is named <prefix>-<sha> (the action uploads the check folder of each push to the default branch under that name).
#
# Usage: base-artifact.sh <repo dir> <artifact name prefix> <start sha> <dest dir>
# Env:   GITHUB_REPOSITORY (owner/repo, required), GH_TOKEN (for gh), IMGTUNE_WALK_MAX (commits to walk, default 50),
#        GITHUB_OUTPUT (optional: base-sha=<sha> is appended to it).
# Prints base-sha=<sha> and exits 0 when an artifact is found; exits 1 when none of the commits has one (not an error: the
# caller then runs the diff without a base); exits 2 on a usage error.
set -euo pipefail

if [ "$#" -ne 4 ]; then echo "usage: base-artifact.sh <repo dir> <artifact prefix> <start sha> <dest dir>" >&2; exit 2; fi
repo=$1
prefix=$2
start=$3
dest=$4
max=${IMGTUNE_WALK_MAX:-50}
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is needed (owner/repo)}"

shas=$(git -C "$repo" rev-list --max-count="$max" "$start")
for sha in $shas; do
  id=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$prefix-$sha&per_page=1" \
    --jq '[.artifacts[] | select(.expired == false)][0].id // empty')
  if [ -n "$id" ]; then
    tmp=$(mktemp -d)
    gh api -H "Accept: application/vnd.github+json" "repos/$GITHUB_REPOSITORY/actions/artifacts/$id/zip" > "$tmp/base.zip"
    rm -rf "$dest"
    mkdir -p "$dest"
    unzip -q "$tmp/base.zip" -d "$dest"
    rm -rf "$tmp"
    echo "base-sha=$sha"
    if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "base-sha=$sha" >> "$GITHUB_OUTPUT"; fi
    exit 0
  fi
done
echo "no $prefix-<sha> artifact in the last $max commit(s) from $start"
exit 1
