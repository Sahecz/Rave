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

  const skip        = () => socket.emit('skip-video');
  const clearQueue  = () => socket.emit('clear-queue');
  const shuffleQueue = () => socket.emit('shuffle-queue');
  const remove      = (index) => socket.emit('remove-from-queue', { index });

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
            <div className="queue-actions">
              <button className="queue-action-btn" onClick={() => setSearching(true)} title="Buscar video">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M11.742 10.344a6.5 6.5 0 1 0-1.397 1.398l-.001-.001.127.127 3.85 3.85a1 1 0 0 0 1.415-1.414l-3.85-3.85-.127-.127-.017.017zM12 6.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z"/>
                </svg>
              </button>
              {hasVideo && (
                <button className="queue-action-btn" onClick={skip} title="Saltar video">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M12.5 4a.5.5 0 0 0-1 0v3.248L5.233 3.612C4.197 3.013 3 3.749 3 4.985v6.03c0 1.236 1.197 1.972 2.233 1.373L11.5 8.752V12a.5.5 0 0 0 1 0V4z"/>
                  </svg>
                </button>
              )}
              {queue.length > 1 && (
                <button className="queue-action-btn" onClick={shuffleQueue} title="Mezclar cola">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M0 3.5A.5.5 0 0 1 .5 3H1c2.202 0 3.827 1.24 4.874 2.418.49.552.865 1.102 1.126 1.532.26-.43.636-.98 1.126-1.532C9.173 4.24 10.798 3 13 3v1c-1.798 0-3.173 1.01-4.126 2.082A9.624 9.624 0 0 0 7.556 8a9.624 9.624 0 0 0 1.318 1.918C9.828 10.99 11.204 12 13 12v1c-2.202 0-3.827-1.24-4.874-2.418A10.595 10.595 0 0 1 7 9.05a10.595 10.595 0 0 1-1.126 1.532C4.827 11.76 3.202 13 1 13H.5a.5.5 0 0 1 0-1H1c1.798 0 3.173-1.01 4.126-2.082A9.624 9.624 0 0 0 6.444 8a9.624 9.624 0 0 0-1.318-1.918C4.173 5.01 2.798 4 1 4H.5a.5.5 0 0 1-.5-.5z"/>
                    <path d="M13 5.466V1.534a.25.25 0 0 1 .41-.192l2.36 1.966c.12.1.12.284 0 .384l-2.36 1.966a.25.25 0 0 1-.41-.192zm0 9v-3.932a.25.25 0 0 1 .41-.192l2.36 1.966c.12.1.12.284 0 .384l-2.36 1.966a.25.25 0 0 1-.41-.192z"/>
                  </svg>
                </button>
              )}
              {queue.length > 0 && (
                <button className="queue-action-btn queue-action-danger" onClick={clearQueue} title="Limpiar cola">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/>
                    <path fillRule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/>
                  </svg>
                </button>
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
