import { useParams, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import socket from '../socket';
import Player from '../components/Player';
import Chat from '../components/Chat';
import Queue from '../components/Queue';
import IptvPicker, { rememberEpisode } from '../components/IptvPicker';
import NowPlaying from '../components/NowPlaying';
import ChessGame from '../components/Chess';
import EffectOverlay, { EFFECT_DURATION_MS } from '../components/EffectOverlay';
import { useVoiceChat } from '../hooks/useVoiceChat';
import { SOUNDS } from '../sounds';

const YT_KEY = import.meta.env.VITE_YOUTUBE_API_KEY;

async function fetchPlaylistItems(playlistId) {
  const items = [];
  let pageToken = '';
  do {
    const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(playlistId)}&key=${YT_KEY}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    for (const item of data.items) {
      const videoId = item.snippet?.resourceId?.videoId;
      const title = item.snippet?.title;
      if (videoId && title !== 'Private video' && title !== 'Deleted video') {
        items.push({ videoId, title });
      }
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken && items.length < 50);
  return items;
}

function getUserHue(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return (hash * 137) % 360;
}

const isElectron = () => typeof window !== 'undefined' && !!window.electronAPI?.isElectron;

const MAX_AVATAR_SOURCE_SIZE = 8 * 1024 * 1024; // límite del archivo elegido, antes de comprimir

function resizeImageToDataUrl(file, size = 160, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function RoomPage() {
  const MAX_CHAT = 25;
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [users, setUsers] = useState([]);
  const [videoId, setVideoId] = useState(null);
  const [platform, setPlatform] = useState('youtube');
  const [initialState, setInitialState] = useState(null);
  const [queue, setQueue] = useState([]);
  const [messages, setMessages] = useState([]);
  const [urlInput, setUrlInput] = useState('');
  const [name, setName] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [avatar, setAvatar] = useState(() => sessionStorage.getItem('syncro-avatar') || null);
  const [avatars, setAvatars] = useState({});
  const avatarRef = useRef(null);
  const avatarInputRef = useRef(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('syncro-theme') || 'dark');
  const [copied, setCopied] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeTab, setActiveTab] = useState('queue');
  const [showIptv, setShowIptv] = useState(false);
  const [iptvSeriesId, setIptvSeriesId] = useState(null); // abrir el selector directo en una serie
  const [nowTitle, setNowTitle] = useState(null);
  const [nowMeta, setNowMeta] = useState(null);
  const activeTabRef = useRef('queue');
  const faviconLinkRef = useRef(null);
  const origFaviconRef = useRef(null);

  // ── Browser mode (Electron only) ─────────────────────────────────────────
  const [browserMode, setBrowserMode] = useState(false);
  const [browserUrlInput, setBrowserUrlInput] = useState('');
  const [browserCurrentUrl, setBrowserCurrentUrl] = useState('');
  const [browserNavState, setBrowserNavState] = useState({ canGoBack: false, canGoForward: false });
  const playerAreaRef = useRef(null);

  const setTab = (tab) => {
    activeTabRef.current = tab;
    setActiveTab(tab);
    if (tab === 'chat') setUnreadCount(0);
  };
  const [activeEffect, setActiveEffect] = useState(null); // { effect, name }
  const effectTimeoutRef = useRef(null);
  const [chessGame, setChessGame] = useState(null);
  // { white, black, myColor: 'w'|'b'|null, fen, gameStatus: 'active'|'ended', winner, endReason }
  const [chessMinimized, setChessMinimizedState] = useState(false);
  const [chessBadge, setChessBadge] = useState(false);
  const [panelWidth, setPanelWidth] = useState(() => parseInt(localStorage.getItem('syncro-panel-width') || '300', 10));
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const chessMinimizedRef = useRef(false);
  const chessMyColorRef = useRef(null);
  const panelResizingRef = useRef(false);
  const panelStartXRef = useRef(0);
  const panelStartWRef = useRef(0);

  const setChessMinimized = (val) => { chessMinimizedRef.current = val; setChessMinimizedState(val); };

  const { inVoice, voiceUsers, isMuted, speaking, joinVoice, leaveVoice, toggleMute } = useVoiceChat(name);

  useEffect(() => {
    const savedName = sessionStorage.getItem('syncro-name');
    if (savedName) setName(savedName);
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  useEffect(() => { avatarRef.current = avatar; }, [avatar]);

  const applyAvatar = async (file) => {
    if (!file) return;
    if (file.size > MAX_AVATAR_SOURCE_SIZE) return alert('La imagen es demasiado grande (máx 8MB)');
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      sessionStorage.setItem('syncro-avatar', dataUrl);
      setAvatar(dataUrl);
      if (name) socket.emit('update-avatar', { avatar: dataUrl });
    } catch {
      alert('No se pudo cargar la imagen');
    }
  };

  const removeAvatar = () => {
    sessionStorage.removeItem('syncro-avatar');
    setAvatar(null);
    if (name) socket.emit('update-avatar', { avatar: null });
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('syncro-theme', theme);
  }, [theme]);

  // Save original favicon on mount; cleanup on unmount
  useEffect(() => {
    const link = document.querySelector("link[rel~='icon']");
    if (link) { faviconLinkRef.current = link; origFaviconRef.current = link.href; }
    return () => {
      document.title = 'Syncro';
      if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => { });
    };
  }, []);

  // Update tab title, favicon badge, and taskbar badge on unread change
  useEffect(() => {
    if (unreadCount === 0) {
      document.title = 'Syncro';
      if (faviconLinkRef.current && origFaviconRef.current) {
        faviconLinkRef.current.href = origFaviconRef.current;
      }
      if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => { });
      return;
    }

    document.title = `(${unreadCount}) Syncro`;
    if ('setAppBadge' in navigator) navigator.setAppBadge(unreadCount).catch(() => { });

    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const drawBadge = () => {
      ctx.fillStyle = '#e53935';
      ctx.beginPath();
      ctx.arc(24, 8, 7.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unreadCount > 9 ? '9+' : String(unreadCount), 24, 8);
      if (faviconLinkRef.current) faviconLinkRef.current.href = canvas.toDataURL('image/png');
    };
    const img = new Image();
    img.onload = () => { ctx.drawImage(img, 0, 0, 32, 32); drawBadge(); };
    img.onerror = () => {
      ctx.fillStyle = '#e53935';
      ctx.roundRect(0, 0, 32, 32, 8);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('▶', 16, 17);
      drawBadge();
    };
    img.src = '/favicon.svg';
  }, [unreadCount]);

  // Clear badges when tab regains focus and chat is active
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden && activeTabRef.current === 'chat') setUnreadCount(0);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const onMove = (e) => {
      if (!panelResizingRef.current) return;
      const delta = panelStartXRef.current - e.clientX;
      const newW = Math.min(Math.max(panelStartWRef.current + delta, 220), window.innerWidth * 0.55);
      setPanelWidth(newW);
      localStorage.setItem('syncro-panel-width', Math.round(newW));
    };
    const onUp = () => { panelResizingRef.current = false; setIsDraggingPanel(false); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, []);

  useEffect(() => {
    if (!name) return;

    const joinRoom = () => socket.emit('join-room', { roomId, name, avatar: avatarRef.current });
    joinRoom();
    socket.on('connect', joinRoom); // re-unirse si el socket reconecta

    socket.on('room-state', ({ videoId, platform, title, meta, isPlaying, currentTime, users, queue, messages, avatars }) => {
      setVideoId(videoId);
      setPlatform(platform || 'youtube');
      setNowTitle(title || null);
      setNowMeta(meta || null);
      if (meta?.kind === 'episode') rememberEpisode(meta);
      setUsers(users);
      setQueue(queue || []);
      setMessages((messages || []).slice(-MAX_CHAT));
      setAvatars(avatars || {});
      if (videoId) setInitialState({ isPlaying, currentTime });
    });

    socket.on('user-joined', ({ name: joined, avatar: joinedAvatar, users }) => {
      setUsers(users);
      setAvatars(prev => {
        const next = { ...prev };
        if (joinedAvatar) next[joined] = joinedAvatar;
        else delete next[joined];
        return next;
      });
      setMessages(prev => [...prev, { type: 'system', message: `${joined} se unió`, timestamp: Date.now() }].slice(-MAX_CHAT));
    });

    socket.on('user-left', ({ name: left, users }) => {
      setUsers(users);
      setMessages(prev => [...prev, { type: 'system', message: `${left} salió`, timestamp: Date.now() }].slice(-MAX_CHAT));
    });

    socket.on('avatar-updated', ({ name: who, avatar: newAvatar }) => {
      setAvatars(prev => {
        const next = { ...prev };
        if (newAvatar) next[who] = newAvatar;
        else delete next[who];
        return next;
      });
    });

    socket.on('video-change', ({ videoId, platform, title, meta }) => {
      setVideoId(videoId);
      setPlatform(platform || 'youtube');
      setInitialState(null);
      setNowTitle(title || null);
      setNowMeta(meta || null);
      if (meta?.kind === 'episode') rememberEpisode(meta);
      if (title && videoId) {
        const label = (platform === 'twitch-live' || platform === 'kick-live' || platform === 'iptv-live') ? 'En vivo' : 'Reproduciendo ahora';
        setMessages(prev => [...prev, {
          type: 'system',
          subtype: 'now-playing',
          message: label,
          title,
          timestamp: Date.now()
        }].slice(-MAX_CHAT));
      }
    });
    socket.on('queue-updated', ({ queue }) => setQueue(queue));
    socket.on('chat-message', (msg) => {
      setMessages(prev => [...prev, msg].slice(-MAX_CHAT));
      if (msg.name !== name && (document.hidden || activeTabRef.current !== 'chat')) {
        setUnreadCount(prev => prev + 1);
        if ('Notification' in window && Notification.permission === 'granted') {
          const body = msg.type === 'gif' ? '(GIF)' : msg.type === 'image' ? '(Foto)' : msg.type === 'voice' ? '(Audio)' : msg.message;
          new Notification(`${msg.name} en Syncro`, { body, icon: '/favicon.svg' });
        }
      }
    });

    socket.on('reactions-updated', ({ msgId, reactions }) => {
      setMessages(prev => prev.map(m => m.id === msgId ? { ...m, reactions } : m));
    });

    socket.on('chess-start', ({ white, black, inviteId }) => {
      const myColor = name === white ? 'w' : name === black ? 'b' : null;
      chessMyColorRef.current = myColor;
      setChessGame({ white, black, myColor, fen: 'start', gameStatus: 'active', winner: null, endReason: null });
      setChessMinimized(false);
      setChessBadge(false);
      setMessages(prev => prev.map(m => m.type === 'chess-invite' && m.inviteId === inviteId ? { ...m, accepted: true } : m));
      setTab('chat');
    });

    socket.on('chess-move', ({ fen }) => {
      setChessGame(prev => prev ? { ...prev, fen } : prev);
      const myColor = chessMyColorRef.current;
      if (myColor && fen.split(' ')[1] === myColor && chessMinimizedRef.current) {
        setChessBadge(true);
        setMessages(m => [...m, { type: 'system', message: '¡Es tu turno de mover! ♟', timestamp: Date.now() }].slice(-MAX_CHAT));
      }
    });

    socket.on('chess-declined', ({ inviteId }) => {
      setMessages(prev => prev.map(m => m.type === 'chess-invite' && m.inviteId === inviteId ? { ...m, declined: true } : m));
    });

    socket.on('chess-end', ({ reason, winner }) => {
      setChessGame(prev => prev ? { ...prev, gameStatus: 'ended', winner, endReason: reason } : null);
    });

    socket.on('play-effect', ({ effect, sound, name: from }) => {
      if (effect === 'sonido') {
        const s = SOUNDS.find(s => s.key === sound);
        if (s) new Audio(s.file).play().catch(() => {});
        return;
      }
      clearTimeout(effectTimeoutRef.current);
      setActiveEffect({ effect, name: from });
      effectTimeoutRef.current = setTimeout(() => setActiveEffect(null), EFFECT_DURATION_MS);
    });

    return () => {
      socket.off('connect', joinRoom);
      socket.emit('leave-room');
      socket.off('room-state');
      socket.off('user-joined');
      socket.off('user-left');
      socket.off('avatar-updated');
      socket.off('video-change');
      socket.off('queue-updated');
      socket.off('chat-message');
      socket.off('reactions-updated');
      socket.off('chess-start');
      socket.off('chess-move');
      socket.off('chess-declined');
      socket.off('chess-end');
      socket.off('play-effect');
      clearTimeout(effectTimeoutRef.current);
    };
  }, [name, roomId]);

  // ── Browser mode effects ─────────────────────────────────────────────────
  useEffect(() => {
    if (!isElectron()) return;
    const api = window.electronAPI.browser;
    const offUrl = api.onUrlChanged(url => { setBrowserCurrentUrl(url); setBrowserUrlInput(url); });
    const offNav = api.onNavState(state => setBrowserNavState(state));
    return () => { offUrl(); offNav(); };
  }, []);

  // Keep BrowserView bounds in sync with the player area element
  useEffect(() => {
    if (!browserMode || !isElectron()) return;
    const api = window.electronAPI.browser;

    const sync = () => {
      if (!playerAreaRef.current) return;
      const r = playerAreaRef.current.getBoundingClientRect();
      api.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
    };

    const ro = new ResizeObserver(sync);
    if (playerAreaRef.current) ro.observe(playerAreaRef.current);
    window.addEventListener('resize', sync);
    sync();
    return () => { ro.disconnect(); window.removeEventListener('resize', sync); };
  }, [browserMode, panelWidth]);

  const openBrowserMode = () => {
    if (!isElectron()) return;
    setBrowserMode(true);
    // Wait one frame for layout to settle before reading bounds
    requestAnimationFrame(() => {
      if (!playerAreaRef.current) return;
      const r = playerAreaRef.current.getBoundingClientRect();
      window.electronAPI.browser.show({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
    });
  };

  const closeBrowserMode = () => {
    setBrowserMode(false);
    if (isElectron()) window.electronAPI.browser.hide();
  };

  const browserNavigate = (url) => {
    if (!url.trim()) return;
    window.electronAPI.browser.navigate(url.trim());
  };

  const handleBrowserBarKey = (e) => {
    if (e.key === 'Enter') browserNavigate(browserUrlInput);
  };

  const extractVideoId = (url) => {
    const match = url.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  };

  const extractPlaylistId = (url) => {
    const match = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  };

  const extractTwitchInfo = (url) => {
    const vodMatch = url.match(/twitch\.tv\/videos\/(\d+)/);
    if (vodMatch) return { platform: 'twitch-vod', id: vodMatch[1] };
    const liveMatch = url.match(/twitch\.tv\/([a-zA-Z0-9_]{1,25})\/?$/);
    if (liveMatch && liveMatch[1] !== 'videos') return { platform: 'twitch-live', id: liveMatch[1] };
    return null;
  };

  const extractKickInfo = (url) => {
    const liveMatch = url.match(/kick\.com\/([a-zA-Z0-9_]{1,25})\/?$/);
    if (liveMatch && !['video', 'videos', 'category', 'categories'].includes(liveMatch[1].toLowerCase())) {
      return { platform: 'kick-live', id: liveMatch[1] };
    }
    return null;
  };

  const playNow = () => {
    const twitch = extractTwitchInfo(urlInput);
    if (twitch) {
      socket.emit('video-change', { videoId: twitch.id, platform: twitch.platform });
      setUrlInput('');
      return;
    }
    const kick = extractKickInfo(urlInput);
    if (kick) {
      socket.emit('video-change', { videoId: kick.id, platform: kick.platform });
      setUrlInput('');
      return;
    }
    const id = extractVideoId(urlInput);
    if (!id) return alert('URL de YouTube, Twitch o Kick inválida');
    socket.emit('video-change', { videoId: id, platform: 'youtube' });
    setUrlInput('');
  };

  const addToQueue = async () => {
    const playlistId = extractPlaylistId(urlInput);
    if (playlistId) {
      if (!YT_KEY) return alert('No hay API key de YouTube configurada');
      try {
        const items = await fetchPlaylistItems(playlistId);
        if (items.length === 0) return alert('La playlist está vacía o es privada');
        socket.emit('add-playlist', { items });
        setUrlInput('');
      } catch {
        alert('Error al cargar la playlist');
      }
      return;
    }
    const id = extractVideoId(urlInput);
    if (!id) return alert('URL de YouTube inválida');
    socket.emit('add-to-queue', { videoId: id });
    setUrlInput('');
  };

  const copyRoomId = () => {
    navigator.clipboard.writeText(roomId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!name) {
    return (
      <div className="home">
        <div className="home-logo">
          <div className="home-logo-icon">▶</div>
          <h1>Syncro</h1>
        </div>
        <p className="home-tagline">
          Sala <span style={{ fontFamily: 'monospace', color: 'var(--accent)', letterSpacing: '1px' }}>{roomId}</span>
        </p>
        <div className="home-name">
          <label>Tu nombre</label>
          <input
            placeholder="¿Cómo te llamas?"
            value={nameInput}
            onChange={e => setNameInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && nameInput.trim()) {
                sessionStorage.setItem('syncro-name', nameInput.trim());
                setName(nameInput.trim());
              }
            }}
            autoFocus
          />
        </div>
        <div className="home-avatar-picker">
          <div
            className="avatar-picker-circle"
            style={{ '--bubble-hue': getUserHue(nameInput || '?') }}
            onClick={() => avatarInputRef.current?.click()}
            title="Elegir foto de perfil"
          >
            {avatar ? <img src={avatar} alt="preview" className="avatar-img" /> : <span className="avatar-picker-plus">+</span>}
          </div>
          <div className="home-avatar-actions">
            <span className="avatar-picker-label">Foto de perfil (opcional)</span>
            {avatar && <button type="button" className="btn-ghost avatar-remove-btn" onClick={removeAvatar}>Quitar</button>}
          </div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={e => { applyAvatar(e.target.files?.[0]); e.target.value = ''; }}
          />
        </div>
        <div className="home-actions" style={{ maxWidth: 340 }}>
          <div className="home-card">
            <button
              onClick={() => {
                if (!nameInput.trim()) return;
                sessionStorage.setItem('syncro-name', nameInput.trim());
                setName(nameInput.trim());
              }}
              disabled={!nameInput.trim()}
            >
              Entrar →
            </button>
            <button className="btn-ghost" onClick={() => navigate('/')}>
              Volver al inicio
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="room">
      <div className="room-header">
        <span className="room-logo" onClick={() => navigate('/')} title="Volver al inicio">SYNCRO</span>
        <div className="room-header-sep" />
        <button
          className={`room-id-btn ${copied ? 'room-id-copied' : ''}`}
          onClick={copyRoomId}
          title="Copiar código de sala"
        >
          {roomId}
          <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>{copied ? '✓' : '⧉'}</span>
        </button>
        <div className="url-bar">
          <input
            placeholder="YouTube, Twitch, Kick o playlist..."
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && playNow()}
          />
          <button onClick={playNow}>▶ Ahora</button>
          <button onClick={addToQueue} className="btn-ghost">+ Cola</button>
          <button onClick={() => setShowIptv(true)} className="btn-ghost" title="Canales de TV en vivo">📺 TV</button>
        </div>
        <div className="users">
          {users.map((u, i) => {
            const isMe = u === name;
            return (
              <span
                key={i}
                className={`avatar${voiceUsers.includes(u) ? ' in-voice' : ''}${speaking[u] ? ' speaking' : ''}${isMe ? ' avatar-self' : ''}`}
                title={isMe ? 'Cambiar tu foto' : u}
                style={{ '--bubble-hue': getUserHue(u) }}
                onClick={isMe ? () => avatarInputRef.current?.click() : undefined}
              >
                {avatars[u]
                  ? <img src={avatars[u]} alt={u} className="avatar-img" />
                  : u[0]?.toUpperCase()}
              </span>
            );
          })}
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={e => { applyAvatar(e.target.files?.[0]); e.target.value = ''; }}
          />
        </div>
        <div className="voice-controls">
          {!inVoice ? (
            <button className="btn-ghost voice-btn" onClick={joinVoice} title="Unirse al chat de voz">
              VOZ
            </button>
          ) : (
            <>
              <button
                className={`btn-ghost voice-btn${isMuted ? ' voice-muted' : ''}`}
                onClick={toggleMute}
                title={isMuted ? 'Activar micrófono (Ctrl+D)' : 'Silenciar (Ctrl+D)'}
              >
                {isMuted ? 'SIL' : 'MIC'}
              </button>
              <button className="btn-ghost voice-btn voice-leave" onClick={leaveVoice} title="Salir de voz">
                ✕
              </button>
            </>
          )}
        </div>
        <div
          className={`theme-pill${theme === 'light' ? ' is-light' : ''}`}
          onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
          role="button"
          tabIndex={0}
          title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          onKeyDown={e => e.key === 'Enter' && setTheme(t => t === 'dark' ? 'light' : 'dark')}
        >
          <span className="pill-icon pill-moon">🌙</span>
          <span className="pill-knob" />
          <span className="pill-icon pill-sun">☀️</span>
        </div>
        {isElectron() && (
          <button
            className={`btn-ghost browse-btn${browserMode ? ' browse-btn-active' : ''}`}
            onClick={browserMode ? closeBrowserMode : openBrowserMode}
            title={browserMode ? 'Cerrar navegador' : 'Navegar en la web'}
          >
            {browserMode ? '✕ Web' : '⊕ Web'}
          </button>
        )}
      </div>

      {browserMode && (
        <div className="browser-bar">
          <button
            className="btn-ghost browser-nav-btn"
            onClick={() => window.electronAPI.browser.back()}
            disabled={!browserNavState.canGoBack}
            title="Atrás"
          >←</button>
          <button
            className="btn-ghost browser-nav-btn"
            onClick={() => window.electronAPI.browser.forward()}
            disabled={!browserNavState.canGoForward}
            title="Adelante"
          >→</button>
          <button
            className="btn-ghost browser-nav-btn"
            onClick={() => window.electronAPI.browser.reload()}
            title="Recargar"
          >↺</button>
          <input
            className="browser-url-input"
            value={browserUrlInput}
            onChange={e => setBrowserUrlInput(e.target.value)}
            onKeyDown={handleBrowserBarKey}
            onFocus={e => e.target.select()}
            placeholder="Busca o escribe una URL..."
            spellCheck={false}
          />
          <button onClick={() => browserNavigate(browserUrlInput)} title="Ir">Ir</button>
        </div>
      )}

      <div className="mobile-url-bar">
        <input
          placeholder="YouTube, Twitch, Kick o playlist..."
          value={urlInput}
          onChange={e => setUrlInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && playNow()}
        />
        <button onClick={playNow} title="Reproducir ahora">▶</button>
        <button onClick={addToQueue} className="btn-ghost" title="Agregar a cola">+</button>
        <button onClick={() => setShowIptv(true)} className="btn-ghost" title="Canales de TV en vivo">📺</button>
      </div>

      <div className="room-body">
        <div ref={playerAreaRef} style={{ flex: 1, overflow: 'hidden', display: 'flex', position: 'relative' }}>
          {browserMode && (
            <div className="browser-overlay-placeholder">
              <span>Navegador activo</span>
            </div>
          )}
          {!browserMode && <Player videoId={videoId} platform={platform} initialState={initialState} roomId={roomId} />}
          {!browserMode && !showIptv && (
            <NowPlaying
              videoId={videoId}
              platform={platform}
              title={nowTitle}
              meta={nowMeta}
              onOpenEpisodes={(seriesId) => { setIptvSeriesId(seriesId); setShowIptv(true); }}
            />
          )}
        </div>

        <div
          className="panel-resize-handle"
          onMouseDown={e => {
            panelResizingRef.current = true;
            setIsDraggingPanel(true);
            panelStartXRef.current = e.clientX;
            panelStartWRef.current = panelWidth;
          }}
        />
        {isDraggingPanel && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 999, cursor: 'ew-resize' }} />
        )}
        <div className="right-panel" style={{ width: panelWidth, flexShrink: 0 }}>
          <div className="tabs">
            <button
              className={`tab ${activeTab === 'queue' ? 'active' : ''}`}
              onClick={() => setTab('queue')}
            >
              Cola {queue.length > 0 && <span className="tab-badge">{queue.length}</span>}
            </button>
            <button
              className={`tab ${activeTab === 'chat' ? 'active' : ''}`}
              onClick={() => setTab('chat')}
            >
              Chat {unreadCount > 0 && <span className="tab-badge tab-badge-unread">{unreadCount > 99 ? '99+' : unreadCount}</span>}
            </button>
            <button
              className={`tab ${activeTab === 'members' ? 'active' : ''}`}
              onClick={() => setTab('members')}
            >
              Sala {users.length > 0 && <span className="tab-badge">{users.length}</span>}
            </button>
          </div>
          <div className="tabs-divider" />

          {activeTab === 'queue' && <Queue queue={queue} hasVideo={!!videoId} />}
          <div style={{ display: activeTab === 'chat' ? 'contents' : 'none' }}>
            <Chat
              name={name}
              messages={messages}
              chessActive={!!chessGame}
              onChessInvite={() => socket.emit('chess-invite')}
              onChessAccept={inviteId => socket.emit('chess-accept', { inviteId })}
              onChessDecline={inviteId => socket.emit('chess-decline', { inviteId })}
            />
          </div>
          {activeTab === 'members' && (
            <div className="members-panel">
              <div className="members-stats">
                <span className="members-stat">
                  <span className="stat-dot online" />
                  {users.length} en sala
                </span>
                {voiceUsers.length > 0 && (
                  <span className="members-stat">
                    <span className="stat-dot voice" />
                    {voiceUsers.length} en voz
                  </span>
                )}
              </div>
              <div className="members-scroll">
                {users.map((u, i) => {
                  const inVoice = voiceUsers.includes(u);
                  const isSpeaking = !!speaking[u];
                  const isMe = u === name;
                  return (
                    <div key={i} className="member-item">
                      <div className="member-avatar-wrap">
                        <span
                          className={`member-avatar${inVoice ? ' in-voice' : ''}${isSpeaking ? ' speaking' : ''}${isMe ? ' avatar-self' : ''}`}
                          style={{ '--bubble-hue': getUserHue(u) }}
                          title={isMe ? 'Cambiar tu foto' : undefined}
                          onClick={isMe ? () => avatarInputRef.current?.click() : undefined}
                        >
                          {avatars[u]
                            ? <img src={avatars[u]} alt={u} className="avatar-img" />
                            : u[0]?.toUpperCase()}
                        </span>
                        <span className="member-status-dot" />
                      </div>
                      <div className="member-info">
                        <span className="member-name">
                          {u}{isMe && <span className="member-you"> · tú</span>}
                        </span>
                        {isSpeaking ? (
                          <span className="member-sub speaking">
                            <span className="speak-wave">
                              <i className="speak-bar" /><i className="speak-bar" /><i className="speak-bar" />
                            </span>
                            Hablando
                          </span>
                        ) : inVoice ? (
                          <span className="member-sub voice">En voz</span>
                        ) : (
                          <span className="member-sub">En sala</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {chessGame && !chessMinimized && (
        <ChessGame
          white={chessGame.white}
          black={chessGame.black}
          myColor={chessGame.myColor}
          fen={chessGame.fen}
          gameStatus={chessGame.gameStatus}
          winner={chessGame.winner}
          endReason={chessGame.endReason}
          onMove={fen => socket.emit('chess-move', { fen })}
          onEnd={(reason, winner) => socket.emit('chess-end', { reason, winner })}
          onResign={() => socket.emit('chess-resign')}
          onMinimize={() => setChessMinimized(true)}
          onClose={() => { setChessGame(null); setChessMinimized(false); setChessBadge(false); }}
        />
      )}
      {chessGame && chessMinimized && (
        <div
          className="chess-fab"
          onClick={() => { setChessMinimized(false); setChessBadge(false); }}
          title="Abrir ajedrez"
        >
          ♟
          {chessBadge && <span className="chess-fab-badge">!</span>}
        </div>
      )}
      {activeEffect && <EffectOverlay effect={activeEffect.effect} name={activeEffect.name} />}
      {showIptv && (
        <IptvPicker
          roomId={roomId}
          nowPlaying={{ videoId, platform, meta: nowMeta }}
          openSeriesId={iptvSeriesId}
          onClose={() => { setShowIptv(false); setIptvSeriesId(null); }}
        />
      )}
    </div>
  );
}
