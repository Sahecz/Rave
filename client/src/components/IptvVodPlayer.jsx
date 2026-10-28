import { useEffect, useRef, useState } from 'react';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

// Película o episodio: archivo servido con soporte de Range por el proxy,
// así que un <video> normal puede buscar sin hls.js.
export default function IptvVodPlayer({ videoId, platform, roomId }) {
  const videoRef = useRef(null);
  const [error, setError] = useState(false);
  const [id, ext] = String(videoId).split('.');
  const kind = platform === 'iptv-episode' ? 'episode' : 'movie';
  const src = `${SERVER}/iptv/${kind}/${id}?ext=${encodeURIComponent(ext || 'mp4')}&room=${encodeURIComponent(roomId)}`;

  useEffect(() => { setError(false); }, [videoId]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000' }}>
      <video ref={videoRef} src={src} controls autoPlay playsInline onError={() => setError(true)} style={{ width: '100%', height: '100%' }} />
      {error && (
        <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#fff', margin: 0, textAlign: 'center', padding: 16 }}>
          No se pudo cargar este título. Puede estar caído en el proveedor, o el formato no es compatible con el navegador.
        </p>
      )}
    </div>
  );
}
