import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { io as connect } from 'socket.io-client';

const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['index.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PORT: String(PORT), XTREAM_URL: '', XTREAM_USER: '', XTREAM_PASS: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.stdout.on('data', (d) => { if (String(d).includes('Server on')) resolve(); });
  });
});

after(() => server?.kill());

test('GET /health responds ok', async () => {
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('IPTV is disabled without credentials', async () => {
  const res = await fetch(`${BASE}/iptv/status`);
  assert.deepEqual(await res.json(), { enabled: false });
});

test('a client can open a socket connection', async () => {
  const socket = connect(BASE, { transports: ['websocket'], reconnection: false });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  assert.ok(socket.connected);
  socket.close();
});
