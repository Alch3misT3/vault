'use strict';
/* A website asks Vault for a passkey (through the browser extension). The user confirms here;
   Vault signs in its main process. "Use Another Device" hands the request back to the browser. */

const P = window.vaultPrompt;
let st = null;
let sel = 0;
let busy = false;

const ago = (t) => {
  if (!t) return 'Never used';
  const d = Math.round((Date.now() - t) / 86400000);
  return d <= 0 ? 'Used today' : d === 1 ? 'Used yesterday' : `Used ${d} days ago`;
};

function render(next) {
  st = next;
  if (!st) return;
  const site = st.site;
  const tile = $('#pTile');
  tile.textContent = letterOf(site.replace(/^www\./, ''));
  tile.style.setProperty('--tile', hashColor(st.rpId));
  const shown = (id, on) => { $(id).hidden = !on; };
  shown('#pLock', st.locked); shown('#pCreate', !st.locked && st.op === 'create'); shown('#pGet', !st.locked && st.op === 'get');
  const via = `${st.browser} is asking${st.rpId !== site ? ` (for ${st.rpId})` : ''}.`;

  if (st.locked) {
    $('#pTitle').textContent = st.op === 'create' ? `Save a passkey for ${site}` : `Sign in to ${site}`;
    $('#pSub').textContent = `${via} Unlock Vault to continue.`;
    $('#pPasskey').hidden = !(st.passkeys && st.passkeys.length);
    $('#pGo').hidden = true;
    setTimeout(() => $('#ppw').focus(), 30);
    return;
  }
  $('#pGo').hidden = false;
  $('#pErr').textContent = '';
  if (st.op === 'create') {
    $('#pTitle').textContent = `Save a passkey for ${site}?`;
    $('#pSub').textContent = via;
    $('#pAccount').textContent = st.account || 'Account';
    $('#pAccountSub').textContent = st.displayName && st.displayName !== st.account ? st.displayName : (st.rpName || st.rpId);
    $('#pExists').hidden = !st.exists;
    $('#pCreateNote').hidden = !!st.exists;
    $('#pGo').textContent = st.exists ? 'OK' : 'Save Passkey';
    $('#pGo').focus();
    return;
  }
  // sign in
  const list = st.accounts || [];
  $('#pTitle').textContent = `Sign in to ${site}`;
  $('#pSub').textContent = list.length ? `${via} Choose the account.` : via;
  $('#pNone').hidden = !!list.length;
  $('#pNone').textContent = `Vault has no passkey for ${site}. Use another device, such as your phone or a security key.`;
  $('#pGo').hidden = !list.length;
  sel = Math.min(sel, Math.max(0, list.length - 1));
  $('#pAccounts').replaceChildren(...list.map((a, i) => h('li', {
    class: 'q-row', role: 'option', 'aria-selected': String(i === sel), 'data-id': a.id,
    onclick: () => { sel = i; render(st); }, ondblclick: () => { sel = i; go(); },
  }, icon('i-person'), h('div', { class: 'q-text' }, h('div', { class: 'q-title' }, a.userName || a.displayName || 'Account'), h('div', { class: 'q-sub' }, ago(a.lastUsed))), null)));
  $('#pGo').textContent = 'Sign In';
  if (list.length) $('#pGo').focus(); else $('#pOther').focus();
}

async function answer(action) {
  if (busy || !st) return;
  busy = true;
  const acc = st.accounts && st.accounts[sel];
  const r = await P.answer(action, acc ? acc.id : '');
  busy = false;
  if (!r || !r.ok) render(await P.state());
}
const go = () => answer('confirm');

// ---- unlocking ----
function lockError(msg, info) { $('#pErr').textContent = msg; $('#pErr').classList.toggle('pk-info', !!info); }
async function afterUnlock(r) {
  if (!r || !r.ok) return lockError(r && r.error === 'wrong' ? 'Wrong password. Try again.' : 'Couldn’t unlock.');
  $('#ppw').value = '';
  render(r.state);
}
$('#pLock').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('#ppw').value;
  if (!pw || busy) return;
  busy = true; lockError('');
  const r = await P.unlock(pw);
  busy = false;
  if (r && !r.ok) $('#ppw').select();
  afterUnlock(r);
});
$('#pPasskey').addEventListener('click', async () => {
  if (busy || !st || !st.passkeys) return;
  busy = true; lockError('');
  try {
    const key = await askUnlockPasskey(st.passkeys);
    if (!key) { lockError('That passkey didn’t give Vault its unlock key. Use your master password.'); return; }
    await afterUnlock(await P.unlockPasskey(key.id, key.prf));
  } catch (e) {
    lockError(e && (e.name === 'NotAllowedError' || e.name === 'AbortError') ? 'Cancelled or timed out.' : 'Something went wrong. Use your master password.', true);
  } finally { busy = false; }
});

// ---- buttons and keys ----
$('#pGo').addEventListener('click', go);
$('#pCancel').addEventListener('click', () => answer('cancel'));
$('#pOther').addEventListener('click', () => answer('other'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); answer('cancel'); return; }
  if (!st || st.locked) return;
  const n = (st.accounts || []).length;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; render(st); return; }
  if (e.key === 'Enter' && document.activeElement && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); go(); }
});

P.onUpdate((next) => {
  sel = 0;
  const panel = $('#panel');
  panel.classList.remove('opening'); void panel.offsetWidth; panel.classList.add('opening');
  render(next);
});
P.state().then((s) => { if (s) render(s); });
