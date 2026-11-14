import { useCallback, useEffect, useRef, useState } from 'react';
import useIptvSync from '../hooks/useIptvSync';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

// Película o episodio: archivo servido con soporte de Range por el proxy,
// así que un <video> normal puede buscar sin hls.js. Play/pausa/posición se
// comparten con la sala; al terminar un episodio el servidor pone el siguiente.
export default function IptvVodPlayer({ videoId, platform, roomId }) {
  const videoRef = useRef(null);
  const recoveryTimeRef = useRef(null);
  const [error, setError] = useState(false);
  const [id, ext] = String(videoId).split('.');
  const kind = platform === 'iptv-episode' ? 'episode' : 'movie';
  const src = `${SERVER}/iptv/${kind}/${id}?ext=${encodeURIComponent(ext || 'mp4')}&room=${encodeURIComponent(roomId)}`;

  const recover = useCallback(({ video, currentTime }) => {
    setError(false);
    recoveryTimeRef.current = currentTime;
    // load() cancela la petición Range colgada y obliga al navegador a abrir
    // una nueva. loadedmetadata restaura el segundo exacto antes del sync.
    video.load();
  }, []);

  const { onReady, needsTap, isBuffering, tap } = useIptvSync(videoRef, { videoId, recover });

  const handleReady = () => {
    const video = videoRef.current;
    const recoveryTime = recoveryTimeRef.current;
    if (video && Number.isFinite(recoveryTime) && recoveryTime >= 0) {
      video.currentTime = recoveryTime;
      recoveryTimeRef.current = null;
    }
    onReady();
  };

  useEffect(() => { setError(false); }, [videoId]);

  return (
    <div className="iptv-player">
      <video
        key={videoId}
        ref={videoRef}
        src={src}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={handleReady}
        onCanPlay={() => setError(false)}
        onError={() => { if (!isBuffering) setError(true); }}
      />
      {isBuffering && !error && (
        <p className="iptv-player-msg iptv-buffering-msg">Reconectando IPTV… la sala está pausada</p>
      )}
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
