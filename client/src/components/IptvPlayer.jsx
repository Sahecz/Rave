import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

export default function IptvPlayer({ streamId, roomId }) {
  const videoRef = useRef(null);
  const [error, setError] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setError(false);
    setNeedsTap(false);
    const src = `${SERVER}/iptv/hls/${streamId}/index.m3u8?room=${encodeURIComponent(roomId)}`;
    const tryPlay = () => video.play().catch(() => setNeedsTap(true));

    if (Hls.isSupported()) {
      const hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 20 });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, tryPlay);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else setError(true);
      });
      return () => hls.destroy();
    }
    // Safari reproduce HLS de forma nativa
    video.src = src;
    video.addEventListener('loadedmetadata', tryPlay, { once: true });
    return () => { video.removeAttribute('src'); video.load(); };
  }, [streamId, roomId]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000' }}>
      <video ref={videoRef} controls playsInline style={{ width: '100%', height: '100%' }} />
      {needsTap && (
        <button
          onClick={() => { videoRef.current?.play(); setNeedsTap(false); }}
          style={{ position: 'absolute', inset: 0, margin: 'auto', width: 'fit-content', height: 'fit-content', padding: '12px 20px' }}
        >
          ▶ Toca para reproducir
        </button>
      )}
      {error && (
        <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#fff', margin: 0 }}>
          No se pudo cargar el canal
        </p>
      )}
    </div>
  );
}
