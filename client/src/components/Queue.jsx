import { useState, useRef } from 'react';
import socket from '../socket';
import YoutubeSearch from './YoutubeSearch';

const YT_KEY = import.meta.env.VITE_YOUTUBE_API_KEY;

function extractVideoId(url) {
  const match = url.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

function extractPlaylistId(url) {
  const match = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

async function fetchPlaylistItems(playlistId) {
  const items = [];
  let pageToken = '';
  do {
    const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(playlistId)}&key=${YT_KEY}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const res  = await fetch(url);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    for (const item of data.items) {
      const videoId = item.snippet?.resourceId?.videoId;
      const title   = item.snippet?.title;
      if (videoId && title !== 'Private video' && title !== 'Deleted video') {
        items.push({ videoId, title });
      }
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken && items.length < 50);
  return items;
}

export default function Queue({ queue, hasVideo }) {
  const [input, setInput]       = useState('');
  const [searching, setSearching] = useState(false);
  const [dragOver, setDragOver] = useState(null);
  const dragIndex = useRef(null);

  const addToQueue = async () => {
    const playlistId = extractPlaylistId(input);
    if (playlistId) {
      if (!YT_KEY) return alert('No hay API key de YouTube configurada');
      try {
        const items = await fetchPlaylistItems(playlistId);
        if (items.length === 0) return alert('La playlist está vacía o es privada');
        socket.emit('add-playlist', { items });
        setInput('');
      } catch {
        alert('Error al cargar la playlist');
      }
      return;
    }
    const id = extractVideoId(input);
    if (!id) return alert('URL de YouTube inválida');
    socket.emit('add-to-queue', { videoId: id });
    setInput('');
  };

  const skip   = () => socket.emit('skip-video');
  const remove = (index) => socket.emit('remove-from-queue', { index });

  // Drag & drop handlers
  const onDragStart = (e, i) => {
    dragIndex.current = i;
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDragOver = (e, i) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOver !== i) setDragOver(i);
  };
  const onDrop = (e, i) => {
    e.preventDefault();
    if (dragIndex.current !== null && dragIndex.current !== i) {
      socket.emit('reorder-queue', { from: dragIndex.current, to: i });
    }
    dragIndex.current = null;
    setDragOver(null);
  };
  const onDragEnd = () => {
    dragIndex.current = null;
    setDragOver(null);
  };

  return (
    <div className="queue">
      <div className="queue-header">
        {searching ? (
          <button className="btn-skip" onClick={() => setSearching(false)}>
            ← Cola
          </button>
        ) : (
          <>
            <span className="queue-header-label">En cola</span>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button className="btn-skip" onClick={() => setSearching(true)}>
                🔍 Buscar
              </button>
              {hasVideo && queue.length > 0 && (
                <button className="btn-skip" onClick={skip}>Saltar ›</button>
              )}
            </div>
          </>
        )}
      </div>

      {searching ? (
        <YoutubeSearch onClose={() => setSearching(false)} />
      ) : (
        <>
          <div className="queue-list">
            {queue.length === 0 && (
              <div className="queue-empty">
                <span>🎬</span>
                <span>La cola está vacía.<br />Busca o agrega un video abajo.</span>
              </div>
            )}
            {queue.map((item, i) => (
              <div
                key={i}
                className={`queue-item ${i === 0 ? 'up-next' : ''} ${dragOver === i ? 'drag-over' : ''}`}
                draggable
                onDragStart={e => onDragStart(e, i)}
                onDragOver={e => onDragOver(e, i)}
                onDrop={e => onDrop(e, i)}
                onDragEnd={onDragEnd}
              >
                <span className="queue-drag-handle">⠿</span>
                <span className="queue-pos">{i + 1}</span>
                <img
                  className="queue-thumb"
                  src={`https://img.youtube.com/vi/${item.videoId}/mqdefault.jpg`}
                  alt=""
                />
                <div className="queue-item-info">
                  {i === 0 && <span className="queue-up-next-badge">A continuación</span>}
                  <span className="queue-item-title">{item.title || item.videoId}</span>
                  <span className="queue-item-by">por {item.addedBy}</span>
                </div>
                <button className="btn-remove" onClick={() => remove(i)} title="Quitar">×</button>
              </div>
            ))}
          </div>

          <div className="queue-input">
            <input
              placeholder="Link de YouTube o playlist..."
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addToQueue()}
            />
            <button onClick={addToQueue}>+</button>
          </div>
        </>
      )}
    </div>
  );
}
