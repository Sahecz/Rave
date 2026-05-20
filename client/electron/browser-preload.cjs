const { ipcRenderer } = require('electron');

function hookVideo(v) {
  if (v._syncroHooked) return;
  v._syncroHooked = true;
  v.addEventListener('play',   () => ipcRenderer.send('browser-media-event', { type: 'play',  time: v.currentTime }));
  v.addEventListener('pause',  () => ipcRenderer.send('browser-media-event', { type: 'pause', time: v.currentTime }));
  v.addEventListener('seeked', () => ipcRenderer.send('browser-media-event', { type: 'seek',  time: v.currentTime }));
}

function hookAll() {
  document.querySelectorAll('video').forEach(hookVideo);
}

window.addEventListener('DOMContentLoaded', () => {
  hookAll();
  new MutationObserver(hookAll).observe(document.body, { childList: true, subtree: true });
});
