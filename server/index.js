import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

const app = express();
const httpServer = createServer(app);
const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
const io = new Server(httpServer, {
  cors: { origin: clientUrl, methods: ['GET', 'POST'] }
});

app.use(cors());
app.get('/health', (_req, res) => res.json({ ok: true }));

const rooms = new Map();

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      users: new Map(),
      videoId: null,
      isPlaying: false,
      currentTime: 0,
      lastUpdate: Date.now(),
      queue: [],
      messages: []
    });
  }
  return rooms.get(roomId);
}

function getRoomCurrentTime(room) {
  if (room.isPlaying) {
    return room.currentTime + (Date.now() - room.lastUpdate) / 1000;
  }
  return room.currentTime;
}

async function fetchVideoTitle(videoId) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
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
  if (room.queue.length === 0) {
    room.videoId = null;
    room.isPlaying = false;
    room.currentTime = 0;
    io.to(roomId).emit('video-change', { videoId: null });
    return;
  }
  const next = room.queue.shift();
  room.videoId = next.videoId;
  room.isPlaying = false;
  room.currentTime = 0;
  room.lastUpdate = Date.now();
  io.to(roomId).emit('video-change', { videoId: next.videoId });
  io.to(roomId).emit('queue-updated', { queue: room.queue });
}

// Limpieza periódica de salas vacías (por si acaso algún socket se fue sin cleanup)
setInterval(() => {
  for (const [roomId, room] of rooms.entries()) {
    if (room.users.size === 0) {
      rooms.delete(roomId);
    }
  }
}, 60_000);

// Graceful shutdown — Railway manda SIGTERM antes de matar el proceso
function shutdown(signal) {
  console.log(`${signal} recibido, cerrando servidor...`);
  httpServer.close(() => {
    console.log('HTTP server cerrado');
    process.exit(0);
  });
  // Si no cierra en 10s, forzar salida
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

// Evita que errores no capturados maten el proceso
process.on('unhandledRejection', (err) => {
  console.error('unhandledRejection:', err);
});
process.on('uncaughtException', (err) => {
  console.error('uncaughtException:', err);
});

io.on('connection', (socket) => {
  let currentRoom = null;
  let username = null;

  const guard = (fn) => (...args) => {
    try {
      const result = fn(...args);
      if (result instanceof Promise) result.catch(err => console.error('socket handler error:', err));
    } catch (err) {
      console.error('socket handler error:', err);
    }
  };

  socket.on('join-room', guard(({ roomId, name }) => {
    currentRoom = roomId;
    username = name;
    socket.join(roomId);

    const room = getRoom(roomId);
    room.users.set(socket.id, name);

    socket.emit('room-state', {
      videoId: room.videoId,
      isPlaying: room.isPlaying,
      currentTime: getRoomCurrentTime(room),
      users: Array.from(room.users.values()),
      queue: room.queue,
      messages: room.messages
    });

    socket.to(roomId).emit('user-joined', {
      name,
      users: Array.from(room.users.values())
    });
  }));

  socket.on('video-change', guard(({ videoId }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    room.videoId = videoId;
    room.isPlaying = false;
    room.currentTime = 0;
    room.lastUpdate = Date.now();
    io.to(currentRoom).emit('video-change', { videoId });
  }));

  socket.on('add-to-queue', guard(async ({ videoId, title: providedTitle }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    const title = providedTitle || await fetchVideoTitle(videoId);
    const item = { videoId, title, addedBy: username };

    if (!room.videoId) {
      room.videoId = videoId;
      room.isPlaying = false;
      room.currentTime = 0;
      room.lastUpdate = Date.now();
      io.to(currentRoom).emit('video-change', { videoId });
    } else {
      room.queue.push(item);
      io.to(currentRoom).emit('queue-updated', { queue: room.queue });
    }
  }));

  socket.on('skip-video', guard(() => {
    if (!currentRoom) return;
    playNext(currentRoom, getRoom(currentRoom));
  }));

  socket.on('video-ended', guard(() => {
    if (!currentRoom) return;
    playNext(currentRoom, getRoom(currentRoom));
  }));

  socket.on('remove-from-queue', guard(({ index }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    if (index < 0 || index >= room.queue.length) return;
    room.queue.splice(index, 1);
    io.to(currentRoom).emit('queue-updated', { queue: room.queue });
  }));

  socket.on('play', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    room.isPlaying = true;
    room.currentTime = currentTime;
    room.lastUpdate = Date.now();
    socket.to(currentRoom).emit('play', { currentTime });
  }));

  socket.on('pause', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    room.isPlaying = false;
    room.currentTime = currentTime;
    room.lastUpdate = Date.now();
    socket.to(currentRoom).emit('pause', { currentTime });
  }));

  socket.on('seek', guard(({ currentTime }) => {
    if (!currentRoom) return;
    const room = getRoom(currentRoom);
    room.currentTime = currentTime;
    room.lastUpdate = Date.now();
    socket.to(currentRoom).emit('seek', { currentTime });
  }));

  socket.on('chat-message', guard(({ message, type, url }) => {
    if (!currentRoom) return;
    if (type === 'text' && !message?.trim()) return;
    const room = getRoom(currentRoom);
    const msg = {
      name: username,
      message: type === 'text' ? message.trim() : '',
      type: type || 'text',
      url: url || null,
      timestamp: Date.now()
    };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(currentRoom).emit('chat-message', msg);
  }));

  socket.on('leave-room', guard(() => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    room.users.delete(socket.id);
    const users = Array.from(room.users.values());
    socket.to(roomId).emit('user-left', { name: username, users });
    socket.leave(roomId);
    currentRoom = null;
    if (room.users.size === 0) rooms.delete(roomId);
  }));

  socket.on('disconnect', guard(() => {
    if (!currentRoom) return;
    const roomId = currentRoom;
    const room = getRoom(roomId);
    room.users.delete(socket.id);
    const users = Array.from(room.users.values());
    io.to(roomId).emit('user-left', { name: username, users });
    if (room.users.size === 0) rooms.delete(roomId);
    currentRoom = null;
  }));
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => console.log(`Server on http://localhost:${PORT}`));
