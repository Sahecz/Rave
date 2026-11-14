import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import useIptvSync from '../hooks/useIptvSync';

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

// Canal en vivo. Todos piden el mismo m3u8 al proxy (cacheado en el servidor)
// y se mantienen a la misma distancia del borde del directo, así ven lo mismo.
export default function IptvPlayer({ streamId, roomId }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [error, setError] = useState(false);

  const recover = useCallback(({ video }) => {
    setError(false);
    const hls = hlsRef.current;
    if (hls) {
      hls.stopLoad();
      hls.startLoad(-1);
    } else {
      video.load();
    }
  }, []);

  const { onReady, needsTap, isBuffering, tap } = useIptvSync(videoRef, {
    videoId: streamId,
    live: true,
    recover,
    getLiveEdge: () => {
      const video = videoRef.current;
      if (hlsRef.current?.liveSyncPosition != null) return hlsRef.current.liveSyncPosition;
      // Safari (HLS nativo): el final del rango buscable menos un margen
      if (video?.seekable?.length) return video.seekable.end(video.seekable.length - 1) - 6;
      return NaN;
    },
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setError(false);
    const src = `${SERVER}/iptv/hls/${streamId}/index.m3u8?room=${encodeURIComponent(roomId)}`;

    if (Hls.isSupported()) {
      const hls = new Hls({ liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 6, maxBufferLength: 20 });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else setError(true);
      });
      return () => { hls.destroy(); hlsRef.current = null; };
    }
    // Safari reproduce HLS de forma nativa
    video.src = src;
    video.addEventListener('loadedmetadata', onReady, { once: true });
    return () => {
      video.removeEventListener('loadedmetadata', onReady);
      video.removeAttribute('src');
      video.load();
    };
  }, [streamId, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="iptv-player">
      <video ref={videoRef} controls playsInline />
      {isBuffering && !error && (
        <p className="iptv-player-msg iptv-buffering-msg">Reconectando IPTV… la sala está pausada</p>
      )}
      {needsTap && !error && (
        <button className="iptv-tap" onClick={tap}>▶ Toca para unirte a la transmisión</button>
      )}
      {error && <p className="iptv-player-msg">No se pudo cargar el canal</p>}
    </div>
  );
}
