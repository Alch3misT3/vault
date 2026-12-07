'use strict';
// Passkeys for websites, through the browser extension.
// The extension hands Vault a site's WebAuthn request. Vault checks the origin and rpId (passkeys.js), shows
// its own confirmation (which site, which account; unlock first if locked), and signs here: the private key
// never leaves this process. "Use Another Device" sends the page back to the browser's own flow.

const PK = require('./passkeys');
const createPanel = require('./panel');

const ANSWER_MS = 5 * 60 * 1000;
const FALLBACK = { fallback: true }; // let the browser handle it
const NOT_ALLOWED = { error: 'NotAllowedError', message: 'The operation either timed out or was not allowed.' };

// unlock(password), unlockWithPasskey(id, prf): open the vault for the whole app. onSaved(): the list changed.
// instant: no focus (test runs).
module.exports = function createPasskeyPrompt({ vault, guard, unlock, unlockWithPasskey, activity, onSaved, log, placeArea, isQuitting, instant }) {
  const panel = createPanel({
    page: 'prompt.html', preload: 'preload-prompt.js', width: 440, height: 360, title: 'Vault Passkey', skipTaskbar: false, top: 0.2, placeArea, isQuitting,
    onClose: () => { if (current) finish(current, NOT_ALLOWED); else hide(); },
  });
  const waiting = [];
  let current = null; // the request on screen

  // ---------- the passkeys, kept in the vault ----------
  const saved = () => (vault.extra() || {}).passkeys || [];
  function save(list) {
    if (!vault.saveExtra({ passkeys: list })) return false;
    onSaved();
    return true;
  }
  // Names and dates for the window; private keys stay here.
  const list = () => (vault.isOpen() ? saved().map(({ id, rpId, userName, displayName, created, lastUsed }) => ({ id, rpId, userName, displayName, created, lastUsed })) : null);
  const remove = (id) => ({ ok: saved().some((p) => p.id === id) && save(saved().filter((p) => p.id !== id)) });

  function matchesFor({ rpId, parsed }) {
    return saved().filter((p) => p.rpId === rpId && (!parsed.allow.length || parsed.allow.includes(p.credentialId)));
  }

  // ---------- requests ----------
  function request({ op, origin, options, requestId, browser }) {
    const parsed = op === 'create' ? PK.parseCreate(options) : op === 'get' ? PK.parseGet(options) : { error: 'TypeError' };
    if (parsed.error) return FALLBACK;
    const rp = PK.checkRp(String(origin || ''), parsed.rpId);
    if (!rp.ok) return { error: 'SecurityError', message: 'This site may not use a passkey for that domain.' };
    if (op === 'create' && !parsed.es256) return FALLBACK; // the site doesn't accept Vault's key type
    const req = { op, origin, host: rp.host, rpId: rp.rpId, parsed, requestId, browser: String(browser).slice(0, 40) };
    // Signing in, unlocked, nothing saved for this site: let the browser handle it without asking.
    if (op === 'get' && vault.isOpen() && !matchesFor(req).length) return FALLBACK;
    return new Promise((resolve) => {
      req.resolve = resolve;
      req.timer = setTimeout(() => finish(req, NOT_ALLOWED), ANSWER_MS);
      waiting.push(req);
      next();
    });
  }
  function next() {
    if (current || !waiting.length) return;
    current = waiting.shift();
    show();
  }
  function finish(req, result) {
    clearTimeout(req.timer);
    req.resolve(result);
    const i = waiting.indexOf(req);
    if (i >= 0) waiting.splice(i, 1);
    if (current !== req) return;
    current = null;
    hide();
    setTimeout(next, 200);
  }
  // The page gave up (its AbortSignal fired, or the tab went away).
  function cancel(requestId) {
    const req = [current, ...waiting].find((r) => r && r.requestId === requestId);
    if (req) finish(req, { error: 'AbortError', message: 'The operation was aborted.' });
  }

  // ---------- the user's answer ----------
  // Only a passkey the site itself lists as already registered. One for the same account that the site
  // doesn't know (an earlier try the site turned down) is replaced, as WebAuthn authenticators do.
  const alreadyThere = (req) => saved().some((p) => p.rpId === req.rpId && req.parsed.exclude.includes(p.credentialId));

  function createCredential(req) {
    if (alreadyThere(req)) return { error: 'InvalidStateError', message: 'A passkey for this account is already saved in Vault.' };
    const { user, challenge, credProps } = req.parsed;
    const { entry, response } = PK.makeCredential({ rpId: req.rpId, origin: req.origin, user, challenge, credProps });
    const others = saved().filter((p) => !(p.rpId === req.rpId && p.userHandle === user.id));
    return saveOrRefuse([...others, entry], response);
  }
  function signIn(req, entry) {
    const { counter, response } = PK.getAssertion(entry, { origin: req.origin, challenge: req.parsed.challenge });
    return saveOrRefuse(saved().map((p) => (p.id === entry.id ? { ...p, signCount: counter, lastUsed: Date.now() } : p)), response);
  }
  // The new passkey or counter is stored before the site gets its answer.
  function saveOrRefuse(passkeys, credential) {
    if (save(passkeys)) return { credential };
    log('could not save');
    return NOT_ALLOWED;
  }

  function answer(action, accountId) {
    const req = current;
    if (!req) return { ok: false };
    let result;
    if (action === 'other') result = FALLBACK;
    else if (action === 'cancel') result = NOT_ALLOWED;
    else if (action === 'confirm' && vault.isOpen()) {
      activity();
      const entry = req.op === 'get' ? matchesFor(req).find((p) => p.id === accountId) : null;
      if (req.op === 'get' && !entry) return { ok: false };
      result = entry ? signIn(req, entry) : createCredential(req);
    } else return { ok: false };
    finish(req, result);
    return { ok: true };
  }

  // ---------- the window ----------
  // What the confirmation shows: the site, and the accounts to choose from once Vault is unlocked.
  function state() {
    if (!current) return null;
    const { op, host, rpId, browser, parsed } = current;
    const st = { op, site: host, rpId, browser, locked: !vault.isOpen() };
    if (st.locked) return { ...st, passkeys: vault.passkeyChoices() };
    if (op === 'get') return { ...st, accounts: matchesFor(current).map(({ id, userName, displayName, lastUsed, created }) => ({ id, userName, displayName, lastUsed, created })) };
    return { ...st, rpName: parsed.rpName, account: parsed.user.name || parsed.user.displayName, displayName: parsed.user.displayName, exists: alreadyThere(current) };
  }
  function show() {
    panel.showedVaultData();
    panel.open((win) => {
      refresh();
      if (instant) { win.showInactive(); return; }
      win.show();
      win.focus();
    });
  }
  function hide() { if (panel.visible()) panel.window().hide(); }
  function refresh() { if (current) panel.send('prompt:update', state()); }

  const handle = (channel, fn) => guard.handle('prompt.html', channel, fn);
  handle('prompt:state', () => state());
  handle('prompt:answer', (_e, action, accountId) => answer(String(action), String(accountId || '')));
  const afterUnlock = ({ ok, error }) => (ok ? { ok, state: state() } : { ok, error });
  handle('prompt:unlock', async (_e, password) => afterUnlock(await unlock(password)));
  handle('prompt:unlock-passkey', async (_e, id, prf) => afterUnlock(await unlockWithPasskey(id, prf)));

  return {
    request, cancel, refresh, list, remove, saved, window: panel.window,
    // Vault locked: a request on screen stays, and the fresh page asks to unlock first.
    wipe: () => panel.wipe(() => { if (current) panel.window().webContents.once('did-finish-load', refresh); }),
  };
};
