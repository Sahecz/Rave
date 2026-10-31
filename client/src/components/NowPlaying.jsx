import { useEffect, useRef, useState } from 'react';
import socket from '../socket';

const pad2 = (n) => String(n ?? '').padStart(2, '0');

const KIND = {
  live: { icon: '🔴', label: 'En vivo' },
  movie: { icon: '🎬', label: 'Película' },
  episode: { icon: '📺', label: 'Serie' },
  youtube: { icon: '▶', label: 'YouTube' },
  'twitch-live': { icon: '🔴', label: 'Twitch en vivo' },
  'twitch-vod': { icon: '🎞', label: 'Twitch VOD' },
  'kick-live': { icon: '🔴', label: 'Kick en vivo' },
};

// Botón flotante en la esquina del reproductor: dice qué se está viendo y,
// si es una serie, deja saltar al siguiente episodio o ver la lista.
// Al cambiar de título se despliega solo unos segundos y luego se encoge.
export default function NowPlaying({ videoId, platform, title, meta, onOpenEpisodes }) {
  const [open, setOpen] = useState(false);
  const autoCloseRef = useRef(null);
  const userOpenedRef = useRef(false);

  useEffect(() => {
    if (!videoId) return;
    userOpenedRef.current = false;
    setOpen(true);
    clearTimeout(autoCloseRef.current);
    autoCloseRef.current = setTimeout(() => { if (!userOpenedRef.current) setOpen(false); }, 5000);
    return () => clearTimeout(autoCloseRef.current);
  }, [videoId, title]);

  if (!videoId) return null;

  const kind = KIND[meta?.kind] || KIND[platform] || KIND.youtube;
  const isEpisode = meta?.kind === 'episode' && meta.seriesName;
  const short = isEpisode ? `${meta.seriesName} · T${pad2(meta.season)}E${pad2(meta.episode)}` : (title || 'Reproduciendo');

  const toggle = () => {
    userOpenedRef.current = !open;
    clearTimeout(autoCloseRef.current);
    setOpen(o => !o);
  };

  return (
    <div className={`now-playing ${open ? 'open' : ''}`}>
      <button className="now-playing-pill" onClick={toggle} title={open ? 'Ocultar' : 'Ver qué se está reproduciendo'}>
        <span className="now-playing-eq" aria-hidden="true"><i /><i /><i /></span>
        <span className="now-playing-short">{short}</span>
        <span className="now-playing-caret">{open ? '▴' : '▾'}</span>
      </button>

      {open && (
        <div className="now-playing-card">
          <div className="now-playing-kind">{kind.icon} {kind.label}</div>
          {isEpisode ? (
            <>
              <div className="now-playing-title">{meta.seriesName}</div>
              <div className="now-playing-sub">
                Temporada {meta.season} · Episodio {meta.episode}
              </div>
              <div className="now-playing-ep">{meta.episodeTitle}</div>
              {meta.next ? (
                <div className="now-playing-next">
                  Sigue: T{pad2(meta.next.season)}E{pad2(meta.next.episode)} — {meta.next.episodeTitle}
                  <small>Se pone solo al terminar</small>
                </div>
              ) : (
                <div className="now-playing-next"><small>Es el último episodio disponible</small></div>
              )}
              <div className="now-playing-actions">
                {meta.next && (
                  <button onClick={() => socket.emit('iptv-next-episode')}>⏭ Siguiente episodio</button>
                )}
                <button className="btn-ghost" onClick={() => { setOpen(false); onOpenEpisodes(meta.seriesId); }}>
                  ☰ Episodios
                </button>
              </div>
            </>
          ) : (
            <div className="now-playing-title">{title || 'Sin título'}</div>
          )}
        </div>
      )}
    </div>
  );
}
