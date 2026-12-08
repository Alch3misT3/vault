'use strict';
/* One account: reading it, editing it, deleting and recovering it. */

function detailView(it) {
  const link = window.loginLink(it);
  const deleted = !!it.deletedAt;
  const bar = deleted
    ? h('div', { class: 'detail-bar drag' },
      h('button', { class: 'glass-btn glass danger-text', onclick: () => purgeItem(it) }, 'Delete Now'),
      h('button', { class: 'btn-primary', onclick: () => recoverItem(it) }, 'Recover'))
    : h('div', { class: 'detail-bar drag' },
      h('button', {
        class: 'glass-btn glass star-btn' + (it.favorite ? ' on' : ''), onclick: () => toggleFavorite(it),
        'aria-pressed': String(!!it.favorite), 'aria-label': it.favorite ? 'Remove from Favorites' : 'Add to Favorites',
        title: (it.favorite ? 'Remove from Favorites' : 'Add to Favorites') + ' (Ctrl+D)',
      }, icon(it.favorite ? 'i-star-fill' : 'i-star')),
      window.siteOfItem(it) ? h('button', { class: queueCurrent() === it.id ? 'btn-primary' : 'glass-btn glass', id: 'changePwBtn', onclick: () => changePassword(it), title: 'Make a new password and open the site’s change-password page' }, it.pending ? 'Continue Change' : 'Change Password') : null,
      h('button', { class: 'glass-btn glass', onclick: () => startEdit(it), title: 'Edit (Ctrl+E)' }, 'Edit'));

  const hero = h('div', { class: 'hero' }, tile(it, true),
    h('div', { class: 'hero-text' },
      h('h1', {}, it.title),
      h('div', { class: 'hero-sub' }, link ? link.host : (it.username || ''))),
    link && !deleted ? h('button', { class: 'btn-primary', onclick: () => openLink(link.url), title: link.url + '  (Ctrl+O)' }, icon('i-open'), 'Open Login Page') : null);

  const notice = deleted ? h('div', { class: 'notice' }, icon('i-trash'), h('div', {},
    h('strong', {}, 'In Recently Deleted'),
    h('span', {}, `Deleted ${fmtDate(it.deletedAt)}. It’s removed for good on ${fmtDate(it.deletedAt + BIN_DAYS * DAY)}.`))) : null;

  const issues = deleted || it.pending ? null : health().get(it.id);
  const security = issues ? h('div', { class: 'notice warn' }, icon('i-shield'), h('div', {},
    ...issues.map((x) => h('div', { class: 'issue' }, h('strong', {}, x.text), x.kind === 'breached'
      ? h('span', {}, `This password shows up ${x.count.toLocaleString()} ${x.count === 1 ? 'time' : 'times'} in known data breaches, so attackers try it first. Change it.`)
      : x.kind === 'reused'
      ? h('span', {}, `Also used for ${x.others.slice(0, 3).join(', ')}${x.others.length > 3 ? ` and ${x.others.length - 3} more` : ''}. If one site leaks it, the others are open too.`)
      : x.kind === 'weak' ? h('span', {}, 'It’s short or easy to guess.')
      : h('span', {}, `Last changed ${fmtDate(it.pwChangedAt || it.createdAt)}.`))),
    window.siteOfItem(it) ? h('button', { class: 'btn-plain notice-btn', onclick: () => changePassword(it) }, 'Change Password…', icon('i-open')) : null)) : null;

  // A password change in progress: both passwords stay at hand until you say how it went.
  const pend = !deleted && it.pending ? it.pending : null;
  const changing = pend ? h('div', { class: 'notice pending', id: 'pendingNotice' }, icon('i-key'), h('div', {},
    h('strong', {}, 'Password change in progress'),
    h('span', {}, `Vault made a new password on ${fmtDate(pend.createdAt)}. Change it on the site (the Vault extension can fill both fields), then tell Vault how it went. Until then the current password stays in use.`),
    h('div', { class: 'notice-actions' },
      h('button', { class: 'btn-primary small', id: 'pendingYes', onclick: () => answerChange(it, true) }, 'It Worked'),
      h('button', { class: 'btn-secondary small', id: 'pendingNo', onclick: () => answerChange(it, false) }, 'It Didn’t Work'),
      h('button', { class: 'btn-plain notice-btn', onclick: () => changePassword(it) }, 'Open Change Page', icon('i-open'))))) : null;

  const cfg = otpOf(it);
  const otpF = window.otp.otpField(it);
  const codeRow = cfg ? h('div', {
    class: 'field-row clickable', 'data-otp': it.id, title: 'Click to copy',
    onclick: async (e) => { const row = e.currentTarget; copy(await otpCode(cfg), true, 'Code', row.querySelector('[data-copy]'), row); },
  }, h('div', { class: 'f-label' }, 'Verification code'),
  h('div', { class: 'f-value otp-value' }, otpRing(), h('span', { class: 'otp-code' }, '··· ···')),
  h('div', { class: 'row-actions' }, h('button', { class: 'mini-btn', 'data-copy': '', title: 'Copy', 'aria-label': 'Copy verification code', onclick: async (e) => { e.stopPropagation(); const b = e.currentTarget; copy(await otpCode(cfg), true, 'Code', b, b.closest('.field-row')); } }, icon('i-copy')))) : null;

  const main = h('div', { class: 'group' },
    valueRow({ label: 'User name', value: it.username, id: 'u', copyName: 'User name', badge: it.mailAddr ? mailBadge(mailAddrOf(it.mailAddr.id)) : null }),
    valueRow({ label: pend ? 'Current password' : 'Password', value: it.password, secret: true, id: 'pw', copyName: pend ? 'Current password' : 'Password' }),
    pend ? valueRow({ label: 'New password', value: pend.value, secret: true, id: 'pwnew', copyName: 'New password' }) : null,
    codeRow,
    link ? valueRow({ label: 'Website', value: link.url.replace(/^https:\/\//, '').replace(/\/$/, ''), link: deleted ? null : link.url }) : null);

  const otherFields = (it.fields || []).filter((f) => !(cfg && f === otpF));
  const extras = otherFields.length ? [
    h('div', { class: 'section-label' }, 'Other Fields'),
    h('div', { class: 'group' }, otherFields.map((f) => valueRow({ label: f.label || 'Field', value: f.value, secret: f.secret, id: f.id, copyName: f.label || 'Field' }))),
  ] : [];

  const hist = (it.history || []).filter((x) => !isNameHist(x));
  const names = (it.history || []).filter(isNameHist);
  const nameHistory = names.length ? [
    h('div', { class: 'section-label' }, 'Previous User Names'),
    h('div', { class: 'group' }, names.map((p, i) => valueRow({ label: 'Until ' + fmtDate(p.changedAt), value: p.value, id: 'hn' + i, copyName: 'Old user name' }))),
  ] : [];
  const history = hist.length ? [
    h('div', { class: 'section-label' }, 'Password History'),
    h('div', { class: 'group' },
      h('button', {
        class: 'disclosure', 'aria-expanded': String(state.showHistory),
        onclick: () => { state.showHistory = !state.showHistory; renderDetail(); },
      }, h('span', {}, `${hist.length} previous ${hist.length === 1 ? 'password' : 'passwords'}`), icon('i-chevron')),
      state.showHistory ? hist.map((p, i) => valueRow({ label: 'Until ' + fmtDate(p.changedAt), value: p.value, secret: true, id: 'h' + i, copyName: 'Old password' })) : null),
  ] : [];

  const notes = it.notes ? [
    h('div', { class: 'section-label' }, 'Notes'),
    h('div', { class: 'group' }, h('div', { class: 'notes-view' }, it.notes)),
  ] : [];

  const meta = h('div', { class: 'meta' }, `Edited ${fmtDate(it.updatedAt)} · Created ${fmtDate(it.createdAt)}`);
  const swap = lastShownId !== it.id;
  lastShownId = it.id;
  setTimeout(tickCodes, 0);
  return [bar, h('div', { class: 'detail-scroll' }, h('div', { class: 'detail-inner' + (swap ? ' swap' : '') }, queueBar(it), hero, notice, changing, security, main, ...addressSection(it), ...extras, ...history, ...nameHistory, ...notes, meta))];
}

// ---------- edit ----------
function blankDraft() {
  return { id: window.transfer.uid(), title: '', website: '', username: '', password: '', fields: [], notes: '', createdAt: Date.now(), updatedAt: Date.now() };
}
function startNew() {
  state.mode = 'new';
  state.draft = blankDraft();
  state.draft._showPw = false;
  render();
  setTimeout(() => $('#f-title') && $('#f-title').focus(), 20);
}
function startEdit(it) {
  if (!it) return;
  if (it.wallet) return walletEdit(it);
  state.mode = 'edit';
  state.draft = JSON.parse(JSON.stringify(it));
  state.draft._showPw = false;
  renderDetail();
  setTimeout(() => $('#f-title') && $('#f-title').focus(), 20);
}
function isDirty() {
  if (state.mode === 'view' || !state.draft) return false;
  if (state.mode === 'wedit' || state.mode === 'wnew') return walletDirty();
  const clean = (x) => JSON.stringify({ ...x, _showPw: undefined });
  if (state.mode === 'new') return clean(state.draft) !== clean({ ...blankDraft(), id: state.draft.id, createdAt: state.draft.createdAt, updatedAt: state.draft.updatedAt });
  return clean(state.draft) !== clean(current());
}
async function cancelEdit() {
  if (isDirty() && !(await confirmAlert('Discard changes?', 'Your edits to this account will be lost.', 'Discard', true))) return false;
  dropUnsavedAddress(state.draft);
  state.mode = 'view'; state.draft = null;
  render();
  return true;
}
async function saveEdit() {
  if (state.mode === 'wedit' || state.mode === 'wnew') return walletSave();
  const d = state.draft;
  d.title = d.title.trim(); d.website = d.website.trim(); d.username = d.username.trim();
  if (!d.title && d.website) { const u = window.hostOf(d.website); if (u) d.title = u.hostname.replace(/^www\./, ''); }
  if (!d.title) { const el = $('#f-title'); el.focus(); el.placeholder = 'Give it a name, e.g. Netflix'; el.classList.add('field-error'); toast('Add a name first'); return; }
  // Check the 2FA key before touching the draft, so the user can fix it and save again.
  const of = d.fields.find((f) => f.kind === 'otp');
  if (of && of.value.trim() && !window.otp.parse(of.value)) {
    toast('That setup key isn’t valid');
    const el = $('#f-otp'); if (el) { el.focus(); el.classList.add('field-error'); }
    return;
  }
  d.fields = d.fields
    .filter((f) => (f.kind === 'otp' ? f.value.trim() : f.label.trim() || f.value))
    .map((f) => ({ ...f, label: f.label.trim() || 'Field', ...(f.kind === 'otp' ? { value: f.value.trim() } : {}) }));
  const old = state.mode === 'edit' ? current() : null;
  if (!old || old.password !== d.password) d.pwChangedAt = Date.now();
  if (old && old.password && old.password !== d.password) d.history = addHistory(old.history, { value: old.password, changedAt: Date.now() });
  d.notes = d.notes.replace(/\s+$/, '');
  d.updatedAt = Date.now();
  delete d._showPw;
  const before = state.items;
  state.items = (state.mode === 'new' ? [...before, d] : before.map((x) => (x.id === d.id ? d : x))).sort(byTitle);
  if (!(await persist())) { state.items = before; return; }
  afterAddressSaved(old, d);
  state.selectedId = d.id; state.mode = 'view'; state.draft = null; state.reveal.clear();
  render();
  toast('Saved');
  if (!old || old.password !== d.password) refreshBreaches();
}

function editView() {
  const d = state.draft;
  const set = (k) => (e) => { d[k] = e.target.value; if (k === 'title' || k === 'website') { updateLinkHint(); updateHeroTile(); } };

  const bar = h('div', { class: 'detail-bar drag' },
    h('button', { class: 'glass-btn glass', onclick: cancelEdit }, 'Cancel'),
    h('button', { class: 'btn-primary', onclick: saveEdit, title: 'Save (Ctrl+S)' }, 'Done'));

  const hero = h('div', { class: 'hero' }, h('div', { id: 'heroTile' }, tile(d, true)),
    h('div', { class: 'hero-text' },
      h('input', { id: 'f-title', class: 'in title-in', placeholder: 'Name, e.g. Netflix', value: d.title, oninput: set('title'), 'aria-label': 'Account name', spellcheck: 'false' })));

  const pwInput = h('input', {
    id: 'f-pw', class: 'in secret', type: d._showPw ? 'text' : 'password', value: d.password,
    placeholder: 'Password', oninput: set('password'), 'aria-label': 'Password', spellcheck: 'false', autocomplete: 'off',
  });
  const main = h('div', { class: 'group' },
    h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-user' }, 'User name'),
      h('div', { class: 'user-edit' },
        h('input', { id: 'f-user', class: 'in', value: d.username, placeholder: 'Email or user name', oninput: set('username'), spellcheck: 'false', autocomplete: 'off' }),
        d.mailAddr ? mailBadge(mailAddrOf(d.mailAddr.id) || d.mailAddr) : null),
      h('div', { class: 'edit-tools' },
        h('button', { class: 'mini-btn', id: 'genEmail', title: 'Generate email address', 'aria-label': 'Generate email address', 'aria-haspopup': 'menu', onclick: (e) => generateEmail(d, e.currentTarget) }, icon('i-mail')))),
    h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-pw' }, 'Password'), pwInput,
      h('div', { class: 'edit-tools' },
        h('button', { class: 'mini-btn', title: d._showPw ? 'Hide' : 'Show', 'aria-label': d._showPw ? 'Hide password' : 'Show password', onclick: () => { d._showPw = !d._showPw; pwInput.type = d._showPw ? 'text' : 'password'; } }, icon('i-eye')),
        h('button', { class: 'mini-btn', title: 'Suggest a strong password', 'aria-label': 'Suggest a strong password', onclick: () => { d.password = generatePassword(); d._showPw = true; pwInput.value = d.password; pwInput.type = 'text'; toast('Strong password suggested'); } }, icon('i-key')),
        h('button', { class: 'mini-btn', title: 'Password options', 'aria-label': 'Password options', onclick: async () => { const pw = await generatorFlow(true); if (pw) { d.password = pw; d._showPw = true; pwInput.value = pw; pwInput.type = 'text'; } } }, icon('i-sliders')))),
    otpEditRow(d),
    h('div', { class: 'field-row' }, h('label', { class: 'f-label', for: 'f-web' }, 'Website'),
      h('input', { id: 'f-web', class: 'in', value: d.website, placeholder: 'netflix.com', oninput: set('website'), spellcheck: 'false', autocomplete: 'off' }), h('span')));

  const hint = h('div', { class: 'hint', id: 'linkHint' });
  updateLinkHint(hint);

  const fieldRows = d.fields.map((f, i) => {
    if (f.kind === 'otp') return null; // shown in the main group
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
  });
  const addBtn = h('button', {
    class: 'add-row', id: 'addField', onclick: () => {
      d.fields.push({ id: window.transfer.uid(), label: '', value: '', secret: true });
      renderDetail();
      const inputs = document.querySelectorAll('[data-field]');
      inputs[inputs.length - 1].focus();
    },
  }, icon('i-add-circle'), 'Add Field (token, PIN, recovery code…)');

  const notes = h('div', { class: 'group notes-edit' },
    h('textarea', { class: 'in', placeholder: 'Notes', 'aria-label': 'Notes', oninput: (e) => { d.notes = e.target.value; }, spellcheck: 'true' }, d.notes));

  const danger = state.mode === 'edit' ? h('div', { class: 'group danger-zone' },
    h('button', { class: 'delete-row', onclick: () => deleteItem(current()) }, 'Delete Account')) : null;

  const scroll = h('div', { class: 'detail-scroll edit' }, h('div', { class: 'detail-inner' },
    hero, main, hint,
    h('div', { class: 'section-label' }, 'Other Fields'),
    h('div', { class: 'group' }, ...fieldRows, addBtn),
    h('div', { class: 'section-label' }, 'Notes'),
    notes, danger));

  return [bar, scroll];
}

// Verification code (2FA) setup inside the edit view.
function otpEditRow(d) {
  const f = d.fields.find((x) => x.kind === 'otp');
  if (!f) {
    return h('button', {
      class: 'add-row', id: 'otpSetup', onclick: () => {
        d.fields.push({ id: window.transfer.uid(), label: 'Verification code', value: '', secret: true, kind: 'otp' });
        renderDetail();
        setTimeout(() => $('#f-otp') && $('#f-otp').focus(), 20);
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

function updateLinkHint(target) {
  const el = target || $('#linkHint');
  if (!el || !state.draft) return;
  const l = window.loginLink(state.draft);
  if (l) el.replaceChildren('Login link: ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openLink(l.url); } }, l.url));
  else el.textContent = state.draft.website ? 'That doesn’t look like a web address yet.' : 'Type the site (e.g. netflix.com) and a login link is made for you.';
}
function updateHeroTile() {
  const t = $('#heroTile');
  if (t && state.draft) { t.replaceChildren(tile(state.draft, true)); setTint(state.draft); }
}

// ---------- actions ----------

async function deleteItem(it) {
  if (it && it.passkey) return deletePasskey(it);
  if (it && it.wallet) return deleteWallet(it);
  if (!it || it.deletedAt) return it && purgeItem(it);
  const ok = await confirmAlert(`Delete “${it.title}”?`, `It moves to Recently Deleted, where you can recover it for ${BIN_DAYS} days.`, 'Delete', true);
  if (!ok) return;
  await updateItem(it, { deletedAt: Date.now() }, 'Moved to Recently Deleted');
}

function recoverItem(it) {
  return updateItem(it, { deletedAt: undefined }, `“${it.title}” recovered`);
}

async function purgeItem(it) {
  const ok = await confirmAlert(`Delete “${it.title}” now?`, 'It’s removed from your vault for good. You can’t undo this.' + (it.mailAddr ? ' Its generated email address is deleted too.' : ''), 'Delete', true);
  if (!ok) return;
  const before = state.items;
  const idx = matches().findIndex((r) => r.it.id === it.id);
  state.items = before.filter((x) => x.id !== it.id);
  if (!(await persist())) { state.items = before; return; }
  if (it.mailAddr) mailApi('remove', it.mailAddr.id).then(loadMail);
  const res = matches();
  state.selectedId = res.length ? res[Math.max(0, Math.min(idx, res.length - 1))].it.id : null;
  render();
  toast('Deleted for good');
}

function toggleFavorite(it) {
  if (!it || it.deletedAt) return;
  return updateItem(it, { favorite: it.favorite ? undefined : true }, it.favorite ? 'Removed from Favorites' : 'Added to Favorites');
}
