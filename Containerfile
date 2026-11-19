# Build environment for patched mutter + gnome-shell (Fedora 45, GNOME 51).
# Used by build.sh; nothing from here is installed on the host.
FROM registry.fedoraproject.org/fedora:45

RUN dnf -y install dnf5-plugins git meson ninja-build gcc sassc xcb-util-devel && \
    dnf -y builddep --enablerepo=fedora-source --enablerepo=updates-source mutter gnome-shell && \
    dnf clean all
