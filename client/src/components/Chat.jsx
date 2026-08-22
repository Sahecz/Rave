import { useState, useEffect, useRef, useMemo } from 'react';
import socket from '../socket';
import GiphyPicker from './GiphyPicker';
import { SOUNDS } from '../sounds';

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

function fmt(s) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function replyPreviewText(replyTo) {
  if (!replyTo) return '';
  if (replyTo.type === 'gif')   return '[GIF]';
  if (replyTo.type === 'image') return '[Foto]';
  if (replyTo.type === 'voice') return '[Audio]';
  return replyTo.message;
}

function getWaveformBars(url) {
  const seed = url ? url.slice(-24) : '';
  return Array.from({ length: 22 }, (_, i) => {
    let h = 0;
    for (let j = 0; j < seed.length; j++) h = (h * 31 + seed.charCodeAt(j) + i * 7) >>> 0;
    return 22 + (h % 62);
  });
}

function VoicePlayer({ url }) {
  const [playing, setPlaying]       = useState(false);
  const [progress, setProgress]     = useState(0);
  const [currentTime, setCurrent]   = useState(0);
  const [duration, setDuration]     = useState(0);
  const audioRef = useRef(null);
  const bars = useMemo(() => getWaveformBars(url), [url]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    playing ? a.pause() : a.play();
  };

  const seek = (e) => {
    if (!audioRef.current || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct  = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = pct * duration;
  };

  return (
    <div className="voice-player">
      <button className="vp-btn" onClick={toggle}>
        {playing
          ? <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor"><rect x="1" y="0" width="3" height="10"/><rect x="6" y="0" width="3" height="10"/></svg>
          : <svg width="8" height="9" viewBox="0 0 10 10" fill="currentColor"><polygon points="1,0 10,5 1,10"/></svg>
        }
      </button>
      <div className="vp-waveform" onClick={seek}>
        {bars.map((h, i) => (
          <div
            key={i}
            className={`vp-bar${progress > (i / bars.length) * 100 ? ' played' : ''}`}
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
      <span className="vp-time">{fmt(playing ? currentTime : (duration || 0))}</span>
      <audio
        ref={audioRef}
        src={url}
        onTimeUpdate={() => {
          const a = audioRef.current;
          if (!a || !a.duration) return;
          setCurrent(a.currentTime);
          setProgress((a.currentTime / a.duration) * 100);
        }}
        onLoadedMetadata={e => setDuration(e.target.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false); setProgress(0); setCurrent(0);
          if (audioRef.current) audioRef.current.currentTime = 0;
        }}
      />
    </div>
  );
}

const REACTIONS = ['👍','❤️','😂','😮','😢','🔥','👏','🎵'];

function getUserHue(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return (hash * 137) % 360;
}

const MAX_RECORDING_MS = 60_000;

const CHAT_COMMANDS = { '/semen': 'semen' };
const SOUND_COMMAND = '/sonido';

export default function Chat({ name, messages, chessActive, onChessInvite, onChessAccept, onChessDecline }) {
  const [input, setInput]             = useState('');
  const [showGiphy, setShowGiphy]     = useState(false);
  const [lightbox, setLightbox]       = useState(null);
  const [replyTo, setReplyTo]         = useState(null);
  const [typingUsers, setTypingUsers]     = useState([]);
  const [openPickerFor, setOpenPickerFor] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSecs, setRecordingSecs] = useState(0);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const bottomRef        = useRef(null);
  const chatRef          = useRef(null);
  const isAtBottomRef    = useRef(true);
  const fileRef          = useRef(null);
  const typingTimeout    = useRef(null);
  const inputRef         = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef   = useRef([]);
  const recordingTimerRef = useRef(null);

  useEffect(() => {
    if (!lightbox) return;
    const close = (e) => { if (e.key === 'Escape') setLightbox(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [lightbox]);

  useEffect(() => {
    if (openPickerFor === null) return;
    const close = (e) => {
      if (!e.target.closest('.reaction-picker') && !e.target.closest('.msg-react-btn')) {
        setOpenPickerFor(null);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [openPickerFor]);

  useEffect(() => {
    if (isAtBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, typingUsers]);

  const onScroll = () => {
    const el = chatRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    isAtBottomRef.current = atBottom;
    setShowScrollBtn(!atBottom);
  };

  const scrollToBottom = () => {
    isAtBottomRef.current = true;
    setShowScrollBtn(false);
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    const onTyping     = ({ name: n }) => setTypingUsers(prev => prev.includes(n) ? prev : [...prev, n]);
    const onStopTyping = ({ name: n }) => setTypingUsers(prev => prev.filter(x => x !== n));
    socket.on('typing',      onTyping);
    socket.on('stop-typing', onStopTyping);
    return () => {
      socket.off('typing',      onTyping);
      socket.off('stop-typing', onStopTyping);
      socket.emit('stop-typing');
      clearTimeout(typingTimeout.current);
    };
  }, []);

  // Quitar a alguien del indicador de typing cuando manda un mensaje
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.name) setTypingUsers(prev => prev.filter(n => n !== last.name));
  }, [messages]);

  // Agrupar mensajes consecutivos del mismo autor; aislar mensajes de sistema y de ajedrez
  const items = useMemo(() => {
    const result = [];
    let group = null;
    for (const msg of messages) {
      if (msg.type === 'system' || msg.type === 'chess-invite') {
        if (group) { result.push(group); group = null; }
        result.push({ _sys: true, msg });
      } else {
        if (group && group.name === msg.name) {
          group.bubbles.push(msg);
        } else {
          if (group) result.push(group);
          group = { _sys: false, name: msg.name, isOwn: msg.name === name, bubbles: [msg] };
        }
      }
    }
    if (group) result.push(group);
    return result;
  }, [messages, name]);

  const emitReaction = (msgId, emoji) => {
    if (msgId === undefined) return;
    socket.emit('react-message', { msgId, emoji });
  };

  const emitTyping = () => {
    socket.emit('typing');
    clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(() => socket.emit('stop-typing'), 2000);
  };

  const stopTyping = () => {
    clearTimeout(typingTimeout.current);
    socket.emit('stop-typing');
  };

  const clearInput = () => {
    stopTyping();
    setInput('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
  };

  const pickSound = (key) => {
    socket.emit('trigger-effect', { effect: 'sonido', sound: key });
    clearInput();
  };

  const sendText = () => {
    const trimmed = input.trim();
    if (!trimmed) return;

    const lower = trimmed.toLowerCase();

    const effect = CHAT_COMMANDS[lower];
    if (effect) {
      socket.emit('trigger-effect', { effect });
      clearInput();
      return;
    }

    if (lower === SOUND_COMMAND) return; // se elige del menú, no se envía a mano

    if (lower.startsWith(`${SOUND_COMMAND}:`)) {
      const key = lower.slice(SOUND_COMMAND.length + 1);
      if (SOUNDS.some(s => s.key === key)) pickSound(key);
      return;
    }

    socket.emit('chat-message', { type: 'text', message: trimmed, replyTo: replyTo || undefined });
    setInput('');
    setReplyTo(null);
    stopTyping();
    if (inputRef.current) inputRef.current.style.height = 'auto';
  };

  const showSoundPicker = input.trim().toLowerCase() === SOUND_COMMAND;

  const sendGif = (url) => {
    socket.emit('chat-message', { type: 'gif', url, replyTo: replyTo || undefined });
    setReplyTo(null);
  };

  const sendImage = (file) => {
    if (file.size > 2 * 1024 * 1024) return alert('La imagen no puede pesar más de 2MB');
    const reader = new FileReader();
    reader.onload = (e) => {
      socket.emit('chat-message', { type: 'image', url: e.target.result, replyTo: replyTo || undefined });
      setReplyTo(null);
    };
    reader.readAsDataURL(file);
  };

  const onFileChange = (e) => {
    const file = e.target.files[0];
    if (file) sendImage(file);
    e.target.value = '';
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const reader = new FileReader();
        reader.onload = (ev) => {
          const url = ev.target.result;
          if (url.length > 5_000_000) return alert('El audio es demasiado largo');
          socket.emit('chat-message', { type: 'voice', url, replyTo: replyTo || undefined });
          setReplyTo(null);
        };
        reader.readAsDataURL(blob);
        clearInterval(recordingTimerRef.current);
        setRecordingSecs(0);
        setIsRecording(false);
      };
      recorder.start(200);
      setIsRecording(true);
      setRecordingSecs(0);
      let secs = 0;
      recordingTimerRef.current = setInterval(() => {
        secs += 1;
        setRecordingSecs(secs);
        if (secs >= MAX_RECORDING_MS / 1000) stopRecording();
      }, 1000);
    } catch {
      alert('No se pudo acceder al micrófono');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const toggleRecording = () => {
    if (isRecording) stopRecording();
    else startRecording();
  };

  const onPaste = (e) => {
    const file = [...e.clipboardData.items]
      .find(i => i.kind === 'file' && i.type.startsWith('image/'))
      ?.getAsFile();
    if (file) { e.preventDefault(); sendImage(file); }
  };

  const startReply = (senderName, bubble) => {
    setReplyTo({ name: senderName, message: bubble.message, type: bubble.type, url: bubble.url });
    inputRef.current?.focus();
  };

  const renderBubble = (b) => {
    if (b.type === 'gif' || b.type === 'image') {
      return (
        <img
          src={b.url}
          alt=""
          className="msg-media"
          loading="lazy"
          onClick={() => setLightbox(b.url)}
        />
      );
    }
    if (b.type === 'voice') {
      return <VoicePlayer url={b.url} />;
    }
    return b.message;
  };

  const typingLabel = typingUsers.length === 1
    ? typingUsers[0]
    : `${typingUsers.length} personas`;

  return (
    <div className="chat">
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="lightbox-img" onClick={e => e.stopPropagation()} />
          <button className="lightbox-close" onClick={() => setLightbox(null)}>✕</button>
        </div>
      )}

      <div className="chat-messages" ref={chatRef} onScroll={onScroll} style={{ display: showGiphy ? 'none' : undefined }}>
        {items.length === 0 && (
          <p className="chat-empty">Nadie ha dicho nada aún.<br />Di algo.</p>
        )}

        {items.map((item, i) => {
          if (item._sys) {
            if (item.msg.type === 'chess-invite') {
              const { msg } = item;
              const isInviter = msg.name === name;
              const canRespond = !isInviter && !chessActive && !msg.declined && !msg.accepted;
              return (
                <div key={i} className="chess-invite-card">
                  <span className="chess-invite-icon">♟</span>
                  <div className="chess-invite-body">
                    <span className="chess-invite-text">
                      <strong>{msg.name}</strong> reta al ajedrez
                    </span>
                    {canRespond && (
                      <div className="chess-invite-actions">
                        <button onClick={() => onChessAccept(msg.inviteId)}>Aceptar</button>
                        <button className="btn-ghost" onClick={() => onChessDecline(msg.inviteId)}>Rechazar</button>
                      </div>
                    )}
                    {isInviter && !msg.declined && !msg.accepted && (
                      <span className="chess-invite-status">Esperando respuesta...</span>
                    )}
                    {msg.accepted && <span className="chess-invite-status">¡En juego!</span>}
                    {msg.declined && <span className="chess-invite-status">Rechazado</span>}
                  </div>
                </div>
              );
            }
            if (item.msg.subtype === 'now-playing') {
              return (
                <div key={i} className="msg-system msg-now-playing">
                  <span>▶ {item.msg.message}</span>
                  <em>{item.msg.title}</em>
                </div>
              );
            }
            return (
              <div key={i} className="msg-system">
                <span>{item.msg.message}</span>
              </div>
            );
          }
          return (
            <div key={i} className={`msg-group ${item.isOwn ? 'own' : ''}`} style={!item.isOwn ? { '--bubble-hue': getUserHue(item.name) } : undefined}>
              {!item.isOwn && <span className="msg-sender">{item.name}</span>}
              {item.bubbles.map((b, bi) => (
                <div key={bi} className="msg-bubble-row-group">
                  {openPickerFor === b.id && (
                    <div className="reaction-picker">
                      {REACTIONS.map(e => (
                        <button
                          key={e}
                          className="reaction-picker-btn"
                          onClick={() => { emitReaction(b.id, e); setOpenPickerFor(null); }}
                        >{e}</button>
                      ))}
                    </div>
                  )}
                  <div className="msg-row">
                    <span className={`msg-bubble ${b.type === 'gif' || b.type === 'image' ? 'msg-bubble-media' : ''} ${b.type === 'voice' ? 'msg-bubble-voice' : ''}`}>
                      {b.replyTo && (
                        <div className="msg-reply-quote">
                          <span className="msg-reply-quote-name">{b.replyTo.name}</span>
                          <span className="msg-reply-quote-text">{replyPreviewText(b.replyTo)}</span>
                        </div>
                      )}
                      {renderBubble(b)}
                    </span>
                    <button
                      className={`msg-react-btn${openPickerFor === b.id ? ' active' : ''}`}
                      onClick={() => setOpenPickerFor(openPickerFor === b.id ? null : b.id)}
                      title="Reaccionar"
                    >+</button>
                    <button
                      className="msg-reply-btn"
                      onClick={() => startReply(item.name, b)}
                      title="Responder"
                    >↩</button>
                    <span className="msg-time">{formatTime(b.timestamp)}</span>
                  </div>
                  {Object.values(b.reactions || {}).some(n => n.length > 0) && (
                    <div className="msg-reactions">
                      {Object.entries(b.reactions || {})
                        .filter(([, names]) => names.length > 0)
                        .map(([emoji, names]) => (
                          <button
                            key={emoji}
                            className={`reaction-badge${names.includes(name) ? ' mine' : ''}`}
                            onClick={() => emitReaction(b.id, emoji)}
                          >
                            {emoji} <span>{names.length}</span>
                          </button>
                        ))
                      }
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
        {typingUsers.length > 0 && (
          <div className="typing-indicator">
            <div className="typing-bubble">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </div>
            <span className="typing-label">{typingLabel}</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {showScrollBtn && (
        <button className="scroll-to-bottom-btn" onClick={scrollToBottom}>↓</button>
      )}

      {showGiphy && (
        <GiphyPicker onSelect={sendGif} onClose={() => setShowGiphy(false)} />
      )}

      {replyTo && (
        <div className="chat-reply-preview">
          <div className="chat-reply-preview-bar">
            <div className="chat-reply-preview-name">{replyTo.name}</div>
            <div className="chat-reply-preview-text">{replyPreviewText(replyTo)}</div>
          </div>
          <button className="chat-reply-cancel" onClick={() => setReplyTo(null)}>✕</button>
        </div>
      )}

      {showSoundPicker && (
        <div className="sound-picker">
          <span className="sound-picker-hint">Elige un sonido:</span>
          <div className="sound-picker-list">
            {SOUNDS.map(s => (
              <button
                key={s.key}
                className="sound-picker-btn"
                onClick={() => pickSound(s.key)}
              >{s.label}</button>
            ))}
          </div>
        </div>
      )}

      {isRecording && (
        <div className="chat-recording-banner">
          <span className="rec-banner-dot" />
          <span className="rec-banner-label">Grabando</span>
          <span className="rec-banner-time">
            {fmt(recordingSecs)} / {fmt(MAX_RECORDING_MS / 1000)}
          </span>
        </div>
      )}
      <div className="chat-input">
        <div className="chat-input-tools">
          <button
            className="btn-ghost chat-icon-btn"
            onClick={onChessInvite}
            title="Retar al ajedrez"
            disabled={chessActive}
          >♟</button>
          <button
            className="btn-ghost chat-icon-btn"
            onClick={() => setShowGiphy(v => !v)}
            title="GIF"
          >GIF</button>
          <button
            className="btn-ghost chat-icon-btn"
            onClick={() => fileRef.current.click()}
            title="Foto"
          >📷</button>
          <button
            className={`btn-ghost chat-icon-btn${isRecording ? ' voice-recording' : ''}`}
            onClick={toggleRecording}
            title={isRecording ? 'Detener grabación' : 'Grabar audio'}
          >
            {isRecording ? <span className="rec-dot" /> : '🎤'}
          </button>
          <input
            type="file"
            ref={fileRef}
            accept="image/*"
            style={{ display: 'none' }}
            onChange={onFileChange}
          />
        </div>
        <div className="chat-input-field">
          <textarea
            ref={inputRef}
            placeholder="Mensaje..."
            value={input}
            rows={1}
            onChange={e => {
              setInput(e.target.value);
              emitTyping();
              e.target.style.height = 'auto';
              e.target.style.height = e.target.scrollHeight + 'px';
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendText();
              }
            }}
            onPaste={onPaste}
          />
          <button className="chat-send-btn" onClick={sendText}>↑</button>
        </div>
      </div>
    </div>
  );
}
