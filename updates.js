'use strict';
// Updates from Vault's GitHub releases.
// Installed app: electron-updater downloads new releases in the background (checked against the release's
// SHA-512) and installs them on restart. Portable app: can't replace itself, so it offers the download page.

// Where releases live. (Kept here because the build tool strips 'build.publish' from the bundled package.json.)
const REPO = 'Alch3misT3/vault';
const FIRST_CHECK_MS = 6000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).replace(/^v/, '').split('.').map((n) => Number(n) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// onChange(state): idle | checking | downloading | ready | available | latest | error (or unavailable, from source)
// beforeInstall(): lock and let go of the windows, Vault restarts now.
module.exports = function createUpdates({ app, net, portable, log, openUrl, onChange, beforeInstall }) {
  const on = app.isPackaged;
  const state = { status: 'idle', version: null, url: null };
  let autoUpdater = null;
  const set = (patch) => { Object.assign(state, patch); onChange({ ...state }); };

  async function checkPortable() {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'Vault-updater', Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    if (isNewer(rel.tag_name, app.getVersion())) set({ status: 'available', version: rel.tag_name.replace(/^v/, ''), url: rel.html_url });
    else set({ status: 'latest' });
  }
  async function checkInstalled() {
    const r = await autoUpdater.checkForUpdates(); // a newer version reports itself through the events below
    if (!r || !r.updateInfo || !isNewer(r.updateInfo.version, app.getVersion())) set({ status: 'latest' });
  }
  async function check() {
    if (!on) return { ...state, status: 'unavailable' };
    if (state.status === 'downloading' || state.status === 'ready') return { ...state };
    set({ status: 'checking' });
    try { await (portable ? checkPortable() : checkInstalled()); } catch (err) {
      set({ status: 'error' });
      log('check failed: ' + err.message);
    }
    return { ...state };
  }

  function start() {
    if (!on) return;
    if (!portable) {
      autoUpdater = require('electron-updater').autoUpdater;
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.disableWebInstaller = true;
      autoUpdater.logger = { info: () => {}, debug: () => {}, warn: (m) => log('warn: ' + m), error: (m) => log('error: ' + m) };
      autoUpdater.on('update-available', (i) => set({ status: 'downloading', version: i.version }));
      autoUpdater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version }));
      autoUpdater.on('error', () => { if (state.status !== 'ready') set({ status: 'error' }); });
    }
    setTimeout(check, FIRST_CHECK_MS);
    setInterval(check, CHECK_EVERY_MS);
  }

  function install() {
    if (state.status === 'ready' && autoUpdater) { beforeInstall(); autoUpdater.quitAndInstall(true, true); return true; }
    if (state.status === 'available' && state.url) return openUrl(state.url);
    return false;
  }

  return { start, check, install, state: () => ({ ...state }) };
};
