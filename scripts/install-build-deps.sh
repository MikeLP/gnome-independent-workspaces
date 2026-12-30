#!/usr/bin/env bash
# Install what building mutter and gnome-shell needs: the build dependencies of the
# distribution's own mutter and gnome-shell packages, plus git, meson, ninja, gcc and sassc.
# The build containers (Containerfile.<distro>) run this; for a build without containers
# (./build.sh --native) run it on your system: it installs system-wide, with sudo, after
# showing what it will do. Not needed for the default container build.
#
#   scripts/install-build-deps.sh         show the plan, ask, install
#   scripts/install-build-deps.sh --yes   install without asking
#
# The packages it adds are listed in
# ~/.local/share/gnome-independent-workspaces/build-deps-installed.txt, so that they can be
# removed later: see "Build without containers" in README.md (uninstall.sh prints the commands).
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
RECORD="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-independent-workspaces/build-deps-installed.txt"

# shellcheck source=/dev/null
distro=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
[ -n "${DISTRO:-}" ] && distro=$DISTRO
SUDO=sudo
[ "$(id -u)" = 0 ] && SUDO=

# Ubuntu: apt-get build-dep needs deb-src entries. If none are enabled, add them in a file of
# our own (a copy of the system's sources with Types: deb-src); uninstall.sh removes it.
UBUNTU_SRC=/etc/apt/sources.list.d/gnome-independent-workspaces-src.sources

case "$distro" in
fedora-*) installed() { rpm -qa --qf '%{NAME}\n' | sort -u; } ;;
ubuntu-*) installed() { dpkg-query -W -f '${db:Status-Abbrev} ${Package}\n' | awk '/^ii/ {print $2}' | sort -u; } ;;
esac

case "$distro" in
fedora-44|fedora-45)
    plan="  dnf install dnf5-plugins git meson ninja-build gcc sassc xcb-util-devel
  dnf builddep mutter gnome-shell   (with the fedora-source and updates-source repos)"
    run() {
        $SUDO dnf -y install dnf5-plugins git meson ninja-build gcc sassc xcb-util-devel
        $SUDO dnf -y builddep --enablerepo=fedora-source --enablerepo=updates-source \
            mutter gnome-shell
    }
    ;;
ubuntu-26.04|ubuntu-26.10)
    need_src=
    if ! grep -qsE '^(Types:.*deb-src|deb-src )' /etc/apt/sources.list.d/*.sources \
        /etc/apt/sources.list.d/*.list /etc/apt/sources.list; then
        need_src=1
    fi
    plan="${need_src:+  add $UBUNTU_SRC (deb-src entries, needed by apt-get build-dep)
}  apt-get update
  apt-get install git meson ninja-build gcc g++ sassc libxcb-util-dev ca-certificates
  apt-get build-dep mutter gnome-shell"
    run() {
        if [ -n "$need_src" ]; then
            sed 's/^Types: deb$/Types: deb-src/' /etc/apt/sources.list.d/ubuntu.sources |
                $SUDO tee "$UBUNTU_SRC" >/dev/null
        fi
        $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update
        $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
            ca-certificates git meson ninja-build gcc g++ sassc libxcb-util-dev
        $SUDO env DEBIAN_FRONTEND=noninteractive apt-get build-dep -y mutter gnome-shell
    }
    ;;
*)
    echo "install-build-deps: unsupported system $distro (supported: $(cd "$HERE" &&
        ls Containerfile.* | sed 's/^Containerfile\.//' | paste -sd' '))" >&2
    exit 1
    ;;
esac

echo "Build dependencies for $distro, installed system-wide${SUDO:+ with sudo}:"
echo "$plan"
if [ "${1:-}" != --yes ]; then
    printf 'This adds a few hundred development packages (about 1-2 GB). Continue? [y/N] '
    read -r answer
    case "$answer" in [yY]*) ;; *) echo "nothing installed"; exit 1 ;; esac
fi
before=$(installed)
run
mkdir -p "$(dirname "$RECORD")"
{ cat "$RECORD" 2>/dev/null || true; comm -13 <(echo "$before") <(installed); } | sort -u >"$RECORD.new"
mv "$RECORD.new" "$RECORD"
echo "build dependencies installed; the packages added are listed in $RECORD"
