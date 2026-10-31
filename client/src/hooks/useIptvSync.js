import { useCallback, useEffect, useRef, useState } from 'react';
import socket from '../socket';

const DRIFT_CHECK_MS = 8000; // cada cuánto se compara contra el servidor
const MAX_DRIFT = 3;         // segundos de desfase tolerados antes de corregir (películas/series)
const MAX_LIVE_LAG = 8;      // segundos detrás del vivo antes de saltar al borde
const MUTE_MS = 1000;        // tras aplicar un cambio remoto, no reenviar los eventos que provoca

// Sincroniza un <video> de IPTV con el resto de la sala usando los mismos
// eventos play/pause/seek que YouTube. El servidor es la referencia: al cargar
// y cada pocos segundos se le pregunta dónde va la sala (sync-request).
//
// live: canal en vivo — no hay tiempo que compartir, solo play/pausa; al
// reanudar todos saltan al borde del directo (getLiveEdge).
export default function useIptvSync(videoRef, { videoId, live = false, getLiveEdge }) {
  const [needsTap, setNeedsTap] = useState(false);
  const mutedUntil = useRef(0);
  const ready = useRef(false);
  const liveEdgeRef = useRef(getLiveEdge);
  liveEdgeRef.current = getLiveEdge;

  const muted = () => Date.now() < mutedUntil.current;

  const goLiveEdge = (video) => {
    const edge = liveEdgeRef.current?.();
    if (Number.isFinite(edge) && edge - video.currentTime > 2) video.currentTime = edge;
  };

  const tryPlay = (video) => {
    const p = video.play();
    if (p?.catch) p.then(() => setNeedsTap(false)).catch(() => setNeedsTap(true));
  };

  const applyRemote = useCallback((currentTime, shouldPlay) => {
    const video = videoRef.current;
    if (!video || !ready.current) return;
    mutedUntil.current = Date.now() + MUTE_MS;
    if (live) {
      if (shouldPlay) goLiveEdge(video);
    } else if (Number.isFinite(currentTime) && Math.abs(video.currentTime - currentTime) > 1) {
      video.currentTime = currentTime;
    }
    if (shouldPlay && video.paused) tryPlay(video);
    else if (!shouldPlay && !video.paused) video.pause();
    if (!shouldPlay) setNeedsTap(false);
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const requestSync = useCallback((force = false) => {
    socket.emit('sync-request', (state) => {
      const video = videoRef.current;
      if (!state || !video || !ready.current) return;
      if (String(state.videoId) !== String(videoId)) return;
      if (force) return applyRemote(state.currentTime, state.isPlaying);
      if (video.seeking || muted()) return;

      // Chequeo periódico: corregir solo si de verdad se desfasó
      if (state.isPlaying !== !video.paused) {
        if (state.isPlaying && needsTapRef.current) return; // esperando el toque del usuario
        return applyRemote(state.currentTime, state.isPlaying);
      }
      if (!state.isPlaying) return;
      if (live) {
        const edge = liveEdgeRef.current?.();
        if (Number.isFinite(edge) && edge - video.currentTime > MAX_LIVE_LAG) {
          mutedUntil.current = Date.now() + MUTE_MS;
          goLiveEdge(video);
        }
      } else if (Math.abs(video.currentTime - state.currentTime) > MAX_DRIFT) {
        applyRemote(state.currentTime, true);
      }
    });
  }, [videoId, live, applyRemote]); // eslint-disable-line react-hooks/exhaustive-deps

  const needsTapRef = useRef(false);
  needsTapRef.current = needsTap;

  // Llamar cuando el video ya tiene metadatos (o el manifiesto HLS está listo)
  const onReady = useCallback(() => {
    ready.current = true;
    requestSync(true);
  }, [requestSync]);

  // Eventos locales del usuario → resto de la sala
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    ready.current = false;
    setNeedsTap(false);

    const nearEnd = () => video.duration && video.duration - video.currentTime < 0.5;
    const onPlay = () => {
      if (!ready.current || muted()) return;
      setNeedsTap(false);
      if (live) {
        // Reanudar un canal en vivo = volver al directo, para quedar igual que los demás
        mutedUntil.current = Date.now() + MUTE_MS;
        goLiveEdge(video);
      }
      socket.emit('play', { currentTime: live ? 0 : video.currentTime });
    };
    const onPause = () => {
      if (!ready.current || muted() || video.ended || nearEnd()) return;
      socket.emit('pause', { currentTime: live ? 0 : video.currentTime });
    };
    const onSeeked = () => {
      if (live || !ready.current || muted()) return;
      socket.emit('seek', { currentTime: video.currentTime });
    };
    const onEnded = () => {
      if (live) return;
      socket.emit('video-ended', { videoId });
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
    };
  }, [videoId, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Eventos de la sala → este reproductor
  useEffect(() => {
    const onPlay = ({ currentTime }) => applyRemote(currentTime, true);
    const onPause = ({ currentTime }) => applyRemote(currentTime, false);
    const onSeek = ({ currentTime }) => {
      const video = videoRef.current;
      if (live || !video || !ready.current) return;
      mutedUntil.current = Date.now() + MUTE_MS;
      video.currentTime = currentTime;
    };
    socket.on('play', onPlay);
    socket.on('pause', onPause);
    socket.on('seek', onSeek);
    return () => {
      socket.off('play', onPlay);
      socket.off('pause', onPause);
      socket.off('seek', onSeek);
    };
  }, [applyRemote, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Corrección periódica del desfase, y al volver a la pestaña
  useEffect(() => {
    const interval = setInterval(() => { if (!document.hidden) requestSync(); }, DRIFT_CHECK_MS);
    const onVisible = () => { if (!document.hidden) requestSync(true); };
    document.addEventListener('visibilitychange', onVisible);
    socket.on('connect', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      socket.off('connect', onVisible);
    };
  }, [requestSync]);

  const tap = () => {
    const video = videoRef.current;
    if (!video) return;
    mutedUntil.current = Date.now() + MUTE_MS; // este play es para alcanzar a la sala, no para avisarle
    tryPlay(video);
    requestSync(true);
  };

  return { onReady, needsTap, tap };
}
