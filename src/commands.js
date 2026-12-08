'use strict';
/* Every way to ask for something: right-click and ••• menus, the app menu, the keyboard. */

// Right-click (or the Menu key / Shift+F10) on an account. Items that can't be used are left out.
async function rowMenu(it, e) {
  if (it.wallet) {
    if (state.mode === 'view' && state.selectedId !== it.id) await select(it.id);
    return walletRowMenu(it, e && e.clientX ? e : { clientX: 0, clientY: 0 });
  }
  if (it.passkey) {
    if (state.mode === 'view' && state.selectedId !== it.id) await select(it.id);
    const pick = await window.fx.menu([{ label: 'Open Website', value: 'open' }, 'sep', { label: 'Delete Passkey…', value: 'delete', danger: true }],
      e && e.clientX ? { x: e.clientX, y: e.clientY, label: 'Passkey' } : { anchor: document.getElementById('row-' + it.id), keyboard: true, label: 'Passkey' });
    if (pick === 'open') { const l = window.loginLink(it); if (l) openLink(l.url); }
    if (pick === 'delete') deletePasskey(it);
    return;
  }
  if (state.mode === 'view' && state.selectedId !== it.id) await select(it.id);
  const link = window.loginLink(it);
  const cfg = otpOf(it);
  const keyboard = !e || (e.clientX === 0 && e.clientY === 0);
  const row = document.getElementById('row-' + it.id);
  const items = it.deletedAt ? [
    it.username && { label: 'Copy User Name', value: 'copy-user' },
    it.password && { label: 'Copy Password', value: 'copy-password' },
    'sep',
    { label: 'Recover', value: 'recover' },
    { label: 'Delete Now…', value: 'purge', danger: true },
  ] : [
    it.username && { label: 'Copy User Name', value: 'copy-user', key: 'Ctrl+Shift+U' },
    it.password && { label: 'Copy Password', value: 'copy-password', key: 'Ctrl+Shift+C' },
    cfg && { label: 'Copy Verification Code', value: 'copy-code' },
    link && { label: 'Open Login Page', value: 'open', key: 'Ctrl+O' },
    window.siteOfItem(it) && { label: it.pending ? 'Continue Password Change…' : 'Change Password…', value: 'change-pw' },
    'sep',
    { label: it.favorite ? 'Remove from Favorites' : 'Add to Favorites', value: 'favorite', key: 'Ctrl+D' },
    { label: 'Edit', value: 'edit', key: 'Ctrl+E' },
    'sep',
    { label: 'Delete…', value: 'delete', key: 'Del', danger: true },
  ];
  const at = keyboard && row ? { anchor: row, align: 'start', keyboard: true } : { x: e.clientX, y: e.clientY };
  const pick = await window.fx.menu(items, { ...at, label: it.title, opener: $('#q') === document.activeElement ? $('#q') : null });
  if (pick === 'copy-user') copy(it.username, false, 'User name');
  if (pick === 'copy-password') copy(it.password, true, 'Password');
  if (pick === 'copy-code' && cfg) copy(await otpCode(cfg), true, 'Code');
  if (pick === 'open' && link) openLink(link.url);
  if (pick === 'change-pw') changePassword(it);
  if (pick === 'favorite') toggleFavorite(it);
  if (pick === 'edit') { await select(it.id); startEdit(it); }
  if (pick === 'delete') deleteItem(it);
  if (pick === 'recover') recoverItem(it);
  if (pick === 'purge') purgeItem(it);
}

async function moreMenu(e) {
  const btn = $('#moreBtn');
  if (window.fx.closedBy(btn)) return; // this click closed the open menu
  const p = await api.appPrefs();
  const pick = await window.fx.menu([
    { label: 'Import Passwords…', value: 'import', key: 'Ctrl+I' },
    { label: 'Export Passwords…', value: 'export', key: 'Ctrl+Shift+E' },
    'sep',
    { label: 'Back Up Vault…', value: 'backup' },
    { label: 'Restore From Backup…', value: 'restore' },
    'sep',
    { label: 'Password Generator…', value: 'generator', key: 'Ctrl+G' },
    { label: 'Connect a Browser…', value: 'browser' },
    { label: 'Change Master Password…', value: 'change-password' },
    { label: 'Unlock With Passkey…', value: 'passkeys' },
    { label: 'Change Email Everywhere…', value: 'email-change' },
    { label: 'Email Addresses…', value: 'mail-setup' },
    'sep',
    { label: 'Quick Search', value: 'quick', key: 'Ctrl+Shift+Space' },
    p.openAtLogin != null ? { label: 'Open Vault When Windows Starts', value: 'login-item', checked: p.openAtLogin } : null,
    { label: 'Download Site Logos', value: 'logos', checked: p.logos },
    { label: 'Check for Breached Passwords', value: 'breach', checked: !!p.breachCheck },
    { label: 'Check for Updates…', value: 'check-updates' },
    { label: 'Show Vault File', value: 'show-file' },
  ], { anchor: btn, align: 'start', keyboard: !!e && e.detail === 0, label: 'More', opener: btn });
  if (pick === 'quick') api.showQuick();
  else if (pick === 'login-item') api.setPref('openAtLogin', !p.openAtLogin);
  else if (pick === 'logos') setLogos(!p.logos);
  else if (pick === 'breach') setBreachCheck(!p.breachCheck);
  else if (pick === 'show-file') api.showVaultFile();
  else handleCommand(pick);
}

function handleCommand(cmd) {
  if ($('#app').hidden) return;
  if (cmd === 'new') $('#addBtn').click();
  if (cmd === 'find') { $('#q').focus(); $('#q').select(); }
  if (cmd === 'import') importFlow();
  if (cmd === 'export') exportFlow();
  if (cmd === 'backup') backupFlow();
  if (cmd === 'restore') restoreFlow();
  if (cmd === 'change-password') changePwFlow();
  if (cmd === 'passkeys') passkeysFlow();
  if (cmd === 'email-change') openEmailTool();
  if (cmd === 'mail-setup') mailSetupFlow();
  if (cmd === 'check-updates') manualUpdateCheck();
  if (cmd === 'generator') generatorFlow(false);
  if (cmd === 'browser') browserFlow();
  if (cmd === 'wallet') setView('wallet');
  if (cmd && cmd.startsWith('view:')) setView(cmd.slice(5));
}

// ---------- keyboard ----------
function moveSelection(delta) {
  if (state.view === 'mail') { // the Mail view lists messages, not accounts
    const rows = mailListRows();
    if (!rows.length) return;
    const i = rows.findIndex((m) => m.id === mail.openId);
    openMessage(rows[Math.max(0, Math.min(rows.length - 1, (i < 0 ? -1 : i) + delta))].id);
    return;
  }
  const order = listOrder();
  if (!order.length) return;
  let i = order.findIndex((x) => x.id === state.selectedId);
  i = Math.max(0, Math.min(order.length - 1, (i < 0 ? -1 : i) + delta));
  select(order[i].id);
}

document.addEventListener('keydown', (e) => {
  if ($('#app').hidden || document.querySelector('dialog[open]')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const inField = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
  const editing = state.mode !== 'view';
  const it = current();

  if (ctrl && e.key.toLowerCase() === 's' && editing) { e.preventDefault(); saveEdit(); return; }
  if (e.key === 'Escape') {
    if (editing) { e.preventDefault(); cancelEdit(); return; }
    if (state.query) { $('#q').value = ''; state.query = ''; renderList(); renderDetail(); $('#q').focus(); return; }
  }
  if (editing) return;
  if (ctrl && !e.shiftKey && /^[1-9]$/.test(e.key)) { e.preventDefault(); const v = shownViews()[+e.key - 1]; if (v) setView(v.id); return; }
  if (it && it.passkey && ctrl && /^[deuc]$/i.test(e.key)) { e.preventDefault(); return; } // nothing to edit, star or copy
  if (it && it.wallet && ctrl && /^[duc]$/i.test(e.key)) { e.preventDefault(); return; }
  if (ctrl && e.key.toLowerCase() === 'd' && it) { e.preventDefault(); toggleFavorite(it); return; }
  if (ctrl && e.key.toLowerCase() === 'e' && it && !it.deletedAt) { e.preventDefault(); startEdit(it); return; }
  if (ctrl && e.key.toLowerCase() === 'o' && it) { e.preventDefault(); const l = window.loginLink(it); if (l) openLink(l.url); return; }
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'c' && it) { e.preventDefault(); copy(it.password, true, 'Password'); return; }
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'u' && it) { e.preventDefault(); copy(it.username, false, 'User name'); return; }

  const inSearch = document.activeElement === $('#q');
  if ((inSearch || !inField) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); moveSelection(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (inSearch && e.key === 'Enter' && it) { e.preventDefault(); const l = window.loginLink(it); if (l) openLink(l.url); return; }
  if ((e.key === 'Delete') && !inField && it) { e.preventDefault(); deleteItem(it); return; }
  if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && (inSearch || !inField) && it) { e.preventDefault(); rowMenu(it, null); return; }
  // Typing anywhere jumps into search.
  if (!inField && !ctrl && !e.altKey && e.key.length === 1) { $('#q').focus(); }
});
