'use strict';
// Wallet: payment cards and addresses, kept in the encrypted vault next to the accounts but in a
// list of their own, so the password checks never see them. Keep as many as you like, each with its
// own name ("Home", "Work 1", "Business Visa"); every field copies with a click, and the browser
// extension fills them into checkout forms.

const { FIELDS: WALLET_FIELDS, KIND: WALLET_KIND, digits, brand: cardBrand } = window.cards;

// ---------- card helpers ----------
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
  if (e.wtype === 'card') return [window.cards.short(e.number) || 'No card number yet', e.exp].filter(Boolean).join(' · ');
  return [e.street, e.city].filter(Boolean).join(', ') || e.fullName || 'No address yet';
}
const walletColor = (e) => (e.wtype === 'card' ? BRAND_COLOR[cardBrand(e.number)] : '#0f8a7a');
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
  const l = digits(e.number).slice(-4);
  return h('div', { class: 'pay-card', style: `--card:${walletColor(e)}`, 'aria-hidden': 'true' },
    h('div', { class: 'pay-top' }, h('span', { class: 'pay-chip' }), h('span', { class: 'pay-brand' }, cardBrand(e.number))),
    h('div', { class: 'pay-num' }, l ? '•••• •••• •••• ' + l : '•••• •••• •••• ••••'),
    h('div', { class: 'pay-bottom' }, h('span', {}, e.holder || e.name || ''), h('span', {}, e.exp || '')));
}

function walletDetail(it) {
  const e = it.wallet;
  const bar = detailBar(barButton('Delete', () => deleteWallet(it), { cls: ' danger-text' }), barButton('Edit', () => startEdit(it), { title: 'Edit or rename (Ctrl+E)' }));
  const hero = h('div', { class: 'hero' }, walletTile(it, true),
    h('div', { class: 'hero-text' }, h('h1', {}, it.title), h('div', { class: 'hero-sub' }, e.wtype === 'card' ? cardBrand(e.number) : 'Address')),
    e.wtype === 'address' && addressText(e) ? h('button', { class: 'btn-primary', id: 'copyAddress', onclick: (ev) => copy(addressText(e), false, 'Address', ev.currentTarget, null) }, icon('i-copy'), 'Copy Address') : null);
  const rows = WALLET_FIELDS[e.wtype].map((f) => {
    const raw = e[f.k] || '';
    if (!raw && f.optional) return null;
    const id = it.id + ':' + f.k;
    const number = f.k === 'number'; // shown in groups, copied as digits
    return valueRow({ label: f.label, value: number && state.reveal.has(id) ? groupDigits(raw) : raw, copyValue: number ? digits(raw) : raw, secret: !!f.secret, id, mono: f.mono });
  });
  const meta = h('div', { class: 'meta' }, `Added ${fmtDate(e.createdAt)}` + (e.updatedAt && e.updatedAt !== e.createdAt ? ` · Edited ${fmtDate(e.updatedAt)}` : ''));
  const tip = h('p', { class: 'pk-detail-note' }, e.wtype === 'card'
    ? 'On a checkout page, click the card number box: the Vault extension offers your cards and fills the number, name, expiry and code.'
    : 'On a checkout or sign-up page, click an address box: the Vault extension offers your addresses and fills every line.');
  return [bar, detailBody('', hero, e.wtype === 'card' ? payCard(e) : null, h('div', { class: 'group' }, ...rows), ...notesSection(e.notes), meta, tip)];
}

// ---------- add, edit, rename, delete ----------
function nextWalletName(type) {
  const base = WALLET_KIND[type];
  const used = new Set(state.wallet.map((x) => x.title.toLowerCase()));
  for (let i = 1; ; i++) if (!used.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}
async function walletAdd(btn) {
  if (editing() && !(await cancelEdit())) return;
  await chooseFrom([{ label: 'New Card', run: () => walletNew('card') }, { label: 'New Address', run: () => walletNew('address') }], { anchor: btn, align: 'start', label: 'Add to Wallet' });
}
function walletNew(type) {
  const now = Date.now();
  const blank = Object.fromEntries(WALLET_FIELDS[type].map((f) => [f.k, '']));
  beginEdit('wnew', { id: window.transfer.uid(), wtype: type, name: nextWalletName(type), notes: '', createdAt: now, updatedAt: now, ...blank });
  render();
  setTimeout(() => { const el = $('#w-name'); if (el) { el.focus(); el.select(); } }, 30);
}
function walletEdit(it) {
  beginEdit('wedit', { ...it.wallet });
  render();
  focusSoon('#w-name');
}

function walletEditView() {
  const d = state.draft;
  const hero = h('div', { class: 'hero' }, h('div', { id: 'heroTile' }, walletTile(d, true)),
    h('div', { class: 'hero-text' },
      h('input', { id: 'w-name', class: 'in title-in', value: d.name, placeholder: d.wtype === 'card' ? 'Name, e.g. Work Visa' : 'Name, e.g. Home', 'aria-label': 'Name', spellcheck: 'false',
        oninput: (e) => { d.name = e.target.value; } })));
  const rows = WALLET_FIELDS[d.wtype].map((f) => {
    const input = h('input', {
      id: 'w-' + f.k, class: 'in' + (f.secret ? ' secret' : '') + (f.mono ? ' mono' : ''), type: f.secret ? 'password' : 'text',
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
      onclick: () => { input.type = input.type === 'password' ? 'text' : 'password'; },
    }, icon('i-eye')) : null);
    return h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'w-' + f.k }, f.label), input, tools);
  });
  const notes = h('div', { class: 'group notes-edit' },
    h('textarea', { class: 'in', id: 'w-notes', placeholder: d.wtype === 'card' ? 'Notes, e.g. for subscriptions only' : 'Notes, e.g. delivery instructions', 'aria-label': 'Notes', oninput: (e) => { d.notes = e.target.value; } }, d.notes || ''));
  return editPane('w-done', hero, h('div', { class: 'group' }, ...rows), h('div', { class: 'section-label' }, 'Notes'), notes,
    state.mode === 'wedit' ? deleteRow(d.wtype === 'card' ? 'Delete Card' : 'Delete Address', () => deleteWallet(asWalletItem(d))) : null);
}

async function walletSave() {
  const d = state.draft;
  d.name = (d.name || '').trim() || nextWalletName(d.wtype);
  for (const f of WALLET_FIELDS[d.wtype]) d[f.k] = String(d[f.k] || '').trim();
  if (d.wtype === 'card') {
    d.number = digits(d.number);
    d.exp = normExp(d.exp);
    if (d.number && !luhnOk(d.number)) return refuse('#w-number', 'That card number doesn’t look right. Check the digits.');
    if (d.exp && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(d.exp)) return refuse('#w-exp', 'Write the expiry date as MM/YY');
  }
  d.notes = (d.notes || '').replace(/\s+$/, '');
  d.updatedAt = Date.now();
  const list = state.wallet.map((x) => x.wallet);
  const next = state.mode === 'wnew' ? [...list, d] : list.map((x) => (x.id === d.id ? d : x));
  if (!(await saveWallet(next))) return;
  endEdit();
  state.selectedId = 'w-' + d.id;
  state.reveal.clear();
  render();
  toast('Saved');
}

async function deleteWallet(it) {
  const e = it.wallet;
  if (!(await confirmAlert(`Delete “${it.title}”?`, `The ${e.wtype === 'card' ? 'card' : 'address'} goes from Vault for good. This can’t be undone.`, 'Delete', true))) return;
  if (!(await saveWallet(state.wallet.map((x) => x.wallet).filter((x) => x.id !== e.id)))) return;
  if (state.draft && state.draft.id === e.id) endEdit();
  if (state.selectedId === it.id) state.selectedId = null;
  render();
  toast('Deleted');
}

// Right-click: copy any field straight from the list.
function walletMenu(it) {
  const e = it.wallet;
  return [
    e.wtype === 'address' && addressText(e) && { label: 'Copy Address', run: () => copy(addressText(e), false, 'Address') },
    ...WALLET_FIELDS[e.wtype].filter((f) => e[f.k]).map((f) => ({ label: 'Copy ' + f.label, run: () => copy(f.k === 'number' ? digits(e.number) : e[f.k], !!f.secret, f.label) })),
    'sep',
    { label: 'Edit or Rename', run: () => startEdit(it) },
    { label: 'Delete…', danger: true, run: () => deleteWallet(it) }];
}

const walletEditor = { view: walletEditView, save: walletSave };
KINDS.wallet = {
  sub: (it) => it.username, childSub: (it) => it.username, tile: walletTile, color: (it) => walletColor(it.wallet || it),
  detail: walletDetail, menu: walletMenu, edit: walletEdit, remove: deleteWallet,
};
