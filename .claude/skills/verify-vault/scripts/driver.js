'use strict';
// Drives Vault's real window the way a person does (clicks, typing, keys, right-clicks) and records what
// it shows, saves and asks for. Runs inside Electron's main process, started by scripts/smoke.js with
// VAULT_SMOKE_SCRIPT, so it always works on a throw-away vault in the temp folder.
//
// The window's clock and random numbers are fixed, so two runs of the same code give the same pages.

const fs = require('fs');
const path = require('path');

const NOW = Date.UTC(2026, 11, 8, 10, 0, 0);
const freeze = (seed) => `(() => {
  let now = ${NOW}; let s = ${seed};
  const Real = Date;
  window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  window.__tick = (ms) => { now += ms; };
  window.__reseed = (n) => { s = ${seed} * 100003 + n; }; // at every action, so one draw more or less doesn't shift all later ones
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
  // Someone using the PC meanwhile must not close Vault's menus: only focus changes the script makes count.
  for (const ev of ['blur', 'focus']) window.addEventListener(ev, (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);
  crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i++) a[i] = a.BYTES_PER_ELEMENT === 4 ? (next() & 0xffff0000) | (next() >>> 16) : next() >>> 16; return a; };
})()`;

// Page side: find what a person would see, by selector or by its words.
const PAGE = `
  const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const scope = () => document.querySelector('.menu:not(.closing)') || [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  const words = (el) => [el.getAttribute('aria-label'), el.title, el.textContent].map((t) => String(t || '').replace(/\\s+/g, ' ').trim());
  const find = (what) => {
    if (/^[#.[]/.test(what)) return [...document.querySelectorAll(what)].find(seen) || null;
    const all = [...scope().querySelectorAll('button, a, label, .menu-item, .row, .q-row, [role=option], .field-row, input')].filter(seen);
    const name = (el) => { const t = el.querySelector('.row-title, .q-title, .mi-label, .f-label'); return t ? t.textContent.trim() : null; };
    return all.find((el) => words(el).includes(what)) || all.find((el) => name(el) === what) || null;
  };
  const need = (what) => { const el = find(what); if (!el) throw new Error('not on screen: ' + what); return el; };
`;

module.exports = function createDriver(ctx, outDir) {
  const { app, win, vaultPath, opened, smokeIO, clipboard } = ctx;
  const VF = require(path.join(app.getAppPath(), 'vaultfile'));
  const MASTER = 'correct horse battery';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const record = !!outDir;
  if (record) fs.mkdirSync(outDir, { recursive: true });

  let actions = 0;
  const on = (w) => {
    const run = (code) => w().webContents.executeJavaScript(`(async () => { ${PAGE} ${code} })()`);
    const J = JSON.stringify;
    const act = (code) => run(`if (window.__reseed) window.__reseed(${++actions}); ${code}`);
    const page = {
      run,
      reseed: () => act(''),
      get: (expr) => run(`return (${expr});`),
      see: (what) => run(`return !!find(${J(what)});`),
      text: (sel) => run(`const el = document.querySelector(${J(sel)}); return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null;`),
      click: (what, detail = 1) => act(`const el = need(${J(what)}); el.focus && el.focus(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: ${detail} }));`).then(() => wait(60)),
      double: (what) => act(`need(${J(what)}).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));`).then(() => wait(60)),
      rightClick: (what) => act(`const el = need(${J(what)}); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 12 }));`).then(() => wait(90)),
      type: (what, value) => act(`const el = need(${J(what)}); el.focus(); el.value = ${J(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));`).then(() => wait(30)),
      check: (what, value = true) => act(`const el = document.querySelector(${J(what)}); el.checked = ${value}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));`).then(() => wait(30)),
      blur: () => run('document.activeElement && document.activeElement.blur();'),
      // 'Ctrl+Shift+E', 'Escape', 'ArrowDown'
      key: (combo) => {
        const parts = combo.split('+'); const key = parts.pop() || '+';
        const mod = { ctrlKey: parts.includes('Ctrl'), shiftKey: parts.includes('Shift'), altKey: parts.includes('Alt') };
        return act(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${J(key)}, bubbles: true, cancelable: true, ...${J(mod)} }));`).then(() => wait(60));
      },
      until: async (expr, ms = 8000) => {
        const t0 = Date.now();
        for (;;) {
          try { if (await page.get(expr)) return; } catch { /* the window is starting over */ }
          if (Date.now() - t0 > ms) throw new Error('never happened: ' + expr);
          await wait(50);
        }
      },
      tick: (ms) => run(`window.__tick(${ms});`),
    };
    return page;
  };
  const page = on(() => win);
  // Anything that goes wrong in a window counts, even when the screen looks fine.
  const errors = [];
  app.on('web-contents-created', (_e, wc) => watch(wc));
  const watch = (wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/Content Security Policy/.test(e.message)) { errors.push(e.message); console.log(`ERROR IN THE WINDOW  ${e.message}  (${String(e.sourceId).split('/').pop()}:${e.lineNumber})`); } });
  watch(win.webContents);

  // ---- the same clock and random numbers in every page, also after Vault locks and starts over ----
  let seed = 1000;
  async function fixTime(w) {
    const dbg = w.webContents.debugger;
    try { dbg.attach('1.3'); } catch { /* already attached */ }
    await dbg.sendCommand('Page.enable');
    let id = null;
    const set = async () => {
      if (id) await dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }).catch(() => {});
      id = (await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: freeze(seed++) })).identifier;
    };
    await set();
    w.webContents.on('did-finish-load', () => { set().catch(() => {}); });
    const fresh = new Promise((r) => w.webContents.once('did-finish-load', r));
    w.webContents.reload();
    await fresh;
  }

  // ---- what the window asks of the main process ----
  const calls = [];
  let underway = 0;
  const QUIET = new Set(['app:activity', 'quick:code']); // sent by a timer or by moving the mouse
  const { ipcMain } = require('electron');
  const handlers = ipcMain._invokeHandlers; // Electron's own table: every call passes through here
  if (!(handlers instanceof Map) || !handlers.size) throw new Error('this Electron keeps its handlers elsewhere: calls would not be recorded');
  for (const [channel, fn] of handlers) {
    if (QUIET.has(channel)) continue;
    handlers.set(channel, (e, ...args) => {
      calls.push(`${channel} ${JSON.stringify(args)}`);
      underway++;
      return Promise.resolve(fn(e, ...args)).finally(() => { underway--; });
    });
  }

  // Until nothing is underway between window and main process for a moment, however busy the PC is.
  async function settle(p = page) {
    for (let quiet = 0; quiet < 3;) {
      await wait(30);
      await p.run('await new Promise((r) => setTimeout(r, 0));').catch(() => {});
      quiet = underway ? 0 : quiet + 1;
    }
  }

  // ---- evidence ----
  let n = 0;
  const tidy = (t) => t
    .replace(/\b[A-Z2-7]{4}(-[A-Z2-7]{4}){7}\b/g, 'PAIR-CODE')
    .replace(/mail-frame\/[a-f0-9]{32}/g, 'mail-frame/ID')
    .replace(/blob:[^"]+/g, 'BLOB');
  async function snap(name, p = page) {
    if (!record) return;
    await settle(p);
    const html = await p.run(`
      const b = document.body.cloneNode(true);
      const live = [...document.body.querySelectorAll('input, textarea, select')];
      [...b.querySelectorAll('input, textarea, select')].forEach((el, i) => { el.setAttribute('now', live[i].type === 'checkbox' || live[i].type === 'radio' ? live[i].checked : live[i].value); });
      b.querySelectorAll('.lit-layer, .sprite, script, .tile-ghost, .menu.closing').forEach((el) => el.remove());
      // two layers take turns behind the glass: only the one that shows matters
      const back = b.querySelector('.backdrop');
      if (back) { const on = back.querySelector('.b1:not(.off)'); back.setAttribute('shows', on.style.backgroundColor); back.replaceChildren(); }
      for (const el of b.querySelectorAll('.lit-on, .lit-big')) el.classList.remove('lit-on', 'lit-big');
      // what is only there for a second or two, or still sliding into place
      for (const c of ['show', 'done', 'flash', 'tick', 'refill']) for (const el of b.querySelectorAll('.' + c)) el.classList.remove(c);
      b.querySelectorAll('[data-copy] use').forEach((u) => u.setAttribute('href', '#i-copy'));
      b.querySelectorAll('.view-pill').forEach((el) => el.removeAttribute('style'));
      b.querySelectorAll('.q-code').forEach((el) => el.replaceChildren()); // the live 2FA code in quick search
      const f = document.activeElement;
      return 'tint ' + document.documentElement.style.cssText + '\\nfocus ' + (f ? f.tagName + '#' + f.id + ' ' + (f.getAttribute('aria-label') || f.textContent.slice(0, 40)) : '-') + '\\n' + b.outerHTML.replace(/></g, '>\\n<');`);
    fs.writeFileSync(path.join(outDir, `${String(++n).padStart(3, '0')}-${name}.html`), tidy(html));
  }
  function payload() {
    const s = ctx.test.getSession();
    return s ? VF.readPayload(JSON.parse(fs.readFileSync(vaultPath(), 'utf8')), s.key) : null;
  }
  async function saveData(name) {
    if (!record) return;
    await settle();
    fs.writeFileSync(path.join(outDir, `${String(++n).padStart(3, '0')}-${name}.json`), JSON.stringify({ payload: payload(), opened: opened.slice() }, null, 1));
  }
  function finish() {
    if (record) fs.writeFileSync(path.join(outDir, 'calls.txt'), tidy(calls.join('\n')));
  }

  // ---- a browser with the Vault extension ----
  // The extension's own client code (browser-extension/vault-client.js), paired with Vault over its named
  // pipe; only the browser and its little relay program are left out (npm run smoke covers the relay).
  async function pairBrowser() {
    const vm = require('vm');
    const net = require('net');
    const nh = require(path.join(app.getAppPath(), 'nativehost'));
    const bridge = ctx.getBridge();
    const { code } = bridge.startPairing();
    await wait(200);
    const store = {};
    const connectNative = () => {
      const s = net.connect(nh.pipePath(bridge.state().pipe));
      return {
        postMessage: (m) => s.write(nh.frame(m)), disconnect: () => s.destroy(),
        onMessage: { addListener: (f) => s.on('data', nh.frameReader(f, () => s.destroy())) }, onDisconnect: { addListener: (f) => s.on('close', f) },
      };
    };
    const local = { get: async (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])), set: async (x) => { Object.assign(store, x); }, remove: async (keys) => keys.forEach((k) => delete store[k]) };
    const sandbox = vm.createContext({ chrome: { runtime: { connectNative, lastError: null }, storage: { local } }, crypto: globalThis.crypto, setTimeout, clearTimeout, TextEncoder, TextDecoder, btoa, atob, URL, navigator: { userAgent: 'Chrome/140 Edg/140' } });
    vm.runInContext(fs.readFileSync(path.join(app.getAppPath(), 'browser-extension', 'vault-client.js'), 'utf8'), sandbox);
    await sandbox.VaultClient.pair(code);
    return { ask: (type, args) => sandbox.VaultClient.rpc(type, args), unpair: () => bridge.clients().forEach((c) => bridge.remove(c.id)) };
  }

  // ---- flows every script needs ----
  const unlock = async (pw = MASTER) => {
    await page.until("!document.getElementById('lockForm').hidden && !document.getElementById('lock').hidden");
    await page.type('#pw1', pw);
    await page.click('#unlockGo');
    await page.until("!document.getElementById('app').hidden");
    await wait(450);
  };
  const lock = async () => {
    const fresh = new Promise((r) => win.webContents.once('did-finish-load', r));
    await page.run("need('#lockBtn').click();").catch((e) => { if (/not on screen/.test(e.message)) throw e; }); // (the window may be gone before it answers)
    await fresh;
    await page.until("!document.getElementById('lock').hidden");
    await wait(150);
  };
  const importFile = async (name) => {
    smokeIO.importPath = path.isAbsolute(name) ? name : path.join(app.getAppPath(), 'test-fixtures', name);
    await page.click('#moreBtn');
    await page.click('Import Passwords…');
    await page.until("document.getElementById('importDlg').open");
  };
  // Ready to use: the window on the second screen, a new vault, and (optionally) imported accounts.
  async function start({ accounts = true } = {}) {
    const area = ctx.test.testWorkArea();
    win.setBounds({ x: area.x + 40, y: area.y + 40, width: 1080, height: 720 });
    win.showInactive();
    ctx.nativeTheme.themeSource = 'light';
    smokeIO.exportDir = app.getPath('userData');
    if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
    await fixTime(win);
    await page.until("!document.getElementById('lock').hidden");
    if (!accounts) return;
    for (let i = 0; i < 3; i++) { await page.click('#welcomeNext'); await wait(120); }
    await page.until("!document.getElementById('lockForm').hidden");
    await page.type('#pw1', MASTER); await page.type('#pw2', MASTER);
    await page.click('#createGo');
    await page.until("!document.getElementById('app').hidden");
    for (const f of ['apple.csv', 'chrome.csv', 'bitwarden.csv', 'onepassword.csv', 'lastpass.csv', 'excel-semicolon.csv', 'bitwarden.json']) {
      await importFile(f); await page.click('#importGo'); await wait(150);
    }
    await wait(400);
  }

  return { page, on, wait, settle, pairBrowser, start, unlock, lock, importFile, snap, saveData, payload, finish, fixTime, calls, errors, MASTER, opened, clipboard };
};
