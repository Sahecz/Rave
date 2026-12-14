import { createHash } from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

// Proxy Xtream → HLS. El navegador no puede reproducir directo el stream (host
// http:// sin CORS), así que el servidor lo trae y lo reparte. Las credenciales
// viven solo en variables de entorno y nunca se envían al cliente.
const HOST = (process.env.XTREAM_URL || '').replace(/\/$/, '');
const USER = process.env.XTREAM_USER || '';
const PASS = process.env.XTREAM_PASS || '';
const UA = process.env.XTREAM_UA || 'VLC/3.0.20 LibVLC/3.0.20';

const LIST_TTL = 10 * 60_000;   // lista de canales
const PLAYLIST_TTL = 1_500;     // m3u8 en vivo: todos los viewers comparten una sola petición
const SEGMENT_TTL = 30_000;     // segmentos .ts ya descargados
const TOKEN_TTL = 10 * 60_000;  // vigencia de las URLs permitidas para /iptv/seg
const MAX_SEGMENT_BYTES = 25_000_000;
const FETCH_TIMEOUT = 15_000;
const MEDIA_IDLE_TIMEOUT = 45_000;
const USAGE_LOG_MS = Math.max(60_000, Number(process.env.IPTV_USAGE_LOG_MS) || 5 * 60_000);

export const iptvEnabled = Boolean(HOST && USER && PASS);

let listCache = null; // { at, categories, streams, names: Map<id, name> }
let vodCache = null; // { at, categories, movies }
let seriesCache = null; // { at, categories, series }
const allowedUrls = new Map(); // token → { url, expires, usageKey } — evita que /iptv/seg sea un proxy abierto
const playlistCache = new Map(); // streamId → { at, promise }
const segmentCache = new Map(); // token → { at, promise }
const seriesInfoCache = new Map(); // seriesId → { at, promise }
const SERIES_INFO_TTL = 10 * 60_000;
const egressWindow = new Map(); // contenido → { bytes, requests }
const egressTotal = { live: 0, movie: 0, episode: 0, other: 0 };
let egressWindowStarted = Date.now();

const tokenFor = (url) => createHash('sha1').update(url).digest('hex').slice(0, 20);

function usageType(key) {
  const type = String(key || '').split(':')[0];
  return Object.hasOwn(egressTotal, type) ? type : 'other';
}

function recordEgress(key, bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  const safeKey = String(key || 'other').slice(0, 80);
  const current = egressWindow.get(safeKey) || { bytes: 0, requests: 0 };
  current.bytes += bytes;
  current.requests += 1;
  egressWindow.set(safeKey, current);
  egressTotal[usageType(safeKey)] += bytes;
}

function logEgressUsage() {
  const entries = Array.from(egressWindow.entries());
  if (entries.length === 0) return;
  const bytes = entries.reduce((sum, [, value]) => sum + value.bytes, 0);
  const byType = {};
  for (const [key, value] of entries) {
    const type = usageType(key);
    byType[type] = (byType[type] || 0) + value.bytes;
  }
  const toGb = value => Number((value / 1_000_000_000).toFixed(4));
  const top = entries
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 5)
    .map(([content, value]) => ({ content, gb: toGb(value.bytes), requests: value.requests }));

  console.log(`[iptv-egress] ${JSON.stringify({
    windowMinutes: Number(((Date.now() - egressWindowStarted) / 60_000).toFixed(1)),
    gb: toGb(bytes),
    estimatedRailwayUsd: Number((bytes / 1_000_000_000 * 0.05).toFixed(4)),
    byTypeGb: Object.fromEntries(Object.entries(byType).map(([type, value]) => [type, toGb(value)])),
    cumulativeGb: Object.fromEntries(Object.entries(egressTotal).map(([type, value]) => [type, toGb(value)])),
    top,
  })}`);
  egressWindow.clear();
  egressWindowStarted = Date.now();
}

function allow(url, usageKey) {
  const token = tokenFor(url);
  allowedUrls.set(token, { url, expires: Date.now() + TOKEN_TTL, usageKey });
  return token;
}

async function upstream(url, { signal } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    redirect: 'follow',
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT),
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return res;
}

async function loadList() {
  if (listCache && Date.now() - listCache.at < LIST_TTL) return listCache;
  const api = `${HOST}/player_api.php?username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
  const [cats, streams] = await Promise.all([
    upstream(`${api}&action=get_live_categories`).then(r => r.json()),
    upstream(`${api}&action=get_live_streams`, { signal: AbortSignal.timeout(60_000) }).then(r => r.json()),
  ]);
  const slim = (Array.isArray(streams) ? streams : []).map(s => ({
    id: s.stream_id,
    name: String(s.name || '').slice(0, 120),
    icon: s.stream_icon || '',
    cat: String(s.category_id ?? ''),
  }));
  listCache = {
    at: Date.now(),
    categories: (Array.isArray(cats) ? cats : []).map(c => ({ id: String(c.category_id), name: c.category_name })),
    streams: slim,
    names: new Map(slim.map(s => [String(s.id), s.name])),
  };
  return listCache;
}

export async function getChannelName(id) {
  try {
    const list = await loadList();
    return list.names.get(String(id)) || `Canal ${id}`;
  } catch {
    return `Canal ${id}`;
  }
}

async function loadVodList() {
  if (vodCache && Date.now() - vodCache.at < LIST_TTL) return vodCache;
  const api = `${HOST}/player_api.php?username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
  const [cats, movies] = await Promise.all([
    upstream(`${api}&action=get_vod_categories`).then(r => r.json()),
    upstream(`${api}&action=get_vod_streams`, { signal: AbortSignal.timeout(60_000) }).then(r => r.json()),
  ]);
  vodCache = {
    at: Date.now(),
    categories: (Array.isArray(cats) ? cats : []).map(c => ({ id: String(c.category_id), name: c.category_name })),
    movies: (Array.isArray(movies) ? movies : []).map(m => ({
      id: m.stream_id,
      name: String(m.name || '').slice(0, 150),
      icon: m.stream_icon || '',
      cat: String(m.category_id ?? ''),
      ext: /^[a-z0-9]{1,5}$/i.test(m.container_extension || '') ? m.container_extension : 'mp4',
    })),
  };
  return vodCache;
}

async function loadSeriesList() {
  if (seriesCache && Date.now() - seriesCache.at < LIST_TTL) return seriesCache;
  const api = `${HOST}/player_api.php?username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
  const [cats, series] = await Promise.all([
    upstream(`${api}&action=get_series_categories`).then(r => r.json()),
    upstream(`${api}&action=get_series`, { signal: AbortSignal.timeout(60_000) }).then(r => r.json()),
  ]);
  seriesCache = {
    at: Date.now(),
    categories: (Array.isArray(cats) ? cats : []).map(c => ({ id: String(c.category_id), name: c.category_name })),
    series: (Array.isArray(series) ? series : []).map(s => ({
      id: s.series_id,
      name: String(s.name || '').slice(0, 150),
      cover: s.cover || '',
      cat: String(s.category_id ?? ''),
    })),
  };
  return seriesCache;
}

async function loadSeriesInfo(seriesId) {
  return cached(seriesInfoCache, seriesId, SERIES_INFO_TTL, async () => {
    const api = `${HOST}/player_api.php?username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
    const r = await upstream(`${api}&action=get_series_info&series_id=${encodeURIComponent(seriesId)}`, { signal: AbortSignal.timeout(20_000) });
    const data = await r.json();
    const episodesByseason = data?.episodes || {};
    const seasons = (Array.isArray(data?.seasons) ? data.seasons : [])
      .map(s => ({
        num: s.season_number,
        name: String(s.name || `Temporada ${s.season_number}`).slice(0, 80),
        episodes: (episodesByseason[String(s.season_number)] || []).map(e => ({
          id: e.id,
          num: e.episode_num,
          title: String(e.title || `Episodio ${e.episode_num}`).slice(0, 150),
          ext: /^[a-z0-9]{1,5}$/i.test(e.container_extension || '') ? e.container_extension : 'mp4',
        })),
      }))
      .filter(s => s.episodes.length > 0);
    return {
      name: String(data?.info?.name || '').slice(0, 150),
      cover: data?.info?.cover || '',
      seasons,
    };
  });
}

// Ubica un episodio dentro de su serie y calcula cuál sigue (mismo temporada,
// o el primero de la siguiente). Devuelve null si la serie o el episodio no existen.
export async function describeEpisode(seriesId, episodeId) {
  if (!iptvEnabled || !/^\d{1,10}$/.test(String(seriesId))) return null;
  let info;
  try {
    info = await loadSeriesInfo(String(seriesId));
  } catch {
    return null;
  }
  const seasons = info.seasons || [];
  for (let s = 0; s < seasons.length; s++) {
    const eps = seasons[s].episodes;
    const i = eps.findIndex(e => String(e.id) === String(episodeId));
    if (i === -1) continue;
    const ep = eps[i];
    const nextEp = eps[i + 1] ?? seasons[s + 1]?.episodes[0] ?? null;
    const nextSeason = eps[i + 1] ? seasons[s] : seasons[s + 1];
    return {
      seriesId: String(seriesId),
      seriesName: info.name,
      cover: info.cover,
      season: seasons[s].num,
      episode: ep.num,
      episodeTitle: ep.title,
      next: nextEp ? {
        videoId: `${nextEp.id}.${nextEp.ext}`,
        season: nextSeason.num,
        episode: nextEp.num,
        episodeTitle: nextEp.title,
      } : null,
    };
  }
  return null;
}

// Reenvía el archivo completo (película/episodio) respetando Range para que
// el <video> pueda buscar — sin cachear ni bufferear en memoria, es streaming puro.
async function proxyMedia(req, res, url, label) {
  const ac = new AbortController();
  let source = null;
  let headerTimer = null;
  let idleTimer = null;
  let timedOut = false;
  let clientClosed = false;
  let bytes = 0;

  const clearTimers = () => {
    clearTimeout(headerTimer);
    clearTimeout(idleTimer);
  };
  const onClientClose = () => {
    if (res.writableEnded) return;
    clientClosed = true;
    clearTimers();
    ac.abort();
    source?.destroy();
  };
  const armIdleTimeout = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      // Si el cliente no está leyendo (conexión lenta o video en pausa con el
      // buffer lleno), el upstream está pausado por backpressure: no es un cuelgue.
      if (res.writableNeedDrain && !clientClosed) return armIdleTimeout();
      timedOut = true;
      ac.abort();
      source?.destroy(new Error('upstream idle timeout'));
    }, MEDIA_IDLE_TIMEOUT);
  };

  res.on('close', onClientClose);
  try {
    const headers = { 'User-Agent': UA };
    if (req.headers.range) headers.range = req.headers.range;
    headerTimer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, FETCH_TIMEOUT);
    const upstreamRes = await fetch(url, { headers, redirect: 'follow', signal: ac.signal });
    clearTimeout(headerTimer);
    res.status(upstreamRes.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstreamRes.headers.get(h);
      if (v) res.set(h, v);
    }
    res.set('Cache-Control', 'no-store');
    if (!upstreamRes.body) return res.end();
    source = Readable.fromWeb(upstreamRes.body);
    source.on('data', (chunk) => {
      bytes += chunk.length;
      armIdleTimeout();
    });
    armIdleTimeout();
    await pipeline(source, res);
  } catch (err) {
    if (clientClosed) return;
    const range = req.headers.range || 'completo';
    console.error(`iptv media ${label}: ${timedOut ? 'timeout sin datos' : err.message} (range=${range}, bytes=${bytes})`);
    if (!res.headersSent) res.status(timedOut ? 504 : 502).end();
    else if (!res.writableEnded) res.destroy();
  } finally {
    recordEgress(label, bytes);
    clearTimers();
    res.off('close', onClientClose);
  }
}

function cached(map, key, ttl, make) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = make();
  const entry = { at: Date.now(), promise };
  map.set(key, entry);
  // Si falla, no dejar el error cacheado
  promise.catch(() => { if (map.get(key) === entry) map.delete(key); });
  return promise;
}

// Reescribe cada URI del m3u8 para que pase por /iptv/seg
function rewritePlaylist(text, baseUrl, room, usageKey) {
  const proxy = (ref) => {
    const abs = new URL(ref, baseUrl).href;
    return `/iptv/seg/${allow(abs, usageKey)}?room=${encodeURIComponent(room)}`;
  };
  return text.split(/\r?\n/).map(line => {
    if (!line.trim()) return line;
    if (line.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="${proxy(u)}"`);
    return proxy(line.trim());
  }).join('\n');
}

export function registerIptv(app, { roomExists }) {
  setInterval(logEgressUsage, USAGE_LOG_MS).unref();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of allowedUrls) if (v.expires < now) allowedUrls.delete(k);
    for (const [k, v] of segmentCache) if (now - v.at > SEGMENT_TTL) segmentCache.delete(k);
    for (const [k, v] of playlistCache) if (now - v.at > PLAYLIST_TTL * 4) playlistCache.delete(k);
  }, 30_000).unref();

  // Solo quien esté en una sala existente puede usar el proxy
  const gate = (req, res, next) => {
    if (!iptvEnabled) return res.status(503).json({ error: 'IPTV no configurado' });
    if (typeof req.query.room !== 'string' || !roomExists(req.query.room)) return res.status(403).end();
    next();
  };

  app.get('/iptv/status', (_req, res) => res.json({ enabled: iptvEnabled }));

  app.get('/iptv/channels', gate, async (_req, res) => {
    try {
      const { categories, streams } = await loadList();
      res.set('Cache-Control', 'private, max-age=300');
      res.json({ categories, streams });
    } catch (err) {
      console.error('iptv channels:', err.message);
      res.status(502).json({ error: 'No se pudo cargar la lista de canales' });
    }
  });

  app.get('/iptv/hls/:id/index.m3u8', gate, async (req, res) => {
    const id = req.params.id;
    if (!/^\d{1,10}$/.test(id)) return res.status(400).end();
    try {
      const body = await cached(playlistCache, id, PLAYLIST_TTL, async () => {
        const r = await upstream(`${HOST}/live/${encodeURIComponent(USER)}/${encodeURIComponent(PASS)}/${id}.m3u8`);
        return { text: await r.text(), finalUrl: r.url };
      });
      if (!body.text.trimStart().startsWith('#EXTM3U')) return res.status(502).end();
      res.set({ 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
      res.send(rewritePlaylist(body.text, body.finalUrl, req.query.room, `live:${id}`));
    } catch (err) {
      console.error('iptv playlist:', err.message);
      res.status(502).end();
    }
  });

  app.get('/iptv/vod', gate, async (_req, res) => {
    try {
      const { categories, movies } = await loadVodList();
      res.set('Cache-Control', 'private, max-age=300');
      res.json({ categories, movies });
    } catch (err) {
      console.error('iptv vod:', err.message);
      res.status(502).json({ error: 'No se pudo cargar la lista de películas' });
    }
  });

  app.get('/iptv/series', gate, async (_req, res) => {
    try {
      const { categories, series } = await loadSeriesList();
      res.set('Cache-Control', 'private, max-age=300');
      res.json({ categories, series });
    } catch (err) {
      console.error('iptv series:', err.message);
      res.status(502).json({ error: 'No se pudo cargar la lista de series' });
    }
  });

  app.get('/iptv/series/:id', gate, async (req, res) => {
    if (!/^\d{1,10}$/.test(req.params.id)) return res.status(400).end();
    try {
      const info = await loadSeriesInfo(req.params.id);
      res.set('Cache-Control', 'private, max-age=300');
      res.json(info);
    } catch (err) {
      console.error('iptv series info:', err.message);
      res.status(502).json({ error: 'No se pudo cargar la serie' });
    }
  });

  app.get('/iptv/movie/:id', gate, (req, res) => {
    const { id } = req.params;
    const ext = typeof req.query.ext === 'string' && /^[a-z0-9]{1,5}$/i.test(req.query.ext) ? req.query.ext : 'mp4';
    if (!/^\d{1,10}$/.test(id)) return res.status(400).end();
    proxyMedia(req, res, `${HOST}/movie/${encodeURIComponent(USER)}/${encodeURIComponent(PASS)}/${id}.${ext}`, `movie:${id}`);
  });

  app.get('/iptv/episode/:id', gate, (req, res) => {
    const { id } = req.params;
    const ext = typeof req.query.ext === 'string' && /^[a-z0-9]{1,5}$/i.test(req.query.ext) ? req.query.ext : 'mp4';
    if (!/^\d{1,10}$/.test(id)) return res.status(400).end();
    proxyMedia(req, res, `${HOST}/series/${encodeURIComponent(USER)}/${encodeURIComponent(PASS)}/${id}.${ext}`, `episode:${id}`);
  });

  app.get('/iptv/seg/:token', gate, async (req, res) => {
    const entry = allowedUrls.get(req.params.token);
    if (!entry) return res.status(404).end();
    try {
      const seg = await cached(segmentCache, req.params.token, SEGMENT_TTL, async () => {
        const r = await upstream(entry.url);
        const type = r.headers.get('content-type') || '';
        // Sub-playlists (variantes) se reescriben; todo lo demás es binario
        if (/mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(entry.url)) {
          return { playlist: await r.text(), finalUrl: r.url };
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > MAX_SEGMENT_BYTES) throw new Error('segmento demasiado grande');
        return { buf, type: type || 'video/mp2t' };
      });
      if (seg.playlist !== undefined) {
        res.set({ 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
        return res.send(rewritePlaylist(seg.playlist, seg.finalUrl, req.query.room, entry.usageKey));
      }
      res.set({ 'Content-Type': seg.type, 'Cache-Control': 'private, max-age=30' });
      recordEgress(entry.usageKey || 'live:unknown', seg.buf.length);
      res.send(seg.buf);
    } catch (err) {
      console.error('iptv segment:', err.message);
      res.status(502).end();
    }
  });
}
