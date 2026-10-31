import { useEffect, useRef, useState } from 'react';
import YouTube from 'react-youtube';
import socket from '../socket';
import TwitchPlayer from './TwitchPlayer';
import KickPlayer from './KickPlayer';
import IptvPlayer from './IptvPlayer';
import IptvVodPlayer from './IptvVodPlayer';

export default function Player({ videoId, platform = 'youtube', initialState, roomId }) {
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
  // react-youtube destruye y recrea el iframe entero cada vez que cambia la
  // prop videoId (ver resetPlayer en su código fuente) — eso crea un browsing
  // context nuevo por canción, lo cual reactiva el bloqueo de autoplay del
  // navegador en pestañas en segundo plano, aun cuando ya hubo interacción
  // del usuario. Por eso el <YouTube> de abajo se monta una sola vez con
  // mountedVideoIdRef (nunca cambia) y los cambios de canción posteriores se
  // aplican a mano con loadVideoById sobre el mismo reproductor — igual que
  // hace YouTube.com al avanzar de canción en una playlist sin recrear nada.
  const mountedVideoIdRef = useRef(undefined);
  const loadedVideoIdRef = useRef(undefined);
  const pendingVideoLoad = useRef(null);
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
    const onPlay = ({ currentTime }) => applySync(currentTime, true);
    const onPause = ({ currentTime }) => applySync(currentTime, false);
    const onSeek = ({ currentTime }) => {
      if (!playerRef.current) return;
      isSyncing.current = true;
      playerRef.current.seekTo(currentTime, true);
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
      setTimeout(() => { isSyncing.current = false; }, 1000);
    };
    socket.on('play', onPlay);
    socket.on('pause', onPause);
    socket.on('seek', onSeek);

    // Quitar solo estos handlers: los reproductores de Twitch/IPTV escuchan los mismos eventos
    return () => {
      socket.off('play', onPlay);
      socket.off('pause', onPause);
      socket.off('seek', onSeek);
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

  const showingYouTube = platform === 'youtube' && !!videoId;

  // Cambio de canción con el reproductor ya montado: no tocar la prop videoId
  // del <YouTube> (ver nota arriba) — se carga a mano sobre el mismo iframe.
  useEffect(() => {
    if (!showingYouTube) return;
    if (loadedVideoIdRef.current === undefined) return; // aún no hay montaje inicial
    if (videoId === loadedVideoIdRef.current) return;
    loadedVideoIdRef.current = videoId;
    shouldBePlaying.current = true;
    if (playerRef.current) {
      playerRef.current.loadVideoById(videoId);
    } else {
      pendingVideoLoad.current = videoId;
    }
  }, [videoId, showingYouTube]);

  // El iframe de YouTube se desmontó (cola vacía o se cambió a Twitch/Kick) —
  // limpiar referencias para que la próxima vez que aparezca sea un montaje
  // fresco de verdad, no un loadVideoById sobre un reproductor ya destruido.
  useEffect(() => {
    if (showingYouTube) return;
    mountedVideoIdRef.current = undefined;
    loadedVideoIdRef.current = undefined;
    pendingVideoLoad.current = null;
    playerRef.current = null;
  }, [showingYouTube]);

  const onReady = (e) => {
    playerRef.current = e.target;
    if (pendingVideoLoad.current) {
      const id = pendingVideoLoad.current;
      pendingVideoLoad.current = null;
      shouldBePlaying.current = true;
      e.target.loadVideoById(id);
      return;
    }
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

  if (platform === 'iptv-live') {
    return (
      <div className="player-wrapper">
        <IptvPlayer streamId={videoId} roomId={roomId} />
      </div>
    );
  }

  if (platform === 'iptv-vod' || platform === 'iptv-episode') {
    return (
      <div className="player-wrapper">
        <IptvVodPlayer videoId={videoId} platform={platform} roomId={roomId} />
      </div>
    );
  }

  if (mountedVideoIdRef.current === undefined) {
    mountedVideoIdRef.current = videoId;
    loadedVideoIdRef.current = videoId;
  }

  return (
    <div className="player-wrapper">
      <YouTube
        videoId={mountedVideoIdRef.current}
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
