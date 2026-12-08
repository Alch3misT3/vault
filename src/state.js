'use strict';
/* What the window knows while Vault is unlocked, and the one way to change and save accounts.
   All decrypted data lives only in memory here; the window starts over in a fresh process on every lock. */

const api = window.vault;
const BIN_DAYS = 30;
const DAY = 86400000;

const emptyState = () => ({
  items: [],         // accounts
  sitePasskeys: [],  // passkeys saved for websites (names and dates only)
  wallet: [],        // cards and addresses (wallet.js), shown in the Wallet view
  selectedId: null,
  query: '',
  view: 'all',       // one of VIEWS (list.js)
  mode: 'view',      // 'view', or editing: 'edit' | 'new' (an account), 'wedit' | 'wnew' (a Wallet entry)
  draft: null,       // what is being edited
  draftBase: null,   // ... as it was when editing began (JSON)
  tool: null,        // in the detail pane instead of an entry: 'email' | 'message' | 'queue-done'
  reveal: new Set(), // what shows in clear text: ids of values, or the draft whose password does
  showHistory: false,
  openGroups: new Set(), // sites with several accounts whose stack is open in the list
  breach: new Map(), // id -> how often its password appears in known breaches (only if the check is on)
  ui: { changeQueue: null, emailChange: null }, // progress kept inside the vault
  changeAwait: null, // { id, at }: a change page was opened; ask how it went when the window is back
});
const state = { ...emptyState(), breachOn: false, firstRun: false };

// The list shows three kinds of entry. Each file says what its kind can do:
//   sub(it), childSub(it, sameName)  its second line in the list, alone and inside a stack
//   tile(it, big), color(it)         its picture and colour
//   detail(it, opened)               the pane on the right (opened: it wasn't on screen a moment ago)
//   menu(it)                         its right-click menu, for chooseFrom() in ui.js
//   edit(it), remove(it)             remove asks first
const KINDS = {}; // account, passkey, wallet
const kindOf = (it) => KINDS[it.passkey ? 'passkey' : it.wallet || it.wtype ? 'wallet' : 'account'];

const live = () => state.items.filter((i) => !i.deletedAt);
const findItem = (id) => [state.items, state.sitePasskeys, state.wallet].flat().find((x) => x.id === id) || null;
const current = () => findItem(state.selectedId);

// ---------- saving ----------
async function persist() {
  const r = await api.save(state.items);
  if (!r.ok) { toast(r.error === 'locked' ? 'Vault is locked' : 'Couldn’t save. Try again.'); return false; }
  requestLogos(); // a new or changed website may need its logo
  return true;
}
// Saves this account list, or keeps the old one if that fails.
async function saveItems(items) {
  const before = state.items;
  state.items = items;
  if (await persist()) return true;
  state.items = before;
  return false;
}

// patch: undefined takes a field away.
function patched(it, patch) {
  const next = { ...it, ...patch };
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k];
  return next;
}
// Once an entry left the list, the one that took its place is selected.
function selectNeighbour(index) {
  const res = matches();
  state.selectedId = res.length ? res[Math.max(0, Math.min(index, res.length - 1))].it.id : null;
}
// Replace one account, save, and keep the selection sensible if it leaves the current list.
async function updateItem(it, patch, msg) {
  const index = matches().findIndex((r) => r.it.id === it.id);
  if (!(await saveItems(state.items.map((x) => (x.id === it.id ? patched(it, patch) : x))))) return false;
  // Another account being edited stays as it is. This one: what changed is in the draft too, unless it was deleted.
  if (state.draft && state.draft.id === it.id) { if (patch.deletedAt) endEdit(); else changeDraft(patch); }
  if (state.selectedId === it.id && !matches().some((r) => r.it.id === it.id)) selectNeighbour(index);
  render();
  if (msg) toast(msg);
  return true;
}

// ---------- history ----------
// The last 10 passwords and, separately, the last 10 user names ({ kind: 'username' }).
const HISTORY_MAX = 10;
const isNameHist = (x) => x.kind === 'username';
function addHistory(list = [], entry) {
  const all = [entry, ...list];
  const names = all.filter(isNameHist).slice(0, HISTORY_MAX);
  const pws = all.filter((x) => !isNameHist(x)).slice(0, HISTORY_MAX);
  return all.filter((x) => names.includes(x) || pws.includes(x));
}
// What changes on an account when it gets this password: the old one goes into its history.
function newPassword(it, password, now = Date.now()) {
  if (it.password === password) return {};
  return { password, pwChangedAt: now, ...(it.password ? { history: addHistory(it.history, { value: it.password, changedAt: now }) } : {}) };
}
