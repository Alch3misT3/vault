'use strict';
// Vault — main process. Puts the parts together, owns the main window, the tray and the menus, and answers the
// window's calls. The only process that has the key, touches the clipboard or opens links in the browser.
//
//   vault.js          the open vault: key, file, master password, passkeys that unlock it
//   bridge.js         what the browser extension may ask (nativehost.js: how it gets here)
//   passkeyprompt.js  passkeys for websites and their confirmation window (passkeys.js: the WebAuthn part)
//   quickpanel.js     quick search; panel.js: what the small windows share
//   mail/, logos.js, pwchange.js, updates.js, clipboard.js, appdata.js (settings and log), security.js

const { app, BrowserWindow, webFrameMain, Menu, clipboard, shell, net, nativeTheme, powerMonitor, dialog, globalShortcut, Tray, nativeImage, screen, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { otp } = require('./src/otp.js');
const links = require('./src/links.js');
const security = require('./security');
const nativeHost = require('./nativehost');

// Test/dev switches only exist when running from source, never in the built app.
const DEV = !app.isPackaged;
const SHOTS = DEV && process.argv.includes('--screenshots'); // README screenshots, same sandbox as the smoke test
// A second Vault started by the smoke test (and then killed) to check a forced close loses nothing.
const SMOKE_CHILD = DEV && process.argv.includes('--smoke-child');
const SMOKE = DEV && (process.argv.includes('--smoke') || SHOTS || SMOKE_CHILD);
const MAKE_ICON = DEV && process.argv.includes('--make-icon');
const START_HIDDEN = process.argv.includes('--hidden'); // started with Windows: stay in the notification area
const HOTKEY = 'CommandOrControl+Shift+Space';
const ICON = path.join(__dirname, 'build', 'icon.png');

// Portable edition (Vault-Portable.exe): keep the data in a "Vault Data" folder
// right next to the .exe, so the app and its vault travel together on a USB stick.
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || (DEV && process.env.VAULT_PORTABLE_TEST) || null;

security.hardenApp({ dev: DEV });

if (SMOKE) {
  // Never touch the real vault while testing.
  app.setPath('userData', SMOKE_CHILD && process.env.VAULT_SMOKE_DIR ? process.env.VAULT_SMOKE_DIR : path.join(app.getPath('temp'), 'vault-smoke-' + Date.now()));
  // Screenshots of a window that other windows cover (Windows otherwise skips painting it). Test runs only.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
} else if (PORTABLE_DIR) {
  const portableData = path.join(PORTABLE_DIR, 'Vault Data');
  fs.mkdirSync(portableData, { recursive: true });
  app.setPath('userData', portableData);
}
const dataDir = () => app.getPath('userData');

// ---------- the parts ----------
let win = null;
let tray = null;
let quitting = false;
const isQuitting = () => quitting;
function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// IPC: every handler belongs to one page; calls from anything else are refused (security.js).
const guard = security.makeGuard({ 'index.html': () => win, 'quick.html': () => quick.window(), 'prompt.html': () => prompt.window() });
const handle = (channel, fn) => guard.handle('index.html', channel, (_e, ...args) => fn(...args));

const { prefs, setPref, log, logger } = require('./appdata')({ dir: dataDir });
const clip = require('./clipboard')({ clipboard, clearMs: SMOKE ? 1500 : 30_000 });

// Links: only real https web addresses go to the browser.
const opened = []; // smoke-test log
function openUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (SMOKE) opened.push(u.href); else shell.openExternal(u.href);
  return true;
}

// Test runs put their windows on a second screen when there is one, out of the way of the main screen.
function testWorkArea() {
  const main = screen.getPrimaryDisplay();
  return (screen.getAllDisplays().find((d) => d.id !== main.id) || main).workArea;
}
const placeArea = () => (SMOKE ? testWorkArea() : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);

const vault = require('./vault')({
  dir: dataDir, rpId: security.HOST, log: logger('vault'),
  onOpen() {
    showedVaultData = true;
    activity();
    setImmediate(() => prompt.refresh()); // a passkey request waiting for the unlock can go on
    setImmediate(() => { if (vault.isOpen()) mail.onUnlock(); });
  },
  onNewKey(oldKey) { logos.rekey(oldKey); mail.rekey(oldKey); },
});
const logos = require('./logos')({
  app, BrowserWindow, handle: (channel, fn) => guard.handle('index.html', channel, fn),
  getKey: vault.key, prefs, setPref, send, log: logger('logos'), smoke: SMOKE, links,
});
const mail = require('./mail')({
  dir: dataDir, getKey: vault.key, getExtra: () => (vault.isOldFormat() ? null : vault.extra()), saveExtra: vault.saveExtra, send, log: logger('mail'),
});
const changes = require('./pwchange')({ links });
const updates = require('./updates')({
  app, net, portable: !!PORTABLE_DIR, log, openUrl, onChange: (st) => send('update', st),
  beforeInstall() { lock(); quitting = true; },
});

// Unlocked from one of the small windows or the browser: the main window opens too.
async function unlockedElsewhere(opening) {
  if (vault.isOpen()) return { ok: true };
  const r = await opening();
  if (r.ok) send('unlocked-elsewhere', r.items);
  return r;
}
const unlock = (password) => unlockedElsewhere(() => vault.unlock(password));
const unlockWithPasskey = (id, prf) => unlockedElsewhere(() => vault.unlockWithPasskey(id, prf));

// The account's current 2FA code, or null.
const nodeHmac = (alg, key, msg) => new Uint8Array(crypto.createHmac(alg.toLowerCase(), Buffer.from(key)).update(Buffer.from(msg)).digest());
const codeOf = async (it) => { const cfg = otp.configOf(it); return cfg ? otp.code(cfg, nodeHmac) : null; };

const quick = require('./quickpanel')({
  vault, guard, codeOf, copy: clip.copy, openUrl, unlock, logoOf: logos.peek, activity, placeArea, isQuitting, instant: SMOKE,
});
const prompt = require('./passkeyprompt')({
  vault, guard, unlock, unlockWithPasskey, activity, onSaved: () => send('site-passkeys'), log: logger('passkeys'), placeArea, isQuitting, instant: SMOKE,
});
const bridge = require('./bridge')({
  vault, version: app.getVersion(), safeStorage, prefs, setPref, log: logger('browser'), pipeName: SMOKE ? 'vault-browser-smoke-' + process.pid : undefined,
  unlock, codeOf, copy: clip.copy, passkeys: prompt, saveLogin,
  mail: { offers: mail.offers, addresses: () => mail.publicState().addresses.map((a) => a.address), newAddress },
  showWindow(command) { showMain(); if (command) send('menu', command); },
  onActivity: activity, onChange: () => send('bridge', bridgeState()),
});
const bridgeState = () => ({ ...bridge.state(), clients: bridge.clients() });

// ---------- locking ----------
function lock() {
  logos.lock();
  mail.onLock();
  mailFrames.clear();
  vault.lock();
}
// Lock and also wipe what the windows held: each one that showed vault data starts over in a fresh process.
// The main window first plays its short lock animation, then asks for this itself ('app:purge').
let showedVaultData = false; // the main window has, since it last started over
let purgeTimer = null;
function purgeMain() {
  if (vault.isOpen() || !showedVaultData) return;
  clearTimeout(purgeTimer);
  showedVaultData = false;
  security.startOver(win);
}
function lockVault({ notify = true } = {}) {
  const was = vault.isOpen();
  lock();
  if (notify) send('locked');
  quick.wipe();
  prompt.wipe();
  clearTimeout(purgeTimer);
  if (was) purgeTimer = setTimeout(purgeMain, 2000);
}

// Auto-lock after 5 minutes without anyone using Vault (window, quick search or browser).
const idle = { ms: 5 * 60 * 1000 };
let lastActivity = Date.now();
function activity() { lastActivity = Date.now(); }
setInterval(() => { if (vault.isOpen() && Date.now() - lastActivity > idle.ms) lockVault(); }, SMOKE ? 250 : 10_000);
// Windows locked (Win+L), going to sleep or hibernating: lock straight away.
for (const ev of ['lock-screen', 'suspend', 'shutdown']) powerMonitor.on(ev, () => { if (vault.isOpen()) lockVault(); });

// ---------- the main window ----------
const themeColors = () => (nativeTheme.shouldUseDarkColors ? { bg: '#0a0c12', symbol: '#f4f4f7' } : { bg: '#e8ecf4', symbol: '#16161a' });
const titleBar = () => ({ color: 'rgba(0,0,0,0)', symbolColor: themeColors().symbol, height: 44 });

function createWindow() {
  win = new BrowserWindow({
    width: 1080, height: 720, minWidth: 780, minHeight: 520,
    title: 'Vault',
    show: false,
    backgroundColor: themeColors().bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBar(),
    icon: ICON,
    webPreferences: security.webPrefs({ preload: path.join(__dirname, 'preload.js'), session: security.appSession() }),
  });
  win.loadURL(security.pageUrl('index.html'));
  if (!SMOKE && !START_HIDDEN) win.once('ready-to-show', () => win.show());

  // Closing the window keeps Vault in the notification area (Quit is in the tray menu and File menu).
  win.on('close', (e) => {
    if (quitting || !tray) return;
    e.preventDefault();
    win.hide();
    if (!prefs().trayHintShown) {
      setPref('trayHintShown', true);
      tray.displayBalloon({ iconType: 'info', title: 'Vault is still running', content: 'Press Ctrl+Shift+Space anywhere to find a password. To quit, right-click the Vault icon here.' });
    }
  });

  // Nothing inside the app may navigate away or spawn windows (security.js); links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => { openUrl(url); return { action: 'deny' }; });
  // A link clicked inside a mail: the page's policy stops the frame from going there; the window
  // then shows the real address and asks before opening it in the browser.
  // (The only frames this page may have are mail frames, so a frame stopped by that policy is one.)
  win.webContents.on('did-fail-provisional-load', (_e, code, _desc, url, isMainFrame, pid, rid) => {
    if (isMainFrame || code !== -30 || !/^https?:/i.test(String(url))) return; // -30: ERR_BLOCKED_BY_CSP
    const f = webFrameMain.fromId(pid, rid);
    const top = win.webContents.mainFrame;
    if (f && f.parent && f.parent.frameTreeNodeId === top.frameTreeNodeId && String(top.url).startsWith(security.ORIGIN + '/index.html')) send('mail:link', String(url));
  });
}
nativeTheme.on('updated', () => {
  if (!win) return;
  win.setBackgroundColor(themeColors().bg);
  try { win.setTitleBarOverlay(titleBar()); } catch {}
});
function showMain() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------- menus and the notification area (Vault keeps running so the hotkey works) ----------
const quit = () => { quitting = true; app.quit(); };
function buildMenu() {
  const command = (label, name, accelerator) => ({ label, accelerator, click: () => send('menu', name) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        command('New Account', 'new', 'CmdOrCtrl+N'),
        command('Find', 'find', 'CmdOrCtrl+F'),
        { type: 'separator' },
        command('Import Passwords…', 'import', 'CmdOrCtrl+I'),
        command('Export Passwords…', 'export', 'CmdOrCtrl+Shift+E'),
        command('Back Up Vault…', 'backup'),
        { type: 'separator' },
        command('Password Generator…', 'generator', 'CmdOrCtrl+G'),
        command('Connect a Browser…', 'browser'),
        command('Change Master Password…', 'change-password'),
        command('Unlock With Passkey…', 'passkeys'),
        { label: 'Show Vault File', click: () => shell.showItemInFolder(vault.path()) },
        { type: 'separator' },
        { label: 'Lock Vault', accelerator: 'CmdOrCtrl+L', click: () => lockVault() },
        { label: 'Quit Vault', accelerator: 'CmdOrCtrl+Q', click: quit },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { label: 'Help', submenu: [{ label: 'About Vault', click: showAbout }, command('Check for Updates…', 'check-updates')] },
  ]));
}
function showAbout() {
  dialog.showMessageBox(win, {
    type: 'info', title: 'About Vault', message: 'Vault ' + app.getVersion(), buttons: ['OK'],
    detail: 'A private, offline password manager.\nYour vault is encrypted with AES-256-GCM and never leaves this computer.\n\n' +
      'Vault file: ' + vault.path() + (PORTABLE_DIR ? '\n(portable mode: data is kept next to the app)' : ''),
  });
}
function setupTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Vault');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Vault', click: showMain },
    { label: 'Quick Search', accelerator: HOTKEY, registerAccelerator: false, click: quick.toggle },
    { type: 'separator' },
    { label: 'Lock Vault', click: () => lockVault() },
    { label: 'Quit Vault', click: quit },
  ]));
  tray.on('click', showMain);
}

// ---------- the window's calls: the vault ----------
handle('vault:status', () => ({ exists: vault.exists(), unlocked: vault.isOpen(), passkeys: vault.passkeyChoices() }));
handle('vault:create', vault.create);
handle('vault:unlock', vault.unlock);
handle('vault:unlock-passkey', (id, prf) => (vault.isOpen() ? { ok: true, items: vault.items() } : vault.unlockWithPasskey(id, prf)));
// The window started over while Vault was (again) unlocked: show the open vault.
handle('vault:resume', () => (vault.isOpen() ? { ok: true, items: vault.items() || [] } : { ok: false }));
handle('vault:save', vault.save);
handle('vault:change-password', vault.changePassword);
handle('vault:lock', () => { lockVault({ notify: false }); return true; });
handle('app:purge', () => { setImmediate(purgeMain); return true; });
handle('app:activity', () => { activity(); return true; });

handle('passkeys:list', () => (vault.isOpen() ? vault.listPasskeys() : null));
handle('passkeys:begin', vault.beginPasskey);
handle('passkeys:finish', vault.finishPasskey);
handle('passkeys:cancel', () => { vault.cancelPasskey(); return true; });
handle('passkeys:remove', vault.removePasskey);
handle('passkeys:site-list', prompt.list);
handle('passkeys:site-delete', prompt.remove);

// Small settings that belong to the vault, not to this PC, saved inside it next to the accounts.
const UI_KEYS = ['changeQueue', 'emailChange', 'wallet']; // wallet: cards and addresses
handle('vault:ui', () => (vault.isOpen() ? Object.fromEntries(UI_KEYS.map((k) => [k, (vault.extra().ui || {})[k] || null])) : null));
handle('vault:ui-save', (key, value = null) => {
  if (!vault.isOpen() || !UI_KEYS.includes(key) || JSON.stringify(value).length > 200000) return { ok: false };
  return { ok: vault.saveExtra({ ui: { ...vault.extra().ui, [key]: value } }) };
});

// ---------- files: import, export, backup ----------
const smokeIO = { importPath: null, exportDir: null };
async function pickFile(options) {
  if (SMOKE) return smokeIO.importPath;
  const r = await dialog.showOpenDialog(win, { ...options, properties: ['openFile'] });
  return r.canceled ? null : r.filePaths[0];
}
async function pickTarget(name, filter) {
  if (SMOKE) return path.join(smokeIO.exportDir || dataDir(), name);
  const r = await dialog.showSaveDialog(win, { title: 'Export Passwords', defaultPath: path.join(app.getPath('documents'), name), filters: [filter] });
  return r.canceled ? null : r.filePath;
}
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

handle('file:pick-import', async () => {
  const file = await pickFile({ title: 'Import Passwords', buttonLabel: 'Import', filters: [{ name: 'Password exports', extensions: ['csv', 'json'] }, { name: 'All files', extensions: ['*'] }] });
  if (!file) return null;
  if (fs.statSync(file).size > 50 * 1024 * 1024) return { error: 'That file is too large to be a password export.' };
  return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
});

const EXPORTS = {
  csv: { name: 'Vault Passwords', filter: { name: 'CSV', extensions: ['csv'] }, write: (target, contents) => fs.writeFileSync(target, '﻿' + contents, 'utf8') },
  json: { name: 'Vault Passwords', filter: { name: 'JSON', extensions: ['json'] }, write: (target, contents) => fs.writeFileSync(target, contents, 'utf8') },
  backup: { name: 'Vault Backup', filter: { name: 'Vault backup', extensions: ['vault'] }, write: (target) => vault.backUpTo(target) },
};
handle('file:export', async (kind, contents, password) => {
  if (!(await vault.verifyPassword(password))) return { ok: false, error: 'wrong' };
  if (!Object.hasOwn(EXPORTS, kind)) return { ok: false, error: 'bad' };
  const { name, filter, write } = EXPORTS[kind];
  const target = await pickTarget(`${name} ${today()}.${filter.extensions[0]}`, filter);
  if (!target) return { ok: false, error: 'canceled' };
  write(target, contents);
  return { ok: true, path: target };
});

// An encrypted backup made by this app replaces the current vault.
handle('file:restore', async () => {
  const file = await pickFile({ title: 'Restore Backup', buttonLabel: 'Restore', filters: [{ name: 'Vault backup', extensions: ['vault', 'json'] }] });
  if (!file) return { ok: false, error: 'canceled' };
  const r = vault.restore(file);
  if (!r.ok) return r;
  logos.reset(); // they hung on the key of the vault that was there
  mail.reset();
  lockVault({ notify: false });
  return r;
});

// ---------- password changes and the breach check (pwchange.js) ----------
const breachOn = () => prefs().breachCheck === true;
// The window saved the new password as "pending" first; now open the site's change-password page.
handle('pw:change-page', async (id) => {
  const it = vault.liveItem(String(id));
  if (!it || !it.pending) return null;
  activity();
  const page = await changes.changePage(it);
  return page && openUrl(page.url) ? page : null;
});
let breachRun = null; // one at a time
async function checkBreaches() {
  const r = await changes.breachCheck(vault.items() || [], vault.extra().breach);
  if (!vault.isOpen()) return { on: true, counts: {} };
  if (JSON.stringify(r.cache) !== JSON.stringify(vault.extra().breach || {})) vault.saveExtra({ breach: r.cache });
  return { on: true, counts: r.counts, failed: r.failed };
}
handle('breach:check', () => {
  if (!vault.isOpen() || !breachOn()) return { on: breachOn(), counts: {} };
  breachRun ||= checkBreaches().finally(() => { breachRun = null; });
  return breachRun;
});

// ---------- generated email addresses and their mail (mail/) ----------
const mailFrames = new Map(); // id -> cleaned HTML of a mail being shown (only while unlocked)
security.setMailFrames((id) => mailFrames.get(id) ?? null, (url) => send('mail:link', url));
const errorCode = (err) => err.code || err.name;
const object = (x) => (x && typeof x === 'object' ? x : null);
const withState = (doing) => doing.then(() => mail.publicState());
const mailCalls = {
  state: () => mail.publicState(),
  'set-temp': (on) => mail.setTemp(on === true),
  'alias-key': (service, key) => mail.setAliasKey(String(service), key == null ? null : String(key)),
  mailbox: (box) => mail.setMailbox(object(box)),
  'cf-zones': (token) => mail.cfZones(String(token || '')),
  'cf-deploy': (o) => mail.cfDeploy(object(o) || {}),
  'cf-test': () => mail.cfTest(),
  'cf-remove': () => mail.cfRemove(),
  create: async (o) => ({ address: await mail.create(object(o) || {}), state: mail.publicState() }),
  remove: (id) => withState(mail.remove(String(id))),
  'set-state': (id, on) => withState(mail.setState(String(id), on === true)),
  link: (id, entryId) => mail.link(String(id), entryId == null ? null : String(entryId)),
  check: () => mail.check('all'),
  list: () => mail.messages(),
  get: (id) => mail.message(String(id)),
  seen: (id) => mail.markSeen(String(id)),
  delete: (id) => mail.deleteMessage(String(id)),
  // The window cleaned the mail's HTML; Vault serves it at a random address the mail frame loads.
  frame: (html) => {
    if (typeof html !== 'string' || html.length > 4 * 1024 * 1024) return null;
    const id = crypto.randomBytes(16).toString('hex');
    mailFrames.set(id, html);
    while (mailFrames.size > 4) mailFrames.delete(mailFrames.keys().next().value);
    return security.MAIL_FRAME + id;
  },
};
for (const [name, fn] of Object.entries(mailCalls)) {
  handle('mail:' + name, async (...args) => {
    if (!vault.isOpen()) return { error: 'locked' };
    activity();
    try { return await fn(...args); } catch (err) { logger('mail')(`${name} failed: ${errorCode(err)}`); return { error: err.code || 'failed' }; }
  });
}

// ---------- the browser extension ----------
// The window owns the account list (it saves the whole list), so a login sent from the browser is
// handed to it and saved there, with the same history and checks as a save made in the window.
const browserSaves = new Map(); // reqId -> what to do with the window's answer
function saveLogin(login) {
  return new Promise((resolve) => {
    const reqId = crypto.randomBytes(8).toString('hex');
    const done = (r) => { clearTimeout(timer); browserSaves.delete(reqId); resolve(r); };
    const timer = setTimeout(() => done({ error: 'timeout' }), 15000);
    browserSaves.set(reqId, done);
    send('browser-save', reqId, login);
  });
}
handle('browser:saved', (reqId, { ok, id, title, error }) => {
  const done = browserSaves.get(reqId);
  if (done) done({ ok: !!ok, id, title, error });
  return !!done;
});
async function newAddress({ mode, service, host }) {
  try {
    const { address } = await mail.create({ mode, service, site: host, host });
    send('mail', mail.publicState());
    return { address };
  } catch (err) {
    logger('browser')('new address failed: ' + errorCode(err));
    return { error: err.code || 'failed' };
  }
}
handle('bridge:state', bridgeState);
handle('bridge:pair', bridge.startPairing);
handle('bridge:cancel', () => { bridge.cancelPairing(); return true; });
handle('bridge:remove', (id) => { bridge.remove(String(id)); return bridgeState(); });
handle('bridge:folder', () => {
  try {
    const folder = nativeHost.copyExtension(dataDir());
    if (!SMOKE) shell.openPath(folder);
    return folder;
  } catch { return null; }
});
async function setupNativeHost() {
  const blog = logger('browser');
  try { nativeHost.refreshExtension(dataDir()); } catch (err) { blog('extension files not refreshed: ' + errorCode(err)); }
  try {
    const source = app.isPackaged ? path.join(process.resourcesPath, 'vault-native-host.exe') : require('./scripts/build-host')();
    if (!(await nativeHost.install({ dir: dataDir(), source }))) blog('could not register the native host');
  } catch (err) { blog('native host setup failed: ' + errorCode(err)); }
}

// ---------- the rest of the window's calls ----------
// A short message for the window to show after it starts over (e.g. "Backup restored").
let note = null;
handle('app:note', (text) => { note = String(text).slice(0, 120); return true; });
handle('app:take-note', () => { const n = note; note = null; return n; });
handle('clip:copy', async (text, isSecret) => { await clip.copy(text, !!isSecret); return true; });
handle('open:url', openUrl);
handle('app:quick', () => { quick.toggle(); return true; });
handle('app:show-file', () => { if (!SMOKE) shell.showItemInFolder(vault.path()); return true; });
handle('update:check', updates.check);
handle('update:state', updates.state);
handle('update:install', updates.install);

// The ••• and right-click menus are drawn by the window itself (Liquid Glass); these do what they can't.
// Start with Windows: installed app only (a portable copy may be on a USB stick that isn't there).
const canOpenAtLogin = app.isPackaged && !PORTABLE_DIR;
const appPrefs = () => ({ openAtLogin: canOpenAtLogin ? app.getLoginItemSettings().openAtLogin : null, logos: prefs().logos !== false, gen: prefs().gen || null, breachCheck: breachOn() });
const SETTERS = {
  openAtLogin: (on) => { if (canOpenAtLogin) app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] }); },
  logos: (on) => logos.setEnabled(!!on),
  gen: (v) => setPref('gen', cleanGen(v)),
  breachCheck: (on) => setPref('breachCheck', on === true),
};
handle('app:prefs', appPrefs);
handle('app:set-pref', (key, value) => {
  if (Object.hasOwn(SETTERS, key)) SETTERS[key](value);
  return appPrefs();
});
// Password generator settings (not secret).
function cleanGen(v) {
  const o = object(v) || {};
  const int = (x, lo, hi, d) => (Number.isInteger(x) && x >= lo && x <= hi ? x : d);
  return { style: ['apple', 'random', 'words'].includes(o.style) ? o.style : 'apple', length: int(o.length, 8, 64, 20), words: int(o.words, 3, 10, 5), symbols: !!o.symbols };
}

// ---------- crash reports ----------
// Vault never starts Electron's crash reporter, so it writes no crash dumps. Windows Error Reporting
// could still save one (with memory in it) if Vault crashed: tell Windows to leave Vault.exe out.
function keepOutOfCrashReports() {
  if (!app.isPackaged || prefs().werExcluded === process.execPath) return;
  const exe = path.basename(process.execPath);
  require('child_process').execFile('reg.exe', ['add', String.raw`HKCU\Software\Microsoft\Windows\Windows Error Reporting\ExcludedApplications`, '/v', exe, '/t', 'REG_DWORD', '/d', '1', '/f'],
    { windowsHide: true }, (err) => { if (!err) setPref('werExcluded', process.execPath); });
}

// ---------- start and quit ----------
app.setAppUserModelId('local.vault.app');

if (!SMOKE && !MAKE_ICON && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMain());
  app.whenReady().then(() => {
    if (MAKE_ICON) return require('./scripts/make-icon')(app, BrowserWindow);
    buildMenu();
    keepOutOfCrashReports();
    createWindow();
    updates.start();
    bridge.start();
    if (SMOKE) return startTest();
    setupNativeHost();
    setupTray();
    quick.create();
    if (!globalShortcut.register(HOTKEY, quick.toggle)) console.warn('Quick-search hotkey is taken by another app');
  });
  app.on('before-quit', () => { quitting = true; });
  // A copied password must not outlive Vault on the clipboard: clear it (if still ours) before quitting.
  app.on('will-quit', (e) => {
    globalShortcut.unregisterAll();
    if (!clip.holdsSecret()) return;
    e.preventDefault();
    clip.clear().catch(() => {}).finally(() => app.quit());
  });
  app.on('window-all-closed', () => { lock(); app.quit(); });
}

function startTest() {
  const windows = { testWorkArea, win, nativeTheme, showQuick: quick.toggle, getQuick: quick.window, getLogos: () => logos };
  if (SHOTS) return require('./scripts/screenshots')({ app, ...windows });
  if (SMOKE_CHILD) return require('./scripts/smoke-child')({ win, PW: changes, opened });
  if (process.env.VAULT_REAL_LOGOS) return require('./scripts/real-logos')(windows);
  return require('./scripts/smoke')({
    app, ...windows, vaultPath: vault.path, opened, clipboard, smokeIO, getBridge: () => bridge,
    test: {
      testWorkArea, passkeyRequest: prompt.request, PW: changes, getMail: () => mail, mailFrames, getExtra: vault.extra, guard, idle, getSession: vault._session,
      lockVault, clearClipboard: clip.clear, copy: clip.copy, getQuickWin: quick.window, getPrompt: prompt.window, sitePasskeys: prompt.saved,
    },
  });
}
