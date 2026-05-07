import { useState, useRef, useEffect } from 'react';
import socket from '../socket';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function useVoiceChat(name) {
  const [inVoice, setInVoice]       = useState(false);
  const [voiceUsers, setVoiceUsers] = useState([]);
  const [isMuted, setIsMuted]       = useState(false);
  const [speaking, setSpeaking]     = useState({});

  const streamRef     = useRef(null);
  const peersRef      = useRef({});
  const pendingIceRef = useRef({});
  const audioRef      = useRef({});
  const cleanupRef    = useRef([]);

  function setupAnalyser(peerName, stream) {
    try {
      const ctx      = new AudioContext();
      const analyser = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyser.fftSize = 512;
      const data = new Uint8Array(analyser.frequencyBinCount);
      let raf;
      const loop = () => {
        analyser.getByteFrequencyData(data);
        const vol = data.reduce((s, v) => s + v, 0) / data.length;
        setSpeaking(prev => {
          const on = vol > 15;
          return prev[peerName] === on ? prev : { ...prev, [peerName]: on };
        });
        raf = requestAnimationFrame(loop);
      };
      loop();
      cleanupRef.current.push(() => { cancelAnimationFrame(raf); ctx.close(); });
    } catch {}
  }

  function closePeer(peerName) {
    peersRef.current[peerName]?.close();
    delete peersRef.current[peerName];
    const a = audioRef.current[peerName];
    if (a) { a.srcObject = null; delete audioRef.current[peerName]; }
    setSpeaking(prev => { const n = { ...prev }; delete n[peerName]; return n; });
  }

  function makePeer(remoteName) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    streamRef.current?.getTracks().forEach(t => pc.addTrack(t, streamRef.current));

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) socket.emit('webrtc-ice', { to: remoteName, candidate });
    };

    pc.ontrack = ({ streams: [s] }) => {
      if (!audioRef.current[remoteName]) audioRef.current[remoteName] = new Audio();
      audioRef.current[remoteName].srcObject = s;
      audioRef.current[remoteName].play().catch(() => {});
      setupAnalyser(remoteName, s);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        setVoiceUsers(prev => prev.filter(u => u !== remoteName));
        closePeer(remoteName);
      }
    };

    return pc;
  }

  const joinVoice = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      streamRef.current = stream;
      setupAnalyser(name, stream);
      socket.emit('voice-join');
      setInVoice(true);
      setVoiceUsers([name]);
    } catch {
      alert('No se pudo acceder al micrófono.');
    }
  };

  const leaveVoice = () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    Object.keys(peersRef.current).forEach(closePeer);
    Object.values(audioRef.current).forEach(a => { a.srcObject = null; });
    audioRef.current      = {};
    pendingIceRef.current = {};
    cleanupRef.current.forEach(f => f());
    cleanupRef.current = [];
    socket.emit('voice-leave');
    setInVoice(false);
    setVoiceUsers([]);
    setIsMuted(false);
    setSpeaking({});
  };

  const toggleMute = () => {
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setIsMuted(!track.enabled);
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        const track = streamRef.current?.getAudioTracks()[0];
        if (!track) return;
        e.preventDefault();
        track.enabled = !track.enabled;
        setIsMuted(!track.enabled);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!name) return;

    const onVoiceUsers = async ({ users }) => {
      setVoiceUsers(prev => [...new Set([...prev, ...users])]);
      for (const remote of users) {
        if (peersRef.current[remote]) continue;
        const pc = makePeer(remote);
        peersRef.current[remote] = pc;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc-offer', { to: remote, offer });
      }
    };

    const onVoiceJoined = ({ name: n }) => {
      setVoiceUsers(prev => prev.includes(n) ? prev : [...prev, n]);
    };

    const onVoiceLeft = ({ name: n }) => {
      setVoiceUsers(prev => prev.filter(u => u !== n));
      closePeer(n);
    };

    const onOffer = async ({ from, offer }) => {
      if (!streamRef.current) return;
      peersRef.current[from]?.close();
      const pc = makePeer(from);
      peersRef.current[from] = pc;
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('webrtc-answer', { to: from, answer });
      for (const c of pendingIceRef.current[from] || []) await pc.addIceCandidate(c).catch(() => {});
      delete pendingIceRef.current[from];
    };

    const onAnswer = async ({ from, answer }) => {
      const pc = peersRef.current[from];
      if (!pc) return;
      await pc.setRemoteDescription(answer);
      for (const c of pendingIceRef.current[from] || []) await pc.addIceCandidate(c).catch(() => {});
      delete pendingIceRef.current[from];
    };

    const onIce = ({ from, candidate }) => {
      const pc = peersRef.current[from];
      if (pc?.remoteDescription) {
        pc.addIceCandidate(candidate).catch(() => {});
      } else {
        if (!pendingIceRef.current[from]) pendingIceRef.current[from] = [];
        pendingIceRef.current[from].push(candidate);
      }
    };

    socket.on('voice-users',   onVoiceUsers);
    socket.on('voice-joined',  onVoiceJoined);
    socket.on('voice-left',    onVoiceLeft);
    socket.on('webrtc-offer',  onOffer);
    socket.on('webrtc-answer', onAnswer);
    socket.on('webrtc-ice',    onIce);

    return () => {
      socket.off('voice-users',   onVoiceUsers);
      socket.off('voice-joined',  onVoiceJoined);
      socket.off('voice-left',    onVoiceLeft);
      socket.off('webrtc-offer',  onOffer);
      socket.off('webrtc-answer', onAnswer);
      socket.off('webrtc-ice',    onIce);
      if (streamRef.current) leaveVoice();
    };
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps

  return { inVoice, voiceUsers, isMuted, speaking, joinVoice, leaveVoice, toggleMute };
}
