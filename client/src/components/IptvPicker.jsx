import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import socket from '../socket';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';
const PAGE = 120; // cuántos elementos se pintan por tanda (se cargan más al hacer scroll)
const MAX_SAVED = 40;
const TABS = [
  { key: 'live', label: 'En vivo', icon: '📡', path: '/iptv/channels', list: 'streams', noun: 'canales', all: 'Todos los canales' },
  { key: 'vod', label: 'Películas', icon: '🎬', path: '/iptv/vod', list: 'movies', noun: 'películas', all: 'Todas las películas' },
  { key: 'series', label: 'Series', icon: '📺', path: '/iptv/series', list: 'series', noun: 'series', all: 'Todas las series' },
];
const FAVS = '__favs';
const RECENT = '__recent';

// ── Estado que sobrevive entre aperturas del selector ────────────────────────
// Los catálogos pesan (miles de títulos): se piden una vez por sesión y se
// reutilizan. La pestaña/categoría/serie abierta también se recuerda, para que
// al reabrir caigas donde estabas.
const catalogCache = new Map(); // path → Promise<data>
const ui = { tab: 'live', cat: { live: '', vod: '', series: '' }, query: { live: '', vod: '', series: '' }, series: null };

function loadCatalog(path, roomId) {
  if (!catalogCache.has(path)) {
    const p = fetch(`${SERVER}${path}?room=${encodeURIComponent(roomId)}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status));
    p.catch(() => catalogCache.delete(path)); // no dejar el error cacheado
    catalogCache.set(path, p);
  }
  return catalogCache.get(path);
}

function readStore(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin espacio o bloqueado */ }
}
const slim = (it) => ({ id: it.id, name: it.name, icon: it.icon || it.cover || '', cat: it.cat, ext: it.ext });

function pushRecent(tab, item) {
  const all = readStore('rave-iptv-recent');
  all[tab] = [slim(item), ...(all[tab] || []).filter(x => x.id !== item.id)].slice(0, MAX_SAVED);
  writeStore('rave-iptv-recent', all);
}

// Último episodio visto de cada serie (lo llama RoomPage con lo que se reproduce en la sala)
export function rememberEpisode(meta) {
  if (!meta?.seriesId) return;
  const all = readStore('rave-iptv-progress');
  all[meta.seriesId] = { season: meta.season, episode: meta.episode, at: Date.now() };
  writeStore('rave-iptv-progress', all);
}

function useFavorites() {
  const [favs, setFavs] = useState(() => readStore('rave-iptv-favs'));
  const toggle = useCallback((tab, item) => {
    setFavs(prev => {
      const list = prev[tab] || [];
      const next = {
        ...prev,
        [tab]: list.some(x => x.id === item.id) ? list.filter(x => x.id !== item.id) : [slim(item), ...list].slice(0, 200),
      };
      writeStore('rave-iptv-favs', next);
      return next;
    });
  }, []);
  return [favs, toggle];
}

function Thumb({ src, name, poster }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className={`iptv-thumb iptv-thumb-empty ${poster ? 'poster' : ''}`}>{(name || '?').trim().charAt(0).toUpperCase()}</span>;
  }
  return <img className={`iptv-thumb ${poster ? 'poster' : ''}`} src={src} alt="" loading="lazy" onError={() => setBroken(true)} />;
}

// ── Selector ─────────────────────────────────────────────────────────────────
export default function IptvPicker({ roomId, onClose, nowPlaying, openSeriesId }) {
  const [tab, setTabState] = useState(openSeriesId ? 'series' : ui.tab);
  const [cat, setCatState] = useState(ui.cat[tab]);
  const [query, setQueryState] = useState(ui.query[tab]);
  const [catFilter, setCatFilter] = useState('');
  const [openSeries, setOpenSeriesState] = useState(
    openSeriesId ? { id: openSeriesId, name: nowPlaying?.meta?.seriesName || '' } : ui.series
  );
  const [catalogs, setCatalogs] = useState({});
  const [errors, setErrors] = useState({});
  const [limit, setLimit] = useState(PAGE);
  const [favs, toggleFav] = useFavorites();
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const sentinelRef = useRef(null);
  const tabInfo = TABS.find(t => t.key === tab);

  const setTab = (k) => {
    ui.tab = k;
    setTabState(k);
    setCatState(ui.cat[k]);
    setQueryState(ui.query[k]);
    setCatFilter('');
    setOpenSeries(null);
  };
  const setCat = (c) => { ui.cat[tab] = c; setCatState(c); };
  const setQuery = (q) => { ui.query[tab] = q; setQueryState(q); };
  const setOpenSeries = (s) => { ui.series = s; setOpenSeriesState(s); };

  // Cargar el catálogo de la pestaña activa (una vez por sesión)
  useEffect(() => {
    if (catalogs[tab]) return;
    let alive = true;
    loadCatalog(tabInfo.path, roomId)
      .then(data => alive && setCatalogs(prev => ({ ...prev, [tab]: data })))
      .catch(status => alive && setErrors(prev => ({
        ...prev,
        [tab]: status === 503 ? 'IPTV no está configurado en el servidor' : 'No se pudo cargar la lista. Intenta de nuevo.',
      })));
    return () => { alive = false; };
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!openSeries) searchRef.current?.focus(); }, [tab, openSeries]);
  useEffect(() => { setLimit(PAGE); listRef.current?.scrollTo(0, 0); }, [tab, cat, query]);

  // Esc: primero cierra la serie abierta, luego el selector
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (openSeries) setOpenSeries(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openSeries, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const data = catalogs[tab];
  const items = data?.[tabInfo.list];
  const favList = favs[tab] || [];
  const favIds = useMemo(() => new Set(favList.map(f => f.id)), [favList]);
  const recentList = useMemo(() => readStore('rave-iptv-recent')[tab] || [], [tab, catalogs]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const m = new Map();
    for (const it of items || []) m.set(it.cat, (m.get(it.cat) || 0) + 1);
    return m;
  }, [items]);

  const categories = useMemo(() => {
    const q = catFilter.trim().toLowerCase();
    return (data?.categories || []).filter(c => counts.get(c.id) && (!q || c.name.toLowerCase().includes(q)));
  }, [data, counts, catFilter]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const base = cat === FAVS ? favList : cat === RECENT ? recentList : (items || []);
    return base.filter(it =>
      (!cat || cat === FAVS || cat === RECENT || it.cat === cat) &&
      words.every(w => it.name.toLowerCase().includes(w))
    );
  }, [items, cat, query, favList, recentList]);

  // Scroll infinito: cuando el final de la lista se ve, pintar otra tanda
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(l => l + PAGE);
    }, { root: listRef.current, rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, openSeries, limit]);

  const play = (platform, videoId, title, extra = {}) => {
    socket.emit('video-change', { videoId, platform, title, ...extra });
    onClose();
  };

  const pick = (it) => {
    if (tab === 'series') {
      pushRecent(tab, it);
      setOpenSeries({ id: it.id, name: it.name, cover: it.icon || it.cover });
      return;
    }
    pushRecent(tab, it);
    if (tab === 'live') play('iptv-live', String(it.id), it.name);
    else play('iptv-vod', `${it.id}.${it.ext}`, it.name);
  };

  const isPlaying = (it) => {
    if (!nowPlaying?.videoId) return false;
    if (tab === 'live') return nowPlaying.platform === 'iptv-live' && String(nowPlaying.videoId) === String(it.id);
    if (tab === 'vod') return nowPlaying.platform === 'iptv-vod' && String(nowPlaying.videoId).split('.')[0] === String(it.id);
    return nowPlaying.meta?.seriesId === String(it.id);
  };

  const catLabel = cat === FAVS ? 'Favoritos' : cat === RECENT ? 'Recientes'
    : cat ? (data?.categories.find(c => c.id === cat)?.name || '') : tabInfo.all;

  return (
    <div className="iptv-overlay" onClick={onClose}>
      <div className="iptv-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Televisión IPTV">
        <div className="iptv-top">
          <div className="iptv-tabs">
            {TABS.map(t => (
              <button key={t.key} className={`iptv-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
                <span>{t.icon}</span> {t.label}
              </button>
            ))}
          </div>
          {!openSeries && (
            <div className="iptv-search">
              <span className="iptv-search-icon">🔍</span>
              <input
                ref={searchRef}
                placeholder={`Buscar ${tabInfo.noun}...`}
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query && <button className="iptv-clear" onClick={() => { setQuery(''); searchRef.current?.focus(); }} title="Borrar">✕</button>}
            </div>
          )}
          <button className="iptv-close" onClick={onClose} title="Cerrar (Esc)">✕</button>
        </div>

        {openSeries ? (
          <SeriesDetail
            roomId={roomId}
            series={openSeries}
            nowPlaying={nowPlaying}
            isFav={favIds.has(openSeries.id) || favIds.has(Number(openSeries.id))}
            onToggleFav={() => toggleFav('series', { id: Number(openSeries.id) || openSeries.id, name: openSeries.name, cover: openSeries.cover })}
            onBack={() => setOpenSeries(null)}
            onPlay={play}
          />
        ) : (
          <div className="iptv-body">
            <aside className="iptv-cats">
              <button className={`iptv-cat ${cat === '' ? 'active' : ''}`} onClick={() => setCat('')}>
                <span>Todos</span><small>{items?.length ?? ''}</small>
              </button>
              <button className={`iptv-cat ${cat === FAVS ? 'active' : ''}`} onClick={() => setCat(FAVS)}>
                <span>★ Favoritos</span><small>{favList.length || ''}</small>
              </button>
              <button className={`iptv-cat ${cat === RECENT ? 'active' : ''}`} onClick={() => setCat(RECENT)}>
                <span>⏱ Recientes</span><small>{recentList.length || ''}</small>
              </button>
              {(data?.categories.length || 0) > 12 && (
                <input
                  className="iptv-cat-filter"
                  placeholder="Filtrar categorías"
                  value={catFilter}
                  onChange={e => setCatFilter(e.target.value)}
                />
              )}
              <div className="iptv-cat-list">
                {categories.map(c => (
                  <button key={c.id} className={`iptv-cat ${cat === c.id ? 'active' : ''}`} onClick={() => setCat(c.id)} title={c.name}>
                    <span>{c.name}</span><small>{counts.get(c.id)}</small>
                  </button>
                ))}
              </div>
            </aside>

            <section className="iptv-main" ref={listRef}>
              <div className="iptv-main-head">
                <h3>{catLabel}</h3>
                {data && <span>{shown.length.toLocaleString()} {shown.length === 1 ? 'resultado' : 'resultados'}</span>}
              </div>
              {errors[tab] && <p className="iptv-empty">{errors[tab]}</p>}
              {!data && !errors[tab] && <div className="iptv-loading"><span className="iptv-spinner" /> Cargando {tabInfo.noun}...</div>}
              {data && shown.length === 0 && (
                <p className="iptv-empty">
                  {cat === FAVS ? 'Aún no tienes favoritos. Toca la ★ de cualquier título para guardarlo aquí.'
                    : cat === RECENT ? 'Aquí aparecerá lo último que pongas.'
                    : 'Sin resultados. Prueba con otra palabra o con "Todos".'}
                </p>
              )}
              <div className={tab === 'live' ? 'iptv-rows' : 'iptv-grid'}>
                {shown.slice(0, limit).map(it => (
                  <div
                    key={it.id}
                    className={`iptv-card ${tab === 'live' ? 'row' : ''} ${isPlaying(it) ? 'playing' : ''}`}
                    onClick={() => pick(it)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => { if (e.key === 'Enter') pick(it); }}
                  >
                    <Thumb src={it.icon || it.cover} name={it.name} poster={tab !== 'live'} />
                    <span className="iptv-card-name">{it.name}</span>
                    {isPlaying(it) && <span className="iptv-badge-live">▶ Reproduciendo</span>}
                    <button
                      className={`iptv-fav ${favIds.has(it.id) ? 'on' : ''}`}
                      onClick={e => { e.stopPropagation(); toggleFav(tab, it); }}
                      title={favIds.has(it.id) ? 'Quitar de favoritos' : 'Agregar a favoritos'}
                    >★</button>
                  </div>
                ))}
              </div>
              {shown.length > limit && <div ref={sentinelRef} className="iptv-sentinel">Cargando más...</div>}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Detalle de una serie: temporadas y episodios ─────────────────────────────
function SeriesDetail({ roomId, series, nowPlaying, isFav, onToggleFav, onBack, onPlay }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [season, setSeason] = useState(null);
  const progress = readStore('rave-iptv-progress')[String(series.id)];
  const playingHere = nowPlaying?.meta?.seriesId === String(series.id) ? nowPlaying.meta : null;

  useEffect(() => {
    let alive = true;
    setInfo(null);
    setError('');
    fetch(`${SERVER}/iptv/series/${series.id}?room=${encodeURIComponent(roomId)}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => {
        if (!alive) return;
        setInfo(d);
        // Abrir en la temporada que se está viendo, o en la última que viste
        const wanted = playingHere?.season ?? progress?.season;
        const match = d.seasons.find(s => wanted != null && Number(s.num) === Number(wanted));
        setSeason(match ? match.num : d.seasons[0]?.num ?? null);
      })
      .catch(() => alive && setError('No se pudo cargar la serie'));
    return () => { alive = false; };
  }, [series.id, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  const name = info?.name || series.name;
  const current = info?.seasons.find(s => s.num === season);
  const playEp = (ep) => onPlay('iptv-episode', `${ep.id}.${ep.ext}`, `${name} - ${ep.title}`, { seriesId: String(series.id) });

  // "Continuar": el episodio siguiente al último visto (o el mismo si no hay siguiente)
  const resume = useMemo(() => {
    if (!info || !progress) return null;
    const flat = info.seasons.flatMap(s => s.episodes.map(e => ({ ...e, season: s.num })));
    const i = flat.findIndex(e => Number(e.season) === Number(progress.season) && Number(e.num) === Number(progress.episode));
    return i === -1 ? null : { ep: flat[i], next: flat[i + 1] || null };
  }, [info]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="iptv-series">
      <div className="iptv-series-head">
        <button className="iptv-back" onClick={onBack} title="Volver (Esc)">←</button>
        <Thumb src={info?.cover || series.cover} name={name} poster />
        <div className="iptv-series-info">
          <h3>{name || 'Cargando...'}</h3>
          {info && <span>{info.seasons.length} {info.seasons.length === 1 ? 'temporada' : 'temporadas'}</span>}
          <div className="iptv-series-actions">
            {info?.seasons[0]?.episodes[0] && !resume && (
              <button onClick={() => playEp(info.seasons[0].episodes[0])}>▶ Ver desde el inicio</button>
            )}
            {resume?.next && (
              <button onClick={() => playEp(resume.next)}>
                ▶ Continuar T{resume.next.season} E{resume.next.num}
              </button>
            )}
            {resume && !resume.next && (
              <button onClick={() => playEp(resume.ep)}>▶ Repetir T{resume.ep.season} E{resume.ep.num}</button>
            )}
            <button className={`btn-ghost iptv-fav-btn ${isFav ? 'on' : ''}`} onClick={onToggleFav}>
              ★ {isFav ? 'En favoritos' : 'Favorito'}
            </button>
          </div>
        </div>
      </div>

      {info && info.seasons.length > 1 && (
        <div className="iptv-seasons">
          {info.seasons.map(s => (
            <button key={s.num} className={`iptv-season ${s.num === season ? 'active' : ''}`} onClick={() => setSeason(s.num)}>
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="iptv-episodes">
        {error && <p className="iptv-empty">{error}</p>}
        {!info && !error && <div className="iptv-loading"><span className="iptv-spinner" /> Cargando episodios...</div>}
        {info && info.seasons.length === 0 && <p className="iptv-empty">Esta serie no tiene episodios disponibles.</p>}
        {current?.episodes.map(ep => {
          const playing = playingHere && Number(playingHere.season) === Number(season) && Number(playingHere.episode) === Number(ep.num);
          const seen = progress && (Number(season) < Number(progress.season) ||
            (Number(season) === Number(progress.season) && Number(ep.num) <= Number(progress.episode)));
          return (
            <div
              key={ep.id}
              className={`iptv-episode ${playing ? 'playing' : ''} ${seen && !playing ? 'seen' : ''}`}
              onClick={() => playEp(ep)}
              role="button"
              tabIndex={0}
              onKeyDown={e => { if (e.key === 'Enter') playEp(ep); }}
            >
              <span className="iptv-ep-num">{ep.num}</span>
              <span className="iptv-ep-title">{ep.title}</span>
              {playing ? <span className="iptv-badge-live">▶ Reproduciendo</span> : seen ? <span className="iptv-ep-seen">✓</span> : <span className="iptv-ep-play">▶</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
