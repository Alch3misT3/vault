'use strict';
/* global state, api, h, icon, $, toast, copy, valueRow, render, renderList, renderDetail, confirmAlert, fmtDate, setView */
// Wallet: payment cards and addresses, kept in the encrypted vault next to the accounts but in a
// list of their own, so the password checks never see them. Keep as many as you like, each with its
// own name ("Home", "Work 1", "Business Visa"); every field copies with a click, and the browser
// extension fills them into checkout forms.

const WALLET_FIELDS = {
  card: [
    { k: 'holder', label: 'Name on card', ph: 'As printed on the card' },
    { k: 'number', label: 'Card number', ph: '1234 5678 9012 3456', secret: true, mono: true, numeric: true },
    { k: 'exp', label: 'Expires', ph: 'MM/YY', mono: true },
    { k: 'cvc', label: 'Security code', ph: 'CVC', secret: true, mono: true, numeric: true },
  ],
  address: [
    { k: 'fullName', label: 'Full name', ph: 'First and last name' },
    { k: 'company', label: 'Company', ph: 'Optional' },
    { k: 'street', label: 'Street address', ph: 'Street and number' },
    { k: 'street2', label: 'Apt, suite, floor', ph: 'Optional' },
    { k: 'city', label: 'City' },
    { k: 'region', label: 'State or region', ph: 'Optional' },
    { k: 'postcode', label: 'Postcode' },
    { k: 'country', label: 'Country' },
    { k: 'phone', label: 'Phone' },
    { k: 'email', label: 'Email' },
  ],
};
const WALLET_KIND = { card: 'Card', address: 'Address' };

// ---------- card helpers ----------
const digits = (s) => String(s || '').replace(/\D/g, '');
function cardBrand(num) {
  const n = digits(num);
  if (!n) return '';
  if (/^4/.test(n)) return 'Visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(n)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'American Express';
  if (/^(5018|5020|5038|56|57|58|6304|6759|676[1-3])/.test(n)) return 'Maestro';
  if (/^6(011|5|4[4-9])/.test(n)) return 'Discover';
  if (/^35(2[89]|[3-8])/.test(n)) return 'JCB';
  if (/^3(0[0-5]|[689])/.test(n)) return 'Diners Club';
  if (/^62/.test(n)) return 'UnionPay';
  return 'Card';
}
const BRAND_COLOR = { Visa: '#1a3fa0', Mastercard: '#1f1f24', 'American Express': '#1d6fbf', Maestro: '#0d4f8c', Discover: '#c25e00', JCB: '#0b7a3e', 'Diners Club': '#2c4a7a', UnionPay: '#b3122e', Card: '#3a3f4b' };
function luhnOk(num) {
  const n = digits(num);
  if (n.length < 12 || n.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < n.length; i++) { let d = +n[n.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
const groupDigits = (num) => { const n = digits(num); return /^3[47]/.test(n) ? n.replace(/^(\d{4})(\d{0,6})(\d{0,5}).*/, '$1 $2 $3').trim() : n.replace(/(\d{4})(?=\d)/g, '$1 '); };
// "8/29", "08/2029", "0829" -> "08/29"; anything else stays as typed.
function normExp(s) {
  const t = String(s || '').trim();
  const m = t.match(/^(\d{1,2})\s*[/\-. ]?\s*(\d{2}|\d{4})$/);
  if (!m || +m[1] < 1 || +m[1] > 12) return t;
  return m[1].padStart(2, '0') + '/' + m[2].slice(-2);
}
function walletSummary(e) {
  if (e.wtype === 'card') {
    const b = cardBrand(e.number);
    const l = digits(e.number).slice(-4);
    return [b && l ? `${b} •••• ${l}` : 'No card number yet', e.exp].filter(Boolean).join(' · ');
  }
  return [e.street, e.city].filter(Boolean).join(', ') || e.fullName || 'No address yet';
}
const walletColor = (e) => (e.wtype === 'card' ? BRAND_COLOR[cardBrand(e.number) || 'Card'] : '#0f8a7a');
function addressText(e) {
  return [e.fullName, e.company, e.street, e.street2, [e.postcode, e.city].filter(Boolean).join(' '), e.region, e.country]
    .map((x) => String(x || '').trim()).filter(Boolean).join('\n');
}

// ---------- the list (each entry shows as a row in the Wallet view) ----------
const asWalletItem = (e) => ({
  id: 'w-' + e.id, title: e.name || WALLET_KIND[e.wtype], username: walletSummary(e), website: '',
  notes: [e.notes, e.holder, e.fullName, e.company, e.city, e.country].filter(Boolean).join(' '), wallet: e,
});
function setWallet(list) {
  state.wallet = (Array.isArray(list) ? list : []).filter((e) => e && WALLET_FIELDS[e.wtype]).map(asWalletItem);
}
async function loadWallet() {
  const ui = await api.ui();
  setWallet(ui && ui.wallet);
}
// Cards first, then addresses, each by name.
const walletSorted = () => state.wallet.slice().sort((a, b) => (a.wallet.wtype === b.wallet.wtype ? 0 : a.wallet.wtype === 'card' ? -1 : 1) || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
async function saveWallet(list) {
  const r = await api.saveUi('wallet', list);
  if (!r || !r.ok) { toast('Couldn’t save. Try again.'); return false; }
  setWallet(list);
  return true;
}

// "Wallet · 2 Cards · 1 Address" above the list.
function walletCountText(list) {
  const c = list.filter((x) => x.wallet.wtype === 'card').length;
  const a = list.length - c;
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  return ['Wallet', c ? n(c, 'Card', 'Cards') : null, a ? n(a, 'Address', 'Addresses') : null, list.length ? null : 'Empty'].filter(Boolean).join(' · ');
}
function walletTile(it, big) {
  const e = it.wallet || it;
  return h('div', { class: 'tile wallet-tile' + (big ? ' big' : ''), style: `--tile:${walletColor(e)};--ink:#fff`, 'aria-hidden': 'true' }, icon(e.wtype === 'card' ? 'i-card' : 'i-home'));
}

// ---------- detail ----------
function payCard(e) {
  const b = cardBrand(e.number) || 'Card';
  const l = digits(e.number).slice(-4);
  return h('div', { class: 'pay-card', style: `--card:${walletColor(e)}`, 'aria-hidden': 'true' },
    h('div', { class: 'pay-top' }, h('span', { class: 'pay-chip' }), h('span', { class: 'pay-brand' }, b)),
    h('div', { class: 'pay-num' }, l ? '•••• •••• •••• ' + l : '•••• •••• •••• ••••'),
    h('div', { class: 'pay-bottom' }, h('span', {}, e.holder || e.name || ''), h('span', {}, e.exp || '')));
}

function walletDetail(it) {
  const e = it.wallet;
  const bar = h('div', { class: 'detail-bar drag' },
    h('button', { class: 'glass-btn glass danger-text', onclick: () => deleteWallet(it) }, 'Delete'),
    h('button', { class: 'glass-btn glass', onclick: () => walletEdit(it), title: 'Edit or rename (Ctrl+E)' }, 'Edit'));
  const hero = h('div', { class: 'hero' }, walletTile(it, true),
    h('div', { class: 'hero-text' }, h('h1', {}, it.title), h('div', { class: 'hero-sub' }, e.wtype === 'card' ? (cardBrand(e.number) || 'Card') : 'Address')),
    e.wtype === 'address' && addressText(e) ? h('button', { class: 'btn-primary', id: 'copyAddress', onclick: (ev) => copy(addressText(e), false, 'Address', ev.currentTarget, null) }, icon('i-copy'), 'Copy Address') : null);
  const rows = WALLET_FIELDS[e.wtype].map((f) => {
    const raw = e[f.k] || '';
    if (!raw && (f.k === 'company' || f.k === 'street2' || f.k === 'region')) return null; // optional and empty: no row
    const shown = f.k === 'number' && raw && state.reveal.has(it.id + ':number') ? groupDigits(raw) : raw;
    const row = valueRow({ label: f.label, value: shown, secret: !!f.secret, id: it.id + ':' + f.k, copyName: f.label });
    if (f.k === 'number' && raw) { // copy the digits only, whatever is shown
      for (const btn of row.querySelectorAll('[data-copy]')) btn.onclick = (ev) => { ev.stopPropagation(); copy(digits(raw), true, f.label, ev.currentTarget, row); };
      row.onclick = (ev) => copy(digits(raw), true, f.label, row.querySelector('[data-copy]'), ev.currentTarget);
    }
    if (f.mono) row.classList.add('mono-row');
    return row;
  });
  const notes = e.notes ? [h('div', { class: 'section-label' }, 'Notes'), h('div', { class: 'group' }, h('div', { class: 'notes-view' }, e.notes))] : [];
  const meta = h('div', { class: 'meta' }, `Added ${fmtDate(e.createdAt)}` + (e.updatedAt && e.updatedAt !== e.createdAt ? ` · Edited ${fmtDate(e.updatedAt)}` : ''));
  const tip = h('p', { class: 'pk-detail-note' }, e.wtype === 'card'
    ? 'On a checkout page, click the card number box: the Vault extension offers your cards and fills the number, name, expiry and code.'
    : 'On a checkout or sign-up page, click an address box: the Vault extension offers your addresses and fills every line.');
  return [bar, h('div', { class: 'detail-scroll' }, h('div', { class: 'detail-inner' }, hero,
    e.wtype === 'card' ? payCard(e) : null, h('div', { class: 'group' }, ...rows), ...notes, meta, tip))];
}

// ---------- add, edit, rename, delete ----------
function nextWalletName(type) {
  const base = WALLET_KIND[type];
  const used = new Set(state.wallet.map((x) => x.title.toLowerCase()));
  for (let i = 1; ; i++) if (!used.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}
async function walletAdd(btn) {
  if (state.mode !== 'view' && !(await cancelEdit())) return;
  const pick = await window.fx.menu([{ label: 'New Card', value: 'card' }, { label: 'New Address', value: 'address' }], { anchor: btn, align: 'start', label: 'Add to Wallet' });
  if (pick) walletNew(pick);
}
function walletNew(type) {
  const now = Date.now();
  state.draft = { id: window.transfer.uid(), wtype: type, name: nextWalletName(type), notes: '', createdAt: now, updatedAt: now };
  for (const f of WALLET_FIELDS[type]) state.draft[f.k] = '';
  state.draftBase = JSON.stringify(state.draft);
  state.mode = 'wnew';
  render();
  setTimeout(() => { const el = $('#w-name'); if (el) { el.focus(); el.select(); } }, 30);
}
function walletEdit(it) {
  state.draft = { ...it.wallet };
  state.draftBase = JSON.stringify(state.draft);
  state.mode = 'wedit';
  render();
  setTimeout(() => { const el = $('#w-name'); if (el) el.focus(); }, 30);
}
const walletDirty = () => !!state.draft && JSON.stringify(state.draft) !== state.draftBase;

function walletEditView() {
  const d = state.draft;
  const bar = h('div', { class: 'detail-bar drag' },
    h('button', { class: 'glass-btn glass', onclick: cancelEdit }, 'Cancel'),
    h('button', { class: 'btn-primary', id: 'w-done', onclick: walletSave, title: 'Save (Ctrl+S)' }, 'Done'));
  const hero = h('div', { class: 'hero' }, h('div', { id: 'heroTile' }, walletTile(d, true)),
    h('div', { class: 'hero-text' },
      h('input', { id: 'w-name', class: 'in title-in', value: d.name, placeholder: d.wtype === 'card' ? 'Name, e.g. Work Visa' : 'Name, e.g. Home', 'aria-label': 'Name', spellcheck: 'false',
        oninput: (e) => { d.name = e.target.value; } })));
  const rows = WALLET_FIELDS[d.wtype].map((f) => {
    const input = h('input', {
      id: 'w-' + f.k, class: 'in' + (f.secret ? ' secret' : '') + (f.mono ? ' mono' : ''), type: f.secret && !d['_show_' + f.k] ? 'password' : 'text',
      value: f.k === 'number' ? groupDigits(d[f.k]) : d[f.k] || '', placeholder: f.ph || '', 'aria-label': f.label, spellcheck: 'false', autocomplete: 'off',
      inputmode: f.numeric ? 'numeric' : null,
      oninput: (e) => {
        d[f.k] = f.k === 'number' ? digits(e.target.value) : e.target.value;
        e.target.classList.remove('field-error');
        if (f.k === 'number') { const t = $('#heroTile'); if (t) t.replaceChildren(walletTile(d, true)); }
      },
      onblur: (e) => { if (f.k === 'exp') { d.exp = normExp(d.exp); e.target.value = d.exp; } if (f.k === 'number') e.target.value = groupDigits(d.number); },
    });
    const tools = h('div', { class: 'edit-tools' }, f.secret ? h('button', {
      class: 'mini-btn', title: 'Show', 'aria-label': 'Show ' + f.label,
      onclick: () => { d['_show_' + f.k] = !d['_show_' + f.k]; input.type = d['_show_' + f.k] ? 'text' : 'password'; },
    }, icon('i-eye')) : null);
    return h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'w-' + f.k }, f.label), input, tools);
  });
  const notes = h('div', { class: 'group notes-edit' },
    h('textarea', { class: 'in', id: 'w-notes', placeholder: d.wtype === 'card' ? 'Notes, e.g. for subscriptions only' : 'Notes, e.g. delivery instructions', 'aria-label': 'Notes', oninput: (e) => { d.notes = e.target.value; } }, d.notes || ''));
  const danger = state.mode === 'wedit' ? h('div', { class: 'group danger-zone' },
    h('button', { class: 'delete-row', onclick: () => deleteWallet(state.wallet.find((x) => x.wallet.id === d.id)) }, d.wtype === 'card' ? 'Delete Card' : 'Delete Address')) : null;
  return [bar, h('div', { class: 'detail-scroll edit' }, h('div', { class: 'detail-inner' },
    hero, h('div', { class: 'group' }, ...rows), h('div', { class: 'section-label' }, 'Notes'), notes, danger))];
}

async function walletSave() {
  const d = state.draft;
  for (const k of Object.keys(d)) if (k.startsWith('_show_')) delete d[k];
  d.name = (d.name || '').trim() || nextWalletName(d.wtype);
  for (const f of WALLET_FIELDS[d.wtype]) d[f.k] = String(d[f.k] || '').trim();
  if (d.wtype === 'card') {
    d.number = digits(d.number);
    d.exp = normExp(d.exp);
    if (d.number && !luhnOk(d.number)) {
      const el = $('#w-number'); if (el) { el.classList.add('field-error'); el.focus(); }
      toast('That card number doesn’t look right. Check the digits.');
      return;
    }
    if (d.exp && !/^\d{2}\/\d{2}$/.test(d.exp)) {
      const el = $('#w-exp'); if (el) { el.classList.add('field-error'); el.focus(); }
      toast('Write the expiry date as MM/YY');
      return;
    }
  }
  d.notes = (d.notes || '').replace(/\s+$/, '');
  d.updatedAt = Date.now();
  const list = state.wallet.map((x) => x.wallet);
  const next = state.mode === 'wnew' ? [...list, d] : list.map((x) => (x.id === d.id ? d : x));
  if (!(await saveWallet(next))) return;
  state.mode = 'view'; state.draft = null; state.draftBase = null;
  state.selectedId = 'w-' + d.id;
  state.reveal.clear();
  render();
  toast('Saved');
}

async function deleteWallet(it) {
  if (!it) return;
  const e = it.wallet;
  if (!(await confirmAlert(`Delete “${it.title}”?`, `The ${e.wtype === 'card' ? 'card' : 'address'} goes from Vault for good. This can’t be undone.`, 'Delete', true))) return;
  if (!(await saveWallet(state.wallet.map((x) => x.wallet).filter((x) => x.id !== e.id)))) return;
  state.mode = 'view'; state.draft = null;
  state.selectedId = null;
  render();
  toast('Deleted');
}

// Right-click on a Wallet row: copy any field straight from the list.
async function walletRowMenu(it, ev) {
  const e = it.wallet;
  const items = WALLET_FIELDS[e.wtype].filter((f) => e[f.k]).map((f) => ({ label: 'Copy ' + f.label, value: 'copy:' + f.k }));
  if (e.wtype === 'address' && addressText(e)) items.unshift({ label: 'Copy Address', value: 'copy:all' });
  items.push('sep', { label: 'Edit or Rename', value: 'edit' }, { label: 'Delete…', value: 'delete', danger: true });
  const pick = await window.fx.menu(items, { x: ev.clientX, y: ev.clientY, label: it.title });
  if (!pick) return;
  if (pick === 'edit') { state.selectedId = it.id; return walletEdit(it); }
  if (pick === 'delete') return deleteWallet(it);
  const k = pick.slice(5);
  const f = WALLET_FIELDS[e.wtype].find((x) => x.k === k);
  if (k === 'all') return copy(addressText(e), false, 'Address');
  copy(k === 'number' ? digits(e.number) : e[k], !!f.secret, f.label);
}
