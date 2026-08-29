import { useEffect, useRef, useState } from 'react';
import YouTube from 'react-youtube';
import socket from '../socket';
import TwitchPlayer from './TwitchPlayer';
import KickPlayer from './KickPlayer';

export default function Player({ videoId, platform = 'youtube', initialState }) {
  const playerRef = useRef(null);
  const isSyncing = useRef(false);
  const isResumingFromHidden = useRef(false);
  const pendingState = useRef(null);
  const pendingPlay = useRef(false);
  const isPlayingRef = useRef(false);
  const lastKnownTime = useRef(0);
  const lastKnownTimestamp = useRef(0);
  // Rastrea si el video "debería" estar sonando, independientemente de si el
  // playVideo() más reciente realmente tuvo efecto — el reproductor de YouTube
  // embebido no devuelve una promesa que rechace cuando el navegador bloquea
  // el autoplay en una pestaña en segundo plano, así que no hay forma directa
  // de detectar ese bloqueo. Se usa como red de seguridad al recuperar el foco.
  const shouldBePlaying = useRef(false);
  const [needsTap, setNeedsTap] = useState(false);

  const applySync = (currentTime, shouldPlay) => {
    if (!playerRef.current) return;
    isSyncing.current = true;
    playerRef.current.seekTo(currentTime, true);
    // FIX Bug 2: actualizar el estado de tracking después de sync,
    // para que el detector de drift no detecte un falso salto
    lastKnownTime.current = currentTime;
    lastKnownTimestamp.current = Date.now();
    shouldBePlaying.current = shouldPlay;
    if (shouldPlay) {
      if (document.hidden) {
        // El navegador bloquea play() en tabs en segundo plano — se aplica al volver al foco
        pendingPlay.current = true;
      } else {
        pendingPlay.current = false;
        const p = playerRef.current.playVideo();
        if (p && typeof p.catch === 'function') {
          p.catch(() => setNeedsTap(true));
        }
      }
    } else {
      pendingPlay.current = false;
      playerRef.current.pauseVideo();
      setNeedsTap(false);
    }
    setTimeout(() => { isSyncing.current = false; }, 1000);
  };

  useEffect(() => {
    if (!initialState) return;
    if (!playerRef.current) {
      pendingState.current = initialState;
      return;
    }
    // Llega un room-state nuevo en cada reconexión del socket (incluida una
    // caída silenciosa de medio segundo). Si el reproductor ya está donde
    // debería, un seekTo igual corta/traba el video sin necesidad — solo
    // resincronizar cuando hay drift real o el estado play/pause no coincide.
    const isCurrentlyPlaying = playerRef.current.getPlayerState() === 1;
    const drift = Math.abs(playerRef.current.getCurrentTime() - initialState.currentTime);
    if (isCurrentlyPlaying === initialState.isPlaying && drift < 2) return;
    applySync(initialState.currentTime, initialState.isPlaying);
  }, [initialState]);

  useEffect(() => {
    socket.on('play', ({ currentTime }) => applySync(currentTime, true));
    socket.on('pause', ({ currentTime }) => applySync(currentTime, false));
    socket.on('seek', ({ currentTime }) => {
      if (!playerRef.current) return;
      isSyncing.current = true;
      playerRef.current.seekTo(currentTime, true);
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
      setTimeout(() => { isSyncing.current = false; }, 1000);
    });

    return () => {
      socket.off('play');
      socket.off('pause');
      socket.off('seek');
    };
  }, []);

  // Detect seek by polling (drag on seekbar doesn't emit state change)
  useEffect(() => {
    const interval = setInterval(() => {
      if (!playerRef.current || !isPlayingRef.current || isSyncing.current) return;
      const currentTime = playerRef.current.getCurrentTime();
      const elapsed = (Date.now() - lastKnownTimestamp.current) / 1000;
      // FIX Bug 2+3: si elapsed es muy grande, el tab estuvo suspendido;
      // saltarse el chequeo y solo resetear el tracking para evitar seek falso
      if (elapsed < 3) {
        const expectedTime = lastKnownTime.current + elapsed;
        if (Math.abs(currentTime - expectedTime) > 2.5) {
          socket.emit('seek', { currentTime });
        }
      }
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  // Cuando el tab vuelve al primer plano: si había un play pendiente (bloqueado por el
  // navegador mientras estaba en segundo plano), se aplica ahora con tiempo ajustado.
  // También se silencian emisiones de socket por 1s para evitar seeks falsos.
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) {
        if (pendingPlay.current && playerRef.current) {
          pendingPlay.current = false;
          const elapsed = (Date.now() - lastKnownTimestamp.current) / 1000;
          const adjustedTime = lastKnownTime.current + elapsed;
          isSyncing.current = true;
          isResumingFromHidden.current = true;
          playerRef.current.seekTo(adjustedTime, true);
          lastKnownTime.current = adjustedTime;
          lastKnownTimestamp.current = Date.now();
          const p = playerRef.current.playVideo();
          if (p && typeof p.catch === 'function') {
            p.catch(() => setNeedsTap(true));
          }
          setTimeout(() => {
            isSyncing.current = false;
            isResumingFromHidden.current = false;
          }, 1000);
        } else {
          isResumingFromHidden.current = true;
          if (playerRef.current) {
            lastKnownTime.current = playerRef.current.getCurrentTime();
            // Red de seguridad: si debería estar sonando (p.ej. el navegador bloqueó
            // en silencio el autoplay del siguiente video mientras estaba en segundo
            // plano) pero el reproductor quedó pausado, se reintenta aquí — este
            // playVideo() sí corre con la pestaña visible, así que no lo bloquea.
            const state = playerRef.current.getPlayerState();
            if (shouldBePlaying.current && state !== 1 && state !== 3) {
              const p = playerRef.current.playVideo();
              if (p && typeof p.catch === 'function') {
                p.catch(() => setNeedsTap(true));
              }
            }
          }
          lastKnownTimestamp.current = Date.now();
          setTimeout(() => { isResumingFromHidden.current = false; }, 300);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const onReady = (e) => {
    playerRef.current = e.target;
    if (pendingState.current) {
      applySync(pendingState.current.currentTime, pendingState.current.isPlaying);
      pendingState.current = null;
    } else {
      // Primer video cargado en la sesión sin estado de sync → autoplay
      shouldBePlaying.current = true;
      const p = e.target.playVideo();
      if (p && typeof p.catch === 'function') {
        p.catch(() => setNeedsTap(true));
      }
    }
  };

  const onStateChange = (e) => {
    // FIX Bug 3: ignorar cambios de estado durante sync o al recuperar foco
    if (isSyncing.current || isResumingFromHidden.current) return;
    const state = e.data;
    const currentTime = e.target.getCurrentTime();

    if (state === 5) {
      // Video nuevo cargado (cueVideoById) → autoplay
      shouldBePlaying.current = true;
      e.target.playVideo();
      return;
    }
    if (state === 1) {
      setNeedsTap(false);
      isPlayingRef.current = true;
      shouldBePlaying.current = true;
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
      socket.emit('play', { currentTime });
    } else if (state === 2) {
      isPlayingRef.current = false;
      shouldBePlaying.current = false;
      socket.emit('pause', { currentTime });
    } else if (state === 0) {
      isPlayingRef.current = false;
      socket.emit('video-ended');
    }
  };

  if (!videoId) {
    return (
      <div className="player-placeholder">
        <div className="placeholder-content">
          <div className="placeholder-ring">▶</div>
          <h3>Nada reproduciéndose</h3>
          <p>Pega un link de YouTube, Twitch o Kick en la barra de arriba.</p>
        </div>
      </div>
    );
  }

  if (platform === 'twitch-live' || platform === 'twitch-vod') {
    return (
      <div className="player-wrapper">
        <TwitchPlayer mediaId={videoId} platform={platform} initialState={initialState} />
      </div>
    );
  }

  if (platform === 'kick-live') {
    return (
      <div className="player-wrapper">
        <KickPlayer channel={videoId} />
      </div>
    );
  }

  return (
    <div className="player-wrapper">
      <YouTube
        videoId={videoId}
        onReady={onReady}
        onStateChange={onStateChange}
        opts={{
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 0, controls: 1, rel: 0, modestbranding: 1, playsinline: 1 }
        }}
        className="youtube-player"
      />
      {needsTap && (
        <div className="player-tap-prompt" onClick={() => { playerRef.current?.playVideo(); setNeedsTap(false); }}>
          <span>Toca para sincronizar</span>
        </div>
      )}
    </div>
  );
}
