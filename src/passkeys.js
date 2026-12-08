'use strict';
/* Passkeys: the ones that unlock Vault, and the ones saved for websites. */

// ---------- passkeys that unlock Vault (WebAuthn PRF) ----------
// A passkey without PRF can't unlock anything (prf.js), so it is refused.
let lockPasskeys = [];

const NO_PRF = 'This passkey can’t unlock Vault: it doesn’t support PRF, the feature Vault needs to unlock your data with it. Nothing was added. Try your phone or another security key (you can delete the unused passkey on that device).';
function webauthnMessage(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'AbortError') return 'Cancelled or timed out.';
  if (n === 'InvalidStateError') return 'That passkey is already added.';
  if (n === 'NotSupportedError') return 'This device can’t make a passkey Vault can use.';
  if (n === 'SecurityError') return 'Windows refused the request.';
  return 'Something went wrong (' + (n || 'error') + '). Try again.';
}

async function passkeyUnlock() {
  const form = $('#lockForm');
  if (form.classList.contains('busy') || !lockPasskeys.length) return;
  $('#lockError').textContent = '';
  form.classList.add('busy');
  try {
    const key = await askUnlockPasskey(lockPasskeys);
    if (!key) return lockFail('That passkey didn’t give Vault its unlock key. Use your master password.');
    const r = await api.unlockPasskey(key.id, key.prf);
    if (!r.ok) return lockFail('That passkey doesn’t unlock this vault. Use your master password.');
    unlocked(r.items);
  } catch (e) {
    $('#lockError').classList.add('pk-info');
    $('#lockError').textContent = webauthnMessage(e);
  } finally { form.classList.remove('busy'); }
}

function renderPasskeys(list) {
  list = list || [];
  $('#pkList').replaceChildren(...(list.length ? [
    h('div', { class: 'section-label' }, 'Unlocks Vault'),
    h('div', { class: 'group' }, list.map((p) => h('div', { class: 'field-row br-row pk-row' },
      h('div', { class: 'f-label' }, p.name),
      h('div', { class: 'f-value muted' }, 'Added ' + fmtDate(p.added)),
      h('button', { type: 'button', class: 'btn-plain danger-text', onclick: async () => {
        const dlg = $('#passkeysDlg');
        dlg.close();
        const yes = await confirmAlert(`Remove “${p.name}”?`, 'It won’t unlock Vault any more. Your master password and other passkeys still work.', 'Remove', true);
        if (yes) { const r = await api.passkeyRemove(p.id); if (r && r.ok) { toast('Passkey removed'); renderPasskeys(r.list); } }
        else renderPasskeys(await api.passkeys());
        dlg.showModal();
      } }, 'Remove')))),
  ] : [h('p', { class: 'pk-empty' }, 'No passkeys yet.')]));
}

async function passkeysFlow() {
  $('#pkName').value = ''; $('#pkPw').value = ''; $('#pkStatus').textContent = '';
  renderPasskeys(await api.passkeys());
  $('#passkeysDlg').showModal();
  $('#pkName').focus();
}

function pkStatus(msg, info) {
  const s = $('#pkStatus');
  s.textContent = msg;
  s.classList.toggle('pk-info', !!info);
}

async function addPasskey() {
  const btn = $('#pkAdd');
  if (btn.disabled) return;
  const pw = $('#pkPw').value;
  if (!pw) { pkStatus('Enter your master password first.'); $('#pkPw').focus(); return; }
  btn.disabled = true;
  pkStatus('');
  try {
    const o = await api.passkeyBegin(pw, $('#pkName').value);
    if (!o || o.error) {
      pkStatus(o && o.error === 'wrong' ? 'Master password is wrong.' : o && o.error === 'old-format' ? 'Unlock with your master password once, then try again.' : 'Couldn’t start. Try again.');
      return;
    }
    $('#pkPw').value = '';
    pkStatus('Follow the steps in the Windows window…', true);
    const salt = bytesOf(o.salt);
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: bytesOf(o.challenge), rp: { id: o.rpId, name: o.rpName },
      user: { id: bytesOf(o.userId), name: o.userName, displayName: o.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: o.exclude.map(credentialRef),
      attestation: 'none', timeout: 180000,
      extensions: { prf: { eval: { first: salt } } },
    } });
    const ext = cred.getClientExtensionResults().prf;
    if (!ext || ext.enabled !== true) { api.passkeyCancel(); pkStatus(NO_PRF); return; }
    let out = ext.results && ext.results.first;
    if (!out) {
      // Most passkeys give their PRF output only when signing in: confirm once more.
      pkStatus('Almost done: confirm once more so Vault can get the passkey’s unlock key.', true);
      const a = await navigator.credentials.get({ publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: o.rpId, userVerification: 'required', timeout: 180000,
        allowCredentials: [{ type: 'public-key', id: cred.rawId }], extensions: { prf: { eval: { first: salt } } },
      } });
      out = prfOut(a);
      if (!out) { api.passkeyCancel(); pkStatus(NO_PRF); return; }
    }
    const transports = cred.response.getTransports ? cred.response.getTransports() : [];
    const r = await api.passkeyFinish(cred.id, transports, b64of(out));
    if (!r || !r.ok) { pkStatus(r && r.error === 'expired' ? 'That took too long. Try again.' : 'Couldn’t save it. Try again.'); return; }
    renderPasskeys(r.list);
    $('#pkName').value = '';
    pkStatus('');
    toast('Passkey added: it unlocks Vault now');
  } catch (e) {
    api.passkeyCancel();
    pkStatus(webauthnMessage(e));
  } finally { btn.disabled = false; }
}

// ---------- passkeys saved for websites (through the browser extension) ----------
// Shown in their own view. The window gets names and dates only: the private keys stay in Vault's
// main process, which also does all the signing.
async function loadSitePasskeys() {
  const list = (await api.sitePasskeys()) || [];
  state.sitePasskeys = list.map((p) => ({ id: 'pk-' + p.id, title: p.rpId, username: p.userName || p.displayName || '', website: p.rpId, passkey: p }));
}
api.onSitePasskeys(async () => {
  if ($('#app').hidden) return;
  await loadSitePasskeys();
  renderList();
  if (state.view === 'passkeys' && state.mode === 'view') renderDetail();
});

function passkeyDetail(it) {
  const p = it.passkey;
  const link = window.loginLink(it);
  const hero = h('div', { class: 'hero' }, tile(it, true),
    h('div', { class: 'hero-text' }, h('h1', {}, p.rpId), h('div', { class: 'hero-sub' }, 'Passkey')),
    link ? h('button', { class: 'btn-primary', onclick: () => openLink(link.url), title: link.url }, icon('i-open'), 'Open Website') : null);
  const row = (label, value) => h('div', { class: 'field-row' }, h('div', { class: 'f-label' }, label), h('div', { class: 'f-value' + (value ? '' : ' muted') }, value || 'None'), h('div', { class: 'row-actions' }));
  const group = h('div', { class: 'group' },
    row('Account', p.userName),
    p.displayName && p.displayName !== p.userName ? row('Name', p.displayName) : null,
    row('Website', p.rpId),
    row('Created', fmtDate(p.created)),
    row('Last used', p.lastUsed ? fmtDate(p.lastUsed) : 'Not yet'));
  const note = h('p', { class: 'pk-detail-note' }, 'Sign in on this site in Chrome or Edge with the Vault extension: Vault asks you to confirm, then signs in. The passkey’s key never leaves Vault.');
  return [detailBar(barButton('Delete', () => deletePasskey(it), { cls: ' danger-text' })), detailBody('', hero, group, note)];
}

async function deletePasskey(it) {
  const p = it.passkey;
  if (!(await confirmAlert(`Delete the passkey for ${p.rpId}?`, `You won’t be able to sign in to ${p.rpId} as ${p.userName || 'this account'} with it any more. Make sure the site has another way in (a password or another passkey). This can’t be undone.`, 'Delete', true))) return;
  const r = await api.sitePasskeyDelete(p.id);
  if (!r || !r.ok) { toast('Couldn’t delete it. Try again.'); return; }
  await loadSitePasskeys();
  state.selectedId = null;
  render();
  toast('Passkey deleted');
}

KINDS.passkey = {
  sub: (it) => it.username || 'Passkey', childSub: () => 'Passkey', tile: siteTile, color: siteColor, detail: passkeyDetail, remove: deletePasskey,
  menu: (it) => [{ label: 'Open Website', run: () => openSite(it) }, 'sep', { label: 'Delete Passkey…', danger: true, run: () => deletePasskey(it) }],
};
