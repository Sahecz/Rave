import { useEffect, useRef, useState } from 'react';
import YouTube from 'react-youtube';
import socket from '../socket';
import TwitchPlayer from './TwitchPlayer';

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

export default function Player({ videoId, platform = 'youtube', initialState }) {
  const playerRef = useRef(null);
  const isSyncing = useRef(false);
  const pendingState = useRef(null);
  const isPlayingRef = useRef(false);
  const lastKnownTime = useRef(0);
  const lastKnownTimestamp = useRef(0);
  const [needsTap, setNeedsTap] = useState(false);

  const applySync = (currentTime, shouldPlay) => {
    if (!playerRef.current) return;
    isSyncing.current = true;
    playerRef.current.seekTo(currentTime, true);
    if (shouldPlay) {
      const p = playerRef.current.playVideo();
      // iOS returns a rejected promise when there's no user gesture
      if (isIOS && p && typeof p.catch === 'function') {
        p.catch(() => setNeedsTap(true));
      }
    } else {
      playerRef.current.pauseVideo();
      setNeedsTap(false);
    }
    setTimeout(() => { isSyncing.current = false; }, 1000);
  };

  useEffect(() => {
    if (!initialState) return;
    if (playerRef.current) {
      applySync(initialState.currentTime, initialState.isPlaying);
    } else {
      pendingState.current = initialState;
    }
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
      const expectedTime = lastKnownTime.current + elapsed;
      if (Math.abs(currentTime - expectedTime) > 2.5) {
        socket.emit('seek', { currentTime });
      }
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const onReady = (e) => {
    playerRef.current = e.target;
    if (pendingState.current) {
      applySync(pendingState.current.currentTime, pendingState.current.isPlaying);
      pendingState.current = null;
    } else {
      // Primer video cargado en la sesión sin estado de sync → autoplay
      e.target.playVideo();
    }
  };

  const onStateChange = (e) => {
    if (isSyncing.current) return;
    const state = e.data;
    const currentTime = e.target.getCurrentTime();

    if (state === 5) {
      // Video nuevo cargado (cueVideoById) → autoplay
      e.target.playVideo();
      return;
    }
    if (state === 1) {
      setNeedsTap(false);
      isPlayingRef.current = true;
      lastKnownTime.current = currentTime;
      lastKnownTimestamp.current = Date.now();
      socket.emit('play', { currentTime });
    } else if (state === 2) {
      isPlayingRef.current = false;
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
          <p>Pega un link de YouTube o Twitch en la barra de arriba.</p>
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
