'use strict';
/* Making passwords and judging them: the generator and its dialog, strength, and the Security view's checks. */

// ---------- password generator ----------
// Settings are a preference, not a secret: Vault keeps them in its settings file.
const GEN_DEFAULT = { style: 'apple', length: 20, symbols: true, words: 5 };
let genSaved = null;
api.appPrefs().then((p) => { if (p && p.gen) genSaved = p.gen; });
function genSettings() { return { ...GEN_DEFAULT, ...(genSaved || {}) }; }
function saveGenSettings(s) { genSaved = { ...s }; api.setPref('gen', genSaved); }

const rnd = (n) => { const a = new Uint32Array(1); let v; do { crypto.getRandomValues(a); v = a[0]; } while (v >= Math.floor(2 ** 32 / n) * n); return v % n; };

function generatePassword(opts = genSettings()) {
  if (opts.style === 'words') {
    const n = Math.max(3, Math.min(10, opts.words | 0));
    const words = Array.from({ length: n }, () => window.WORDS[rnd(window.WORDS.length)]);
    const up = rnd(n);
    words[up] = words[up][0].toUpperCase() + words[up].slice(1);
    words[rnd(n)] += String(rnd(10));
    return words.join('-');
  }
  if (opts.style === 'random') {
    const len = Math.max(8, Math.min(64, opts.length | 0));
    const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
    if (opts.symbols) sets.push('!#$%&*+-=?@^_~');
    const all = sets.join('');
    const chars = Array.from({ length: len }, () => all[rnd(all.length)]);
    const pos = Array.from({ length: len }, (_, i) => i);
    for (const set of sets) chars[pos.splice(rnd(pos.length), 1)[0]] = set[rnd(set.length)]; // at least one of each kind
    return chars.join('');
  }
  // Apple-style strong password: "xkvbqe-Tmwz4h-pnrcdu"
  const letters = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const chars = Array.from({ length: 18 }, () => letters[rnd(letters.length)]);
  const pos = Array.from({ length: 18 }, (_, i) => i);
  const take = () => pos.splice(rnd(pos.length), 1)[0];
  chars[take()] = digits[rnd(digits.length)];
  const up = take();
  chars[up] = chars[up].toUpperCase();
  return [chars.slice(0, 6), chars.slice(6, 12), chars.slice(12)].map((g) => g.join('')).join('-');
}

function strength(pw) {
  if (!pw) return 0;
  let classes = 0;
  if (/[a-z]/.test(pw)) classes++;
  if (/[A-Z]/.test(pw)) classes++;
  if (/\d/.test(pw)) classes++;
  if (/[^A-Za-z0-9]/.test(pw)) classes++;
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (pw.length >= 16) s++;
  if (classes >= 3) s++;
  if (/^(.)\1+$/.test(pw) || /^(password|12345678|qwerty)/i.test(pw)) s = 0;
  return Math.min(4, s);
}

// ---------- password health ----------
const COMMON = /^(?:pass(?:word)?|qwerty(?:uiop)?|asdf(?:gh)?|letmein|welcome|admin|iloveyou|monkey|dragon|football|baseball|sunshine|princess|shadow|master|superman|abc|login|zaq1|1q2w3e|111111|123123|000000|1234\d*)/i;
function isWeak(pw) {
  if (!pw) return false;
  if (pw.length < 8 || strength(pw) <= 1) return true;
  if (pw.length < 14 && COMMON.test(pw)) return true;
  // a single word with a number on the end, e.g. "Summer2024!"
  if (pw.length < 14 && /^[A-Za-z]+[\d]{1,4}[^A-Za-z0-9]?$/.test(pw)) return true;
  return false;
}
const OLD_DAYS = 365;

let healthCache = { items: null, breach: null, map: new Map() };
// id -> [{ kind: 'breached'|'reused'|'weak'|'old', text, others?, count? }]
function health() {
  if (healthCache.items === state.items && healthCache.breach === state.breach) return healthCache.map;
  const items = live();
  const byPw = new Map();
  for (const it of items) if (it.password) byPw.set(it.password, [...(byPw.get(it.password) || []), it]);
  const map = new Map();
  const now = Date.now();
  for (const it of items) {
    const out = [];
    const seen = state.breach.get(it.id);
    if (seen) out.push({ kind: 'breached', text: 'Found in a data breach', count: seen });
    const same = it.password ? byPw.get(it.password).filter((x) => x.id !== it.id) : [];
    if (same.length) out.push({ kind: 'reused', text: `Reused on ${same.length + 1} accounts`, others: same.map((x) => x.title) });
    if (isWeak(it.password)) out.push({ kind: 'weak', text: 'Weak password' });
    const changed = it.pwChangedAt || it.createdAt;
    if (it.password && changed && now - changed > OLD_DAYS * DAY) out.push({ kind: 'old', text: 'Not changed in over a year' });
    if (out.length) map.set(it.id, out);
  }
  healthCache = { items: state.items, breach: state.breach, map };
  return map;
}

// ---------- password options ----------
const GEN_TEXT = {
  apple: 'Like Apple’s suggestions: 20 characters, easy to type on a phone, and accepted by almost every site.',
  random: 'Fully random characters. The strongest per character, but hard to type by hand.',
  words: 'Random words you can read and type easily, e.g. for a Wi-Fi or a TV login.',
};
// forEdit: resolves with the chosen password; from the menu it copies it instead.
function generatorFlow(forEdit) {
  const dlg = $('#genDlg');
  const form = $('#genForm');
  const s = genSettings();
  const radios = form.querySelectorAll('input[name="gstyle"]');
  radios.forEach((r) => { r.checked = r.value === s.style; });
  const sync = (regen = true) => {
    s.style = form.querySelector('input[name="gstyle"]:checked').value;
    const words = s.style === 'words';
    $('#genLenRow').hidden = s.style === 'apple';
    $('#genSymRow').hidden = s.style !== 'random';
    const len = $('#genLen');
    len.min = words ? 3 : 8; len.max = words ? 10 : 64;
    len.value = words ? s.words : s.length;
    $('#genLenLabel').textContent = words ? 'Words' : 'Length';
    $('#genLenVal').textContent = len.value;
    $('#genSym').checked = !!s.symbols;
    $('#genDesc').textContent = GEN_TEXT[s.style];
    if (regen) $('#genOut').textContent = generatePassword(s);
    saveGenSettings(s);
  };
  radios.forEach((r) => { r.onchange = () => sync(); });
  $('#genLen').oninput = (e) => { if (s.style === 'words') s.words = +e.target.value; else s.length = +e.target.value; sync(); };
  $('#genSym').onchange = (e) => { s.symbols = e.target.checked; sync(); };
  $('#genAgain').onclick = () => sync();
  $('#genGo').textContent = forEdit ? 'Use Password' : 'Copy';
  sync();
  dlg.returnValue = '';
  dlg.showModal();
  $('#genGo').focus();
  return new Promise((resolve) => dlg.addEventListener('close', () => {
    const pw = dlg.returnValue === 'ok' ? $('#genOut').textContent : null;
    if (pw && !forEdit) copy(pw, true, 'Password');
    resolve(forEdit ? pw : null);
  }, { once: true }));
}
