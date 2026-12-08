'use strict';
/* Every way to ask for something: right-click and ••• menus, the app menu, the keyboard. */

// Right-click on an entry, or the Menu key / Shift+F10 (then e is null).
async function rowMenu(it, e) {
  if (state.mode === 'view' && state.selectedId !== it.id) await select(it.id);
  const byKey = !e || (e.clientX === 0 && e.clientY === 0);
  return chooseFrom(kindOf(it).menu(it), { ...(byKey ? { anchor: rowOf(it), align: 'start', keyboard: true } : { x: e.clientX, y: e.clientY }), label: it.title });
}

async function moreMenu(e) {
  const btn = $('#moreBtn');
  if (window.fx.closedBy(btn)) return; // this click closed the open menu
  const p = await api.appPrefs();
  const command = (label, name, key) => ({ label, key, run: () => handleCommand(name) });
  await chooseFrom([
    command('Import Passwords…', 'import', 'Ctrl+I'),
    command('Export Passwords…', 'export', 'Ctrl+Shift+E'),
    'sep',
    command('Back Up Vault…', 'backup'),
    command('Restore From Backup…', 'restore'),
    'sep',
    command('Password Generator…', 'generator', 'Ctrl+G'),
    command('Connect a Browser…', 'browser'),
    command('Change Master Password…', 'change-password'),
    command('Unlock With Passkey…', 'passkeys'),
    command('Change Email Everywhere…', 'email-change'),
    command('Email Addresses…', 'mail-setup'),
    'sep',
    { label: 'Quick Search', key: 'Ctrl+Shift+Space', run: () => api.showQuick() },
    p.openAtLogin != null ? { label: 'Open Vault When Windows Starts', checked: p.openAtLogin, run: () => api.setPref('openAtLogin', !p.openAtLogin) } : null,
    { label: 'Download Site Logos', checked: p.logos, run: () => setLogos(!p.logos) },
    { label: 'Check for Breached Passwords', checked: p.breachCheck, run: () => setBreachCheck(!p.breachCheck) },
    command('Check for Updates…', 'check-updates'),
    { label: 'Show Vault File', run: () => api.showVaultFile() },
  ], { anchor: btn, align: 'start', keyboard: !!e && e.detail === 0, label: 'More', opener: btn });
}

// Asked for by the app menu, the ••• menu or the browser extension.
const COMMANDS = {
  new: () => $('#addBtn').click(),
  find: () => { $('#q').focus(); $('#q').select(); },
  import: () => importFlow(),
  export: () => exportFlow(),
  backup: () => exportFlow('backup'),
  restore: () => restoreFlow(),
  'change-password': () => changePwFlow(),
  passkeys: () => passkeysFlow(),
  'email-change': () => openEmailTool(),
  'mail-setup': () => mailSetupFlow(),
  'check-updates': () => manualUpdateCheck(),
  generator: () => generatorFlow(),
  browser: () => browserFlow(),
  wallet: () => setView('wallet'),
};
function handleCommand(name) { if (!$('#app').hidden) COMMANDS[name](); }

// ---------- keyboard ----------
function moveSelection(delta) {
  if (state.view === 'mail') return moveInMail(delta);
  const order = listOrder();
  if (!order.length) return;
  const i = order.findIndex((x) => x.id === state.selectedId);
  return select(order[Math.max(0, Math.min(order.length - 1, i + delta))].id);
}

// Ctrl+… on the selected entry. The star and copying are for accounts only.
function shortcutFor(e, it) {
  if (!it || !(e.ctrlKey || e.metaKey)) return null;
  const key = (e.shiftKey ? 'shift+' : '') + e.key.toLowerCase();
  if (/^(shift\+)?o$/.test(key)) return () => openSite(it);
  if (/^(shift\+)?e$/.test(key) && kindOf(it).edit && !it.deletedAt) return () => startEdit(it);
  if (kindOf(it) !== KINDS.account) return null;
  if (/^(shift\+)?d$/.test(key)) return () => toggleFavorite(it);
  if (key === 'shift+c') return () => copy(it.password, true, 'Password');
  if (key === 'shift+u') return () => copy(it.username, false, 'User name');
  return null;
}

document.addEventListener('keydown', (e) => {
  if ($('#app').hidden || document.querySelector('dialog[open]')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const run = (fn) => { e.preventDefault(); fn(); };
  if (editing()) {
    if (ctrl && e.key.toLowerCase() === 's') run(saveEdit);
    else if (e.key === 'Escape') run(cancelEdit);
    return;
  }
  if (e.key === 'Escape' && state.query) { clearSearch(); return; }
  if (ctrl && !e.shiftKey && /^[1-9]$/.test(e.key)) { run(() => { const v = shownViews()[+e.key - 1]; if (v) setView(v.id); }); return; }
  const it = current();
  const shortcut = shortcutFor(e, it);
  if (shortcut) { run(shortcut); return; }

  const inSearch = document.activeElement === $('#q');
  if (!inSearch && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') run(() => moveSelection(e.key === 'ArrowDown' ? 1 : -1));
  else if (it && inSearch && e.key === 'Enter') run(() => openSite(it));
  else if (it && !inSearch && e.key === 'Delete') run(() => deleteItem(it));
  else if (it && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) run(() => rowMenu(it, null));
  else if (!inSearch && !ctrl && !e.altKey && e.key.length === 1) $('#q').focus(); // typing anywhere jumps into search
});
