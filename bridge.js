'use strict';
// Browser bridge: lets the Vault browser extension find and fill logins.
//
// - The extension reaches Vault through native messaging: the browser starts Vault's small relay
//   (vault-native-host.exe), which passes messages over a named pipe that only this Windows user can
//   open. Vault listens only once a browser has been paired (or a pairing is open). No network port.
// - Pairing: Vault shows a one-time code (160 random bits, valid 10 minutes). The extension and
//   Vault both derive a 256-bit key from it with HKDF, salted with the extension's random id.
// - Every request and reply is AES-256-GCM encrypted with that key, time-stamped and single-use,
//   so another program on this PC, or a web page, can't read or replay anything.
// - Keys are stored with Windows DPAPI (Electron safeStorage) in settings.json.

const net = require('net');
const crypto = require('crypto');
const nh = require('./nativehost');
const { publicSuffix, isIp } = require('./passkeys');
const { otp } = require('./src/otp.js');
const { cards } = require('./src/cards.js');
const { loginLink, hostOf } = require('./src/links.js');

const PAIR_MS = 10 * 60 * 1000;
const MAX_SKEW = 2 * 60 * 1000;
const INFO = Buffer.from('vault-browser-v1');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function b32encode(buf) {
  let bits = 0, acc = 0, out = '';
  for (const byte of buf) { acc = (acc << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; out += B32[(acc >>> bits) & 31]; } }
  if (bits) out += B32[(acc << (5 - bits)) & 31];
  return out;
}
const deriveKey = (codeBytes, clientId) => Buffer.from(crypto.hkdfSync('sha256', codeBytes, Buffer.from(clientId), INFO, 32));
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();

function seal(key, clientId, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(clientId));
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64') };
}
function open(key, clientId, box) {
  const iv = Buffer.from(String(box.iv), 'base64');
  const all = Buffer.from(String(box.ct), 'base64');
  if (iv.length !== 12 || all.length < 17) throw new Error('bad box');
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(Buffer.from(clientId));
  d.setAuthTag(all.subarray(all.length - 16));
  return JSON.parse(Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]).toString('utf8'));
}

// "accounts.netflix.com" -> "netflix.com"; "shop.example.co.uk" -> "example.co.uk". The extension has the same
// rule (vault-client.js) and compares the page with it before it fills a password change.
function roughSite(hostname) {
  const parts = String(hostname || '').toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length <= 2) return parts.join('.');
  const sld = parts[parts.length - 2];
  const short = parts[parts.length - 1].length === 2 && /^(co|com|net|org|gov|ac|edu|or|ne|go)$/.test(sld);
  return parts.slice(short ? -3 : -2).join('.');
}
// The Public Suffix List also knows that alice.github.io and bob.github.io belong to different people.
// It misses some the rule above has (com.bg): the narrower answer counts.
function siteOf(hostname) {
  const rough = roughSite(hostname);
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (isIp(host) || !host.includes('.')) return rough;
  const suffix = publicSuffix(host);
  const owner = host === suffix ? host : host.slice(0, -suffix.length - 1).split('.').pop() + '.' + suffix;
  return owner.length > rough.length ? owner : rough;
}

// o: { vault, version, safeStorage, prefs, setPref, log, pipeName,
//      unlock(password), codeOf(account), copy(text, isSecret),
//      passkeys: { request, cancel }, mail: { addresses(), offers(), newAddress(wish) }, saveLogin(login),
//      showWindow(command or null), onActivity(), onChange() }
module.exports = function createBridge(o) {
  let server = null;
  let failed = false;
  const pipe = o.pipeName || nh.pipeName();
  let pending = null;              // { bytes, expires, tries }: the pairing code on screen
  const pairing = () => !!pending && pending.expires > Date.now();
  const seen = new Map();          // nonce -> time (replay protection)

  const enc = async (buf) => ((await o.safeStorage.isAsyncEncryptionAvailable())
    ? 'dpapi:' + (await o.safeStorage.encryptStringAsync(buf.toString('base64'))).toString('base64')
    : 'raw:' + buf.toString('base64'));
  const dec = async (s) => (s.startsWith('dpapi:')
    ? Buffer.from((await o.safeStorage.decryptStringAsync(Buffer.from(s.slice(6), 'base64'))).result, 'base64')
    : Buffer.from(s.slice(4), 'base64'));
  const keyCache = new Map(); // id -> key, so DPAPI isn't asked on every request
  const clients = () => o.prefs().browsers || [];
  const saveClients = (list) => { o.setPref('browsers', list); o.onChange(); };
  async function keyFor(id) {
    const c = clients().find((x) => x.id === id);
    if (!c) { keyCache.delete(id); return null; }
    if (keyCache.has(id)) return keyCache.get(id);
    try { const k = await dec(c.key); keyCache.set(id, k); return k; } catch { return null; }
  }

  // ---- accounts and sites ------------------------------------------------------
  const liveItems = () => (o.vault.items() || []).filter((x) => !x.deletedAt);
  function itemSites(it) {
    const link = loginLink(it);
    const web = hostOf(it.website);
    return [...new Set([link && link.host, web && web.hostname].filter(Boolean).map(siteOf))];
  }
  const forSite = (site) => liveItems().filter((x) => itemSites(x).includes(site));
  const norm = (s) => String(s || '').trim().toLowerCase();
  const parseUrl = (url) => { try { return new URL(String(url || '')); } catch { return null; } };

  // The page the browser says a request came from: https, or a site on this PC (http://localhost).
  function pageOf(url) {
    const u = parseUrl(url);
    const local = u && u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (!u || (u.protocol !== 'https:' && !local)) return null;
    return { site: siteOf(u.hostname), host: u.hostname.replace(/^www\./, ''), origin: u.origin };
  }

  // The popup's list: this site's accounts, or everything that matches the search.
  function listFor(url, query) {
    const u = parseUrl(url);
    const site = u && /^https?:$/.test(u.protocol) ? siteOf(u.hostname) : null;
    const terms = norm(query).split(/\s+/).filter(Boolean);
    const out = [];
    for (const it of liveItems()) {
      const match = !!site && itemSites(it).includes(site);
      const hay = [it.title, it.username, it.website].join('\n').toLowerCase();
      if (terms.length ? !terms.every((t) => hay.includes(t)) : !match) continue;
      out.push({ id: it.id, title: it.title, username: it.username, host: (loginLink(it) || { host: '' }).host, match, favorite: !!it.favorite, hasPassword: !!it.password, hasCode: !!otp.otpField(it), changing: !!it.pending });
    }
    out.sort((a, b) => (b.match - a.match) || (b.favorite - a.favorite) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return out.slice(0, 50);
  }

  // What to offer under a sign-in or sign-up field: this site's logins, the user's own email
  // addresses (the ones they sign up with most), and the private-address kinds that are set up.
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function suggest(page) {
    const logins = forSite(page.site).filter((x) => x.username || x.password)
      .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 8).map((x) => ({ id: x.id, title: x.title || page.host, username: x.username || '' }));
    const made = new Set(o.mail.addresses().map(norm));
    const counts = new Map();
    for (const x of liveItems()) {
      const u = String(x.username || '').trim();
      if (!EMAIL.test(u) || made.has(norm(u))) continue;
      const c = counts.get(norm(u)) || { address: u, n: 0, last: 0 };
      c.n++; c.last = Math.max(c.last, x.updatedAt || 0);
      counts.set(norm(u), c);
    }
    const emails = [...counts.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 5).map((c) => c.address);
    return { site: page.host, logins, emails, private: { modes: o.mail.offers(), setup: !o.vault.isOldFormat() }, wallet: wallet().map(walletChoice) };
  }

  // Cards and addresses for checkout forms: names and a short summary for the menu (never a card
  // number or code); the full entry only when the user picks one.
  const wallet = () => ((o.vault.extra().ui || {}).wallet || []).filter((e) => cards.FIELDS[e.wtype]);
  const walletChoice = (e) => ({
    id: e.id, type: e.wtype, name: String(e.name || cards.KIND[e.wtype]).slice(0, 80),
    summary: e.wtype === 'card' ? [cards.short(e.number), e.exp].filter(Boolean).join(' · ') : [e.street, e.city].filter(Boolean).join(', ') || e.fullName || '',
  });

  // After a form was sent: is this login new, already saved, or a new password for a saved account?
  function checkLogin(page, { username, password }) {
    const same = forSite(page.site);
    const u = norm(username);
    const hit = same.find((x) => norm(x.username) === u) || (!u && same.length === 1 ? same[0] : null);
    if (!hit) return { status: password ? 'new' : 'skip' };
    return { status: hit.password === password ? 'saved' : 'update', id: hit.id };
  }
  const sentLogin = (msg) => ({ username: String(msg.username || '').trim().slice(0, 256), password: typeof msg.password === 'string' ? msg.password.slice(0, 512) : '' });

  // ---- what the extension can ask: each group has checked first what it needs -----
  const loginOf = (it) => ({ username: it.username || '', password: it.password || '' });

  const anyTime = new Map(Object.entries({ // (msg, browser)
    status: () => ({ unlocked: o.vault.isOpen(), exists: o.vault.exists(), version: o.version }),
    unlock: async (msg) => { const { ok, error } = await o.unlock(String(msg.password || '')); return { ok, error }; },
    // Vault asks the user itself (and asks to unlock first when locked).
    passkey: (msg, browser) => o.passkeys.request({ op: msg.op, origin: msg.origin, options: msg.options, requestId: String(msg.requestId || ''), browser }),
    'passkey-cancel': (msg) => { o.passkeys.cancel(String(msg.requestId || '')); return { ok: true }; },
    // "Unlock Vault" / "Set up private addresses" from a page: bring Vault's window up.
    show: (msg) => { o.showWindow(o.vault.isOpen() && ['mail-setup', 'wallet'].includes(msg.what) ? msg.what : null); return { ok: true }; },
  }));
  const onPage = new Map(Object.entries({ // (page, msg, browser)
    suggest,
    'check-login': (page, msg) => checkLogin(page, sentLogin(msg)),
    // A new account for this site, or a new password for one of its accounts.
    'save-login': (page, msg, browser) => {
      const { username, password } = sentLogin(msg);
      if (!password) return { error: 'bad' };
      if (msg.id && !forSite(page.site).some((x) => x.id === msg.id)) return { error: 'site' };
      return o.saveLogin({ id: msg.id || null, host: page.host, origin: page.origin, username, password, browser });
    },
    'new-address': (page, msg) => o.mail.newAddress({ mode: String(msg.mode || ''), service: msg.service ? String(msg.service) : undefined, host: page.host }),
    'wallet-fill': (_page, msg) => {
      const e = wallet().find((x) => x.id === msg.id);
      return e ? { type: e.wtype, ...Object.fromEntries(cards.FIELDS[e.wtype].map(({ k }) => [k, String(e[k] || '')])) } : { error: 'missing' };
    },
  }));
  const onAccount = new Map(Object.entries({ // (account, msg)
    login: loginOf, // chosen in the popup, for whatever page the user is on
    // Filling from the page itself: only an account saved for the page's own site.
    'fill-login': (it, msg) => {
      const page = pageOf(msg.url);
      return page && itemSites(it).includes(page.site) ? loginOf(it) : { error: 'site' };
    },
    // A password change in progress: the current and the new password, only for the account's own site.
    'change-login': (it, msg) => {
      if (!it.pending) return { error: 'no-change' };
      const u = parseUrl(msg.url);
      const sites = itemSites(it);
      if (!u || u.protocol !== 'https:' || !sites.includes(siteOf(u.hostname))) return { error: 'site', site: sites[0] || '' };
      return { username: it.username || '', current: it.password || '', next: it.pending.value, site: roughSite(u.hostname) };
    },
    code: async (it) => { const code = await o.codeOf(it); return code ? { code } : { error: 'no-code' }; },
    copy: async (it, { what }) => {
      const text = what === 'username' ? it.username : what === 'password' ? it.password : what === 'code' ? await o.codeOf(it) : null;
      if (!text) return { error: 'empty' };
      await o.copy(text, what !== 'username');
      return { ok: true };
    },
  }));

  async function answer(msg, browser) {
    const { type } = msg;
    if (anyTime.has(type)) return anyTime.get(type)(msg, browser);
    if (!o.vault.isOpen()) return { locked: true };
    o.onActivity();
    if (type === 'list') return { items: listFor(msg.url, msg.query) };
    if (onPage.has(type)) { const page = pageOf(msg.url); return page ? onPage.get(type)(page, msg, browser) : { error: 'site' }; }
    if (onAccount.has(type)) { const it = o.vault.liveItem(msg.id); return it ? onAccount.get(type)(it, msg) : { error: 'missing' }; }
    return { error: 'unknown' };
  }

  // ---- transport: a named pipe, reached through the native messaging relay -------------
  // Messages: { id, kind: 'hello' } | { id, kind: 'pair', clientId, name, proof } | { id, kind: 'rpc', clientId, iv, ct }
  async function onMessage(m) {
    if (!m || typeof m !== 'object') return { error: 'bad' };
    if (m.kind === 'hello') return { app: 'vault', v: 2, pairing: pairing() };
    const clientId = String(m.clientId || '');
    if (!/^[a-f0-9]{32}$/.test(clientId)) return { error: 'client' };

    if (m.kind === 'pair') {
      if (!pairing()) return { error: 'no-pairing' };
      const key = deriveKey(pending.bytes, clientId);
      const proof = Buffer.from(String(m.proof || ''), 'base64');
      const want = hmac(key, 'pair:' + clientId);
      if (proof.length !== want.length || !crypto.timingSafeEqual(proof, want)) {
        if (++pending.tries >= 5) pending = null; // a few typos are fine, guessing isn't
        return { error: 'code' };
      }
      const name = String(m.name || 'Browser').slice(0, 60);
      saveClients([...clients().filter((c) => c.id !== clientId), { id: clientId, name, key: await enc(key), added: Date.now() }]);
      pending = null;
      o.log('paired ' + name);
      return { ok: true, proof: hmac(key, 'paired:' + clientId).toString('base64') };
    }

    if (m.kind === 'rpc') {
      const key = await keyFor(clientId);
      if (!key) return { error: 'not-paired' };
      let msg;
      try { msg = open(key, clientId, m); } catch { return { error: 'auth' }; }
      const now = Date.now();
      if (typeof msg.t !== 'number' || Math.abs(now - msg.t) > MAX_SKEW || typeof msg.n !== 'string' || seen.has(msg.n)) return { error: 'replay' };
      seen.set(msg.n, now);
      for (const [n, t] of seen) if (now - t > 2 * MAX_SKEW) seen.delete(n);
      let result;
      try { result = await answer(msg, clients().find((c) => c.id === clientId).name); } catch (err) { result = { error: 'failed' }; o.log('bridge error: ' + err.name); }
      return seal(key, clientId, { n: msg.n, ...result });
    }
    return { error: 'kind' };
  }

  const sockets = new Set();
  function onConnection(sock) {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    const read = nh.frameReader((m) => {
      const id = m && m.id;
      onMessage(m).catch(() => ({ error: 'failed' })).then((reply) => {
        if (!sock.destroyed) sock.write(nh.frame({ id, ...reply }));
      });
    }, () => sock.destroy());
    sock.on('data', read);
  }

  function listen() {
    if (server || failed) return;
    const s = net.createServer(onConnection);
    s.maxConnections = 16;
    s.on('error', () => { s.close(); failed = true; o.log('pipe busy'); setTimeout(() => { failed = false; }, 5000); });
    s.listen(nh.pipePath(pipe), () => { server = s; });
  }
  function stop() { if (server) { server.close(); server = null; } for (const s of sockets) s.destroy(); sockets.clear(); }
  function sync() { if (clients().length || pairing()) listen(); else stop(); }

  return {
    start: sync,
    stop,
    // A fresh one-time code, shown in Vault's Connect a Browser dialog.
    startPairing() {
      const bytes = crypto.randomBytes(20);
      const code = b32encode(bytes).match(/.{4}/g).join('-');
      pending = { bytes, expires: Date.now() + PAIR_MS, tries: 0 };
      listen();
      setTimeout(sync, PAIR_MS + 1000);
      return { code };
    },
    cancelPairing() { pending = null; sync(); },
    clients: () => clients().map(({ id, name, added }) => ({ id, name, added })),
    remove(id) { keyCache.delete(id); saveClients(clients().filter((c) => c.id !== id)); sync(); },
    state: () => ({ listening: !!server, pipe, pairing: pairing() }),
  };
};
