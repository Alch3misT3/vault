'use strict';
/* Loaded last: connects buttons and events, then shows the lock screen. */

// ---------- wire up ----------
$('#lockForm').addEventListener('submit', submitLock);
$('#pw1').addEventListener('input', updateLockUI);
$('#pw2').addEventListener('input', updateLockUI);
$('#q').addEventListener('input', (e) => { state.query = e.target.value; renderList(); if (state.mode === 'view') renderDetail(); });
function clearSearch() { $('#q').value = ''; state.query = ''; render(); $('#q').focus(); }
$('#qClear').addEventListener('click', clearSearch);
$('#addBtn').addEventListener('click', async (e) => {
  if (state.view === 'wallet') return walletAdd(e.currentTarget);
  if (editing() && !(await cancelEdit())) return;
  startNew();
});
$('#lockBtn').addEventListener('click', lockNow);
$('#moreBtn').addEventListener('click', moreMenu);
$('#moreBtn').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); moreMenu({ detail: 0 }); } });
$('#exportForm').addEventListener('submit', exportSubmit);
$('#changePwForm').addEventListener('submit', changePwSubmit);
$('#pkUnlock').addEventListener('click', passkeyUnlock);
$('#pkAdd').addEventListener('click', addPasskey);
$('#pkName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#pkPw').focus(); } });
$('#pkPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPasskey(); } });
$('#q').addEventListener('focus', () => document.querySelector('.sidebar').classList.add('list-active'));
$('#q').addEventListener('blur', () => document.querySelector('.sidebar').classList.remove('list-active'));
api.onMenu(handleCommand);
api.onUpdate(showUpdate);
$('#updateGo').addEventListener('click', installUpdate);
api.onLocked(showLock);
// Unlocked from the quick-search panel: open the main window too.
api.onUnlocked((items) => { if (!$('#app').hidden) return; unlocked(items); });

window.__vaultState = state; // read by the automated smoke test only
showLock();
api.takeNote().then((n) => { if (n) setTimeout(() => toast(n), 150); });
