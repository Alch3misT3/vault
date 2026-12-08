'use strict';
/* The pane on the right: decides what it shows. */

// ---------- render ----------
function render() {
  renderList();
  renderDetail();
}

function renderDetail() {
  const d = $('#detail');
  const it = current();
  setTint(state.mode !== 'view' ? state.draft : it);
  if (state.mode === 'wedit' || state.mode === 'wnew') return d.replaceChildren(...walletEditView());
  if (state.mode === 'edit' || state.mode === 'new') return d.replaceChildren(...editView());
  if (state.tool === 'email') { lastShownId = null; return d.replaceChildren(...emailToolView()); }
  if (state.tool === 'message') { lastShownId = null; setTint(null); return d.replaceChildren(...messageView()); }
  if (state.view === 'mail') { lastShownId = null; setTint(null); return d.replaceChildren(...mailBlankView()); }
  if (state.tool === 'queue-done' && state.ui.changeQueue) { lastShownId = null; return d.replaceChildren(...queueDoneView()); }
  if (!it) return d.replaceChildren(h('div', { class: 'detail-bar drag' }), blankView());
  if (it.passkey) { lastShownId = it.id; return d.replaceChildren(...passkeyDetail(it)); }
  if (it.wallet) { lastShownId = it.id; return d.replaceChildren(...walletDetail(it)); }
  const fly = state.flyTile && lastShownId !== it.id;
  state.flyTile = false;
  d.replaceChildren(...detailView(it));
  if (fly) window.fx.flyTile(document.querySelector(`#row-${CSS.escape(it.id)} .tile`), d.querySelector('.hero .tile'));
}

function blankView() {
  if (state.view === 'wallet') {
    return h('div', { class: 'blank' }, h('div', {},
      h('h2', {}, state.wallet.length ? 'Nothing selected' : 'Cards and addresses'),
      h('p', {}, state.wallet.length ? 'Pick a card or an address from the list.' : 'Keep as many as you like, each with its own name. Copy any line with a click, and the Vault extension fills them on checkout pages.'),
      h('div', { class: 'blank-actions' },
        h('button', { class: 'btn-secondary', onclick: () => walletNew('address') }, 'New Address'),
        h('button', { class: 'btn-primary', onclick: () => walletNew('card') }, 'New Card'))));
  }
  if (state.items.length) {
    return h('div', { class: 'blank' }, h('div', {},
      h('h2', {}, 'No account selected'),
      h('p', {}, 'Pick one from the list, or start typing to search.')));
  }
  return h('div', { class: 'blank' }, h('div', {},
    h('div', { class: 'app-icon small', 'aria-hidden': 'true' }, icon('i-vault')),
    h('h2', {}, 'Your vault is empty'),
    h('p', {}, 'Add your first account, or bring everything over from Apple Passwords, Chrome, Bitwarden, 1Password and others.'),
    h('div', { class: 'blank-actions' },
      h('button', { class: 'btn-secondary', onclick: importFlow }, icon('i-import'), 'Import…'),
      h('button', { class: 'btn-primary', onclick: startNew }, 'New Account')),
    h('div', { class: 'kbd' }, h('kbd', {}, 'Ctrl'), ' ', h('kbd', {}, 'N'), ' new account  ·  ', h('kbd', {}, 'Ctrl'), ' ', h('kbd', {}, 'I'), ' import')));
}
