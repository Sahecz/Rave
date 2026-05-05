import { useState, useEffect, useRef, useMemo } from 'react';
import socket from '../socket';

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

export default function Chat({ name }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    socket.on('chat-message', (msg) => setMessages(prev => [...prev, msg]));
    return () => socket.off('chat-message');
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Group consecutive messages from the same sender
  const groups = useMemo(() => {
    return messages.reduce((acc, msg) => {
      const last = acc[acc.length - 1];
      if (last && last.name === msg.name) {
        last.bubbles.push({ text: msg.message, ts: msg.timestamp });
      } else {
        acc.push({ name: msg.name, isOwn: msg.name === name, bubbles: [{ text: msg.message, ts: msg.timestamp }] });
      }
      return acc;
    }, []);
  }, [messages, name]);

  const send = () => {
    if (!input.trim()) return;
    socket.emit('chat-message', { message: input.trim() });
    setInput('');
  };

  return (
    <div className="chat">
      <div className="chat-messages">
        {groups.length === 0 && (
          <p className="chat-empty">Nadie ha dicho nada aún.<br />Di algo.</p>
        )}
        {groups.map((group, gi) => (
          <div key={gi} className={`msg-group ${group.isOwn ? 'own' : ''}`}>
            {!group.isOwn && (
              <span className="msg-sender">{group.name}</span>
            )}
            {group.bubbles.map((b, bi) => (
              <div key={bi} className="msg-row">
                <span className="msg-bubble">{b.text}</span>
                <span className="msg-time">{formatTime(b.ts)}</span>
              </div>
            ))}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input">
        <input
          placeholder="Mensaje..."
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && send()}
        />
        <button className="chat-send-btn" onClick={send}>↑</button>
      </div>
    </div>
  );
}
