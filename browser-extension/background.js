'use strict';
/* global chrome, VaultClient, importScripts */
// Chrome loads this as a service worker; Firefox loads vault-client.js first as a background script.
if (typeof VaultClient === 'undefined' && typeof importScripts === 'function') importScripts('vault-client.js');

function badge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
  if (text) setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
}

// Ctrl+Shift+L: fill this site's login straight away when there's exactly one, otherwise open the popup.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-login') return;
  tab = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab || !/^https?:/.test(tab.url || '')) return;
  try {
    const r = await VaultClient.rpc('list', { url: tab.url });
    const matches = (r.items || []).filter((i) => i.match);
    if (r.locked || matches.length !== 1) { try { await chrome.action.openPopup(); } catch { badge(r.locked ? '🔒' : String(matches.length), '#0071e3'); } return; }
    const res = await VaultClient.fill(tab, matches[0]);
    badge(res && res.filled ? '✓' : '?', res && res.filled ? '#1d8f47' : '#c25e00');
  } catch {
    try { await chrome.action.openPopup(); } catch { badge('!', '#d70015'); }
  }
});

// ---- Passkeys: requests from web pages (passkeys-page.js → passkeys-content.js → here → Vault) ----
// The site's origin is taken from the browser's own record of which tab and frame sent the request,
// never from the page. Anything Vault can't or shouldn't handle falls back to the browser's own flow.
const PASSKEY_WAIT_MS = 5 * 60 * 1000;
async function passkeyRequest(msg, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return { fallback: true };
  let origin;
  try { origin = sender.origin || new URL(sender.url).origin; } catch { return { fallback: true }; }
  if (!/^https:\/\/[^/]+$/.test(origin)) return { fallback: true };
  if (!(await VaultClient.paired())) return { fallback: true };
  try {
    const r = await VaultClient.rpc('passkey', { op: msg.op, origin, options: msg.options, requestId: String(msg.requestId) }, PASSKEY_WAIT_MS);
    if (r && (r.fallback || r.error || r.credential)) return { fallback: !!r.fallback, error: r.error, message: r.message, credential: r.credential };
    return { fallback: true };
  } catch { return { fallback: true }; }
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'vault-passkey' && (msg.op === 'create' || msg.op === 'get')) { passkeyRequest(msg, sender).then(sendResponse); return true; }
  if (msg.type === 'vault-passkey-cancel' && sender.tab) VaultClient.rpc('passkey-cancel', { requestId: String(msg.requestId) }).catch(() => {});
  return false;
});

// ---- The in-page helper (autofill.js): suggestions, filling, and saving after a form is sent ----
// The page's address always comes from the browser's record of who sent the message, never from the
// page. A login that was sent waits here (in memory only) until the page shows the sign-in worked.
const pageUrl = (sender) => sender.url || (sender.tab && sender.tab.url) || '';
const fromPage = (sender) => sender.id === chrome.runtime.id && !!sender.tab && /^https:\/\//.test(pageUrl(sender));
const urlBits = (u) => { try { const x = new URL(u); return { site: VaultClient.siteOf(x.hostname), host: x.hostname.replace(/^www\./, ''), path: x.origin + x.pathname }; } catch { return { site: '', host: '', path: '' }; } };
const mem = chrome.storage.session; // never written to disk
const CAP_MS = 3 * 60 * 1000;
const capKey = (tabId) => 'cap:' + tabId;
async function getCap(tabId) {
  const c = (await mem.get(capKey(tabId)))[capKey(tabId)];
  return c && Date.now() - c.at < CAP_MS ? c : null;
}
const setCap = (tabId, c) => mem.set({ [capKey(tabId)]: c });
const dropCap = (tabId) => mem.remove(capKey(tabId));
chrome.tabs.onRemoved.addListener((tabId) => { dropCap(tabId); mem.remove('step:' + tabId); });

async function vaultAsk(type, args, timeoutMs) {
  if (!(await VaultClient.paired())) return { off: true };
  try { return await VaultClient.rpc(type, args, timeoutMs); } catch { return { off: true }; }
}

async function suggestFor(sender) {
  const r = await vaultAsk('suggest', { url: pageUrl(sender) });
  if (r.locked) return { state: 'locked' };
  if (r.off || r.error) return { state: 'off' };
  return { state: 'ok', site: r.site, logins: r.logins, emails: r.emails, private: r.private, wallet: r.wallet || [] };
}

const neverSites = async () => (await chrome.storage.local.get('never')).never || [];
const clean = (username) => String(username || '').trim().slice(0, 256);

async function captured(msg, sender) {
  const tabId = sender.tab.id;
  const url = pageUrl(sender);
  const { site, host } = urlBits(url);
  const password = typeof msg.password === 'string' ? msg.password.slice(0, 512) : '';
  if (!password || !site) return;
  if ((await neverSites()).includes(site)) return;
  let username = clean(msg.username);
  if (!username) { // email on the page before, password on this one
    const st = (await mem.get('step:' + tabId))['step:' + tabId];
    if (st && st.site === site && Date.now() - st.at < 10 * 60 * 1000) username = st.username;
  }
  const old = await getCap(tabId);
  if (old && old.username === username && old.password === password) return; // the same form, sent twice
  await setCap(tabId, { url, site, host, username, password, kind: msg.kind === 'signup' || msg.kind === 'change' ? msg.kind : 'login', at: Date.now() });
}

// Is this something to ask about? (a new login, or a new password for a saved account)
async function offerOf(tabId, cap) {
  const r = await vaultAsk('check-login', { url: cap.url, username: cap.username, password: cap.password });
  if (r.off) return null;
  if (r.status === 'saved' || r.status === 'skip' || r.error) { await dropCap(tabId); return null; }
  cap.id = r.status === 'update' ? r.id : null;
  cap.shown = true;
  await setCap(tabId, cap);
  return { site: cap.host, username: cap.username, update: !!cap.id, locked: !!r.locked };
}
async function offerNow(tabId) {
  const cap = await getCap(tabId);
  if (!cap || cap.shown) return;
  const offer = await offerOf(tabId, cap);
  if (offer) chrome.tabs.sendMessage(tabId, { type: 'vault-offer', ...offer }, { frameId: 0 }).catch(() => {});
}
// A new page in the tab: offer what the page before sent (it moved on, so the sign-in worked).
async function pageLoaded(sender) {
  const tabId = sender.tab.id;
  let cap = await getCap(tabId);
  if (!cap) { await new Promise((r) => setTimeout(r, 400)); cap = await getCap(tabId); } // the page before may still be handing it over
  if (!cap || cap.approved) return null;
  if (cap.shown) return { offer: { site: cap.host, username: cap.username, update: !!cap.id } }; // not answered yet
  if (urlBits(pageUrl(sender)).path === urlBits(cap.url).path) { await dropCap(tabId); return null; } // the same page again: the site said no
  const offer = await offerOf(tabId, cap);
  return offer ? { offer } : null;
}

async function saveCap(tabId, cap) {
  const r = await vaultAsk('save-login', { url: cap.url, username: cap.username, password: cap.password, id: cap.id || undefined }, 20000);
  if (r.locked) return { locked: true };
  if (!r.ok) return { error: r.error || 'failed' };
  await dropCap(tabId);
  return { ok: true, title: r.title };
}
async function answer(msg, sender) {
  const tabId = sender.tab.id;
  const cap = await getCap(tabId);
  if (!cap) return { error: 'gone' };
  if (msg.action === 'never') {
    const never = await neverSites();
    if (!never.includes(cap.site)) await chrome.storage.local.set({ never: [...never, cap.site].slice(-500) });
  }
  if (msg.action !== 'save') { await dropCap(tabId); return { ok: true }; }
  const r = await saveCap(tabId, cap);
  if (r.locked) { cap.approved = true; await setCap(tabId, cap); }
  return r;
}

// "Unlock Vault": the popup unlocks with the master password; once Vault is unlocked (there or in
// Vault's own window), a save the user already chose goes through.
let unlockWatch = null;
async function unlockThenSave() {
  try { await chrome.action.openPopup(); } catch { await vaultAsk('show', {}); }
  if (unlockWatch) return;
  const until = Date.now() + CAP_MS;
  unlockWatch = setInterval(async () => {
    if (Date.now() > until) { clearInterval(unlockWatch); unlockWatch = null; return; }
    const st = await vaultAsk('status', {});
    if (!st.unlocked) return;
    clearInterval(unlockWatch); unlockWatch = null;
    const all = await mem.get(null);
    for (const [k, cap] of Object.entries(all)) {
      if (!k.startsWith('cap:') || !cap.approved || Date.now() - cap.at > CAP_MS) continue;
      const tabId = +k.slice(4);
      // Asked while locked, so Vault couldn't tell new from changed: check again now.
      const c = await vaultAsk('check-login', { url: cap.url, username: cap.username, password: cap.password });
      if (c.status === 'saved') { await dropCap(tabId); chrome.tabs.sendMessage(tabId, { type: 'vault-saved' }, { frameId: 0 }).catch(() => {}); continue; }
      cap.id = c.status === 'update' ? c.id : null;
      const r = await saveCap(tabId, cap);
      if (r.ok) chrome.tabs.sendMessage(tabId, { type: 'vault-saved', title: r.title }, { frameId: 0 }).catch(() => {});
    }
  }, 1500);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string' || !msg.type.startsWith('vault-') || msg.type.startsWith('vault-passkey')) return false;
  if (!fromPage(sender)) { sendResponse(null); return false; }
  const tabId = sender.tab.id;
  const url = pageUrl(sender);
  const run = {
    'vault-suggest': () => suggestFor(sender),
    'vault-fill': async () => { const r = await vaultAsk('fill-login', { id: String(msg.id || ''), url }); return r.username != null ? { username: r.username, password: r.password } : null; },
    'vault-new-address': () => vaultAsk('new-address', { url, mode: String(msg.mode || ''), service: msg.service ? String(msg.service) : undefined }, 30000),
    'vault-show': () => vaultAsk('show', { what: msg.what === 'mail-setup' || msg.what === 'wallet' ? msg.what : undefined }),
    'vault-wallet-fill': async () => { const r = await vaultAsk('wallet-fill', { id: String(msg.id || ''), url }); return r && r.type ? r : null; },
    'vault-unlock': () => unlockThenSave(),
    'vault-step-user': () => mem.set({ ['step:' + tabId]: { site: urlBits(url).site, username: clean(msg.username), at: Date.now() } }),
    'vault-captured': () => captured(msg, sender),
    'vault-form-gone': () => offerNow(tabId),
    'vault-page': () => (sender.frameId === 0 ? pageLoaded(sender) : null),
    'vault-answer': () => (sender.frameId === 0 ? answer(msg, sender) : null),
  }[msg.type];
  if (!run) return false;
  Promise.resolve(run()).then((r) => sendResponse(r == null ? null : r), () => sendResponse(null));
  return true;
});
