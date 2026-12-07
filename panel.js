'use strict';
// Vault's small floating windows: quick search and the passkey prompt. Made when first needed, shown on the
// screen the user is on, and started over in a fresh process when Vault locks after they showed vault data.

const { BrowserWindow } = require('electron');
const path = require('path');
const security = require('./security');

// page: its file in src/; preload: its file here; top: how far down the screen it sits (0..1);
// placeArea(): the work area of the screen to use; onClose(): the user closed it (it is only hidden).
module.exports = function createPanel({ page, preload, width, height, title, skipTaskbar, top, placeArea, isQuitting, onClose }) {
  let win = null;
  let used = false; // has shown vault data since it last started over

  const alive = () => !!win && !win.isDestroyed();
  function create() {
    win = new BrowserWindow({
      width, height, title, skipTaskbar, show: false, frame: false, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, alwaysOnTop: true, backgroundColor: '#00000000', backgroundMaterial: 'acrylic',
      icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: security.webPrefs({ preload: path.join(__dirname, preload), session: security.appSession() }),
    });
    win.loadURL(security.pageUrl(page));
    win.on('close', (e) => { if (!isQuitting()) { e.preventDefault(); onClose(); } });
    return win;
  }
  // Runs show(win) once the page is there.
  function open(show) {
    if (!alive()) create();
    const area = placeArea();
    win.setPosition(Math.round(area.x + (area.width - width) / 2), Math.round(area.y + area.height * top));
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => show(win)); else show(win);
  }

  return {
    create, open, alive, window: () => win,
    visible: () => alive() && win.isVisible(),
    send: (channel, ...args) => { if (alive()) win.webContents.send(channel, ...args); },
    showedVaultData() { used = true; },
    // Vault locked: if the panel showed vault data, do `first`, then start over.
    wipe(first = () => {}) {
      if (!alive() || !used) return;
      used = false;
      first();
      security.startOver(win);
    },
  };
};
