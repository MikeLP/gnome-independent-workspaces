# Security

These patches change how the compositor shows windows and routes input, so a mistake can be a
security problem: for example a window that should be hidden receiving input or showing content,
or input going to the wrong client.

**Report security problems privately**, not in a public issue: use
[Report a vulnerability](https://github.com/MikeLP/gnome-independent-workspaces/security/advisories/new)
(the repository's Security tab). Please include the release or commit, the system, and how to
reproduce it.

Only the latest release and `main` get fixes. If the problem is in GNOME itself (it also happens
in the stock GNOME session), report it to GNOME:
[mutter](https://gitlab.gnome.org/GNOME/mutter/-/issues) or
[gnome-shell](https://gitlab.gnome.org/GNOME/gnome-shell/-/issues), marking the issue confidential.
