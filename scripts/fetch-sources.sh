#!/usr/bin/env bash
# Clone mutter and gnome-shell at the GNOME release the patches target and apply patches/.
#   scripts/fetch-sources.sh            -> src/mutter, src/gnome-shell (branch "giw")
#   GNOME_VERSION=51.2 scripts/...      try another point release (patches may need a rebase)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
VERSION=${GNOME_VERSION:-51.1}

mkdir -p "$HERE/src"
for project in mutter gnome-shell; do
    dir="$HERE/src/$project"
    if [ -e "$dir" ]; then
        # Kept as it is, e.g. after resolving a conflict there; remove it to fetch again.
        echo "== $project: $dir exists, skipping"
        continue
    fi
    echo "== $project $VERSION"
    git clone -q --depth 1 --branch "$VERSION" "https://gitlab.gnome.org/GNOME/$project.git" "$dir"
    git -C "$dir" checkout -q -b giw
    git -C "$dir" -c user.name=giw -c user.email=giw@localhost -c commit.gpgsign=false \
        am -q "$HERE/patches/$project"/*.patch
    echo "   applied $(ls "$HERE/patches/$project"/*.patch | wc -l) patches"
done
echo "sources ready in $HERE/src; next: ./build.sh"
