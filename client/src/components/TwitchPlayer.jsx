import { useEffect, useRef } from 'react';
import socket from '../socket';

function loadTwitchScript() {
  return new Promise((resolve) => {
    if (window.Twitch?.Embed) { resolve(); return; }
    const script = document.createElement('script');
    script.src = 'https://embed.twitch.tv/embed/v1.js';
    script.onload = resolve;
    document.head.appendChild(script);
  });
}

export default function TwitchPlayer({ mediaId, platform, initialState }) {
  const containerRef  = useRef(null);
  const playerRef     = useRef(null);
  const isSyncing     = useRef(false);
  const isLive        = platform === 'twitch-live';

  useEffect(() => {
    let destroyed = false;

    loadTwitchScript().then(() => {
      if (destroyed || !containerRef.current) return;
      containerRef.current.innerHTML = '';

      const opts = {
        width: '100%',
        height: '100%',
        parent: [window.location.hostname],
        layout: 'video',
        autoplay: true,
        muted: false,
      };
      if (isLive) {
        opts.channel = mediaId;
      } else {
        opts.video = mediaId;
      }

      const embed = new window.Twitch.Embed(containerRef.current, opts);

      embed.addEventListener(window.Twitch.Embed.VIDEO_READY, () => {
        if (destroyed) return;
        playerRef.current = embed.getPlayer();

        if (!isLive && initialState) {
          isSyncing.current = true;
          playerRef.current.seek(initialState.currentTime);
          if (initialState.isPlaying) playerRef.current.play();
          else playerRef.current.pause();
          setTimeout(() => { isSyncing.current = false; }, 1000);
        }
      });

      embed.addEventListener(window.Twitch.Embed.VIDEO_PLAY, () => {
        if (isSyncing.current || isLive) return;
        const t = playerRef.current?.getCurrentTime() ?? 0;
        socket.emit('play', { currentTime: t });
      });

      embed.addEventListener(window.Twitch.Embed.VIDEO_PAUSE, () => {
        if (isSyncing.current || isLive) return;
        const t = playerRef.current?.getCurrentTime() ?? 0;
        socket.emit('pause', { currentTime: t });
      });
    });

    return () => {
      destroyed = true;
      playerRef.current = null;
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [mediaId, platform]);

  useEffect(() => {
    if (isLive) return;

    const applySync = (currentTime, shouldPlay) => {
      if (!playerRef.current) return;
      isSyncing.current = true;
      playerRef.current.seek(currentTime);
      if (shouldPlay) playerRef.current.play();
      else playerRef.current.pause();
      setTimeout(() => { isSyncing.current = false; }, 1000);
    };

    const onPlay = ({ currentTime }) => applySync(currentTime, true);
    const onPause = ({ currentTime }) => applySync(currentTime, false);
    const onSeek = ({ currentTime }) => {
      if (!playerRef.current) return;
      isSyncing.current = true;
      playerRef.current.seek(currentTime);
      setTimeout(() => { isSyncing.current = false; }, 1000);
    };
    socket.on('play', onPlay);
    socket.on('pause', onPause);
    socket.on('seek', onSeek);

    return () => {
      socket.off('play', onPlay);
      socket.off('pause', onPause);
      socket.off('seek', onSeek);
    };
  }, [isLive]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
