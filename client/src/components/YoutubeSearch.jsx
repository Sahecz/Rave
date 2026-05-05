import { useState, useEffect, useRef } from 'react';
import socket from '../socket';

const API_KEY = import.meta.env.VITE_YOUTUBE_API_KEY;

export default function YoutubeSearch({ onClose }) {
  const [query, setQuery]     = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [added, setAdded]     = useState({});
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    if (!query.trim()) { setResults([]); return; }
    const timer = setTimeout(() => search(query), 500);
    return () => clearTimeout(timer);
  }, [query]);

  const search = async (q) => {
    setLoading(true);
    try {
      const res = await fetch(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(q)}&type=video&key=${API_KEY}&maxResults=10&videoEmbeddable=true`
      );
      const data = await res.json();
      setResults(data.items || []);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const playNow = (videoId) => {
    socket.emit('video-change', { videoId });
    onClose();
  };

  const addToQueue = (videoId, title) => {
    socket.emit('add-to-queue', { videoId, title });
    setAdded(prev => ({ ...prev, [videoId]: true }));
    setTimeout(() => setAdded(prev => { const n = { ...prev }; delete n[videoId]; return n; }), 2000);
  };

  return (
    <div className="yt-search">
      <div className="yt-search-bar">
        <span className="yt-search-icon">🔍</span>
        <input
          ref={inputRef}
          placeholder="Buscar en YouTube..."
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        {query && (
          <button className="yt-clear" onClick={() => setQuery('')}>✕</button>
        )}
      </div>

      <div className="yt-results">
        {!query && (
          <p className="yt-hint">Escribe algo para buscar</p>
        )}
        {loading && <p className="yt-hint">Buscando...</p>}
        {!loading && query && results.length === 0 && (
          <p className="yt-hint">Sin resultados para "{query}"</p>
        )}
        {results.map(item => {
          const id    = item.id.videoId;
          const thumb = item.snippet.thumbnails.medium.url;
          const title = item.snippet.title;
          const channel = item.snippet.channelTitle;
          return (
            <div key={id} className="yt-result">
              <img className="yt-thumb" src={thumb} alt="" />
              <div className="yt-result-info">
                <span className="yt-result-title">{title}</span>
                <span className="yt-result-channel">{channel}</span>
              </div>
              <div className="yt-result-actions">
                <button
                  className="yt-btn-play"
                  onClick={() => playNow(id)}
                  title="Reproducir ahora"
                >▶</button>
                <button
                  className={`yt-btn-queue ${added[id] ? 'yt-btn-added' : ''}`}
                  onClick={() => addToQueue(id, title)}
                  title="Agregar a la cola"
                >
                  {added[id] ? '✓' : '+'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
