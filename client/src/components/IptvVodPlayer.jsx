import { useEffect, useRef, useState } from 'react';
import useIptvSync from '../hooks/useIptvSync';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

// Película o episodio: archivo servido con soporte de Range por el proxy,
// así que un <video> normal puede buscar sin hls.js. Play/pausa/posición se
// comparten con la sala; al terminar un episodio el servidor pone el siguiente.
export default function IptvVodPlayer({ videoId, platform, roomId }) {
  const videoRef = useRef(null);
  const [error, setError] = useState(false);
  const [id, ext] = String(videoId).split('.');
  const kind = platform === 'iptv-episode' ? 'episode' : 'movie';
  const src = `${SERVER}/iptv/${kind}/${id}?ext=${encodeURIComponent(ext || 'mp4')}&room=${encodeURIComponent(roomId)}`;

  const { onReady, needsTap, tap } = useIptvSync(videoRef, { videoId });

  useEffect(() => { setError(false); }, [videoId]);

  return (
    <div className="iptv-player">
      <video
        key={videoId}
        ref={videoRef}
        src={src}
        controls
        playsInline
        preload="auto"
        onLoadedMetadata={onReady}
        onError={() => setError(true)}
      />
      {needsTap && !error && (
        <button className="iptv-tap" onClick={tap}>▶ Toca para alcanzar a la sala</button>
      )}
      {error && (
        <p className="iptv-player-msg">
          No se pudo cargar este título. Puede estar caído en el proveedor, o el formato no es compatible con el navegador.
        </p>
      )}
    </div>
  );
}
