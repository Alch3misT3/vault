'use strict';
/* One account: reading it, editing it, deleting and recovering it. */

// ---------- in the list ----------
const changingPassword = (it) => it.pending && !it.deletedAt;
const changingLabel = () => h('span', { class: 'pending-sub' }, 'Changing password');
function accountSub(it) {
  if (changingPassword(it)) return changingLabel();
  return (view().sub && view().sub(it)) || it.username || hostOfItem(it) || 'No user name';
}
function accountChildSub(it, sameName) {
  if (changingPassword(it)) return changingLabel();
  if (view().sub) return accountSub(it);
  return sameName ? `Edited ${fmtDate(it.updatedAt)}` : null;
}

// Right-click (or the Menu key / Shift+F10). What can't be used is left out.
function accountMenu(it) {
  const copies = (keys) => [
    it.username && { label: 'Copy User Name', key: keys && 'Ctrl+Shift+U', run: () => copy(it.username, false, 'User name') },
    it.password && { label: 'Copy Password', key: keys && 'Ctrl+Shift+C', run: () => copy(it.password, true, 'Password') },
  ];
  if (it.deletedAt) {
    return [...copies(false), 'sep',
      { label: 'Recover', run: () => recoverItem(it) },
      { label: 'Delete Now…', danger: true, run: () => purgeItem(it) }];
  }
  const cfg = otpOf(it);
  return [...copies(true),
    cfg && { label: 'Copy Verification Code', run: async () => copy(await otpCode(cfg), true, 'Code') },
    window.loginLink(it) && { label: 'Open Login Page', key: 'Ctrl+O', run: () => openSite(it) },
    window.siteOfItem(it) && { label: it.pending ? 'Continue Password Change…' : 'Change Password…', run: () => changePassword(it) },
    'sep',
    { label: it.favorite ? 'Remove from Favorites' : 'Add to Favorites', key: 'Ctrl+D', run: () => toggleFavorite(it) },
    { label: 'Edit', key: 'Ctrl+E', run: async () => { await select(it.id); startEdit(it); } },
    'sep',
    { label: 'Delete…', key: 'Del', danger: true, run: () => deleteItem(it) }];
}

// ---------- reading it ----------
function accountBar(it) {
  if (it.deletedAt) {
    return detailBar(barButton('Delete Now', () => purgeItem(it), { cls: ' danger-text' }),
      h('button', { class: 'btn-primary', onclick: () => recoverItem(it) }, 'Recover'));
  }
  const starLabel = it.favorite ? 'Remove from Favorites' : 'Add to Favorites';
  return detailBar(
    barButton(icon(it.favorite ? 'i-star-fill' : 'i-star'), () => toggleFavorite(it), { cls: ' star-btn' + (it.favorite ? ' on' : ''), 'aria-pressed': String(!!it.favorite), 'aria-label': starLabel, title: starLabel + ' (Ctrl+D)' }),
    window.siteOfItem(it) ? h('button', { class: queueCurrent() === it.id ? 'btn-primary' : 'glass-btn glass', id: 'changePwBtn', onclick: () => changePassword(it), title: 'Make a new password and open the site’s change-password page' }, it.pending ? 'Continue Change' : 'Change Password') : null,
    barButton('Edit', () => startEdit(it), { title: 'Edit (Ctrl+E)' }));
}

const deletedNotice = (it) => h('div', { class: 'notice' }, icon('i-trash'), h('div', {},
  h('strong', {}, 'In Recently Deleted'),
  h('span', {}, `Deleted ${fmtDate(it.deletedAt)}. It’s removed for good on ${fmtDate(it.deletedAt + BIN_DAYS * DAY)}.`)));

// A password change in progress: both passwords stay at hand until you say how it went.
const changingNotice = (it) => h('div', { class: 'notice pending', id: 'pendingNotice' }, icon('i-key'), h('div', {},
  h('strong', {}, 'Password change in progress'),
  h('span', {}, `Vault made a new password on ${fmtDate(it.pending.createdAt)}. Change it on the site (the Vault extension can fill both fields), then tell Vault how it went. Until then the current password stays in use.`),
  h('div', { class: 'notice-actions' },
    h('button', { class: 'btn-primary small', id: 'pendingYes', onclick: () => answerChange(it, true) }, 'It Worked'),
    h('button', { class: 'btn-secondary small', id: 'pendingNo', onclick: () => answerChange(it, false) }, 'It Didn’t Work'),
    h('button', { class: 'btn-plain notice-btn', onclick: () => changePassword(it) }, 'Open Change Page', icon('i-open')))));

const ISSUE_TEXT = {
  breached: (_it, { count }) => `This password shows up ${count.toLocaleString()} ${count === 1 ? 'time' : 'times'} in known data breaches, so attackers try it first. Change it.`,
  reused: (_it, { others }) => `Also used for ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}. If one site leaks it, the others are open too.`,
  weak: () => 'It’s short or easy to guess.',
  old: (it) => `Last changed ${fmtDate(it.pwChangedAt || it.createdAt)}.`,
};
const securityNotice = (it, issues) => h('div', { class: 'notice warn' }, icon('i-shield'), h('div', {},
  ...issues.map((x) => h('div', { class: 'issue' }, h('strong', {}, x.text), h('span', {}, ISSUE_TEXT[x.kind](it, x)))),
  window.siteOfItem(it) ? h('button', { class: 'btn-plain notice-btn', onclick: () => changePassword(it) }, 'Change Password…', icon('i-open')) : null));

function accountNotice(it) {
  if (it.deletedAt) return deletedNotice(it);
  if (it.pending) return changingNotice(it);
  const issues = health().get(it.id);
  return issues ? securityNotice(it, issues) : null;
}

function codeRow(it) {
  const cfg = otpOf(it);
  if (!cfg) return null;
  const copyCode = async (row) => copy(await otpCode(cfg), true, 'Code', row.querySelector('[data-copy]'), row);
  return h('div', { class: 'field-row clickable', 'data-otp': it.id, title: 'Click to copy', onclick: (e) => copyCode(e.currentTarget) },
    h('div', { class: 'f-label' }, 'Verification code'),
    h('div', { class: 'f-value otp-value' }, otpRing(), h('span', { class: 'otp-code' }, '··· ···')),
    h('div', { class: 'row-actions' }, copyButton('verification code', (e) => copyCode(e.currentTarget.closest('.field-row')))));
}

function historySection(it) {
  const old = (it.history || []).filter((x) => !isNameHist(x));
  if (!old.length) return [];
  return section('Password History', [
    h('button', {
      class: 'disclosure', 'aria-expanded': String(state.showHistory),
      onclick: () => { state.showHistory = !state.showHistory; renderDetail(); },
    }, h('span', {}, plural(old.length, 'previous password')), icon('i-chevron')),
    ...(state.showHistory ? old.map((p, i) => valueRow({ label: 'Until ' + fmtDate(p.changedAt), value: p.value, secret: true, id: 'h' + i, copyName: 'Old password' })) : [])]);
}
const oldNamesSection = (it) => section('Previous User Names', (it.history || []).filter(isNameHist)
  .map((p, i) => valueRow({ label: 'Until ' + fmtDate(p.changedAt), value: p.value, id: 'hn' + i, copyName: 'Old user name' })));

function accountDetail(it, opened) {
  const link = window.loginLink(it);
  const changing = changingPassword(it);
  const hero = h('div', { class: 'hero' }, tile(it, true),
    h('div', { class: 'hero-text' },
      h('h1', {}, it.title),
      h('div', { class: 'hero-sub' }, link ? link.host : (it.username || ''))),
    link && !it.deletedAt ? h('button', { class: 'btn-primary', onclick: () => openLink(link.url), title: link.url + '  (Ctrl+O)' }, icon('i-open'), 'Open Login Page') : null);
  const main = h('div', { class: 'group' },
    valueRow({ label: 'User name', value: it.username, id: 'u', badge: it.mailAddr ? mailBadge(mailAddrOf(it.mailAddr.id)) : null }),
    valueRow({ label: changing ? 'Current password' : 'Password', value: it.password, secret: true, id: 'pw' }),
    changing ? valueRow({ label: 'New password', value: it.pending.value, secret: true, id: 'pwnew' }) : null,
    codeRow(it),
    link ? valueRow({ label: 'Website', value: link.url.replace(/^https:\/\//, '').replace(/\/$/, ''), link: it.deletedAt ? null : link.url }) : null);
  const code = otpOf(it) && window.otp.otpField(it); // has its own row above
  const others = (it.fields || []).filter((f) => f !== code).map((f) => valueRow({ label: f.label || 'Field', value: f.value, secret: f.secret, id: f.id }));
  setTimeout(tickCodes, 0);
  return [accountBar(it), detailBody(opened ? ' swap' : '', queueBar(it), hero, accountNotice(it), main,
    ...addressSection(it), ...section('Other Fields', others), ...historySection(it), ...oldNamesSection(it), ...notesSection(it.notes),
    h('div', { class: 'meta' }, `Edited ${fmtDate(it.updatedAt)} · Created ${fmtDate(it.createdAt)}`))];
}

// ---------- editing it ----------
const blankAccount = () => ({ id: window.transfer.uid(), title: '', website: '', username: '', password: '', fields: [], notes: '', createdAt: Date.now(), updatedAt: Date.now() });
function startNew() {
  beginEdit('new', blankAccount());
  render();
  focusSoon('#f-title');
}
function editAccount(it) {
  beginEdit('edit', JSON.parse(JSON.stringify(it)));
  renderDetail();
  focusSoon('#f-title');
}

async function saveAccount() {
  const d = state.draft;
  d.title = d.title.trim(); d.website = d.website.trim(); d.username = d.username.trim();
  if (!d.title && d.website) { const u = window.hostOf(d.website); if (u) d.title = u.hostname.replace(/^www\./, ''); }
  if (!d.title) { $('#f-title').placeholder = 'Give it a name, e.g. Netflix'; refuse('#f-title', 'Add a name first'); return; }
  // Check the 2FA key before touching the draft, so the user can fix it and save again.
  const key = d.fields.find((f) => f.kind === 'otp');
  if (key && key.value.trim() && !window.otp.parse(key.value)) { refuse('#f-otp', 'That setup key isn’t valid'); return; }
  d.fields = d.fields
    .filter((f) => (f.kind === 'otp' ? f.value.trim() : f.label.trim() || f.value))
    .map((f) => ({ ...f, label: f.label.trim() || 'Field', ...(f.kind === 'otp' ? { value: f.value.trim() } : {}) }));
  const old = state.mode === 'edit' ? current() : null;
  const passwordChanged = !old || old.password !== d.password;
  if (old) Object.assign(d, newPassword(old, d.password)); else d.pwChangedAt = Date.now();
  d.notes = d.notes.replace(/\s+$/, '');
  d.updatedAt = Date.now();
  if (!(await saveItems((old ? state.items.map((x) => (x.id === d.id ? d : x)) : [...state.items, d]).sort(byTitle)))) return;
  afterAddressSaved(old, d);
  endEdit();
  state.selectedId = d.id;
  state.reveal.clear();
  render();
  toast('Saved');
  if (passwordChanged) refreshBreaches();
}

function accountEditView() {
  const d = state.draft;
  const set = (k) => (e) => { d[k] = e.target.value; if (k === 'title' || k === 'website') { updateLinkHint(); updateHeroTile(); } };
  const hero = h('div', { class: 'hero' }, h('div', { id: 'heroTile' }, tile(d, true)),
    h('div', { class: 'hero-text' },
      h('input', { id: 'f-title', class: 'in title-in', placeholder: 'Name, e.g. Netflix', value: d.title, oninput: set('title'), 'aria-label': 'Account name', spellcheck: 'false' })));
  const main = h('div', { class: 'group' },
    h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-user' }, 'User name'),
      h('div', { class: 'user-edit' },
        h('input', { id: 'f-user', class: 'in', value: d.username, placeholder: 'Email or user name', oninput: set('username'), spellcheck: 'false', autocomplete: 'off' }),
        d.mailAddr ? mailBadge(mailAddrOf(d.mailAddr.id) || d.mailAddr) : null),
      h('div', { class: 'edit-tools' },
        h('button', { class: 'mini-btn', id: 'genEmail', title: 'Generate email address', 'aria-label': 'Generate email address', 'aria-haspopup': 'menu', onclick: (e) => generateEmail(d, e.currentTarget) }, icon('i-mail')))),
    passwordEditRow(d),
    otpEditRow(d),
    h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-web' }, 'Website'),
      h('input', { id: 'f-web', class: 'in', value: d.website, placeholder: 'netflix.com', oninput: set('website'), spellcheck: 'false', autocomplete: 'off' }), h('span')));
  const hint = h('div', { class: 'hint', id: 'linkHint' });
  updateLinkHint(hint);
  const addField = h('button', {
    class: 'add-row', id: 'addField', onclick: () => {
      d.fields.push({ id: window.transfer.uid(), label: '', value: '', secret: true });
      renderDetail();
      [...document.querySelectorAll('[data-field]')].pop().focus();
    },
  }, icon('i-add-circle'), 'Add Field (token, PIN, recovery code…)');
  return editPane(null, hero, main, hint,
    ...section('Other Fields', [...d.fields.map((f, i) => (f.kind === 'otp' ? null : fieldEditRow(d, f, i))), addField]),
    h('div', { class: 'section-label' }, 'Notes'),
    h('div', { class: 'group notes-edit' },
      h('textarea', { class: 'in', placeholder: 'Notes', 'aria-label': 'Notes', oninput: (e) => { d.notes = e.target.value; }, spellcheck: 'true' }, d.notes)),
    state.mode === 'edit' ? deleteRow('Delete Account', () => deleteItem(current())) : null);
}

function passwordEditRow(d) {
  const shown = () => state.reveal.has(d);
  const input = h('input', {
    id: 'f-pw', class: 'in secret', type: shown() ? 'text' : 'password', value: d.password,
    placeholder: 'Password', oninput: (e) => { d.password = e.target.value; }, 'aria-label': 'Password', spellcheck: 'false', autocomplete: 'off',
  });
  const use = (pw) => { d.password = pw; state.reveal.add(d); input.value = pw; input.type = 'text'; };
  const tool = (label, glyph, onclick) => h('button', { class: 'mini-btn', title: label, 'aria-label': label, onclick }, icon(glyph));
  return h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-pw' }, 'Password'), input,
    h('div', { class: 'edit-tools' },
      h('button', {
        class: 'mini-btn', title: shown() ? 'Hide' : 'Show', 'aria-label': shown() ? 'Hide password' : 'Show password',
        onclick: () => { if (shown()) state.reveal.delete(d); else state.reveal.add(d); input.type = shown() ? 'text' : 'password'; },
      }, icon('i-eye')),
      tool('Suggest a strong password', 'i-key', () => { use(generatePassword()); toast('Strong password suggested'); }),
      tool('Password options', 'i-sliders', async () => { const pw = await chooseGenerated('Use Password'); if (pw) use(pw); })));
}

function fieldEditRow(d, f, i) {
  const val = h('input', { class: 'in' + (f.secret ? ' secret' : ''), type: f.secret ? 'password' : 'text', value: f.value, placeholder: 'Value', 'aria-label': (f.label || 'Field') + ' value', spellcheck: 'false', autocomplete: 'off', oninput: (e) => { f.value = e.target.value; } });
  return h('div', { class: 'field-row' },
    h('input', { class: 'in label-in', value: f.label, placeholder: 'Label', 'aria-label': 'Field label', 'data-field': i, spellcheck: 'false', oninput: (e) => { f.label = e.target.value; } }),
    val,
    h('div', { class: 'edit-tools' },
      h('button', {
        class: 'toggle-secret', 'aria-pressed': String(!!f.secret), title: 'Hide this value like a password',
        onclick: (e) => { f.secret = !f.secret; val.type = f.secret ? 'password' : 'text'; val.classList.toggle('secret', f.secret); e.currentTarget.setAttribute('aria-pressed', String(f.secret)); },
      }, icon('i-lock'), 'Secret'),
      h('button', { class: 'remove-btn', title: 'Remove field', 'aria-label': `Remove ${f.label || 'field'}`, onclick: () => { d.fields.splice(i, 1); renderDetail(); } }, icon('i-minus'))));
}

// Verification code (2FA) setup.
function otpEditRow(d) {
  const f = d.fields.find((x) => x.kind === 'otp');
  if (!f) {
    return h('button', {
      class: 'add-row', id: 'otpSetup', onclick: () => {
        d.fields.push({ id: window.transfer.uid(), label: 'Verification code', value: '', secret: true, kind: 'otp' });
        renderDetail();
        focusSoon('#f-otp');
      },
    }, icon('i-timer'), 'Set Up Verification Code…');
  }
  const note = h('div', { class: 'otp-note' });
  const check = () => {
    const ok = !f.value.trim() || !!window.otp.parse(f.value);
    input.classList.toggle('field-error', !ok);
    note.textContent = !f.value.trim()
      ? 'On the site’s 2FA page, choose “Can’t scan the QR code?” and paste the setup key or otpauth:// link here.'
      : ok ? 'Codes will show on this account and in Codes.' : 'That doesn’t look like a setup key yet.';
  };
  const input = h('input', {
    id: 'f-otp', class: 'in secret', type: 'text', value: f.value, placeholder: 'Setup key, e.g. JBSW Y3DP EHPK 3PXP',
    'aria-label': 'Verification code setup key', spellcheck: 'false', autocomplete: 'off',
    oninput: (e) => { f.value = e.target.value; check(); },
  });
  check();
  return h('div', { class: 'field-row otp-edit' },
    h('label', { class: 'f-label', for: 'f-otp' }, 'Verification code'),
    h('div', { class: 'otp-edit-main' }, input, note),
    h('div', { class: 'edit-tools' },
      h('button', { class: 'remove-btn', title: 'Remove verification code', 'aria-label': 'Remove verification code', onclick: () => { d.fields = d.fields.filter((x) => x !== f); renderDetail(); } }, icon('i-minus'))));
}

function updateLinkHint(el = $('#linkHint')) {
  const l = window.loginLink(state.draft);
  if (l) el.replaceChildren('Login link: ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openLink(l.url); } }, l.url));
  else el.textContent = state.draft.website ? 'That doesn’t look like a web address yet.' : 'Type the site (e.g. netflix.com) and a login link is made for you.';
}
function updateHeroTile() {
  $('#heroTile').replaceChildren(tile(state.draft, true));
  setTint(state.draft);
}

// ---------- star, delete, recover ----------
function toggleFavorite(it) {
  if (it.deletedAt) return;
  return updateItem(it, { favorite: it.favorite ? undefined : true }, it.favorite ? 'Removed from Favorites' : 'Added to Favorites');
}
async function deleteAccount(it) {
  if (it.deletedAt) return purgeItem(it);
  if (!(await confirmAlert(`Delete “${it.title}”?`, `It moves to Recently Deleted, where you can recover it for ${BIN_DAYS} days.`, 'Delete', true))) return;
  await updateItem(it, { deletedAt: Date.now() }, 'Moved to Recently Deleted');
}
const recoverItem = (it) => updateItem(it, { deletedAt: undefined }, `“${it.title}” recovered`);
async function purgeItem(it) {
  if (!(await confirmAlert(`Delete “${it.title}” now?`, 'It’s removed from your vault for good. You can’t undo this.' + (it.mailAddr ? ' Its generated email address is deleted too.' : ''), 'Delete', true))) return;
  const index = matches().findIndex((r) => r.it.id === it.id);
  if (!(await saveItems(state.items.filter((x) => x.id !== it.id)))) return;
  if (it.mailAddr) mailApi('remove', it.mailAddr.id).then(loadMail);
  selectNeighbour(index);
  render();
  toast('Deleted for good');
}

const accountEditor = { view: accountEditView, save: saveAccount };
KINDS.account = { sub: accountSub, childSub: accountChildSub, tile: siteTile, color: siteColor, detail: accountDetail, menu: accountMenu, edit: editAccount, remove: deleteAccount };
