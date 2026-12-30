#!/usr/bin/env bash
# Write the commits in src/mutter and src/gnome-shell back to patches/<GNOME series>/ as a git
# format-patch series (replacing what is there). The base is the GNOME release the sources were
# fetched at: the release tag in them, or GNOME_VERSION. Commit in src/<project> first; see
# CONTRIBUTING.md.
#   scripts/export-patches.sh
#   SRC=src-50 scripts/export-patches.sh    another series, fetched into another directory
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
SRC=${SRC:-$HERE/src}

for project in mutter gnome-shell; do
    src="$SRC/$project"
    [ -d "$src/.git" ] || { echo "no $src: run scripts/fetch-sources.sh first" >&2; exit 1; }
    if [ -n "$(git -C "$src" status --porcelain --untracked-files=no)" ]; then
        echo "$src has uncommitted changes; commit them first" >&2
        exit 1
    fi
    version=${GNOME_VERSION:-$(git -C "$src" describe --tags --abbrev=0 HEAD 2>/dev/null || true)}
    if ! git -C "$src" merge-base --is-ancestor "refs/tags/$version" HEAD 2>/dev/null; then
        echo "$src is not based on a GNOME release tag (${version:-none found})" >&2
        exit 1
    fi
    out="$HERE/patches/${version%%.*}/$project"
    mkdir -p "$out"
    find "$out" -maxdepth 1 -name '*.patch' -delete
    git -C "$src" -c core.abbrev=12 format-patch -q --no-signature --zero-commit -o "$out" \
        "refs/tags/$version..HEAD"
    echo "$project $version: $(find "$out" -maxdepth 1 -name '*.patch' | wc -l) patches in ${out#"$HERE/"}"
done
