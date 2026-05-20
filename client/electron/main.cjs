const { app, BrowserWindow, BrowserView, shell, ipcMain } = require('electron');
const path = require('path');

const isDev = process.env.NODE_ENV !== 'production';

let mainWindow;
let browserView;

function createBrowserView() {
  browserView = new BrowserView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: path.join(__dirname, 'browser-preload.cjs'),
    },
  });

  browserView.webContents.on('did-navigate', (_, url) => {
    mainWindow.webContents.send('browser-url-changed', url);
    mainWindow.webContents.send('browser-nav-state', {
      canGoBack:    browserView.webContents.canGoBack(),
      canGoForward: browserView.webContents.canGoForward(),
    });
  });

  browserView.webContents.on('did-navigate-in-page', (_, url, isMainFrame) => {
    if (!isMainFrame) return;
    mainWindow.webContents.send('browser-url-changed', url);
    mainWindow.webContents.send('browser-nav-state', {
      canGoBack:    browserView.webContents.canGoBack(),
      canGoForward: browserView.webContents.canGoForward(),
    });
  });

  browserView.webContents.on('page-title-updated', (_, title) => {
    mainWindow.webContents.send('browser-title-changed', title);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 940,
    minHeight: 580,
    backgroundColor: '#080808',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  createBrowserView();
}

// ── IPC: browser navigation ─────────────────────────────────────────────────

// Forward media events from BrowserView renderer → main → React renderer
ipcMain.on('browser-media-event', (_, data) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('browser-media-event', data);
  }
});

ipcMain.on('browser-navigate', (_, url) => {
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = 'https://' + url;
  }
  browserView.webContents.loadURL(url);
});

ipcMain.on('browser-back',    () => browserView.webContents.goBack());
ipcMain.on('browser-forward', () => browserView.webContents.goForward());
ipcMain.on('browser-reload',  () => browserView.webContents.reload());

ipcMain.on('browser-show', (_, bounds) => {
  if (!mainWindow.getBrowserViews().includes(browserView)) {
    mainWindow.addBrowserView(browserView);
  }
  browserView.setBounds(bounds);
});

ipcMain.on('browser-hide', () => {
  mainWindow.removeBrowserView(browserView);
  mainWindow.webContents.focus();
});

ipcMain.on('browser-set-bounds', (_, bounds) => {
  if (mainWindow.getBrowserViews().includes(browserView)) {
    browserView.setBounds(bounds);
  }
});

// ── App lifecycle ────────────────────────────────────────────────────────────

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
