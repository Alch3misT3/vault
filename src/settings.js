'use strict';
/* Updates and the master password. */

// ---------- updates ----------
function showUpdate(st) {
  const bar = $('#updateBar');
  if (st.status === 'ready') {
    $('#updateTitle').textContent = 'Update ready';
    $('#updateSub').textContent = `Vault ${st.version} · installs in seconds`;
    $('#updateGo').textContent = 'Restart';
    bar.hidden = false;
  } else if (st.status === 'available') {
    $('#updateTitle').textContent = `Vault ${st.version} is out`;
    $('#updateSub').textContent = 'Download the new portable version';
    $('#updateGo').textContent = 'Download';
    bar.hidden = false;
  } else bar.hidden = true;
}

async function manualUpdateCheck() {
  toast('Checking for updates…');
  const st = await api.checkUpdates();
  showUpdate(st);
  const msg = {
    latest: 'Vault is up to date',
    downloading: `Downloading Vault ${st.version}…`,
    ready: `Vault ${st.version} is ready: click Restart`,
    available: `Vault ${st.version} is available`,
    error: 'Couldn’t reach GitHub. Try again later.',
    unavailable: 'Updates work in the installed app',
  }[st.status];
  if (msg) toast(msg);
}

async function installUpdate() {
  const st = await api.updateState();
  if (st.status === 'ready') {
    if (state.mode !== 'view' && !(await cancelEdit())) return;
    toast('Restarting to update…');
  }
  api.installUpdate();
}

// ---------- change master password ----------
async function changePwFlow() {
  ['#cpOld', '#cpNew', '#cpNew2'].forEach((s) => { $(s).value = ''; });
  $('#cpError').textContent = '';
  $('#cpPasskeys').hidden = !((await api.passkeys()) || []).length;
  $('#changePw').showModal();
  $('#cpOld').focus();
}
async function changePwSubmit(e) {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  const [o, n, n2] = ['#cpOld', '#cpNew', '#cpNew2'].map((s) => $(s).value);
  if (n.length < 8) return void ($('#cpError').textContent = 'Use at least 8 characters.');
  if (n !== n2) return void ($('#cpError').textContent = 'The new passwords don’t match.');
  $('#cpGo').disabled = true;
  const r = await api.changePassword(o, n, state.items);
  $('#cpGo').disabled = false;
  if (!r.ok) return void ($('#cpError').textContent = r.error === 'wrong' ? 'Current password is wrong.' : 'Couldn’t change it.');
  $('#changePw').close();
  toast(r.passkeysRemoved ? 'Master password changed · add your passkeys again' : 'Master password changed');
}
