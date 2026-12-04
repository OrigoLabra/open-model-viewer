#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
# distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
#
# GitHub settings for the repository (docs/JULKAISUT.md §5): main and release/* change only through squash-merged
# pull requests with green checks; tags v* are created only by admins and never moved or deleted.
# Run by the maintainer once after the first push. Without --apply it only prints what it would do.
#
#   scripts/github/apply-settings.sh [--apply] [owner/repo]
set -euo pipefail
apply=false
[ "${1:-}" = "--apply" ] && { apply=true; shift; }
repo=${1:-OrigoLabra/open-model-viewer}
dir=$(cd "$(dirname "$0")/../../.github/rulesets" && pwd)

run() { if $apply; then "$@"; else printf 'would run:'; printf ' %q' "$@"; echo; fi; }

# Squash merge only (linear history), delete merged branches, no auto-merge surprises.
run gh api -X PATCH "repos/$repo" -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY

# Rulesets: create, or update the one with the same name (re-running is safe).
for file in "$dir"/*.json; do
  name=$(jq -r .name "$file")
  id=$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$name\") | .id" 2>/dev/null || true)
  if [ -n "$id" ]; then
    run gh api -X PUT "repos/$repo/rulesets/$id" --input "$file"
  else
    run gh api -X POST "repos/$repo/rulesets" --input "$file"
  fi
done
$apply || echo "Dry run. Re-run with --apply to change $repo."
