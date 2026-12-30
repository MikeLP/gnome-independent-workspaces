#!/usr/bin/env bash
# Clone mutter and gnome-shell at the GNOME release the patches are based on and apply patches/.
#   scripts/fetch-sources.sh            -> src/mutter, src/gnome-shell (branch "giw"), for the
#                                          GNOME of this system (scripts/gnome-release.sh)
#   GNOME_VERSION=51.3 scripts/...      another point release (patches may need a rebase)
#   GNOME_VERSION=50.7 SRC=src-50 ...   another series next to it, in another directory
# Run again after "git pull": sources made from older patches are fetched again, unless you
# changed something in them.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck source=scripts/gnome-release.sh
. "$HERE/scripts/gnome-release.sh"

mkdir -p "$SRC"
for project in mutter gnome-shell; do
    dir="$SRC/$project"
    patches="$HERE/patches/$GNOME_SERIES/$project"
    stamp="$SRC/.$project.fetched"   # what $dir was made from, and the commit that gave
    [ -d "$patches" ] || { echo "no patches for GNOME $GNOME_SERIES in $patches" >&2; exit 1; }
    made_from="$GNOME_VERSION $(cat "$patches"/*.patch | sha256sum | cut -d' ' -f1)"
    if [ -e "$dir" ]; then
        head=$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)
        if [ "$(sed -n 1p "$stamp" 2>/dev/null)" = "$made_from" ]; then
            echo "== $project $GNOME_VERSION: up to date in $dir"
            continue
        elif [ -n "$head" ] && [ "$(sed -n 2p "$stamp" 2>/dev/null)" = "$head" ] &&
            [ -z "$(git -C "$dir" status --porcelain --untracked-files=no)" ]; then
            echo "== $project: $dir was made from other patches, fetching it again"
            rm -rf "$dir" "$stamp"
        elif git -C "$dir" rev-parse -q --verify "refs/tags/$GNOME_VERSION" >/dev/null; then
            # Your own work, or a conflict being resolved: kept as it is.
            echo "== $project $GNOME_VERSION: $dir has changes of its own, keeping it"
            continue
        else
            echo "$dir is not GNOME $GNOME_VERSION; remove it to fetch that (or set SRC=)" >&2
            exit 1
        fi
    fi
    echo "== $project $GNOME_VERSION"
    git clone -q --depth 1 --branch "$GNOME_VERSION" "https://gitlab.gnome.org/GNOME/$project.git" "$dir"
    git -C "$dir" checkout -q -b giw
    git -C "$dir" -c user.name=giw -c user.email=giw@localhost -c commit.gpgsign=false \
        am -q "$patches"/*.patch
    printf '%s\n%s\n' "$made_from" "$(git -C "$dir" rev-parse HEAD)" >"$stamp"
    echo "   applied $(find "$patches" -name '*.patch' | wc -l) patches"
done
echo "sources ready in $SRC; next: ./build.sh"
