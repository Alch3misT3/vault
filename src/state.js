'use strict';
/* What the window knows while Vault is unlocked, and the one way to change and save accounts.
   All decrypted data lives only in memory here; the window starts over in a fresh process on every lock. */

const api = window.vault;

const state = {
  items: [],
  sitePasskeys: [], // passkeys saved for websites (names and dates only)
  wallet: [],        // cards and addresses (src/wallet.js), shown in the Wallet view
  selectedId: null,
  query: '',
  mode: 'view',      // 'view' | 'edit' | 'new'
  draft: null,
  reveal: new Set(), // ids of values shown in clear text (view mode)
  firstRun: false,
  view: 'all',       // 'all' | 'favorites' | 'codes' | 'security' | 'deleted'
  showHistory: false,
  breach: new Map(), // id -> how often its password appears in known breaches (only if the check is on)
  breachOn: false,
  ui: { changeQueue: null, emailChange: null }, // progress kept inside the vault
  openGroups: new Set(), // sites with several accounts whose stack is open in the list
  tool: null,        // 'email': the Change Email Everywhere checklist in the detail pane
  changeAwait: null, // { id, at }: a change page was opened; ask how it went when the window is back
};
const BIN_DAYS = 30;
const DAY = 86400000;

const current = () => state.items.find((x) => x.id === state.selectedId) || state.sitePasskeys.find((x) => x.id === state.selectedId) || state.wallet.find((x) => x.id === state.selectedId) || null;

const live = () => state.items.filter((i) => !i.deletedAt);

const findItem = (id) => state.items.find((x) => x.id === id) || state.sitePasskeys.find((x) => x.id === id) || state.wallet.find((x) => x.id === id);

// ---------- persistence ----------
async function persist() {
  const r = await api.save(state.items);
  if (!r.ok) { toast(r.error === 'locked' ? 'Vault is locked' : 'Couldn’t save. Try again.'); return false; }
  requestLogos(); // a new or changed website may need its logo
  return true;
}

// History keeps the last 10 passwords and, separately, the last 10 user names ({ kind: 'username' }).
const HISTORY_MAX = 10;
const isNameHist = (x) => x && x.kind === 'username';
function addHistory(list, entry) {
  const all = [entry, ...(list || [])];
  const names = all.filter(isNameHist).slice(0, HISTORY_MAX);
  const pws = all.filter((x) => !isNameHist(x)).slice(0, HISTORY_MAX);
  return all.filter((x) => names.includes(x) || pws.includes(x));
}

// Replace one account, save, and keep the selection sensible if it leaves the current list.
async function updateItem(it, patch, msg) {
  const before = state.items;
  const idx = matches().findIndex((r) => r.it.id === it.id);
  const next = { ...it, ...patch };
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k];
  state.items = before.map((x) => (x.id === it.id ? next : x));
  if (!(await persist())) { state.items = before; return false; }
  state.mode = 'view'; state.draft = null;
  const res = matches();
  if (!res.some((r) => r.it.id === it.id)) state.selectedId = res.length ? res[Math.min(Math.max(idx, 0), res.length - 1)].it.id : null;
  render();
  if (msg) toast(msg);
  return true;
}
