const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  browser: {
    navigate:  (url)    => ipcRenderer.send('browser-navigate', url),
    back:      ()       => ipcRenderer.send('browser-back'),
    forward:   ()       => ipcRenderer.send('browser-forward'),
    reload:    ()       => ipcRenderer.send('browser-reload'),
    show:      (bounds) => ipcRenderer.send('browser-show', bounds),
    hide:      ()       => ipcRenderer.send('browser-hide'),
    setBounds: (bounds) => ipcRenderer.send('browser-set-bounds', bounds),

    onUrlChanged: (cb) => {
      const fn = (_, url) => cb(url);
      ipcRenderer.on('browser-url-changed', fn);
      return () => ipcRenderer.removeListener('browser-url-changed', fn);
    },
    onNavState: (cb) => {
      const fn = (_, state) => cb(state);
      ipcRenderer.on('browser-nav-state', fn);
      return () => ipcRenderer.removeListener('browser-nav-state', fn);
    },
    onTitleChanged: (cb) => {
      const fn = (_, title) => cb(title);
      ipcRenderer.on('browser-title-changed', fn);
      return () => ipcRenderer.removeListener('browser-title-changed', fn);
    },
    onMediaEvent: (cb) => {
      const fn = (_, evt) => cb(evt);
      ipcRenderer.on('browser-media-event', fn);
      return () => ipcRenderer.removeListener('browser-media-event', fn);
    },
  },
});
