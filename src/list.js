'use strict';
/* The sidebar: views, search, and the list with one row per site. */

const VIEWS = [
  { id: 'all', label: 'All', icon: 'i-list', empty: ['No accounts yet', 'Add one with the + button, or import from another app.'] },
  { id: 'favorites', label: 'Favorites', icon: 'i-star', empty: ['No favorites', 'Click the star on an account to keep it here and at the top of All.'] },
  { id: 'codes', label: 'Codes', icon: 'i-timer', empty: ['No verification codes', 'Edit an account and choose Set Up Verification Code to keep its 2FA codes here.'] },
  { id: 'security', label: 'Security', icon: 'i-shield', empty: ['All clear', 'No weak, reused or very old passwords.'] },
  { id: 'deleted', label: 'Deleted', icon: 'i-trash', empty: ['Nothing deleted', `Deleted accounts stay here for ${BIN_DAYS} days so you can recover them.`] },
  { id: 'passkeys', label: 'Passkeys', icon: 'i-key', empty: ['No passkeys', 'When a site offers a passkey in Chrome or Edge, Vault can save it here (Vault browser extension).'] },
  { id: 'wallet', label: 'Wallet', icon: 'i-card', empty: ['No cards or addresses', 'Add one with the + button. The Vault extension fills them on checkout pages.'] },
  { id: 'mail', label: 'Mail', icon: 'i-mail', empty: ['No mail yet', ''] },
];
// The Mail view shows once generated email addresses are set up.
const shownViews = () => VIEWS.filter((v) => v.id !== 'mail' || mailHasView());

// ---------- search ----------
const SEVERITY = { breached: 0, reused: 1, weak: 2, old: 3 };
// Red while a password is breached, reused or weak; amber when the only issue is age.
function securityTone() {
  for (const iss of health().values()) if (iss.some((x) => x.kind !== 'old')) return 'danger';
  return 'warn';
}
function inView() {
  const v = state.view;
  if (v === 'deleted') return state.items.filter((i) => i.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
  if (v === 'passkeys') return state.sitePasskeys.slice().sort(byTitle);
  if (v === 'wallet') return walletSorted();
  const items = live();
  if (v === 'favorites') return items.filter((i) => i.favorite);
  if (v === 'codes') return items.filter((i) => otpOf(i));
  if (v === 'security') {
    const hm = health();
    const sev = (i) => Math.min(...hm.get(i.id).map((x) => SEVERITY[x.kind]));
    return items.filter((i) => hm.has(i.id)).sort((a, b) => sev(a) - sev(b) || byTitle(a, b));
  }
  return items.slice().sort((a, b) => favoritesFirst(a, b) || byTitle(a, b));
}

function matches() {
  if (!state.query.trim()) return inView().map((it) => ({ it, score: 0 }));
  // Search always looks through every account (or the whole bin, when that's open).
  const pool = state.view === 'deleted' || state.view === 'passkeys' || state.view === 'wallet' ? inView() : live();
  const score = searchFor(state.query);
  const textOf = (it) => [it.title, it.username, it.website, it.notes, ...(it.fields || []).map((f) => f.label + ' ' + (f.secret ? '' : f.value))].join('\n');
  return pool.map((it) => ({ it, score: score(it.title, textOf(it)) })).filter((r) => r.score !== null).sort((a, b) => a.score - b.score || byTitle(a.it, b.it));
}

function highlight(text, q) {
  const t = q.trim().split(/\s+/)[0];
  if (!t) return [text];
  const i = text.toLowerCase().indexOf(t.toLowerCase());
  if (i < 0) return [text];
  return [text.slice(0, i), h('mark', {}, text.slice(i, i + t.length)), text.slice(i + t.length)];
}

function renderViews() {
  const hm = health();
  const items = live();
  const counts = {
    all: items.length,
    favorites: items.filter((i) => i.favorite).length,
    codes: items.filter((i) => otpOf(i)).length,
    security: hm.size,
    deleted: state.items.length - items.length,
    passkeys: state.sitePasskeys.length,
    wallet: state.wallet.length,
    mail: mail.messages.length,
  };
  const views = $('#views');
  for (const t of [...views.querySelectorAll('.view-tab')]) t.remove(); // the pill stays, so it can glide
  const vs = shownViews();
  if (!vs.some((v) => v.id === state.view)) state.view = 'all';
  const unreadMail = mail.messages.filter((m) => !m.seen).length;
  // Icons only; the selected tab also shows its name. Counts live in the tooltip and the list header,
  // and a small dot marks a view that wants attention (security issues, unread mail).
  const dot = (v) => (v.id === 'security' && counts.security ? h('b', { class: 'dot ' + securityTone() })
    : v.id === 'mail' && unreadMail ? h('b', { class: 'dot accent' }) : null);
  views.append(...vs.map((v) => {
    const n = v.id === 'mail' ? unreadMail : counts[v.id];
    const tip = v.id === 'security' ? (n ? `${v.label}: ${n} ${n === 1 ? 'issue' : 'issues'}` : `${v.label}: all clear`)
      : v.id === 'mail' ? (n ? `${v.label}: ${n} unread` : v.label) : `${v.label} (${n})`;
    return h('button', {
      class: 'view-tab', role: 'tab', id: 'view-' + v.id, 'aria-selected': String(state.view === v.id),
      'aria-label': tip, title: tip, onclick: () => setView(v.id),
    }, h('span', { class: 'view-icon' }, icon(v.icon), dot(v)), h('span', { class: 'view-label', 'aria-hidden': 'true' }, v.label));
  }));
  placePill(views, '.view-pill', document.getElementById('view-' + state.view), 'x');
  return counts;
}

// A pill that glides to the selected element (view tabs, list selection). It stays in the DOM
// between renders so the browser can transition its transform.
function placePill(parent, sel, target, axis) {
  let pill = parent.querySelector(':scope > ' + sel);
  const fresh = !pill;
  if (fresh) { pill = h(sel === '.view-pill' ? 'div' : 'li', { class: sel.slice(1), 'aria-hidden': 'true', role: 'presentation' }); parent.prepend(pill); }
  if (!target || !target.offsetWidth) { pill.style.opacity = '0'; pill.dataset.hidden = '1'; return pill; }
  const jump = fresh || pill.dataset.hidden === '1' || pill.dataset.jump === '1';
  pill.classList.toggle('jump', jump);
  if (axis === 'x') pill.style.width = target.offsetWidth + 'px';
  else pill.style.height = target.offsetHeight + 'px';
  pill.style.transform = axis === 'x' ? `translateX(${target.offsetLeft}px)` : `translateY(${target.offsetTop}px)`;
  pill.style.opacity = '';
  delete pill.dataset.hidden; delete pill.dataset.jump;
  if (jump) { void pill.offsetWidth; pill.classList.remove('jump'); }
  return pill;
}

async function setView(id) {
  if (state.view === id) return;
  if (state.mode !== 'view' && !(await cancelEdit())) return;
  state.view = id;
  state.tool = null;
  mail.openId = null; mail.current = null;
  state.showHistory = false;
  state.selectedId = null;
  state.animateRows = true;
  render();
}

function rowSub(it) {
  if (it.passkey) return it.username || 'Passkey';
  if (it.wallet) return it.username;
  if (it.pending && !it.deletedAt) return h('span', { class: 'pending-sub' }, 'Changing password');
  if (state.view === 'deleted') {
    const days = Math.max(0, BIN_DAYS - Math.floor((Date.now() - it.deletedAt) / DAY));
    return `${days} ${days === 1 ? 'day' : 'days'} left`;
  }
  if (state.view === 'security') {
    const iss = health().get(it.id);
    if (iss) return h('span', { class: 'issue-sub ' + iss[0].kind }, iss.map((x) => x.text).join(' · '));
  }
  if (state.view === 'codes') return h('span', { class: 'row-otp', 'data-otp': it.id }, otpRing(), h('span', { class: 'otp-code' }, '··· ···'));
  return it.username || (window.loginLink(it) || {}).host || 'No user name';
}

// ---------- stacks: one row per site, its accounts underneath ----------
// Accounts with the same name (or, without one, the same site) share a stack. The Codes view
// stays flat, since each row there shows its own live code.
function stackKey(it) {
  const t = (it.title || '').trim().toLowerCase();
  return t || ((window.loginLink(it) || {}).host || '').replace(/^www\./, '') || 'id:' + it.id;
}
function stacks(res) {
  const out = [];
  const byKey = new Map();
  for (const { it } of res) {
    const key = state.view === 'codes' || state.view === 'wallet' ? 'id:' + it.id : stackKey(it);
    let g = byKey.get(key);
    if (!g) { g = { key, items: [] }; byKey.set(key, g); out.push(g); }
    g.items.push(it);
  }
  // Inside a stack: by user name, so the same name sits together, newest edit first.
  const byUser = (a, b) => (a.username || '').localeCompare(b.username || '', undefined, { sensitivity: 'base' }) || (b.updatedAt || 0) - (a.updatedAt || 0);
  if (state.view !== 'deleted') for (const g of out) if (g.items.length > 1) g.items.sort(byUser);
  return out;
}
// While searching, every stack with a match is open, so the matching accounts show.
const isOpen = (g) => !!state.query.trim() || state.openGroups.has(g.key);
// The accounts in the order the list shows them (a stack keeps its accounts together).
const listOrder = () => stacks(matches()).flatMap((g) => g.items);

// The selected account's row, or the closed stack that holds it.
function selectedRowEl() {
  const row = document.getElementById('row-' + state.selectedId);
  if (row) return row;
  const it = findItem(state.selectedId);
  return it ? document.querySelector(`#list .row.stack-row[data-key="${CSS.escape(stackKey(it))}"]`) : null;
}

function itemRow(it, q, child = false, dup = false) {
  const sub = child ? childSub(it, dup) : rowSub(it);
  return h('li', {
    class: 'row' + (child ? ' child' + (sub ? '' : ' single') : ''), role: 'option', id: 'row-' + it.id, 'data-id': it.id,
    'aria-selected': String(it.id === state.selectedId),
    onclick: () => select(it.id, true),
    ondblclick: () => { if (it.deletedAt) return; const l = window.loginLink(it); if (l) openLink(l.url); },
    oncontextmenu: (e) => { e.preventDefault(); rowMenu(it, e); },
  }, child ? null : tile(it), h('div', { class: 'row-text' },
    h('div', { class: 'row-title' }, highlight(child ? it.username || 'No user name' : it.title, q),
      it.favorite && state.view !== 'favorites' ? icon('i-star-fill', 'row-star') : null),
    sub ? h('div', { class: 'row-sub' }, sub) : null));
}
// Under a stack the row's name is the user name, so the second line only says what sets it apart.
function childSub(it, dup) {
  if (it.passkey) return 'Passkey';
  if (it.pending && !it.deletedAt) return h('span', { class: 'pending-sub' }, 'Changing password');
  if (state.view === 'deleted' || state.view === 'security') return rowSub(it);
  return dup ? `Edited ${fmtDate(it.updatedAt)}` : null;
}
function groupRow(g, open, q) {
  const first = g.items[0];
  const n = g.items.length;
  const fix = state.view === 'security' ? 0 : g.items.filter((x) => x.pending && !x.deletedAt).length;
  return h('li', {
    class: 'row stack-row' + (open ? ' open' : ''), role: 'option', id: 'grp-' + first.id, 'data-id': first.id, 'data-key': g.key,
    'aria-expanded': String(open), 'aria-selected': String(!open && g.items.some((x) => x.id === state.selectedId)),
    onclick: () => toggleStack(g),
  }, h('span', { class: 'stack' }, tile(first)), h('div', { class: 'row-text' },
    h('div', { class: 'row-title' }, highlight(first.title || (window.loginLink(first) || {}).host || '', q),
      g.items.some((x) => x.favorite) && state.view !== 'favorites' ? icon('i-star-fill', 'row-star') : null),
    h('div', { class: 'row-sub' }, `${n} accounts`, fix ? h('span', { class: 'pending-sub' }, ` · ${fix} changing password`) : null)),
  icon('i-chevron', 'row-chev'));
}
// Opening a stack selects its first account; closing it keeps the selection (the stack row stands in).
function toggleStack(g) {
  if (state.openGroups.has(g.key)) { state.openGroups.delete(g.key); return renderList(); }
  state.openGroups.add(g.key);
  state.justOpened = g.key;
  if (!g.items.some((x) => x.id === state.selectedId)) return select(g.items[0].id, true);
  renderList();
}

function renderList() {
  const list = $('#list');
  const counts = renderViews();
  renderListTool();
  if (state.view === 'mail') { $('#qClear').hidden = !state.query; return renderMailList(list); }
  const res = matches();
  const q = state.query.trim();
  const v = VIEWS.find((x) => x.id === state.view);
  $('#qClear').hidden = !state.query;
  $('#listMeta').textContent = q ? `${res.length} ${res.length === 1 ? 'Result' : 'Results'}`
    : state.view === 'deleted' && counts.deleted ? `Recently Deleted · removed after ${BIN_DAYS} days`
    : v.id === 'wallet' ? walletCountText(res.map((r) => r.it))
    : `${v.id === 'all' ? '' : v.label + ' · '}${res.length} ${res.length === 1 ? 'Account' : 'Accounts'}`;

  const groups = stacks(res);
  if (state.mode === 'view') {
    if (res.length && !res.some((r) => r.it.id === state.selectedId)) state.selectedId = groups[0].items[0].id;
    if (!res.length) state.selectedId = null;
  }
  const enter = state.animateRows;
  state.animateRows = false;
  const rows = [];
  const add = (el) => { if (enter && rows.length < 14) { el.classList.add('enter'); el.style.setProperty('--i', rows.length); } rows.push(el); };
  for (const g of groups) {
    if (g.items.length === 1) { add(itemRow(g.items[0], q)); continue; }
    const open = isOpen(g);
    add(groupRow(g, open, q));
    if (!open) continue;
    const names = g.items.map((x) => (x.username || '').toLowerCase());
    g.items.forEach((it, k) => {
      const row = itemRow(it, q, true, names.filter((n) => n === (it.username || '').toLowerCase()).length > 1);
      if (state.justOpened === g.key && !enter) { row.classList.add('enter'); row.style.setProperty('--i', k); } // the stack unfolds
      add(row);
    });
  }
  state.justOpened = null;
  const pill = list.querySelector(':scope > .list-sel');
  for (const c of [...list.children]) if (c !== pill) c.remove(); // keep the selection pill so it can glide
  list.append(...rows);

  if (!res.length) {
    const [title, text] = v.empty;
    list.append(q
      ? h('li', { class: 'empty-list' }, h('strong', {}, 'No results'), `Nothing matches “${q}”.`)
      : h('li', { class: 'empty-list' }, h('strong', {}, title), text));
  }
  if (enter && pill) pill.dataset.jump = '1';
  const sel = selectedRowEl();
  const selPill = placePill(list, '.list-sel', sel, 'y');
  if (enter && selPill.dataset.hidden !== '1' && !window.fx.reduced()) selPill.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 120, fill: 'backwards' });
  if (state.view === 'codes') tickCodes();
  if (sel) {
    // Scroll only the list (scrollIntoView would also nudge the window itself).
    const top = sel.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (top + sel.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + sel.offsetHeight - list.clientHeight + 4;
  }
  $('#list').setAttribute('aria-activedescendant', sel ? sel.id : '');
}

async function select(id, fly) {
  if (id === state.selectedId && state.mode === 'view' && !state.tool) return;
  if (state.mode !== 'view' && !(await cancelEdit())) return;
  state.tool = null;
  state.selectedId = id;
  const it = findItem(id);
  if (it && state.view !== 'codes' && !state.openGroups.has(stackKey(it))) { // a stack opens to show its selected account
    state.openGroups.add(stackKey(it));
    state.justOpened = stackKey(it);
  }
  state.reveal.clear();
  state.flyTile = !!fly; // clicked in the list: the tile flies from the row into the header
  render();
}
