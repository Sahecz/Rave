import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

export default function Home() {
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState('');
  const navigate = useNavigate();

  const createRoom = () => {
    if (!name.trim()) return;
    const id = Math.random().toString(36).substring(2, 8).toUpperCase();
    sessionStorage.setItem('syncro-name', name.trim());
    navigate(`/room/${id}`);
  };

  const joinRoom = () => {
    if (!name.trim() || !roomId.trim()) return;
    sessionStorage.setItem('syncro-name', name.trim());
    navigate(`/room/${roomId.trim().toUpperCase()}`);
  };

  return (
    <div className="home">
      <div className="home-logo">
        <div className="home-logo-icon">▶</div>
        <h1>Syncro</h1>
      </div>
      <p className="home-tagline">Watch YouTube together, in sync.</p>

      <div className="home-name">
        <label>Tu nombre</label>
        <input
          placeholder="¿Cómo te llamas?"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && createRoom()}
          autoFocus
        />
      </div>

      <div className="home-actions">
        <div className="home-card">
          <p className="home-card-title">Nueva sala</p>
          <button onClick={createRoom} disabled={!name.trim()}>
            Crear sala
          </button>
        </div>

        <div className="home-card">
          <p className="home-card-title">Unirse</p>
          <input
            placeholder="Código de sala"
            value={roomId}
            onChange={e => setRoomId(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === 'Enter' && joinRoom()}
            style={{ fontFamily: 'monospace', letterSpacing: '1px' }}
          />
          <button
            onClick={joinRoom}
            disabled={!name.trim() || !roomId.trim()}
            className="btn-ghost"
          >
            Unirse →
          </button>
        </div>
      </div>
    </div>
  );
}
