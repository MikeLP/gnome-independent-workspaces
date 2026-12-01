#!/usr/bin/env bash
# Write the commits in src/mutter and src/gnome-shell back to patches/ as a git format-patch
# series (replacing what is there). The base is the GNOME release the sources were fetched
# at, GNOME_VERSION (default 51.1), or the first commit of a shallow clone if that tag is
# missing. Commit in src/<project> first; see CONTRIBUTING.md.
#   scripts/export-patches.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
VERSION=${GNOME_VERSION:-51.1}

for project in mutter gnome-shell; do
    src="$HERE/src/$project"
    [ -d "$src/.git" ] || { echo "no $src: run scripts/fetch-sources.sh first" >&2; exit 1; }
    if [ -n "$(git -C "$src" status --porcelain --untracked-files=no)" ]; then
        echo "$src has uncommitted changes; commit them first" >&2
        exit 1
    fi
    if git -C "$src" rev-parse -q --verify "refs/tags/$VERSION" >/dev/null; then
        base=$VERSION
    else
        base=$(git -C "$src" rev-list --max-parents=0 HEAD | tail -1)
    fi
    out="$HERE/patches/$project"
    mkdir -p "$out"
    find "$out" -maxdepth 1 -name '*.patch' -delete
    git -C "$src" format-patch -q --no-signature --zero-commit -o "$out" "$base..HEAD"
    echo "$project: $(find "$out" -maxdepth 1 -name '*.patch' | wc -l) patches in patches/$project"
done
