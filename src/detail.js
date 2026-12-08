'use strict';
/* The pane on the right: decides what it shows. */

function render() {
  renderList();
  renderDetail();
}

// ---------- editing ----------
// What edits the draft: { view(), save() }
const editor = () => (state.mode === 'wedit' || state.mode === 'wnew' ? walletEditor : accountEditor);
function beginEdit(mode, draft) {
  state.mode = mode;
  state.draft = draft;
  state.draftBase = JSON.stringify(draft);
}
// The account changed elsewhere (a star, a password saved from the browser): no reason to ask "Discard changes?".
function changeDraft(patch) {
  Object.assign(state.draft, patch);
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete state.draft[k];
  state.draftBase = JSON.stringify(patched(JSON.parse(state.draftBase), patch));
}
function endEdit() { state.mode = 'view'; state.draft = null; state.draftBase = null; }
async function startEdit(it) {
  if (editing() && !(await cancelEdit())) return;
  if (state.selectedId !== it.id) select(it.id);
  kindOf(it).edit(it);
}
const deleteItem = (it) => kindOf(it).remove(it); // asks first
const editing = () => state.mode !== 'view';
const isDirty = () => editing() && JSON.stringify(state.draft) !== state.draftBase;
// Anything that replaces what is being edited asks first: if (editing() && !(await cancelEdit())) return;
// False: the user wants to keep editing.
async function cancelEdit() {
  if (isDirty() && !(await confirmAlert('Discard changes?', 'Your edits to this account will be lost.', 'Discard', true))) return false;
  dropUnsavedAddress(state.draft);
  endEdit();
  render();
  return true;
}
const saveEdit = () => editor().save();
// Points at the field to fix and says why.
function refuse(sel, msg) {
  const el = $(sel);
  el.classList.add('field-error');
  el.focus();
  toast(msg);
}
const focusSoon = (sel) => setTimeout(() => { const el = $(sel); if (el) el.focus(); }, 20);

// ---------- what it shows ----------

// Shown instead of an entry, if any.
function toolView() {
  if (state.tool === 'email') return emailToolView;
  if (state.tool === 'message') return messageView;
  if (state.view === 'mail') return mailBlankView;
  if (state.tool === 'queue-done' && state.ui.changeQueue) return queueDoneView;
  return null;
}

let lastShownId = null; // the entry on screen: only a different one slides in
function renderDetail() {
  const pane = $('#detail');
  if (editing()) {
    setTint(state.draft);
    pane.replaceChildren(...editor().view());
    return;
  }
  const it = current();
  const tool = toolView();
  setTint(tool === messageView || tool === mailBlankView ? null : it);
  if (tool) { lastShownId = null; pane.replaceChildren(...tool()); return; }
  if (!it) { pane.replaceChildren(h('div', { class: 'detail-bar drag' }), blankView()); return; }
  const opened = lastShownId !== it.id;
  lastShownId = it.id;
  pane.replaceChildren(...kindOf(it).detail(it, opened));
  if (state.flyTile && opened && kindOf(it) === KINDS.account) window.fx.flyTile(document.querySelector(`#row-${CSS.escape(it.id)} .tile`), pane.querySelector('.hero .tile'));
  state.flyTile = false;
}

// ---------- pieces every entry's pane is made of ----------
const detailBar = (...buttons) => h('div', { class: 'detail-bar drag' }, ...buttons);
const barButton = (label, onclick, { cls = '', ...more } = {}) => h('button', { class: 'glass-btn glass' + cls, onclick, ...more }, label);
const detailBody = (cls, ...kids) => h('div', { class: 'detail-scroll' }, h('div', { class: 'detail-inner' + cls }, ...kids));
const editPane = (doneId, ...kids) => [
  detailBar(barButton('Cancel', cancelEdit), h('button', { class: 'btn-primary', id: doneId, onclick: saveEdit, title: 'Save (Ctrl+S)' }, 'Done')),
  h('div', { class: 'detail-scroll edit' }, h('div', { class: 'detail-inner' }, ...kids))];
const deleteRow = (label, onclick) => h('div', { class: 'group danger-zone' }, h('button', { class: 'delete-row', onclick }, label));
// A titled group of rows, or nothing without rows.
const section = (label, rows) => (rows.length ? [h('div', { class: 'section-label' }, label), h('div', { class: 'group' }, ...rows)] : []);
const notesSection = (notes) => section('Notes', notes ? [h('div', { class: 'notes-view' }, notes)] : []);

// One line: label, value, and what you can do with it (show, copy; clicking the line copies too).
// copyValue: what is copied when that isn't the value as shown.
function valueRow({ label, value, secret, id, link, copyName = label, copyValue = value, badge, mono }) {
  const shown = !secret || state.reveal.has(id);
  const cls = 'field-row' + (value && !link ? ' clickable' : '') + (mono ? ' mono-row' : '');
  if (!value) return h('div', { class: cls }, h('div', { class: 'f-label' }, label), h('div', { class: 'f-value muted' }, 'None'), h('div', { class: 'row-actions' }));
  const copyFrom = (row) => copy(copyValue, secret, copyName, row.querySelector('[data-copy]'), row);
  return h('div', { class: cls, onclick: link ? null : (e) => copyFrom(e.currentTarget) },
    h('div', { class: 'f-label' }, label),
    link ? h('a', { class: 'f-value link', href: '#', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openLink(link); } }, value)
      : h('div', { class: 'f-value' + (secret ? (shown ? ' secret' : ' dots') : '') + (badge ? ' with-badge' : ''), title: secret && !shown ? 'Click to copy' : null }, shown ? value : '•'.repeat(Math.min(14, Math.max(8, value.length))), badge || null),
    h('div', { class: 'row-actions' },
      secret ? h('button', {
        class: 'mini-btn', title: shown ? 'Hide' : 'Show', 'aria-label': shown ? `Hide ${label}` : `Show ${label}`,
        onclick: (e) => { e.stopPropagation(); if (shown) state.reveal.delete(id); else state.reveal.add(id); renderDetail(); },
      }, icon(shown ? 'i-eye-off' : 'i-eye')) : null,
      copyButton(label, (e) => copyFrom(e.currentTarget.closest('.field-row')))));
}
const copyButton = (label, onCopy) => h('button', { class: 'mini-btn', 'data-copy': '', title: 'Copy', 'aria-label': `Copy ${label}`, onclick: (e) => { e.stopPropagation(); onCopy(e); } }, icon('i-copy'));

function blankView() {
  const blank = (...kids) => h('div', { class: 'blank' }, h('div', {}, ...kids));
  if (state.view === 'wallet') {
    return blank(
      h('h2', {}, state.wallet.length ? 'Nothing selected' : 'Cards and addresses'),
      h('p', {}, state.wallet.length ? 'Pick a card or an address from the list.' : 'Keep as many as you like, each with its own name. Copy any line with a click, and the Vault extension fills them on checkout pages.'),
      h('div', { class: 'blank-actions' },
        h('button', { class: 'btn-secondary', onclick: () => walletNew('address') }, 'New Address'),
        h('button', { class: 'btn-primary', onclick: () => walletNew('card') }, 'New Card')));
  }
  if (state.items.length) return blank(h('h2', {}, 'No account selected'), h('p', {}, 'Pick one from the list, or start typing to search.'));
  return blank(
    h('div', { class: 'app-icon small', 'aria-hidden': 'true' }, icon('i-vault')),
    h('h2', {}, 'Your vault is empty'),
    h('p', {}, 'Add your first account, or bring everything over from Apple Passwords, Chrome, Bitwarden, 1Password and others.'),
    h('div', { class: 'blank-actions' },
      h('button', { class: 'btn-secondary', onclick: importFlow }, icon('i-import'), 'Import…'),
      h('button', { class: 'btn-primary', onclick: startNew }, 'New Account')),
    h('div', { class: 'kbd' }, h('kbd', {}, 'Ctrl'), ' ', h('kbd', {}, 'N'), ' new account  ·  ', h('kbd', {}, 'Ctrl'), ' ', h('kbd', {}, 'I'), ' import'));
}
