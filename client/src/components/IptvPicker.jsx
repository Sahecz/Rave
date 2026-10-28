import { useEffect, useMemo, useRef, useState } from 'react';
import socket from '../socket';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';
const MAX_SHOWN = 200;
const TABS = [
  { key: 'live', label: '📡 Vivo' },
  { key: 'vod', label: '🎬 Películas' },
  { key: 'series', label: '📺 Series' },
];

function useCatalog(path, roomId, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!active || data) return;
    fetch(`${SERVER}${path}?room=${encodeURIComponent(roomId)}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(setData)
      .catch(s => setError(s === 503 ? 'IPTV no está configurado en el servidor' : 'No se pudo cargar la lista'));
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error };
}

export default function IptvPicker({ roomId, onClose }) {
  const [tab, setTab] = useState('live');
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('');
  const [openSeries, setOpenSeries] = useState(null); // { id, name }
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, [tab, openSeries]);

  const live = useCatalog('/iptv/channels', roomId, tab === 'live');
  const vod = useCatalog('/iptv/vod', roomId, tab === 'vod');
  const series = useCatalog('/iptv/series', roomId, tab === 'series');

  const active = tab === 'live' ? live : tab === 'vod' ? vod : series;
  const items = tab === 'live' ? active.data?.streams : tab === 'vod' ? active.data?.movies : active.data?.series;

  const shown = useMemo(() => {
    if (!items) return [];
    const q = query.trim().toLowerCase();
    return items.filter(it => (!cat || it.cat === cat) && (!q || it.name.toLowerCase().includes(q)));
  }, [items, query, cat]);

  const playNow = (platform, videoId, title) => {
    socket.emit('video-change', { videoId, platform, title });
    onClose();
  };

  const switchTab = (k) => { setTab(k); setQuery(''); setCat(''); setOpenSeries(null); };

  return (
    <div className="iptv-overlay" onClick={onClose}>
      <div className="iptv-modal" onClick={e => e.stopPropagation()}>
        <div className="iptv-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`iptv-tab ${tab === t.key ? 'active' : ''}`} onClick={() => switchTab(t.key)}>
              {t.label}
            </button>
          ))}
          <button className="btn-ghost" onClick={onClose} style={{ marginLeft: 'auto' }}>✕</button>
        </div>

        {openSeries ? (
          <SeriesEpisodes roomId={roomId} series={openSeries} onBack={() => setOpenSeries(null)} onPlay={playNow} />
        ) : (
          <>
            <div className="iptv-head">
              <input ref={inputRef} placeholder="Buscar..." value={query} onChange={e => setQuery(e.target.value)} />
              <select value={cat} onChange={e => setCat(e.target.value)}>
                <option value="">Todas las categorías</option>
                {active.data?.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="iptv-list">
              {active.error && <p className="yt-hint">{active.error}</p>}
              {!active.data && !active.error && <p className="yt-hint">Cargando...</p>}
              {active.data && shown.length === 0 && <p className="yt-hint">Sin resultados</p>}
              {shown.slice(0, MAX_SHOWN).map(it => (
                <div
                  key={it.id}
                  className="iptv-item"
                  onClick={() => {
                    if (tab === 'live') playNow('iptv-live', String(it.id), it.name);
                    else if (tab === 'vod') playNow('iptv-vod', `${it.id}.${it.ext}`, it.name);
                    else setOpenSeries({ id: it.id, name: it.name });
                  }}
                >
                  {(it.icon || it.cover)
                    ? <img src={it.icon || it.cover} alt="" loading="lazy" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />
                    : <span className="iptv-noicon" />}
                  <span>{it.name}</span>
                </div>
              ))}
              {shown.length > MAX_SHOWN && <p className="yt-hint">Mostrando {MAX_SHOWN} de {shown.length} — afina la búsqueda</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SeriesEpisodes({ roomId, series, onBack, onPlay }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [season, setSeason] = useState(null);

  useEffect(() => {
    fetch(`${SERVER}/iptv/series/${series.id}?room=${encodeURIComponent(roomId)}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => { setInfo(d); setSeason(d.seasons?.[0]?.num ?? null); })
      .catch(() => setError('No se pudo cargar la serie'));
  }, [series.id, roomId]);

  const current = info?.seasons.find(s => s.num === season);

  return (
    <>
      <div className="iptv-head">
        <button className="btn-ghost" onClick={onBack}>← {series.name}</button>
        {info?.seasons.length > 1 && (
          <select value={season ?? ''} onChange={e => setSeason(Number(e.target.value))}>
            {info.seasons.map(s => <option key={s.num} value={s.num}>{s.name}</option>)}
          </select>
        )}
      </div>
      <div className="iptv-list">
        {error && <p className="yt-hint">{error}</p>}
        {!info && !error && <p className="yt-hint">Cargando episodios...</p>}
        {current?.episodes.map(ep => (
          <div
            key={ep.id}
            className="iptv-item"
            onClick={() => onPlay('iptv-episode', `${ep.id}.${ep.ext}`, `${series.name} - ${ep.title}`)}
          >
            <span className="iptv-noicon" />
            <span>{ep.title}</span>
          </div>
        ))}
      </div>
    </>
  );
}
