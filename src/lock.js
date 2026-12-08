'use strict';
/* The lock screen, unlocking, and locking again. */

// ---------- lock screen ----------
let lockSeq = 0; // the newest lock/unlock transition wins
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function showLock() {
  const seq = ++lockSeq;
  // Secrets leave memory at once; the window then sinks away before the lock card rises.
  state.breach = new Map(); state.ui = { changeQueue: null, emailChange: null }; state.tool = null; state.changeAwait = null;
  Object.assign(mail, { st: null, messages: [], openId: null, current: null });
  state.items = []; state.sitePasskeys = []; state.wallet = []; state.selectedId = null; state.draft = null; state.mode = 'view'; state.reveal.clear(); state.query = ''; state.view = 'all'; state.showHistory = false;
  logos.map.clear();
  window.fx.closeMenu();
  const appEl = $('#app');
  if (!appEl.hidden) {
    appEl.classList.remove('arrive');
    appEl.classList.add('leaving');
    await pause(230);
    // The window now starts over in a fresh process, so nothing of the vault stays in its memory.
    api.purge();
    appEl.classList.remove('leaving');
    if (seq !== lockSeq) return;
  }
  const st = await api.status();
  if (seq !== lockSeq) return;
  state.firstRun = !st.exists;
  lockPasskeys = st.passkeys || [];
  if (st.unlocked && $('#app').hidden) { // unlocked meanwhile (e.g. from Quick Search or a passkey prompt)
    const r = await api.resume();
    if (seq !== lockSeq) return;
    if (r && r.ok) return unlocked(r.items);
  }
  $('#lock').classList.remove('leaving');
  $('#q').value = '';
  $('#detail').replaceChildren();
  $('#list').replaceChildren();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('#app').hidden = true;
  $('#lock').hidden = false;
  document.body.classList.add('lock-mode');
  lastShownId = null;
  setTint(null);

  const first = state.firstRun;
  $('#lockTitle').textContent = first ? 'Create your vault' : 'Vault is locked';
  $('#lockHint').textContent = first ? 'Pick one master password. It unlocks everything else.' : 'Enter your master password to unlock.';
  $('#pw2Wrap').hidden = !first;
  $('#strength').hidden = !first;
  $('#createGo').hidden = !first;
  $('#lockNote').hidden = !first;
  $('#unlockGo').hidden = first;
  $('#pw1').placeholder = first ? 'New master password' : 'Master password';
  $('#pw1').value = ''; $('#pw2').value = '';
  $('#lockError').textContent = '';
  $('#lockError').classList.remove('pk-info');
  $('#pkUnlock').hidden = first || !lockPasskeys.length;
  updateLockUI();
  $('#welcome').hidden = true;
  $('#lockForm').hidden = false;
  if (first && showWelcome(() => setTimeout(() => $('#pw1').focus(), 30))) return; // new here: the tour comes first
  setTimeout(() => $('#pw1').focus(), 30);
}

function updateLockUI() {
  const pw = $('#pw1').value;
  $('#unlockGo').disabled = !pw;
  if (state.firstRun) {
    const s = strength(pw);
    const bar = $('#strength span');
    bar.style.width = pw ? `${Math.max(12, s * 25)}%` : '0';
    bar.style.backgroundColor = ['#d70015', '#d70015', '#c25e00', '#1d8f47', '#1d8f47'][s];
    $('#createGo').disabled = pw.length < 8 || $('#pw2').value !== pw;
  }
}

function lockFail(msg) {
  const card = $('#lockForm');
  $('#lockError').classList.remove('pk-info');
  $('#lockError').textContent = msg;
  card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
  $('#pw1').select();
}

async function submitLock(e) {
  e.preventDefault();
  const pw = $('#pw1').value;
  const form = $('#lockForm');
  if (form.classList.contains('busy')) return;
  if (state.firstRun) {
    if (pw.length < 8) return lockFail('Use at least 8 characters.');
    if ($('#pw2').value !== pw) return lockFail('The two passwords don’t match.');
    form.classList.add('busy');
    const r = await api.create(pw);
    form.classList.remove('busy');
    if (!r.ok) return lockFail('Couldn’t create the vault.');
    return unlocked(r.items);
  }
  if (!pw) return;
  form.classList.add('busy');
  $('#lockError').textContent = '';
  const r = await api.unlock(pw);
  form.classList.remove('busy');
  if (!r.ok) return lockFail(r.error === 'missing' ? 'Vault file not found.' : 'Wrong password. Try again.');
  unlocked(r.items);
}

function unlocked(items) {
  $('#pw1').value = ''; $('#pw2').value = '';
  state.items = (items || []).slice().sort(byTitle);
  // Recently Deleted keeps accounts for BIN_DAYS, then they go for good.
  const keep = state.items.filter((i) => !i.deletedAt || Date.now() - i.deletedAt < BIN_DAYS * DAY);
  if (keep.length !== state.items.length) {
    for (const gone of state.items.filter((i) => !keep.includes(i))) if (gone.mailAddr) mailApi('remove', gone.mailAddr.id);
    state.items = keep; persist();
  }
  // Older vaults and imports: mark 2FA setup-key fields so they show as live codes.
  for (const it of state.items) { const f = window.otp.otpField(it); if (f && !f.kind) { f.kind = 'otp'; f.label = 'Verification code'; } }
  // The lock card lifts away while the window arrives.
  const seq = ++lockSeq;
  const lockEl = $('#lock');
  if (!lockEl.hidden) {
    lockEl.classList.add('leaving');
    setTimeout(() => { if (seq !== lockSeq) return; lockEl.hidden = true; lockEl.classList.remove('leaving'); }, 300);
  }
  document.body.classList.remove('lock-mode');
  const app = $('#app');
  app.classList.remove('leaving');
  app.hidden = false;
  app.classList.remove('arrive'); void app.offsetWidth; app.classList.add('arrive');
  const first = matches()[0];
  state.selectedId = first ? first.it.id : null;
  state.animateRows = true;
  render();
  requestLogos();
  loadSitePasskeys().then(() => { if (!$('#app').hidden) renderList(); });
  loadWallet().then(() => { if (!$('#app').hidden && state.view === 'wallet') render(); });
  loadVaultExtras();
  loadMail();
  $('#q').focus();
  bumpIdle();
}

async function lockNow() {
  await api.lock();
  showLock();
}

// ---------- auto-lock ----------
// Vault itself locks after 5 minutes without use (main process); the window only reports that it's in use.
let lastPing = 0;
function bumpIdle() {
  if ($('#app').hidden || Date.now() - lastPing < 5000) return;
  lastPing = Date.now();
  api.activity();
}
['mousemove', 'keydown', 'mousedown', 'wheel'].forEach((ev) => document.addEventListener(ev, bumpIdle, { passive: true }));
