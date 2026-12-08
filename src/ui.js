'use strict';
/* Messages, copying, links, questions, menus: the small things every screen uses. */

const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
}

async function copy(text, secret, what, btn, row) {
  if (!text) return;
  await api.copy(text, secret);
  confirmCopy(btn, row);
  toast(secret ? `${what} copied · clears in 30 s` : `${what} copied`);
}
// The copy button turns into a green tick for a moment; the row it belongs to flashes.
function confirmCopy(btn, row) {
  if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); }
  const use = btn && btn.querySelector('use');
  if (!use) return;
  clearTimeout(btn._done);
  btn.classList.remove('done'); void btn.offsetWidth;
  use.setAttribute('href', '#i-check');
  btn.classList.add('done');
  btn._done = setTimeout(() => { use.setAttribute('href', '#i-copy'); btn.classList.remove('done'); }, 1400);
}

function openLink(url) {
  api.open(url);
  toast('Opening in your browser…');
}
function openSite(it) { const l = window.loginLink(it); if (l) openLink(l.url); }

// ---------- dialogs ----------
// Shows a dialog from index.html; answers with the value of the button that closed it ('' for Esc).
function ask(dlg, focus) {
  dlg.returnValue = '';
  dlg.showModal();
  focus.focus();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue), { once: true }));
}
async function confirmAlert(title, body, okLabel, danger) {
  $('#alertTitle').textContent = title;
  $('#alertBody').textContent = body;
  $('#alertOk').textContent = okLabel;
  $('#alertOk').className = danger ? 'btn-danger' : 'btn-primary';
  return (await ask($('#alert'), $('#alert .btn-secondary'))) === 'ok';
}

// ---------- menus ----------
// items: [{ label, key, danger, checked, run } | 'sep' | null]; at: where (fx.js). Runs what was chosen.
async function chooseFrom(items, at) {
  const run = await window.fx.menu(items.map((x) => (x && x.run ? { ...x, value: x.run } : x)), at);
  if (run) await run();
}
