'use strict';
// The vault: its file, its key while it is open, and every way to open, change or close it.
// Nothing else in Vault reads or writes the vault file or keeps the key.
//
// vaultfile.js has the crypto. A random 256-bit vault key encrypts the data (AES-256-GCM). It is stored wrapped by
// the master password (scrypt, N = 2^18) and by each enrolled passkey (HKDF of its WebAuthn PRF output).

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const VF = require('./vaultfile');

// dir(): Vault's data folder. rpId: what its passkeys belong to. log: fixed messages only.
// onOpen(): the vault was just opened. onNewKey(oldKey): it has a new key; re-encrypt what hung on the old one.
module.exports = function createVault({ dir, rpId, log, onOpen, onNewKey }) {
  const vaultPath = () => path.join(dir(), 'vault.json');
  const v1BackupPath = () => path.join(dir(), 'vault-v1-backup.json');

  // { key: vault key K, extra: the rest of the decrypted payload (website passkeys) }
  // or, only if converting an old vault failed: { key: scrypt key, v1: true, salt, kdf, extra }
  let session = null;
  let failedAttempts = 0;

  // ---------- the file ----------
  function readFile() {
    return JSON.parse(fs.readFileSync(vaultPath(), 'utf8'));
  }

  // Write to a temp file, flush it to disk, then rename over the old one: a crash or power cut
  // leaves either the old vault or the new one, never half of one. Everything written is encrypted.
  function writeDurable(file, text) {
    const tmp = file + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  }
  // bak: 'previous' keeps the last version as vault.json.bak (a safety net);
  // 'same' makes the .bak a copy of the new file (after the keys changed, so an old password or a
  // removed passkey can't open the .bak either).
  function writeFileAtomic(contents, { bak = 'previous' } = {}) {
    const file = vaultPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify(contents);
    if (bak === 'previous' && fs.existsSync(file)) writeDurable(file + '.bak', fs.readFileSync(file, 'utf8'));
    writeDurable(file, text);
    if (bak === 'same') writeDurable(file + '.bak', text);
  }

  const payloadOf = (items) => ({ ...(session.extra || {}), items });

  function persist(items) {
    if (!session) throw new Error('locked');
    if (session.v1) { // old format kept only because converting it failed
      writeFileAtomic({
        app: 'vault', version: 1,
        kdf: { name: 'scrypt', N: session.kdf.N, r: session.kdf.r, p: session.kdf.p, salt: session.salt.toString('base64') },
        cipher: 'aes-256-gcm', ...VF.sealJson(session.key, payloadOf(items), null),
      });
      return;
    }
    const cur = readFile();
    // Same key wraps, new data box (fresh nonce every save).
    writeFileAtomic({ app: 'vault', version: 2, kdf: cur.kdf, keys: cur.keys, cipher: 'aes-256-gcm', ...VF.sealJson(session.key, payloadOf(items), VF.AAD.data) });
  }

  function startSession(key, payload, more) {
    const { items, ...extra } = payload || {};
    if (session && session.key !== key) session.key.fill(0); // unlocked again: drop the old copy of the key
    session = { key, extra, ...(more || {}) };
    failedAttempts = 0;
    onOpen();
    return items || [];
  }

  // A fresh version-2 vault around `payload`: new vault key, new salt, current scrypt cost. No passkeys.
  async function newVaultFile(password, payload) {
    const K = crypto.randomBytes(32);
    const salt = crypto.randomBytes(16);
    const pwKey = await VF.deriveKey(password, salt, VF.KDF);
    try { return { K, file: VF.buildV2({ K, pwKey, salt, kdf: VF.KDF, passkeys: [], payload }) }; } finally { pwKey.fill(0); }
  }

  // Old (version 1) vault: keep a copy, convert, and check the result opens before relying on it.
  async function migrateV1(original, password, payload) {
    const text = fs.readFileSync(vaultPath(), 'utf8');
    if (!fs.existsSync(v1BackupPath())) writeDurable(v1BackupPath(), text);
    const { K, file } = await newVaultFile(password, payload);
    try {
      writeFileAtomic(file);
      const back = readFile();
      const pwKey = await VF.deriveKey(password, Buffer.from(back.kdf.salt, 'base64'), VF.kdfOf(back));
      const K2 = VF.unwrapWithPassword(back, pwKey);
      pwKey.fill(0);
      const p2 = VF.readPayload(back, K2);
      if (!K2.equals(K) || JSON.stringify(p2) !== JSON.stringify(payload)) throw new Error('check failed');
      K2.fill(0);
      return K;
    } catch (err) {
      writeDurable(vaultPath(), text); // put the old vault back as it was
      K.fill(0);
      log('converting to the new format failed: ' + (err && err.name));
      return null;
    }
  }

  // ---------- opening and closing ----------
  async function create(password) {
    if (fs.existsSync(vaultPath())) return { ok: false, error: 'exists' };
    if (typeof password !== 'string' || password.length < 8) return { ok: false, error: 'short' };
    const { K, file } = await newVaultFile(password, { items: [] });
    writeFileAtomic(file);
    startSession(K, { items: [] });
    return { ok: true, items: [] };
  }

  async function backoff() {
    // Gentle back-off after repeated wrong guesses.
    if (failedAttempts > 3) await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** (failedAttempts - 4))));
  }

  async function unlock(password) {
    if (typeof password !== 'string') return { ok: false, error: 'wrong' };
    await backoff();
    let file;
    try { file = readFile(); } catch { return { ok: false, error: 'missing' }; }
    let key;
    try { key = await VF.deriveKey(password, Buffer.from(file.kdf.salt, 'base64'), VF.kdfOf(file)); } catch { return { ok: false, error: 'damaged' }; }
    if (file.version === 2) {
      let K, payload;
      try { K = VF.unwrapWithPassword(file, key); payload = VF.readPayload(file, K); } catch { failedAttempts++; return { ok: false, error: 'wrong' }; } finally { key.fill(0); }
      return { ok: true, items: startSession(K, payload) };
    }
    // Version 1 (Vault 1.3 and older): open it, then convert it (a copy of the old file is kept).
    let payload;
    try { payload = VF.readV1(file, key); } catch { key.fill(0); failedAttempts++; return { ok: false, error: 'wrong' }; }
    const K = await migrateV1(file, password, payload);
    if (!K) return { ok: true, items: startSession(key, payload, { v1: true, salt: Buffer.from(file.kdf.salt, 'base64'), kdf: VF.kdfOf(file) }) };
    const items = startSession(K, payload);
    try { onNewKey(key); } finally { key.fill(0); } // caches sealed with the old key
    return { ok: true, items };
  }

  async function unlockWithPasskey(id, prfB64) {
    const entry = unlockPasskeys().find((p) => p.id === id);
    const prf = typeof prfB64 === 'string' ? Buffer.from(prfB64, 'base64') : null;
    if (!entry || !prf || prf.length !== 32) return { ok: false, error: 'unknown' };
    await backoff();
    let K, payload;
    try { K = VF.unwrapWithPasskey(entry, prf); payload = VF.readPayload(readFile(), K); } catch { failedAttempts++; return { ok: false, error: 'wrong' }; } finally { prf.fill(0); }
    return { ok: true, items: startSession(K, payload) };
  }

  function lock() {
    if (session) session.key.fill(0);
    session = null;
  }

  // ---------- what's inside ----------
  // The accounts as last saved, or null when locked or the file can't be read right now.
  function sessionPayload() {
    if (!session) return null;
    try { const f = readFile(); return session.v1 ? VF.readV1(f, session.key) : VF.readPayload(f, session.key); } catch { return null; }
  }
  function sessionItems() { const p = sessionPayload(); return p ? p.items || [] : null; }
  const liveItem = (id) => (sessionItems() || []).find((x) => x.id === id && !x.deletedAt) || null;

  function save(items) {
    if (!session) return { ok: false, error: 'locked' };
    if (!Array.isArray(items)) return { ok: false, error: 'bad' };
    try { persist(items); return { ok: true }; } catch { return { ok: false, error: 'failed' }; }
  }

  // Everything besides the accounts (wallet, mail settings, website passkeys…), saved with the accounts as
  // they are on disk. If the file can't be read right now, nothing is written (never an empty account list).
  function saveExtra(patch) {
    const items = sessionItems();
    if (!session || !items) return false;
    const before = session.extra;
    session.extra = { ...(session.extra || {}), ...patch };
    try { persist(items); } catch { session.extra = before; return false; }
    return true;
  }

  // ---------- the master password ----------
  // A new master password gets a new vault key too, so an old copy of the file plus the old password
  // opens nothing current. Passkeys wrapped the old key, so they have to be added again.
  async function changePassword(current, next, items) {
    if (!session) return { ok: false, error: 'locked' };
    if (typeof next !== 'string' || next.length < 8) return { ok: false, error: 'short' };
    if (!Array.isArray(items)) return { ok: false, error: 'bad' };
    if (!(await verifyPassword(String(current)))) return { ok: false, error: 'wrong' };
    const removed = unlockPasskeys().length;
    const { K, file } = await newVaultFile(next, payloadOf(items));
    writeFileAtomic(file, { bak: 'same' });
    try { fs.rmSync(v1BackupPath(), { force: true }); } catch {}
    const oldKey = session.key;
    session = { key: K, extra: session.extra };
    try { onNewKey(oldKey); } finally { oldKey.fill(0); }
    return { ok: true, passkeysRemoved: removed };
  }

  async function verifyPassword(pw) {
    if (!session || typeof pw !== 'string') return false;
    let f; try { f = readFile(); } catch { return false; }
    let key; try { key = await VF.deriveKey(pw, Buffer.from(f.kdf.salt, 'base64'), VF.kdfOf(f)); } catch { return false; }
    try {
      if (session.v1) return crypto.timingSafeEqual(key, session.key);
      const K = VF.unwrapWithPassword(f, key);
      const same = crypto.timingSafeEqual(K, session.key);
      K.fill(0);
      return same;
    } catch { return false; } finally { key.fill(0); }
  }

  // ---------- passkeys that unlock Vault (WebAuthn PRF) ----------
  // The window runs the WebAuthn ceremony (Windows shows its own dialog: phone by QR code,
  // Windows Hello PIN or a USB security key); Vault keeps only the vault key wrapped by the PRF output.
  function unlockPasskeys() {
    try { const f = readFile(); return f.version === 2 && f.keys && Array.isArray(f.keys.passkeys) ? f.keys.passkeys : []; } catch { return []; }
  }
  // What the lock screen needs to ask for one (ids and PRF salts: neither is secret).
  const passkeyChoices = () => unlockPasskeys().map((p) => ({ id: p.id, salt: p.salt, transports: p.transports || [] }));
  let pendingAdd = null; // { salt, name, expires } after the master password was checked
  const listPasskeys = () => unlockPasskeys().map(({ id, name, added, transports }) => ({ id, name, added, transports }));
  function setUnlockPasskeys(fn) {
    const f = readFile();
    if (f.version !== 2) throw new Error('old format');
    f.keys.passkeys = fn(f.keys.passkeys || []);
    writeFileAtomic(f, { bak: 'same' });
  }
  async function beginPasskey(password, name) {
    if (!session) return { error: 'locked' };
    if (session.v1) return { error: 'old-format' };
    if (!(await verifyPassword(String(password)))) return { error: 'wrong' };
    const label = String(name || '').trim().slice(0, 40) || 'Passkey';
    pendingAdd = { salt: crypto.randomBytes(32), name: label, expires: Date.now() + 5 * 60 * 1000 };
    const host = require('os').hostname();
    return {
      rpId, rpName: 'Vault',
      userId: VF.b64(crypto.randomBytes(16)), userName: 'Vault on ' + host, displayName: 'Vault on ' + host,
      challenge: VF.b64(crypto.randomBytes(32)), salt: VF.b64(pendingAdd.salt),
      exclude: unlockPasskeys().map((p) => ({ id: p.id, transports: p.transports || [] })),
    };
  }
  function finishPasskey(id, transports, prfB64) {
    if (!session || session.v1) return { error: 'locked' };
    if (!pendingAdd || pendingAdd.expires < Date.now()) { pendingAdd = null; return { error: 'expired' }; }
    const prf = typeof prfB64 === 'string' ? Buffer.from(prfB64, 'base64') : null;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,1400}$/.test(id) || !prf || prf.length !== 32) return { error: 'bad' };
    const tr = Array.isArray(transports) ? transports.filter((t) => /^(usb|nfc|ble|hybrid|internal|smart-card)$/.test(t)) : [];
    const entry = VF.passkeyEntry({ id, name: pendingAdd.name, transports: tr, salt: pendingAdd.salt, prf, K: session.key });
    prf.fill(0);
    pendingAdd = null;
    setUnlockPasskeys((list) => [...list.filter((p) => p.id !== id), entry]);
    return { ok: true, list: listPasskeys() };
  }
  function cancelPasskey() { pendingAdd = null; }
  function removePasskey(id) {
    if (!session || session.v1) return { error: 'locked' };
    setUnlockPasskeys((list) => list.filter((p) => p.id !== String(id)));
    return { ok: true, list: listPasskeys() };
  }

  // ---------- backups ----------
  const backUpTo = (target) => fs.copyFileSync(vaultPath(), target);
  // Replaces the vault with an encrypted backup made by this app. The caller locks Vault afterwards.
  function restore(from) {
    const notABackup = { ok: false, error: 'That file is not a Vault backup.' };
    let f;
    try { f = JSON.parse(fs.readFileSync(from, 'utf8')); } catch { return notABackup; }
    if (!f || f.app !== 'vault' || !f.kdf || !f.data || (f.version === 2 && !(f.keys && f.keys.password))) return notABackup;
    try { writeFileAtomic(f); } catch { return { ok: false, error: 'Couldn’t replace the vault. Nothing was changed.' }; }
    return { ok: true };
  }

  return {
    path: vaultPath, exists: () => fs.existsSync(vaultPath()),
    isOpen: () => !!session, isOldFormat: () => !!(session && session.v1),
    key: () => (session ? session.key : null), extra: () => (session ? session.extra : null),
    create, unlock, unlockWithPasskey, lock,
    items: sessionItems, liveItem, save, saveExtra,
    verifyPassword, changePassword,
    passkeyChoices, listPasskeys, beginPasskey, finishPasskey, cancelPasskey, removePasskey,
    backUpTo, restore,
    _session: () => session, // smoke test only
  };
};
