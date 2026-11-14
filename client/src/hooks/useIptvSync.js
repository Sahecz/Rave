import { useCallback, useEffect, useRef, useState } from 'react';
import socket from '../socket';

const DRIFT_CHECK_MS = 8000; // cada cuánto se compara contra el servidor
const MAX_DRIFT = 3;         // segundos de desfase tolerados antes de corregir (películas/series)
const MAX_LIVE_LAG = 8;      // segundos detrás del vivo antes de saltar al borde
const MUTE_MS = 1000;        // tras aplicar un cambio remoto, no reenviar los eventos que provoca
const STALL_CONFIRM_MS = 1500;
const RECOVERY_DELAYS = [10_000, 20_000, 30_000];

// Sincroniza un <video> de IPTV con el resto de la sala. Además distingue una
// pausa real de un reproductor que sigue en estado "play" pero dejó de recibir
// datos: en ese caso congela la sala y reinicia la conexión automáticamente.
export default function useIptvSync(videoRef, {
  videoId,
  live = false,
  getLiveEdge,
  recover,
}) {
  const [needsTap, setNeedsTap] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const mutedUntil = useRef(0);
  const ready = useRef(false);
  const buffering = useRef(false);
  const waitingTimer = useRef(null);
  const recoveryTimer = useRef(null);
  const recoveryAttempt = useRef(0);
  const liveEdgeRef = useRef(getLiveEdge);
  const recoverRef = useRef(recover);
  liveEdgeRef.current = getLiveEdge;
  recoverRef.current = recover;

  const muted = () => Date.now() < mutedUntil.current;
  const clearWaitingTimer = () => {
    clearTimeout(waitingTimer.current);
    waitingTimer.current = null;
  };
  const clearRecoveryTimer = () => {
    clearTimeout(recoveryTimer.current);
    recoveryTimer.current = null;
  };

  const goLiveEdge = (video) => {
    const edge = liveEdgeRef.current?.();
    if (Number.isFinite(edge) && edge - video.currentTime > 2) video.currentTime = edge;
  };

  const tryPlay = (video) => {
    const p = video.play();
    if (p?.catch) p.then(() => setNeedsTap(false)).catch(() => setNeedsTap(true));
  };

  const finishBuffering = (video, notify = true) => {
    if (!buffering.current) return;
    buffering.current = false;
    recoveryAttempt.current = 0;
    clearWaitingTimer();
    clearRecoveryTimer();
    setIsBuffering(false);
    if (notify) {
      socket.emit('iptv-ready', {
        videoId,
        currentTime: live ? 0 : video.currentTime,
      });
    }
  };

  const armRecovery = (video) => {
    clearRecoveryTimer();
    const attempt = recoveryAttempt.current;
    const delay = RECOVERY_DELAYS[Math.min(attempt, RECOVERY_DELAYS.length - 1)];
    recoveryTimer.current = setTimeout(() => {
      if (!buffering.current || video.ended) return;
      const currentTime = live ? 0 : video.currentTime;
      recoveryAttempt.current += 1;
      console.warn(`[IPTV] conexión sin datos; reintento ${recoveryAttempt.current}`);
      try {
        if (recoverRef.current) {
          recoverRef.current({ video, currentTime, attempt: recoveryAttempt.current });
        } else {
          video.load();
        }
      } catch (err) {
        console.warn('[IPTV] falló el reinicio del reproductor', err);
      }
      armRecovery(video);
    }, delay);
  };

  const beginBuffering = (video) => {
    if (buffering.current || !ready.current || video.paused || video.ended || video.seeking) return;
    buffering.current = true;
    recoveryAttempt.current = 0;
    setIsBuffering(true);
    socket.emit('iptv-buffering', {
      videoId,
      currentTime: live ? 0 : video.currentTime,
    });
    armRecovery(video);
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
      if (buffering.current || video.seeking || muted()) return;

      // Chequeo periódico: corregir solo si de verdad se desfasó.
      if (state.isPlaying !== !video.paused) {
        if (state.isPlaying && needsTapRef.current) return;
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

  // Llamar cuando el video ya tiene metadatos (o el manifiesto HLS está listo).
  const onReady = useCallback(() => {
    ready.current = true;
    requestSync(true);
  }, [requestSync]);

  // Eventos locales del usuario y del búfer.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    ready.current = false;
    buffering.current = false;
    recoveryAttempt.current = 0;
    setNeedsTap(false);
    setIsBuffering(false);

    const nearEnd = () => video.duration && video.duration - video.currentTime < 0.5;
    const onLoadStart = () => { if (!live) ready.current = false; };
    const onPlay = () => {
      if (!ready.current || muted()) return;
      setNeedsTap(false);
      if (live) {
        mutedUntil.current = Date.now() + MUTE_MS;
        goLiveEdge(video);
      }
      socket.emit('play', { currentTime: live ? 0 : video.currentTime });
    };
    const onPause = () => {
      clearWaitingTimer();
      if (!ready.current || muted() || video.ended || nearEnd()) return;
      socket.emit('pause', { currentTime: live ? 0 : video.currentTime });
      // Una pausa manual cancela la espera de este cliente. El servidor procesa
      // primero "pause", así que este "ready" nunca reanuda la sala por accidente.
      finishBuffering(video);
    };
    const onSeeked = () => {
      if (live || !ready.current || muted()) return;
      socket.emit('seek', { currentTime: video.currentTime });
    };
    const onEnded = () => {
      finishBuffering(video);
      if (!live) socket.emit('video-ended', { videoId });
    };
    const onWaiting = () => {
      if (video.paused || video.ended || video.seeking || buffering.current) return;
      clearWaitingTimer();
      waitingTimer.current = setTimeout(() => {
        if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) beginBuffering(video);
      }, STALL_CONFIRM_MS);
    };
    const onCanPlay = () => {
      clearWaitingTimer();
      if (buffering.current && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        finishBuffering(video);
      }
    };

    video.addEventListener('loadstart', onLoadStart);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onWaiting);
    video.addEventListener('playing', onCanPlay);
    video.addEventListener('canplay', onCanPlay);
    return () => {
      if (buffering.current) {
        socket.emit('iptv-ready', { videoId, currentTime: live ? 0 : video.currentTime });
      }
      buffering.current = false;
      clearWaitingTimer();
      clearRecoveryTimer();
      video.removeEventListener('loadstart', onLoadStart);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onWaiting);
      video.removeEventListener('playing', onCanPlay);
      video.removeEventListener('canplay', onCanPlay);
    };
  }, [videoId, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Eventos de la sala → este reproductor.
  useEffect(() => {
    const onPlay = ({ currentTime }) => applyRemote(currentTime, true);
    const onPause = ({ currentTime }) => applyRemote(currentTime, false);
    const onSeek = ({ currentTime }) => {
      const video = videoRef.current;
      if (live || !video || !ready.current) return;
      mutedUntil.current = Date.now() + MUTE_MS;
      video.currentTime = currentTime;
    };
    const onRoomBuffering = ({ currentTime }) => applyRemote(currentTime, false);
    const onRoomResume = ({ currentTime }) => applyRemote(currentTime, true);
    socket.on('play', onPlay);
    socket.on('pause', onPause);
    socket.on('seek', onSeek);
    socket.on('iptv-buffering', onRoomBuffering);
    socket.on('iptv-resume', onRoomResume);
    return () => {
      socket.off('play', onPlay);
      socket.off('pause', onPause);
      socket.off('seek', onSeek);
      socket.off('iptv-buffering', onRoomBuffering);
      socket.off('iptv-resume', onRoomResume);
    };
  }, [applyRemote, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Corrección periódica del desfase, y al volver a la pestaña.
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
    mutedUntil.current = Date.now() + MUTE_MS;
    tryPlay(video);
    requestSync(true);
  };

  return { onReady, needsTap, isBuffering, tap };
}
