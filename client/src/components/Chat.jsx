import { useState, useEffect, useRef, useMemo } from 'react';
import socket from '../socket';
import GiphyPicker from './GiphyPicker';

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

export default function Chat({ name, messages }) {
  const [input, setInput]           = useState('');
  const [showGiphy, setShowGiphy]   = useState(false);
  const [lightbox, setLightbox]     = useState(null);
  const bottomRef  = useRef(null);
  const fileRef    = useRef(null);

  useEffect(() => {
    if (!lightbox) return;
    const close = (e) => { if (e.key === 'Escape') setLightbox(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [lightbox]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const groups = useMemo(() => {
    return messages.reduce((acc, msg) => {
      const last = acc[acc.length - 1];
      if (last && last.name === msg.name) {
        last.bubbles.push(msg);
      } else {
        acc.push({ name: msg.name, isOwn: msg.name === name, bubbles: [msg] });
      }
      return acc;
    }, []);
  }, [messages, name]);

  const sendText = () => {
    if (!input.trim()) return;
    socket.emit('chat-message', { type: 'text', message: input.trim() });
    setInput('');
  };

  const sendGif = (url) => {
    socket.emit('chat-message', { type: 'gif', url });
  };

  const sendImage = (file) => {
    if (file.size > 2 * 1024 * 1024) return alert('La imagen no puede pesar más de 2MB');
    const reader = new FileReader();
    reader.onload = (e) => socket.emit('chat-message', { type: 'image', url: e.target.result });
    reader.readAsDataURL(file);
  };

  const onFileChange = (e) => {
    const file = e.target.files[0];
    if (file) sendImage(file);
    e.target.value = '';
  };

  const onPaste = (e) => {
    const file = [...e.clipboardData.items]
      .find(i => i.kind === 'file' && i.type.startsWith('image/'))
      ?.getAsFile();
    if (file) { e.preventDefault(); sendImage(file); }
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
    return b.message;
  };

  return (
    <div className="chat">
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="lightbox-img" onClick={e => e.stopPropagation()} />
          <button className="lightbox-close" onClick={() => setLightbox(null)}>✕</button>
        </div>
      )}

      <div className="chat-messages" style={{ display: showGiphy ? 'none' : undefined }}>
        {groups.length === 0 && (
          <p className="chat-empty">Nadie ha dicho nada aún.<br />Di algo.</p>
        )}
        {groups.map((group, gi) => (
          <div key={gi} className={`msg-group ${group.isOwn ? 'own' : ''}`}>
            {!group.isOwn && <span className="msg-sender">{group.name}</span>}
            {group.bubbles.map((b, bi) => (
              <div key={bi} className="msg-row">
                <span className={`msg-bubble ${b.type !== 'text' ? 'msg-bubble-media' : ''}`}>
                  {renderBubble(b)}
                </span>
                <span className="msg-time">{formatTime(b.timestamp)}</span>
              </div>
            ))}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {showGiphy && (
        <GiphyPicker onSelect={sendGif} onClose={() => setShowGiphy(false)} />
      )}

      <div className="chat-input">
        <button
          className="btn-ghost chat-icon-btn"
          onClick={() => setShowGiphy(v => !v)}
          title="GIF"
        >
          GIF
        </button>
        <button
          className="btn-ghost chat-icon-btn"
          onClick={() => fileRef.current.click()}
          title="Foto"
        >
          📷
        </button>
        <input
          type="file"
          ref={fileRef}
          accept="image/*"
          style={{ display: 'none' }}
          onChange={onFileChange}
        />
        <input
          placeholder="Mensaje..."
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && sendText()}
          onPaste={onPaste}
        />
        <button className="chat-send-btn" onClick={sendText}>↑</button>
      </div>
    </div>
  );
}
