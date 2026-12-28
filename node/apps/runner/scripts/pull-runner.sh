#!/usr/bin/env bash
# One-time upgrade from the checkout that tracked live runner files.
# Stop the old runner before calling this script from node/.
set -euo pipefail

[[ $(git branch --show-current) == 2611/wbbot && $(git rev-parse --show-prefix) == node/ ]] || {
  echo 'Run from node/ on branch 2611/wbbot.' >&2
  exit 1
}
target=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
git merge-base --is-ancestor HEAD "$target"
paths=(apps/runner/config apps/runner/runner-data)
[[ -z $(git ls-tree -r --name-only "$target" -- "${paths[@]}") ]] || {
  echo 'Fetched revision still tracks private runner files.' >&2
  exit 1
}

if [[ -z $(git ls-files -- "${paths[@]}") ]]; then
  git merge --ff-only "$target"
  exit
fi

# Keep private files on their own filesystem, including links and permissions.
# A failed merge also returns the original files to their exact paths.
saved=$(mktemp -d apps/runner/.pull-backup.XXXXXXXX)
restore() {
  for path in "${paths[@]}"; do
    name=${path##*/}
    if [[ -e "$saved/$name" || -L "$saved/$name" ]]; then
      if [[ -e "$path" || -L "$path" ]]; then
        echo "Restore conflict at $path. Your original is in $saved/$name." >&2
        return 1
      fi
      mv -- "$saved/$name" "$path"
    fi
  done
  rmdir "$saved"
}
trap restore EXIT
for path in "${paths[@]}"; do
  if [[ -e "$path" || -L "$path" ]]; then mv -- "$path" "$saved/"; fi
done
git merge --ff-only "$target"
