'use strict';
/* Import, export, backup and restore. The formats themselves: transfer.js. */

// ---------- import / export ----------
async function importFlow() {
  if (state.mode !== 'view' && !(await cancelEdit())) return;
  const file = await api.pickImport();
  if (!file) return;
  if (file.error) return toast(file.error);
  let incoming;
  try { incoming = window.transfer.parseImport(file.name, file.text); }
  catch (err) { return confirmInfo('Can’t import this file', err.message || 'The file couldn’t be read.'); }
  const { fresh, skipped } = window.transfer.dedupe(live(), incoming);
  if (!fresh.length) return confirmInfo('Nothing new to import', skipped ? `All ${skipped} accounts in “${file.name}” are already in your vault.` : `No accounts were found in “${file.name}”.`);

  const dlg = $('#importDlg');
  $('#importTitle').textContent = `Import ${fresh.length} ${fresh.length === 1 ? 'account' : 'accounts'}?`;
  $('#importBody').textContent = `From “${file.name}”.` + (skipped ? ` ${skipped} already in your vault will be skipped.` : '') +
    ' Afterwards, delete the export file: it isn’t encrypted.';
  $('#importGo').hidden = false;
  dlg.querySelector('.btn-secondary').textContent = 'Cancel';
  dlg.returnValue = '';
  dlg.showModal();
  $('#importGo').focus();
  const ok = await new Promise((r) => dlg.addEventListener('close', () => r(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const before = state.items;
  state.items = [...before, ...fresh].sort(byTitle);
  if (!(await persist())) { state.items = before; return; }
  state.selectedId = fresh.slice().sort(byTitle)[0].id;
  state.query = ''; $('#q').value = ''; state.view = 'all';
  state.animateRows = true;
  render();
  toast(`Imported ${fresh.length} ${fresh.length === 1 ? 'account' : 'accounts'}`);
}

const EXPORT_TEXT = {
  csv: 'Works with Apple Passwords, Chrome, Edge, Firefox, Bitwarden, 1Password, Proton Pass and most others. Extra fields go into notes. The file is NOT encrypted: delete it once you’ve imported it.',
  json: 'Keeps every extra field separate. Bitwarden, Proton Pass and Vault itself can import it. The file is NOT encrypted.',
  backup: 'An encrypted copy of your vault, locked with your current master password. Keep it on a USB stick or cloud drive; restore it from the ••• menu.',
};
function exportFlow() {
  if (state.mode !== 'view') return toast('Finish editing first');
  const dlg = $('#exportDlg');
  const form = $('#exportForm');
  const fmt = () => form.querySelector('input[name="fmt"]:checked').value;
  const sync = () => {
    $('#exportBody').textContent = EXPORT_TEXT[fmt()];
    $('#exportBody').classList.toggle('warn', fmt() !== 'backup');
  };
  form.querySelectorAll('input[name="fmt"]').forEach((r) => { r.onchange = sync; });
  sync();
  $('#exPw').value = ''; $('#exError').textContent = '';
  dlg.showModal();
  $('#exPw').focus();
}
async function exportSubmit(e) {
  const dlg = $('#exportDlg');
  const submitter = e.submitter;
  if (submitter && submitter.value === 'cancel') return;
  e.preventDefault();
  const kind = $('#exportForm').querySelector('input[name="fmt"]:checked').value;
  const pw = $('#exPw').value;
  if (!pw) { $('#exError').textContent = 'Enter your master password to export.'; return; }
  const contents = kind === 'csv' ? window.transfer.toCSV(live()) : kind === 'json' ? window.transfer.toJSON(live()) : '';
  $('#exGo').disabled = true;
  const r = await api.exportFile(kind, contents, pw);
  $('#exGo').disabled = false;
  if (!r.ok) {
    if (r.error === 'wrong') { $('#exError').textContent = 'Wrong password.'; $('#exPw').select(); }
    else if (r.error !== 'canceled') $('#exError').textContent = 'Couldn’t write the file.';
    return;
  }
  dlg.close();
  toast(kind === 'backup' ? 'Backup saved' : 'Exported · delete the file after use');
}

async function restoreFlow() {
  const ok = await confirmAlert('Restore from a backup?', 'This replaces everything in your vault with the backup. You’ll unlock it with the master password it was made with.', 'Choose Backup…', true);
  if (!ok) return;
  const r = await api.restore();
  if (r.ok) { api.note('Backup restored · unlock to continue'); showLock(); }
  else if (r.error !== 'canceled') toast(r.error);
}

async function backupFlow() {
  exportFlow();
  const r = $('#exportForm').querySelector('input[value="backup"]');
  r.checked = true; r.dispatchEvent(new Event('change'));
}
