# Security Policy

## Supported versions

Only the latest commit on `main` is supported.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private reporting instead:
[Report a vulnerability](https://github.com/Sahecz/Rave/security/advisories/new).

Include a description, steps to reproduce and the impact you expect. We aim to acknowledge reports within 7 days and to ship a fix or mitigation as soon as possible.

## Scope notes

Areas of particular interest: the HLS proxy in `server/iptv.js` (open-proxy / SSRF protections, token handling), Socket.IO input validation and payload sizes, and the Electron preload bridges in `client/electron/`.
