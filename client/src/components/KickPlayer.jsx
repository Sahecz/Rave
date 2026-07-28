export default function KickPlayer({ channel }) {
  return (
    <iframe
      src={`https://player.kick.com/${channel}?autoplay=true&muted=false`}
      title={`Kick - ${channel}`}
      allow="autoplay; fullscreen"
      allowFullScreen
      style={{ width: '100%', height: '100%', border: 'none' }}
    />
  );
}
