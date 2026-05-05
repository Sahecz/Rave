import { useState } from 'react';
import socket from '../socket';
import YoutubeSearch from './YoutubeSearch';

function extractVideoId(url) {
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

export default function Queue({ queue, hasVideo }) {
  const [input, setInput]       = useState('');
  const [searching, setSearching] = useState(false);

  const addToQueue = () => {
    const id = extractVideoId(input);
    if (!id) return alert('URL de YouTube inválida');
    socket.emit('add-to-queue', { videoId: id });
    setInput('');
  };

  const skip   = () => socket.emit('skip-video');
  const remove = (index) => socket.emit('remove-from-queue', { index });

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
              <div key={i} className={`queue-item ${i === 0 ? 'up-next' : ''}`}>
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
              placeholder="O pega un link de YouTube..."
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
