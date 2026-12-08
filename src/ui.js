'use strict';
/* Messages, copying, links, questions: the small things every screen uses. */

const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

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
  if (!url) return;
  api.open(url);
  toast('Opening in your browser…');
}

function confirmAlert(title, body, okLabel, danger) {
  const dlg = $('#alert');
  $('#alertTitle').textContent = title;
  $('#alertBody').textContent = body;
  const ok = $('#alertOk');
  ok.textContent = okLabel;
  ok.className = danger ? 'btn-danger' : 'btn-primary';
  dlg.returnValue = '';
  dlg.showModal();
  dlg.querySelector('.btn-secondary').focus();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}

function confirmInfo(title, body) {
  const dlg = $('#importDlg');
  $('#importTitle').textContent = title;
  $('#importBody').textContent = body;
  $('#importGo').hidden = true;
  dlg.querySelector('.btn-secondary').textContent = 'OK';
  dlg.showModal();
}

function valueRow({ label, value, secret, id, link, copyName, badge }) {
  const shown = !secret || state.reveal.has(id);
  const empty = !value;
  let valueEl;
  if (empty) valueEl = h('div', { class: 'f-value muted' }, 'None');
  else if (link) valueEl = h('a', { class: 'f-value link', href: '#', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openLink(link); } }, value);
  else valueEl = h('div', { class: 'f-value' + (secret ? (shown ? ' secret' : ' dots') : '') + (badge ? ' with-badge' : ''), title: secret && !shown ? 'Click to copy' : null }, shown ? value : '•'.repeat(Math.min(14, Math.max(8, value.length))), badge || null);

  const actions = h('div', { class: 'row-actions' },
    secret && !empty ? h('button', {
      class: 'mini-btn', title: shown ? 'Hide' : 'Show', 'aria-label': shown ? `Hide ${label}` : `Show ${label}`,
      onclick: (e) => { e.stopPropagation(); shown ? state.reveal.delete(id) : state.reveal.add(id); renderDetail(); },
    }, icon(shown ? 'i-eye-off' : 'i-eye')) : null,
    !empty ? h('button', { class: 'mini-btn', 'data-copy': '', title: 'Copy', 'aria-label': `Copy ${label}`, onclick: (e) => { e.stopPropagation(); copy(value, secret, copyName || label, e.currentTarget, e.currentTarget.closest('.field-row')); } }, icon('i-copy')) : null);

  return h('div', {
    class: 'field-row' + (empty || link ? '' : ' clickable'),
    onclick: empty || link ? null : (e) => copy(value, secret, copyName || label, e.currentTarget.querySelector('[data-copy]'), e.currentTarget),
  }, h('div', { class: 'f-label' }, label), valueEl, actions);
}
