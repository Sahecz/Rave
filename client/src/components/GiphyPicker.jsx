import { useState, useEffect, useRef } from 'react';

const API_KEY = import.meta.env.VITE_GIPHY_API_KEY;

export default function GiphyPicker({ onSelect, onClose }) {
  const [query, setQuery]     = useState('');
  const [gifs, setGifs]       = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      query.trim() ? search(query) : fetchTrending();
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  const fetchTrending = async () => {
    if (!API_KEY) { setError('Falta configurar VITE_GIPHY_API_KEY'); setLoading(false); return; }
    setLoading(true); setError(null);
    try {
      const res  = await fetch(`https://api.giphy.com/v1/gifs/trending?api_key=${API_KEY}&limit=18&rating=pg-13`);
      const data = await res.json();
      if (data.meta?.status !== 200) throw new Error(data.meta?.msg || 'Error de API');
      setGifs(data.data || []);
    } catch (e) {
      setError(e.message);
    } finally { setLoading(false); }
  };

  const search = async (q) => {
    if (!API_KEY) { setError('Falta configurar VITE_GIPHY_API_KEY'); setLoading(false); return; }
    setLoading(true); setError(null);
    try {
      const res  = await fetch(`https://api.giphy.com/v1/gifs/search?api_key=${API_KEY}&q=${encodeURIComponent(q)}&limit=18&rating=pg-13`);
      const data = await res.json();
      if (data.meta?.status !== 200) throw new Error(data.meta?.msg || 'Error de API');
      setGifs(data.data || []);
    } catch (e) {
      setError(e.message);
    } finally { setLoading(false); }
  };

  return (
    <div className="giphy-picker">
      <div className="giphy-header">
        <input
          ref={inputRef}
          placeholder="Buscar GIF..."
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <button className="btn-ghost giphy-close" onClick={onClose}>✕</button>
      </div>

      <div className="giphy-grid">
        {loading && <p className="giphy-loading">Cargando...</p>}
        {!loading && error && <p className="giphy-loading" style={{ color: '#e53935' }}>Error: {error}</p>}
        {!loading && !error && gifs.length === 0 && <p className="giphy-loading">Sin resultados</p>}
        {!loading && !error && gifs.map(gif => (
          <img
            key={gif.id}
            className="giphy-thumb"
            src={gif.images.fixed_height_small.url}
            alt={gif.title}
            onClick={() => { onSelect(gif.images.original.url); onClose(); }}
          />
        ))}
      </div>

      <div className="giphy-footer">
        <img src="https://developers.giphy.com/branch/master/static/header-logo-8974b87f788b73f474b2f7565b3f2e65.gif" alt="Powered by GIPHY" height="14" />
      </div>
    </div>
  );
}
