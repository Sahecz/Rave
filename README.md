# Rave

**Self-hostable, open-source watch parties.** Create a room, share the link, and watch YouTube, Twitch, Kick or your own HLS streams in perfect sync with friends — with chat, voice, reactions and a shared queue.

[![CI](https://github.com/Sahecz/Rave/actions/workflows/ci.yml/badge.svg)](https://github.com/Sahecz/Rave/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Live demo: https://rave-flax.vercel.app

> _Leer en español: [abajo](#español)._

## Why Rave?

Most watch-party tools are closed, browser-extension-only, or tied to a single platform. Rave is a small, readable codebase (≈5k LOC) you can run yourself on a free tier in minutes:

- **No accounts, no tracking.** Rooms live in memory and disappear when empty.
- **One server, any client.** Web (Vite + React), desktop (Electron), same Socket.IO protocol.
- **Bring your own sources.** API keys and stream credentials stay in your environment variables, never in the browser.

## Features

| Area | What you get |
| --- | --- |
| Synced playback | Play / pause / seek / skip broadcast to the room, drift correction and `sync-request` for late joiners |
| Sources | YouTube (search + playlists), Twitch, Kick, HLS live / VOD via a server-side proxy |
| Queue | Add, remove, reorder, shuffle, auto-advance, "next episode" for series |
| Social | Chat with images, GIFs (GIPHY), voice notes, reactions, typing indicators, avatars, sound effects |
| Voice | Peer-to-peer voice chat (WebRTC, server only relays signaling) |
| Extras | In-room chess with invites |

## Architecture

```
client/  React 18 + Vite web app, also packaged with Electron
  src/pages/RoomPage.jsx   room state + socket wiring
  src/hooks/               useVoiceChat (WebRTC), useIptvSync (HLS sync)
server/  Node.js + Express + Socket.IO
  index.js                 rooms, playback sync, queue, chat, chess, WebRTC signaling
  iptv.js                  optional HLS proxy with caching and tokenized segment URLs
```

The server is the single source of truth for each room's state (current video, time, queue, users). Clients send intents (`play`, `seek`, `add-to-queue`…) and the server broadcasts the result.

## Quick start

Requirements: Node.js 20+.

```bash
git clone https://github.com/Sahecz/Rave.git
cd Rave

# server
cd server
cp .env.example .env      # adjust if needed
npm install
npm run dev               # http://localhost:3001

# client (new terminal)
cd client
cp .env.example .env      # add optional API keys
npm install
npm run dev               # http://localhost:5173
```

Desktop app: `npm run dev:electron` (development) or `npm run build:electron` (installer in `client/release/`).

## Configuration

| Variable | Where | Required | Description |
| --- | --- | --- | --- |
| `PORT` | server | no | Port to listen on (default `3001`) |
| `CLIENT_URL` | server | in prod | Comma-separated allowed origins |
| `XTREAM_URL` / `XTREAM_USER` / `XTREAM_PASS` | server | no | Enables the HLS proxy for a provider **you are licensed to use** |
| `VITE_SERVER_URL` | client | yes | URL of your server |
| `VITE_YOUTUBE_API_KEY` | client | no | YouTube search and playlists |
| `VITE_GIPHY_API_KEY` | client | no | GIF picker |

## Deploy

- **Client:** any static host. `client/vercel.json` is ready for Vercel.
- **Server:** `server/Dockerfile` works on Northflank, Railway, Fly.io, Render or any container host. Health check: `GET /health`.

## Testing

```bash
cd server && npm test     # boots the server and checks HTTP + Socket.IO
cd client && npm run build
```

CI runs both on every push and pull request.

## Responsible use

Rave does not host, index or provide any media. The optional HLS proxy only forwards streams from a provider configured by the person running the server. You are responsible for complying with the terms of the services and content you use.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and look for issues labeled `good first issue`. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Sahecz and Rave contributors.

---

## Español

**Rave** es una app open source y autoalojable para ver videos sincronizados con amigos: YouTube, Twitch, Kick o streams HLS propios, con chat, voz, reacciones y una cola compartida.

1. `cd server && cp .env.example .env && npm install && npm run dev`
2. `cd client && cp .env.example .env && npm install && npm run dev`
3. Abre http://localhost:5173, crea una sala y comparte el link.

Las contribuciones son bienvenidas en español o inglés. Ver [CONTRIBUTING.md](CONTRIBUTING.md).
