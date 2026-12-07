'use strict';
// Quick search (Ctrl+Shift+Space from anywhere): a small panel that finds an account and copies its password.
// It never receives passwords or 2FA secrets: it asks this process to copy them straight to the clipboard.

const { systemPreferences } = require('electron');
const { otp } = require('./src/otp.js');
const createPanel = require('./panel');

// instant: no fading and no focus (test runs).
module.exports = function createQuickPanel({ vault, guard, codeOf, copy, openUrl, unlock, logoOf, activity, placeArea, isQuitting, instant }) {
  const panel = createPanel({ page: 'quick.html', preload: 'preload-quick.js', width: 640, height: 452, title: 'Vault Quick Search', skipTaskbar: true, top: 0.22, placeArea, isQuitting, onClose: hide });

  // The panel fades in and out (window opacity) while its content springs in.
  let fading = null;
  let hiding = false;
  const reducedMotion = () => { try { return systemPreferences.getAnimationSettings().prefersReducedMotion; } catch { return false; } };
  function fade(from, to, done) {
    clearInterval(fading);
    const win = panel.window();
    const steps = reducedMotion() ? 2 : 5;
    let i = 0;
    win.setOpacity(from);
    fading = setInterval(() => {
      i++;
      if (win.isDestroyed()) { clearInterval(fading); return; }
      win.setOpacity(from + (to - from) * (1 - (1 - i / steps) ** 3));
      if (i >= steps) { clearInterval(fading); if (done) done(); }
    }, 16);
  }

  function create() {
    const win = panel.create();
    if (!instant) win.on('blur', hide);
  }
  // The shortcut shows it, or hides it when it's there.
  function toggle() {
    if (panel.visible() && !hiding) { hide(); return; }
    if (!panel.alive()) create();
    hiding = false;
    panel.open((win) => {
      win.webContents.send('quick:show');
      if (instant) { win.showInactive(); return; }
      win.setOpacity(0);
      win.show();
      win.focus();
      fade(0, 1);
    });
  }
  function hide() {
    if (!panel.visible() || hiding) return;
    const win = panel.window();
    if (instant) { win.hide(); return; }
    hiding = true;
    panel.send('quick:hiding');
    fade(1, 0, () => { if (hiding) { win.hide(); win.setOpacity(1); } hiding = false; });
  }

  const handle = (channel, fn) => guard.handle('quick.html', channel, fn);
  handle('quick:list', () => {
    const items = vault.items();
    if (!items) return { locked: true, exists: vault.exists() };
    panel.showedVaultData();
    activity();
    return {
      locked: false,
      items: items.filter((x) => !x.deletedAt).map((x) => ({
        id: x.id, title: x.title, username: x.username, website: x.website, favorite: !!x.favorite,
        hasPassword: !!x.password, hasCode: !!otp.otpField(x), logo: logoOf(x),
      })),
    };
  });
  handle('quick:unlock', async (_e, password) => {
    const { ok, error } = await unlock(password);
    return { ok, error };
  });
  handle('quick:copy', async (_e, id, what) => {
    const it = vault.liveItem(id);
    if (!it) return { ok: false };
    activity();
    const text = what === 'username' ? it.username : what === 'password' ? it.password : what === 'code' ? await codeOf(it) : null;
    if (!text) return { ok: false };
    await copy(text, what !== 'username');
    return { ok: true };
  });
  // The current code for one account (shown on the selected row), not the secret behind it.
  handle('quick:code', async (_e, id) => {
    const it = vault.liveItem(id);
    const cfg = otp.configOf(it);
    return cfg ? { code: otp.pretty(await codeOf(it)), left: otp.remaining(cfg), period: cfg.period } : null;
  });
  handle('quick:open', (_e, url) => openUrl(url));
  handle('quick:hide', () => hide());

  return { create, toggle, window: panel.window, wipe: () => panel.wipe(hide) };
};
