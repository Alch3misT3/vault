'use strict';
/* The sidebar: views, search, and the list with one row per site. */

// ---------- views ----------
// items(): what it lists. Optional:
//   ownSearch  searching looks only here (the others search every account)
//   flat       one row per entry, no stacks
//   sub(it)    an account's second line here, instead of its user name
//   meta(list) the line above the list
//   count(), tip(n), dot()   its tab: the number, the words for it, and the colour of a dot when it wants attention
const VIEWS = [
  { id: 'all', label: 'All', icon: 'i-list', empty: ['No accounts yet', 'Add one with the + button, or import from another app.'],
    items: () => live().sort((a, b) => favoritesFirst(a, b) || byTitle(a, b)),
    meta: (list) => plural(list.length, 'Account') },
  { id: 'favorites', label: 'Favorites', icon: 'i-star', empty: ['No favorites', 'Click the star on an account to keep it here and at the top of All.'],
    items: () => live().filter((i) => i.favorite) },
  { id: 'codes', label: 'Codes', icon: 'i-timer', empty: ['No verification codes', 'Edit an account and choose Set Up Verification Code to keep its 2FA codes here.'],
    items: () => live().filter(otpOf), flat: true, // each row shows its own live code
    sub: (it) => h('span', { class: 'row-otp', 'data-otp': it.id }, otpRing(), h('span', { class: 'otp-code' }, '··· ···')) },
  { id: 'security', label: 'Security', icon: 'i-shield', empty: ['All clear', 'No weak, reused or very old passwords.'],
    items: () => live().filter((i) => health().has(i.id)).sort(worstFirst),
    sub: (it) => { const iss = health().get(it.id); return iss && h('span', { class: 'issue-sub ' + iss[0].kind }, iss.map((x) => x.text).join(' · ')); },
    tip: (n) => (n ? `Security: ${plural(n, 'issue')}` : 'Security: all clear'),
    // Red while a password is breached, reused or weak; amber when the only issue is age.
    dot: () => ([...health().values()].flat().some((x) => x.kind !== 'old') ? 'danger' : 'warn') },
  { id: 'deleted', label: 'Deleted', icon: 'i-trash', empty: ['Nothing deleted', `Deleted accounts stay here for ${BIN_DAYS} days so you can recover them.`],
    items: () => state.items.filter((i) => i.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt), ownSearch: true,
    sub: (it) => `${plural(Math.max(0, BIN_DAYS - Math.floor((Date.now() - it.deletedAt) / DAY)), 'day')} left`,
    meta: (list) => (list.length ? `Recently Deleted · removed after ${BIN_DAYS} days` : 'Deleted · 0 Accounts') },
  { id: 'passkeys', label: 'Passkeys', icon: 'i-key', empty: ['No passkeys', 'When a site offers a passkey in Chrome or Edge, Vault can save it here (Vault browser extension).'],
    items: () => state.sitePasskeys.slice().sort(byTitle), ownSearch: true },
  { id: 'wallet', label: 'Wallet', icon: 'i-card', empty: ['No cards or addresses', 'Add one with the + button. The Vault extension fills them on checkout pages.'],
    items: () => walletSorted(), ownSearch: true, flat: true, meta: (list) => walletCountText(list) },
  // Lists messages, not accounts (mail.js). Shows once generated email addresses are set up.
  { id: 'mail', label: 'Mail', icon: 'i-mail', items: () => [], shown: () => mailHasView(),
    count: () => unreadMail(), tip: (n) => (n ? `Mail: ${n} unread` : 'Mail'), dot: () => 'accent' },
];
const shownViews = () => VIEWS.filter((v) => !v.shown || v.shown());
const view = () => VIEWS.find((v) => v.id === state.view);

const SEVERITY = { breached: 0, reused: 1, weak: 2, old: 3 };
const severity = (it) => Math.min(...health().get(it.id).map((x) => SEVERITY[x.kind]));
const worstFirst = (a, b) => severity(a) - severity(b) || byTitle(a, b);

// Icons only; the selected tab also shows its name. Counts live in the tooltip and the list header.
function renderViews() {
  const tabs = shownViews();
  if (!tabs.includes(view())) state.view = 'all';
  const views = $('#views');
  for (const t of [...views.querySelectorAll('.view-tab')]) t.remove(); // the pill stays, so it can glide
  views.append(...tabs.map((v) => {
    const n = v.count ? v.count() : v.items().length;
    const tip = v.tip ? v.tip(n) : `${v.label} (${n})`;
    return h('button', {
      class: 'view-tab', role: 'tab', id: 'view-' + v.id, 'aria-selected': String(state.view === v.id),
      'aria-label': tip, title: tip, onclick: () => setView(v.id),
    }, h('span', { class: 'view-icon' }, icon(v.icon), v.dot && n ? h('b', { class: 'dot ' + v.dot() }) : null), h('span', { class: 'view-label', 'aria-hidden': 'true' }, v.label));
  }));
  placePill(views, '.view-pill', document.getElementById('view-' + state.view), 'x');
}

async function setView(id) {
  if (state.view === id) return;
  if (editing() && !(await cancelEdit())) return;
  state.view = id;
  state.tool = null;
  mail.openId = null; mail.current = null;
  state.showHistory = false;
  state.selectedId = null;
  state.animateRows = true;
  render();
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

// ---------- search ----------
// What the list shows, best match first: [{ it, score }]
function matches() {
  if (!state.query.trim()) return view().items().map((it) => ({ it, score: 0 }));
  const score = searchFor(state.query);
  const textOf = (it) => [it.title, it.username, it.website, it.notes, ...(it.fields || []).map((f) => f.label + ' ' + (f.secret ? '' : f.value))].join('\n');
  return (view().ownSearch ? view().items() : live()).map((it) => ({ it, score: score(it.title, textOf(it)) }))
    .filter((r) => r.score !== null).sort((a, b) => a.score - b.score || byTitle(a.it, b.it));
}

function highlight(text, q) {
  const t = q.trim().split(/\s+/)[0];
  const i = t ? text.toLowerCase().indexOf(t.toLowerCase()) : -1;
  return i < 0 ? [text] : [text.slice(0, i), h('mark', {}, text.slice(i, i + t.length)), text.slice(i + t.length)];
}

// ---------- stacks: one row per site, its accounts underneath ----------
// Accounts with the same name (or, without one, the same site) share a stack.
const hostOfItem = (it) => (window.loginLink(it) || { host: '' }).host;
const stackKey = (it) => (it.title || '').trim().toLowerCase() || hostOfItem(it).replace(/^www\./, '') || 'id:' + it.id;
function stacks(res) {
  const byKey = new Map();
  for (const { it } of res) {
    const key = view().flat ? 'id:' + it.id : stackKey(it);
    if (!byKey.has(key)) byKey.set(key, { key, items: [] });
    byKey.get(key).items.push(it);
  }
  const out = [...byKey.values()];
  // Inside a stack: by user name, so the same name sits together, newest edit first.
  const byUser = (a, b) => (a.username || '').localeCompare(b.username || '', undefined, { sensitivity: 'base' }) || (b.updatedAt || 0) - (a.updatedAt || 0);
  if (state.view !== 'deleted') for (const g of out) g.items.sort(byUser);
  return out;
}
// While searching, every stack with a match is open, so the matching accounts show.
const isOpen = (g) => !!state.query.trim() || state.openGroups.has(g.key);
// The accounts in the order the list shows them (a stack keeps its accounts together).
const listOrder = () => stacks(matches()).flatMap((g) => g.items);
// The entry's row, or the closed stack that holds it.
function rowOf(it) {
  if (!it) return null;
  return document.getElementById('row-' + it.id) || document.querySelector(`#list .row.stack-row[data-key="${CSS.escape(stackKey(it))}"]`);
}
// Opening a stack selects its first account; closing it keeps the selection (the stack row stands in).
function toggleStack(g) {
  if (state.openGroups.has(g.key)) { state.openGroups.delete(g.key); return renderList(); }
  state.openGroups.add(g.key);
  state.justOpened = g.key;
  if (!g.items.some((x) => x.id === state.selectedId)) return select(g.items[0].id, true);
  renderList();
}

// ---------- rows ----------
const star = (on) => (on && state.view !== 'favorites' ? icon('i-star-fill', 'row-star') : null);

function itemRow(it, q) {
  return rowShell(it, '', tile(it), h('div', { class: 'row-title' }, highlight(it.title, q), star(it.favorite)), kindOf(it).sub(it));
}
// Under a stack the row's name is the user name, so the second line only says what sets it apart.
function childRow(it, q, sameName) {
  const sub = kindOf(it).childSub(it, sameName);
  return rowShell(it, ' child' + (sub ? '' : ' single'), null, h('div', { class: 'row-title' }, highlight(it.username || 'No user name', q), star(it.favorite)), sub);
}
function rowShell(it, cls, tileEl, title, sub) {
  return h('li', {
    class: 'row' + cls, role: 'option', id: 'row-' + it.id, 'data-id': it.id,
    'aria-selected': String(it.id === state.selectedId),
    onclick: () => select(it.id, true),
    ondblclick: () => { if (!it.deletedAt) openSite(it); },
    oncontextmenu: (e) => { e.preventDefault(); rowMenu(it, e); },
  }, tileEl, h('div', { class: 'row-text' }, title, sub ? h('div', { class: 'row-sub' }, sub) : null));
}
function stackRow(g, open, q) {
  const first = g.items[0];
  const changing = state.view === 'security' ? 0 : g.items.filter((x) => x.pending && !x.deletedAt).length;
  return h('li', {
    class: 'row stack-row' + (open ? ' open' : ''), role: 'option', id: 'grp-' + first.id, 'data-id': first.id, 'data-key': g.key,
    'aria-expanded': String(open), 'aria-selected': String(!open && g.items.some((x) => x.id === state.selectedId)),
    onclick: () => toggleStack(g),
  }, h('span', { class: 'stack' }, tile(first)), h('div', { class: 'row-text' },
    h('div', { class: 'row-title' }, highlight(first.title || hostOfItem(first), q), star(g.items.some((x) => x.favorite))),
    h('div', { class: 'row-sub' }, `${g.items.length} accounts`, changing ? h('span', { class: 'pending-sub' }, ` · ${changing} changing password`) : null)),
  icon('i-chevron', 'row-chev'));
}
// Everything below one another, stacks with their open accounts. enter: the rows arrive one after the other.
function rowsOf(groups, q, enter) {
  const rows = [];
  const arrive = (row, i) => { row.classList.add('enter'); row.style.setProperty('--i', i); };
  const add = (row) => { if (enter && rows.length < 14) arrive(row, rows.length); rows.push(row); };
  for (const g of groups) {
    if (g.items.length === 1) { add(itemRow(g.items[0], q)); continue; }
    const open = isOpen(g);
    add(stackRow(g, open, q));
    if (!open) continue;
    const names = g.items.map((x) => (x.username || '').toLowerCase());
    g.items.forEach((it, k) => {
      const row = childRow(it, q, names.filter((n) => n === names[k]).length > 1);
      if (state.justOpened === g.key && !enter) arrive(row, k); // the stack unfolds
      add(row);
    });
  }
  return rows;
}

// ---------- the list ----------
// New rows, but the selection pill stays, so it can glide.
function replaceRows(list, rows) {
  const pill = list.querySelector(':scope > .list-sel');
  for (const c of [...list.children]) if (c !== pill) c.remove();
  list.append(...rows);
  return pill;
}
const emptyRow = (title, text) => h('li', { class: 'empty-list' }, h('strong', {}, title), text);
const noResults = (q) => emptyRow('No results', `Nothing matches “${q}”.`);

function renderList() {
  const list = $('#list');
  renderViews();
  renderListTool();
  $('#qClear').hidden = !state.query;
  if (state.view === 'mail') return renderMailList(list);
  const v = view();
  const res = matches();
  const q = state.query.trim();
  $('#listMeta').textContent = q ? plural(res.length, 'Result') : v.meta ? v.meta(res.map((r) => r.it)) : `${v.label} · ${plural(res.length, 'Account')}`;

  const groups = stacks(res);
  if (state.mode === 'view' && !res.some((r) => r.it.id === state.selectedId)) state.selectedId = res.length ? groups[0].items[0].id : null;
  const enter = state.animateRows;
  state.animateRows = false;
  const pill = replaceRows(list, res.length ? rowsOf(groups, q, enter) : [q ? noResults(q) : emptyRow(...v.empty)]);
  state.justOpened = null;

  if (enter && pill) pill.dataset.jump = '1';
  const sel = rowOf(current());
  const selPill = placePill(list, '.list-sel', sel, 'y');
  if (enter && selPill.dataset.hidden !== '1' && !window.fx.reduced()) selPill.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 120, fill: 'backwards' });
  if (state.view === 'codes') tickCodes();
  if (sel) {
    // Scroll only the list (scrollIntoView would also nudge the window itself).
    const top = sel.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (top + sel.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + sel.offsetHeight - list.clientHeight + 4;
  }
  list.setAttribute('aria-activedescendant', sel ? sel.id : '');
}

async function select(id, fly) {
  if (id === state.selectedId && state.mode === 'view' && !state.tool) return;
  if (editing() && !(await cancelEdit())) return;
  state.tool = null;
  state.selectedId = id;
  const it = current();
  if (it && !view().flat && !state.openGroups.has(stackKey(it))) { // a stack opens to show its selected account
    state.openGroups.add(stackKey(it));
    state.justOpened = stackKey(it);
  }
  state.reveal.clear();
  state.flyTile = !!fly; // clicked in the list: the tile flies from the row into the header
  render();
}
