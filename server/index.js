import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { registerIptv, getChannelName, describeEpisode } from './iptv.js';

const app = express();
const httpServer = createServer(app);
const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  ...(process.env.CLIENT_URL || '').split(',').map(u => u.trim().replace(/\/$/, '')).filter(Boolean),
]);

const io = new Server(httpServer, {
  cors: {
    // null origin = Electron app empaquetada (file://), siempre permitida
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.has(origin)),
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 6 * 1024 * 1024, // 6MB — cubre imágenes (2MB → ~2.7MB base64) y voz (hasta 5MB)
});

app.use(cors());
app.get('/health', (_req, res) => res.json({ ok: true }));
registerIptv(app, { roomExists: (id) => rooms.has(id) });

const rooms = new Map();
const MAX_QUEUE = 50;
const MAX_MSG_LEN = 500;
const MAX_MEDIA_SIZE = 5_000_000;
const MAX_AVATAR_LEN = 250_000; // el cliente redimensiona/comprime antes de subir
const SYNC_COOLDOWN = 100; // ms entre eventos play/pause/seek por socket
const ALLOWED_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎵', '🏳️‍🌈', '🤮']);
const ALLOWED_MSG_TYPES = new Set(['text', 'gif', 'image', 'voice']);
const ALLOWED_EFFECTS = new Set(['semen', 'sonido']);
const ALLOWED_SOUNDS = new Set([
  'screaming_man',
  'chupame_el_pito',
  'gato_riendo',
  'tu_que_ves_putito',
  'los_marcianos_bebe',
  'comiendo_mortadela',
  'llego_llego',
  'la_tuya',
  'door_knocking',
  'que_dificil',
  'cucu',
]); // debe reflejar client/src/sounds.js
const EFFECT_COOLDOWN = 3000; // ms entre efectos por sala, para no saturar a todos
const VALID_PLATFORMS = new Set(['youtube', 'twitch-live', 'twitch-vod', 'kick-live', 'iptv-live', 'iptv-vod', 'iptv-episode']);
const IPTV_PLATFORMS = new Set(['iptv-live', 'iptv-vod', 'iptv-episode']);

const pad2 = (n) => String(n ?? '').padStart(2, '0');
function episodeTitle(meta) {
  return `${meta.seriesName} · T${pad2(meta.season)}E${pad2(meta.episode)} — ${meta.episodeTitle}`.slice(0, 200);
}

// Cambia lo que se reproduce en la sala y avisa a todos. Para IPTV la sala
// arranca "reproduciendo" desde 0: cada cliente se alinea al cargar pidiendo
// sync-request, así nadie depende de quién le dio play primero.
function setNowPlaying(roomId, room, { videoId, platform, title = null, meta = null }) {
  room.iptvBuffering?.clear();
  room.resumeAfterBuffering = false;
  room.videoId = videoId;
  room.platform = platform;
  room.title = title;
  room.meta = meta;
  room.isPlaying = IPTV_PLATFORMS.has(platform);
  room.currentTime = 0;
  room.lastUpdate = Date.now();
  room.videoEndProcessed = false;
  io.to(roomId).emit('video-change', { videoId, platform, title, meta });
}

async function playEpisode(roomId, room, seriesId, videoId) {
  const episodeId = String(videoId).split('.')[0];
  const meta = await describeEpisode(seriesId, episodeId);
  if (!rooms.has(roomId)) return;
  setNowPlaying(roomId, room, {
    videoId,
    platform: 'iptv-episode',
    title: meta ? episodeTitle(meta) : 'Episodio',
    meta: meta ? { kind: 'episode', ...meta } : null,
  });
}

function sanitizeAvatar(avatar) {
  if (typeof avatar !== 'string') return null;
  if (!avatar.startsWith('data:image/')) return null;
  if (avatar.length > MAX_AVATAR_LEN) return null;
  return avatar;
}

// Solo devuelve — nunca crea. La creación ocurre únicamente en join-room.
function getRoom(roomId) {
  return rooms.get(roomId);
}

function findSocketId(room, targetName) {
  for (const [sid, uname] of room.users) {
    if (uname === targetName) return sid;
  }
  return null;
}

function getRoomCurrentTime(room) {
  if (room.isPlaying) {
    return room.currentTime + (Date.now() - room.lastUpdate) / 1000;
  }
  return room.currentTime;
}

function finishIptvBuffering(roomId, room, socketId) {
  if (!room.iptvBuffering?.delete(socketId)) return;
  if (room.iptvBuffering.size > 0 || !room.resumeAfterBuffering) return;
  if (!IPTV_PLATFORMS.has(room.platform)) return;

  room.resumeAfterBuffering = false;
  room.isPlaying = true;
  room.lastUpdate = Date.now();
  io.to(roomId).emit('iptv-resume', { currentTime: room.currentTime });
  console.log(`[${roomId}] IPTV recuperado; la sala reanuda en ${room.currentTime.toFixed(1)}s`);
}

async function fetchVideoTitle(videoId) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timeout);
    const data = await res.json();
    return data.title;
  } catch {
    return null;
  }
}

function playNext(roomId, room) {
  room.videoEndProcessed = false;
  if (room.queue.length === 0) {
    room.videoId = null;
    room.title = null;
    room.meta = null;
    room.isPlaying = false;
    room.currentTime = 0;
    room.iptvBuffering?.clear();
    room.resumeAfterBuffering = false;
    io.to(roomId).emit('video-change', { videoId: null });
    return;
  }
  const next = room.queue.shift();
  setNowPlaying(roomId, room, { videoId: next.videoId, platform: 'youtube', title: next.title || null });
  io.to(roomId).emit('queue-updated', { queue: room.queue });
}

setInterval(() => {
  for (const [roomId, room] of rooms.entries()) {
    if (room.users.size === 0) rooms.delete(roomId);
  }
}, 60_000);

function shutdown(signal) {
  console.log(`${signal} recibido, cerrando servidor...`);
  io.disconnectSockets(true);
  httpServer.close(() => {
    console.log('HTTP server cerrado');
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (err) => console.error('unhandledRejection:', err));
process.on('uncaughtException', (err) => console.error('uncaughtException:', err));

io.on('connection', (socket) => {
  let currentRoom = null;
  let username = null;

  // Rate limit por socket para eventos de sincronización
  const lastSync = { play: 0, pause: 0, seek: 0 };

  const guard = (fn) => (...args) => {
    try {
      const result = fn(...args);
      if (result instanceof Promise) result.catch(err => console.error('socket handler error:', err));
    } catch (err) {
      console.error('socket handler error:', err);
    }
  };

  socket.on('join-room', guard(({ roomId, name, avatar }) => {
    if (typeof roomId !== 'string' || typeof name !== 'string') return;
    currentRoom = roomId;
    username = name.slice(0, 30);
    socket.join(roomId);

    // La sala se crea aquí y solo aquí
    if (!rooms.has(roomId)) {
      rooms.set(roomId, {
        users: new Map(),
        videoId: null,
        platform: 'youtube',
        title: null,
        meta: null,
        isPlaying: false,
        currentTime: 0,
        lastUpdate: Date.now(),
        queue: [],
        messages: [],
        nextMsgId: 0,
        chess: null,
        voice: new Set(),
        avatars: new Map(),
        videoEndProcessed: false,
        iptvBuffering: new Set(),
        resumeAfterBuffering: false
      });
    }
    const room = rooms.get(roomId);

    // Reconexión: ya había un socket con este mismo nombre en la sala (típico tras
    // un corte de red breve — el cliente reconecta con un socket.id nuevo antes de
    // que el viejo expire por pingTimeout). Reemplazamos la entrada vieja al toque
    // en vez de dejar ambas convivir, para no duplicar al usuario en el lobby ni
    // disparar un "user-left" falso cuando el viejo socket finalmente muera.
    const staleSocketId = findSocketId(room, username);
    const isReconnect = !!staleSocketId && staleSocketId !== socket.id;
    if (isReconnect) {
      console.log(`[${roomId}] ${username} reconectó (socket ${staleSocketId} -> ${socket.id})`);
      finishIptvBuffering(roomId, room, staleSocketId);
      room.users.delete(staleSocketId);
      io.sockets.sockets.get(staleSocketId)?.disconnect(true);
    }

    room.users.set(socket.id, username);

    const cleanAvatar = sanitizeAvatar(avatar);
    if (cleanAvatar) room.avatars.set(username, cleanAvatar);
    else room.avatars.delete(username);

    socket.emit('room-state', {
      videoId: room.videoId,
      platform: room.platform,
      title: room.title,
      meta: room.meta,
      isPlaying: room.isPlaying,
      currentTime: getRoomCurrentTime(room),
      users: Array.from(room.users.values()),
      queue: room.queue,
      messages: room.messages,
      avatars: Object.fromEntries(room.avatars)
    });

    if (!isReconnect) {
      socket.to(roomId).emit('user-joined', {
        name: username,
        avatar: room.avatars.get(username) || null,
        users: Array.from(room.users.values())
      });
    }
  }));

  socket.on('update-avatar', guard(({ avatar }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    const cleanAvatar = sanitizeAvatar(avatar);
    if (cleanAvatar) room.avatars.set(username, cleanAvatar);
    else room.avatars.delete(username);
    io.to(currentRoom).emit('avatar-updated', { name: username, avatar: cleanAvatar });
  }));

  socket.on('video-change', guard(async ({ videoId, platform = 'youtube', title: clientTitle, seriesId }) => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    if (!room) return;
    if (typeof videoId !== 'string' && typeof videoId !== 'number') return;
    videoId = String(videoId);
    if (!VALID_PLATFORMS.has(platform)) platform = 'youtube';
    if (platform === 'iptv-live' && !/^\d{1,10}$/.test(videoId)) return;
    if ((platform === 'iptv-vod' || platform === 'iptv-episode') && !/^\d{1,10}\.[a-zA-Z0-9]{1,5}$/.test(videoId)) return;

    // Episodio de una serie conocida: el servidor arma los metadatos y sabe cuál sigue
    if (platform === 'iptv-episode' && seriesId != null && /^\d{1,10}$/.test(String(seriesId))) {
      await playEpisode(roomId, room, String(seriesId), videoId);
      return;
    }

    let title = null;
    let meta = null;
    if (platform === 'youtube') {
      title = await fetchVideoTitle(videoId);
      if (!currentRoom || currentRoom !== roomId) return; // usuario salió durante el fetch
    } else if (platform === 'twitch-live' || platform === 'kick-live') {
      title = videoId; // el channel name es el identificador
    } else if (platform === 'twitch-vod') {
      title = `VOD ${videoId}`;
    } else if (platform === 'iptv-live') {
      title = await getChannelName(videoId);
      if (!currentRoom || currentRoom !== roomId) return;
      meta = { kind: 'live' };
    } else {
      // el nombre viene del catálogo que el cliente ya mostró; aquí solo se sanea
      title = (typeof clientTitle === 'string' && clientTitle.trim())
        ? clientTitle.trim().slice(0, 150)
        : (platform === 'iptv-vod' ? 'Película' : 'Episodio');
      meta = { kind: platform === 'iptv-vod' ? 'movie' : 'episode' };
    }

    setNowPlaying(roomId, room, { videoId, platform, title, meta });
  }));

  // Saltar al siguiente episodio a mano (botón del indicador "Reproduciendo")
  socket.on('iptv-next-episode', guard(async () => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    if (!room || room.platform !== 'iptv-episode' || !room.meta?.next) return;
    const now = Date.now();
    if (room.lastNextEpisode && now - room.lastNextEpisode < 2000) return; // doble clic de varios
    room.lastNextEpisode = now;
    await playEpisode(roomId, room, room.meta.seriesId, room.meta.next.videoId);
  }));

  // El cliente pregunta dónde va la sala (al cargar un video o periódicamente
  // para corregir el desfase). Responde por ack, sin difundir nada.
  socket.on('sync-request', guard((cb) => {
    if (typeof cb !== 'function') return;
    const room = currentRoom && getRoom(currentRoom);
    if (!room) return cb(null);
    cb({ videoId: room.videoId, isPlaying: room.isPlaying, currentTime: getRoomCurrentTime(room) });
  }));

  // Un <video> puede seguir marcado como "playing" aunque ya no reciba bytes.
  // El primer cliente que confirma el atasco congela el reloj de toda la sala;
  // cuando todos los clientes atascados vuelven a tener búfer, se reanuda.
  socket.on('iptv-buffering', guard(({ videoId, currentTime }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || !IPTV_PLATFORMS.has(room.platform)) return;
    if (String(videoId) !== String(room.videoId)) return;
    if (room.iptvBuffering.has(socket.id)) return;
    if (!room.isPlaying && !room.resumeAfterBuffering) return;

    room.iptvBuffering.add(socket.id);
    if (!room.isPlaying) return; // otro cliente ya congeló la sala

    const serverTime = getRoomCurrentTime(room);
    const reportedTime = Number(currentTime);
    const closeToRoom = Number.isFinite(reportedTime) && reportedTime >= 0 && Math.abs(reportedTime - serverTime) <= 20;
    room.currentTime = room.platform === 'iptv-live'
      ? 0
      : (closeToRoom ? Math.min(serverTime, reportedTime) : serverTime);
    room.lastUpdate = Date.now();
    room.isPlaying = false;
    room.resumeAfterBuffering = true;

    io.to(currentRoom).emit('iptv-buffering', {
      currentTime: room.currentTime,
      name: username,
    });
    console.warn(`[${currentRoom}] IPTV sin datos para ${username}; sala congelada en ${room.currentTime.toFixed(1)}s`);
  }));

  socket.on('iptv-ready', guard(({ videoId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || String(videoId) !== String(room.videoId)) return;
    finishIptvBuffering(currentRoom, room, socket.id);
  }));

  socket.on('add-to-queue', guard(async ({ videoId, title: providedTitle }) => {
    if (!currentRoom) return;
    const roomId = currentRoom;

    const title = providedTitle || await fetchVideoTitle(videoId);

    // Re-validar después del await — el usuario pudo haberse ido
    if (!currentRoom || currentRoom !== roomId) return;
    const room = getRoom(roomId);
    if (!room || !room.users.has(socket.id)) return;
    if (room.queue.length >= MAX_QUEUE) return;

    const item = { videoId, title, addedBy: username };

    if (!room.videoId) {
      setNowPlaying(roomId, room, { videoId, platform: 'youtube', title });
    } else {
      room.queue.push(item);
      io.to(roomId).emit('queue-updated', { queue: room.queue });
    }
  }));

  socket.on('skip-video', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    playNext(currentRoom, room);
  }));

  socket.on('video-ended', guard((payload) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    // Un aviso atrasado de un cliente lento no debe saltarse el video que ya sigue
    if (payload?.videoId != null && String(payload.videoId) !== String(room.videoId)) return;
    // Cada cliente en la sala reporta el fin del video por su cuenta (cada uno
    // corre su propio reproductor de YouTube) — sin esta bandera, dos personas
    // escuchando disparan dos 'video-ended' casi simultáneos y playNext avanza
    // la cola dos veces, saltándose la siguiente canción.
    if (room.videoEndProcessed) return;
    room.videoEndProcessed = true;
    // Serie: sigue el próximo episodio. Si era el último, cae a la cola normal.
    if (room.platform === 'iptv-episode' && room.meta?.next) {
      return playEpisode(currentRoom, room, room.meta.seriesId, room.meta.next.videoId);
    }
    if (IPTV_PLATFORMS.has(room.platform)) {
      room.isPlaying = false;
      room.currentTime = 0;
      room.iptvBuffering?.clear();
      room.resumeAfterBuffering = false;
      if (room.queue.length === 0) return;
    }
    playNext(currentRoom, room);
  }));

  socket.on('typing', guard(() => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('typing', { name: username });
  }));

  socket.on('stop-typing', guard(() => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('stop-typing', { name: username });
  }));

  socket.on('remove-from-queue', guard(({ index }) => {
    if (!currentRoom) return;
    if (typeof index !== 'number') return;
    const room = getRoom(currentRoom);
    if (!room) return;
    if (index < 0 || index >= room.queue.length) return;
    room.queue.splice(index, 1);
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('reorder-queue', guard(({ from, to }) => {
    if (!currentRoom) return;
    if (typeof from !== 'number' || typeof to !== 'number') return;
    const room = getRoom(currentRoom);
    if (!room) return;
    if (from < 0 || from >= room.queue.length || to < 0 || to >= room.queue.length) return;
    const [item] = room.queue.splice(from, 1);
    room.queue.splice(to, 0, item);
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('add-playlist', guard(({ items }) => {
    if (!currentRoom) return;
    if (!Array.isArray(items) || items.length === 0) return;
    const room = getRoom(currentRoom);
    if (!room) return;

    const sanitized = items
      .filter(it => it && typeof it.videoId === 'string' && it.videoId.length === 11)
      .map(it => ({ videoId: it.videoId, title: String(it.title || it.videoId).slice(0, 200), addedBy: username }));

    if (sanitized.length === 0) return;

    if (!room.videoId) {
      const first = sanitized.shift();
      setNowPlaying(currentRoom, room, { videoId: first.videoId, platform: 'youtube', title: first.title });
    }

    const remaining = MAX_QUEUE - room.queue.length;
    room.queue.push(...sanitized.slice(0, remaining));
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('play', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const now = Date.now();
    if (now - lastSync.play < SYNC_COOLDOWN) return;
    lastSync.play = now;
    const room = getRoom(currentRoom);
    if (!room) return;
    if (IPTV_PLATFORMS.has(room.platform) && room.iptvBuffering?.size > 0) {
      room.resumeAfterBuffering = true;
      if (Number.isFinite(Number(currentTime)) && Number(currentTime) >= 0) room.currentTime = Number(currentTime);
      room.lastUpdate = now;
      return;
    }
    room.resumeAfterBuffering = false;
    room.isPlaying = true;
    room.currentTime = currentTime;
    room.lastUpdate = now;
    socket.to(currentRoom).emit('play', { currentTime });
  }));

  socket.on('pause', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const now = Date.now();
    if (now - lastSync.pause < SYNC_COOLDOWN) return;
    lastSync.pause = now;
    const room = getRoom(currentRoom);
    if (!room) return;
    if (IPTV_PLATFORMS.has(room.platform)) room.resumeAfterBuffering = false;
    room.isPlaying = false;
    room.currentTime = currentTime;
    room.lastUpdate = now;
    socket.to(currentRoom).emit('pause', { currentTime });
  }));

  socket.on('seek', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const now = Date.now();
    if (now - lastSync.seek < SYNC_COOLDOWN) return;
    lastSync.seek = now;
    const room = getRoom(currentRoom);
    if (!room) return;
    room.currentTime = currentTime;
    room.lastUpdate = now;
    socket.to(currentRoom).emit('seek', { currentTime });
  }));

  socket.on('clear-queue', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    room.queue = [];
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('shuffle-queue', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    for (let i = room.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [room.queue[i], room.queue[j]] = [room.queue[j], room.queue[i]];
    }
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('chat-message', guard(({ message, type, url, replyTo }) => {
    if (!currentRoom) return;
    if (typeof type !== 'string' || !ALLOWED_MSG_TYPES.has(type)) return;
    if (type === 'text') {
      if (typeof message !== 'string' || !message.trim()) return;
      if (message.length > MAX_MSG_LEN) return;
    }
    if ((type === 'image' || type === 'voice' || type === 'gif') && typeof url !== 'string') return;
    if ((type === 'image' || type === 'voice') && url.length > MAX_MEDIA_SIZE) return;
    const room = getRoom(currentRoom);
    if (!room) return;

    let sanitizedReply = null;
    if (replyTo && typeof replyTo === 'object') {
      sanitizedReply = {
        name: typeof replyTo.name === 'string' ? replyTo.name.slice(0, 30) : '',
        message: typeof replyTo.message === 'string' ? replyTo.message.slice(0, 200) : '',
        type: typeof replyTo.type === 'string' ? replyTo.type : 'text',
      };
    }

    const msg = {
      id: room.nextMsgId++,
      name: username,
      message: type === 'text' ? message.trim() : '',
      type: type,
      url: url || null,
      replyTo: sanitizedReply,
      timestamp: Date.now(),
      reactions: {}
    };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(currentRoom).emit('chat-message', msg);
  }));

  socket.on('trigger-effect', guard(({ effect, sound }) => {
    if (!currentRoom) return;
    if (typeof effect !== 'string' || !ALLOWED_EFFECTS.has(effect)) return;
    if (effect === 'sonido') {
      if (typeof sound !== 'string' || !ALLOWED_SOUNDS.has(sound)) return;
    }
    const room = getRoom(currentRoom);
    if (!room) return;
    const now = Date.now();
    if (room.lastEffect && now - room.lastEffect < EFFECT_COOLDOWN) return;
    room.lastEffect = now;
    io.to(currentRoom).emit('play-effect', effect === 'sonido'
      ? { effect, sound, name: username }
      : { effect, name: username });
  }));

  socket.on('react-message', guard(({ msgId, emoji }) => {
    if (!currentRoom) return;
    if (typeof msgId !== 'number' || typeof emoji !== 'string') return;
    if (!ALLOWED_REACTIONS.has(emoji)) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    const msg = room.messages.find(m => m.id === msgId);
    if (!msg) return;
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
    const idx = msg.reactions[emoji].indexOf(username);
    if (idx === -1) {
      msg.reactions[emoji].push(username);
    } else {
      msg.reactions[emoji].splice(idx, 1);
      if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
    }
    io.to(currentRoom).emit('reactions-updated', { msgId, reactions: msg.reactions });
  }));

  // ── Voice / WebRTC signaling ───────────────────────────────────────────────

  socket.on('voice-join', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    room.voice.add(username);
    const others = Array.from(room.voice).filter(u => u !== username);
    socket.emit('voice-users', { users: others });
    socket.to(currentRoom).emit('voice-joined', { name: username });
  }));

  socket.on('voice-leave', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    room.voice.delete(username);
    io.to(currentRoom).emit('voice-left', { name: username });
  }));

  socket.on('webrtc-offer', guard(({ to, offer }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    const sid = findSocketId(room, to);
    if (sid) io.to(sid).emit('webrtc-offer', { from: username, offer });
  }));

  socket.on('webrtc-answer', guard(({ to, answer }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    const sid = findSocketId(room, to);
    if (sid) io.to(sid).emit('webrtc-answer', { from: username, answer });
  }));

  socket.on('webrtc-ice', guard(({ to, candidate }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    const sid = findSocketId(room, to);
    if (sid) io.to(sid).emit('webrtc-ice', { from: username, candidate });
  }));

  // ── Chess ──────────────────────────────────────────────────────────────────

  function cleanupChess(room, roomId) {
    if (!room.chess) return;
    const c = room.chess;
    const isPlayer = username === c.white || username === c.black;
    if (!isPlayer && c.status !== 'pending') return;
    if (c.status === 'active') {
      const w = username === c.white ? c.black : c.white;
      io.to(roomId).emit('chess-end', { reason: 'disconnect', winner: w });
    } else if (c.status === 'pending' && c.white === username) {
      io.to(roomId).emit('chess-declined', { inviteId: c.inviteId });
    }
    room.chess = null;
  }

  socket.on('chess-invite', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room) return;
    if (room.users.size < 2) return;
    if (room.chess) return;

    const inviteId = room.nextMsgId++;
    room.chess = { status: 'pending', white: username, inviteId };

    const msg = { id: inviteId, name: username, type: 'chess-invite', inviteId, timestamp: Date.now(), reactions: {} };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(currentRoom).emit('chat-message', msg);
  }));

  socket.on('chess-accept', guard(({ inviteId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || !room.chess) return;
    if (room.chess.status !== 'pending') return;
    if (room.chess.inviteId !== inviteId) return;
    if (room.chess.white === username) return;

    room.chess.status = 'active';
    room.chess.black = username;
    io.to(currentRoom).emit('chess-start', { white: room.chess.white, black: username, inviteId });
  }));

  socket.on('chess-decline', guard(({ inviteId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || !room.chess) return;
    if (room.chess.inviteId !== inviteId) return;
    if (room.chess.white === username) return;

    room.chess = null;
    io.to(currentRoom).emit('chess-declined', { inviteId });
  }));

  socket.on('chess-move', guard(({ fen }) => {
    if (!currentRoom) return;
    if (typeof fen !== 'string' || fen.length > 200) return;
    const room = getRoom(currentRoom);
    if (!room || !room.chess || room.chess.status !== 'active') return;
    if (username !== room.chess.white && username !== room.chess.black) return;
    io.to(currentRoom).emit('chess-move', { fen });
  }));

  socket.on('chess-resign', guard(() => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || !room.chess || room.chess.status !== 'active') return;
    if (username !== room.chess.white && username !== room.chess.black) return;
    const w = username === room.chess.white ? room.chess.black : room.chess.white;
    room.chess = null;
    io.to(currentRoom).emit('chess-end', { reason: 'resign', winner: w });
  }));

  socket.on('chess-end', guard(({ reason, winner }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (!room || !room.chess || room.chess.status !== 'active') return;
    if (username !== room.chess.white && username !== room.chess.black) return;
    room.chess = null;
    io.to(currentRoom).emit('chess-end', { reason, winner: winner || null });
  }));

  // ───────────────────────────────────────────────────────────────────────────

  socket.on('leave-room', guard(() => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    if (room) {
      finishIptvBuffering(roomId, room, socket.id);
      room.users.delete(socket.id);
      const users = Array.from(room.users.values());
      const stillPresent = users.includes(username);
      // Si el usuario sigue en la sala (reconectó bajo otro socket.id), no tocar
      // su ajedrez/voz ni avisar que se fue — evita el spam de "se unió/salió"
      // y que una reconexión corte una partida activa.
      if (!stillPresent) {
        cleanupChess(room, roomId);
        if (room.voice.has(username)) {
          room.voice.delete(username);
          socket.to(roomId).emit('voice-left', { name: username });
        }
        room.avatars.delete(username);
        socket.to(roomId).emit('user-left', { name: username, users });
      }
      if (room.users.size === 0) rooms.delete(roomId);
    }
    socket.leave(roomId);
    currentRoom = null;
  }));

  socket.on('disconnect', guard(() => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    if (room) {
      finishIptvBuffering(roomId, room, socket.id);
      room.users.delete(socket.id);
      const users = Array.from(room.users.values());
      const stillPresent = users.includes(username);
      // Este socket puede ser el "viejo" de una reconexión que ya fue reemplazado
      // en join-room — si el nombre sigue presente, no tocar ajedrez/voz ni avisar.
      if (!stillPresent) {
        cleanupChess(room, roomId);
        if (room.voice.has(username)) {
          room.voice.delete(username);
          io.to(roomId).emit('voice-left', { name: username });
        }
        room.avatars.delete(username);
        io.to(roomId).emit('user-left', { name: username, users });
      }
      if (room.users.size === 0) rooms.delete(roomId);
    }
    currentRoom = null;
  }));
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => console.log(`Server on http://localhost:${PORT}`));
