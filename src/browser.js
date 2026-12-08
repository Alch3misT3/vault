'use strict';
/* Browsers with the Vault extension: connecting them, and logins saved from a page. */

// ---------- connect a browser ----------
let brKnown = 0;
function renderBrowsers(st) {
  const list = (st && st.clients) || [];
  const box = $('#brClients');
  box.replaceChildren(...(list.length ? [
    h('div', { class: 'section-label' }, 'Connected'),
    h('div', { class: 'group' }, list.map((c) => h('div', { class: 'field-row br-row' },
      h('div', { class: 'f-label' }, c.name),
      h('div', { class: 'f-value muted' }, 'Since ' + fmtDate(c.added)),
      h('button', { type: 'button', class: 'btn-plain danger-text', onclick: async () => {
        if (!(await confirmAlert(`Disconnect ${c.name}?`, 'It can’t fill logins any more until you pair it again.', 'Disconnect', true))) return;
        renderBrowsers(await api.bridgeRemove(c.id));
        browserFlow(true);
      } }, 'Remove')))),
  ] : []));
  // A browser just paired while the dialog is open.
  if (list.length > brKnown && $('#browserDlg').open) {
    $('#brCodeRow').hidden = true;
    $('#brAgain').hidden = false;
    $('#brPairText').textContent = `${list[list.length - 1].name} is connected. Click the Vault icon there to fill logins.`;
    toast('Browser connected');
  }
  brKnown = list.length;
}
async function newPairCode() {
  const r = await api.bridgePair();
  $('#brCode').textContent = r ? r.code : 'Unavailable';
  $('#brCodeRow').hidden = false;
  $('#brAgain').hidden = true;
  $('#brPairText').textContent = 'Click the Vault icon in the browser’s toolbar and paste this code. It works once, for 10 minutes.';
}
async function browserFlow(reopen) {
  const dlg = $('#browserDlg');
  const st = await api.bridgeState();
  brKnown = st.clients.length;
  renderBrowsers(st);
  if (reopen) return;
  await newPairCode();
  $('#brFolder').onclick = async () => { const dir = await api.bridgeFolder(); toast(dir ? 'Extension folder opened' : 'Couldn’t open the folder'); };
  $('#brCopy').onclick = () => api.copy($('#brCode').textContent, false).then(() => toast('Code copied'));
  $('#brAgain').onclick = newPairCode;
  dlg.showModal();
  dlg.addEventListener('close', () => api.bridgeCancel(), { once: true });
}
api.onBridge(renderBrowsers);

// ---------- a login saved from the browser (the extension asked, the user chose Save) ----------
// Vault already checked that the site matches. A new password for an account goes through the same
// path as a save here: the old one moves to the history, and a pending change is finished.
api.onBrowserSave(async (reqId, req) => {
  const reply = (r) => api.browserSaved(reqId, r);
  if ($('#app').hidden || !req || typeof req.password !== 'string' || !req.password) return reply({ error: 'locked' });
  const now = Date.now();
  const before = state.items;
  const old = req.id ? before.find((x) => x.id === req.id && !x.deletedAt) : null;
  if (req.id && !old) return reply({ error: 'missing' });
  let it;
  if (old) {
    it = { ...old, password: req.password, updatedAt: now };
    if (old.password !== req.password) {
      it.pwChangedAt = now;
      if (old.password) it.history = addHistory(old.history, { value: old.password, changedAt: now });
    }
    if (!old.username && req.username) it.username = req.username;
    if (old.pending) delete it.pending; // the site took a new password, so the change is done
  } else {
    const title = String(req.host || '').replace(/^(accounts?|login|signin|signup|auth|id|secure|my|sso|www)\.(?=[^.]+\.[^.]+)/, '');
    it = { ...blankDraft(), title, website: req.origin, username: req.username || '', password: req.password, pwChangedAt: now };
  }
  // A private address made for this sign-up belongs to the new account now.
  const addr = (mail.st && mail.st.addresses || []).find((a) => !a.entryId && a.address.toLowerCase() === (it.username || '').toLowerCase());
  if (addr && !it.mailAddr) it.mailAddr = { id: addr.id, mode: addr.mode, service: addr.service };
  state.items = (old ? before.map((x) => (x.id === it.id ? it : x)) : [...before, it]).sort(byTitle);
  if (!(await persist())) { state.items = before; return reply({ error: 'save' }); }
  if (addr) mailApi('link', addr.id, it.id).then(loadMail);
  if (state.mode === 'view') render();
  toast(old ? `New password saved for ${it.title}` : `Saved ${it.title} from ${req.browser || 'the browser'}`);
  if (state.changeAwait && state.changeAwait.id === it.id) state.changeAwait = null;
  refreshBreaches();
  reply({ ok: true, id: it.id, title: it.title });
});
