'use strict';
/* global chrome */
// Vault inside web pages (the extension's isolated world; the page's own scripts can't see any of it):
// - under a user name or password box: this site's logins, your own email addresses, a new private
//   address, and a strong password for a new-password box;
// - after a sign-in or sign-up form is sent: asks whether to save the login, or the new password.
// Logins are only ever filled into their own site's pages (the background and Vault both check).
(() => {
  if (window.__vaultAutofill) return;
  window.__vaultAutofill = true;
  const TOP = window === window.top;
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);

  // ---------- reading the form ----------
  const pwSeen = new WeakSet(); // password boxes, also after a "show password" button made them text
  const isPw = (el) => el.type === 'password' || pwSeen.has(el);
  const words = (el) => [el.autocomplete, el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
    ...(el.labels ? [...el.labels].map((l) => l.textContent) : [])].join(' ').toLowerCase();
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05;
  }
  const usable = (el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly && visible(el);
  // The part of the page a box belongs to: its form, or the nearest block that holds a password box.
  function scopeOf(el) {
    if (el.form) return el.form;
    let n = el.parentElement;
    for (let i = 0; n && i < 8; i++, n = n.parentElement) if (n.querySelector('input[type=password]')) return n;
    return el.closest('[role=dialog],dialog,main') || document.body;
  }
  const inputsIn = (scope) => [...scope.querySelectorAll('input')].filter(usable);
  const NOT_USER = /search|query|captcha|coupon|promo|postal|zip|city|street|card|cvc|cvv|one.?time|otp|amount|first.?name|last.?name|full.?name/;
  function isUserBox(el) {
    if (!(el instanceof HTMLInputElement) || isPw(el) || !/^(text|email|tel|)$/.test(el.type)) return false;
    const ac = el.autocomplete || '';
    if (/\b(username|email)\b/.test(ac)) return true;
    if (/one-time-code|cc-|address|search|name/.test(ac)) return false;
    const w = words(el);
    if (NOT_USER.test(w) && !/user|e-?mail|login/.test(w)) return false;
    if (el.type === 'email' || /user|e-?mail|login|account|identifier|phone|handle/.test(w)) return true;
    const list = inputsIn(scopeOf(el));
    const i = list.indexOf(el);
    return i >= 0 && list.slice(i + 1, i + 3).some(isPw); // a plain box right before the password
  }
  const SIGNUP = /sign.?up|register|registration|create.{0,14}account|join\b|get started|new account|create your/;
  const SIGNIN = /sign.?in|log.?in|log on/;
  function looksLikeSignup(scope) {
    const bits = [scope.getAttribute && scope.getAttribute('action'), scope.id, String(scope.className || ''),
      ...[...scope.querySelectorAll('button,input[type=submit],h1,h2,legend')].slice(0, 10).map((b) => b.textContent || b.value)];
    const text = bits.join(' ').toLowerCase();
    if (SIGNUP.test(text)) return !SIGNIN.test(text) || /create|register|sign.?up/.test(text.slice(-200));
    return SIGNUP.test(location.pathname.toLowerCase());
  }
  // 'new' for a password being made (sign-up, change), 'current' for one being typed to sign in.
  function pwKind(el, scope) {
    const ac = el.autocomplete || '';
    if (/new-password/.test(ac)) return 'new';
    if (/current-password/.test(ac)) return 'current';
    const w = words(el);
    if (/new|confirm|repeat|retype|again|create|choose|verify/.test(w)) return 'new';
    if (/current|old|existing/.test(w)) return 'current';
    const pws = [...scope.querySelectorAll('input')].filter((i) => isPw(i) && (usable(i) || i.value));
    if (pws.length >= 3) return pws.indexOf(el) === 0 ? 'current' : 'new';
    if (pws.length === 2) return 'new'; // a password and its confirmation
    return looksLikeSignup(scope) ? 'new' : 'current';
  }

  // ---------- typing into the page's boxes the way a person would (works with React and the like) ----------
  let filling = false; // Vault is typing: its own focus moves don't open another menu
  function setValue(el, v) {
    const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
    filling = true;
    setTimeout(() => { filling = false; }, 0);
    el.focus();
    if (d && d.set) d.set.call(el, v); else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function userBoxFor(el) {
    if (isUserBox(el)) return el;
    const list = inputsIn(scopeOf(el));
    const before = list.slice(0, list.indexOf(el)).reverse();
    return before.find(isUserBox) || null;
  }
  function fillLogin(el, username, password) {
    const scope = scopeOf(el);
    const user = userBoxFor(el) || inputsIn(scope).find(isUserBox);
    const pw = isPw(el) ? el : inputsIn(scope).find((i) => isPw(i) && pwKind(i, scope) === 'current') || inputsIn(scope).find(isPw);
    if (user && username) setValue(user, username);
    if (pw && password) setValue(pw, password);
    filling = true;
    (pw || user || el).focus();
    setTimeout(() => { filling = false; }, 0);
    dismissed = pw || user || el; // filled: the menu stays away until the box is clicked again
  }
  function fillNewPassword(el, password) {
    const scope = scopeOf(el);
    const boxes = inputsIn(scope).filter((i) => isPw(i) && pwKind(i, scope) === 'new');
    for (const b of boxes.length ? boxes : [el]) setValue(b, password);
    filling = true;
    el.focus();
    setTimeout(() => { filling = false; }, 0);
    dismissed = el;
  }

  // ---------- checkout forms: cards and addresses ----------
  const fieldsIn = (scope) => [...scope.querySelectorAll('input,select')].filter((el) => !el.disabled && (el.tagName === 'SELECT' || usable(el)) && visible(el));
  const acOf = (el) => String(el.autocomplete || el.getAttribute('autocomplete') || '').toLowerCase().replace(/^section-\S+\s+/, '').replace(/^(shipping|billing)\s+/, '');
  function cardRole(el, scope) {
    if (isPw(el)) return null;
    const ac = acOf(el);
    if (/^cc-number/.test(ac)) return 'number';
    if (/^cc-csc/.test(ac)) return 'cvc';
    if (/^cc-exp-month/.test(ac)) return 'month';
    if (/^cc-exp-year/.test(ac)) return 'year';
    if (/^cc-exp/.test(ac)) return 'exp';
    if (/^cc-(name|given-name|family-name)/.test(ac)) return 'holder';
    const w = words(el);
    if (/card.?num|cc.?num|cardnumber|credit.?card.?(no|num)|\bpan\b|номер на карт/.test(w)) return 'number';
    if (/\bcvc|\bcvv|\bcsc|security.?code|card.?code|card.?verif/.test(w)) return 'cvc';
    if (/name.?on.?card|card.?holder|cardholder|cc.?name/.test(w)) return 'holder';
    // Expiry words only count next to a card number (a birthday also has a month and a year).
    if (!scope || !fieldsIn(scope).some((x) => x !== el && cardRole(x, null) === 'number')) return null;
    if (/exp.*(month|\bmm\b)|month/.test(w)) return 'month';
    if (/exp.*(year|\byy)|year/.test(w)) return 'year';
    if (/exp|valid.?thru|mm\s*\/\s*yy/.test(w)) return 'exp';
    return null;
  }
  const ADDR_AC = { name: 'fullName', 'given-name': 'given', 'family-name': 'family', organization: 'company', 'street-address': 'street',
    'address-line1': 'street', 'address-line2': 'street2', 'address-level2': 'city', 'address-level1': 'region', 'postal-code': 'postcode',
    country: 'country', 'country-name': 'country', tel: 'phone', 'tel-national': 'phone', email: 'email' };
  function addrRole(el) {
    if (isPw(el)) return null;
    const ac = acOf(el);
    if (ADDR_AC[ac]) return ADDR_AC[ac];
    if (/^cc-/.test(ac)) return null;
    const w = words(el);
    if (/first.?name|given.?name|fname|vorname/.test(w)) return 'given';
    if (/last.?name|family.?name|surname|lname|nachname/.test(w)) return 'family';
    if (/company|organi[sz]ation|business.?name/.test(w)) return 'company';
    if (/address.?(line)?.?2|\bapt|apartment|suite|\bunit\b|floor/.test(w)) return 'street2';
    if (/street|address|addr\b|address.?line.?1/.test(w) && !/e-?mail|\bip\b/.test(w)) return 'street';
    if (/\bcity|\btown|locality|suburb/.test(w)) return 'city';
    if (/\bstate\b|province|region|county/.test(w)) return 'region';
    if (/\bzip|postal|post.?code|postcode/.test(w)) return 'postcode';
    if (/country/.test(w)) return 'country';
    if (/phone|\btel\b|mobile|telephone/.test(w)) return 'phone';
    if (el.type === 'email' || /e-?mail/.test(w)) return 'email';
    if (/full.?name|your.?name|^\s*name\s*$|\bname\b/.test(w) && !/user|company|card|login/.test(w)) return 'fullName';
    return null;
  }
  // An address form: a street or postcode box and at least two more address boxes.
  function addressForm(scope) {
    const roles = fieldsIn(scope).map(addrRole).filter(Boolean);
    return (roles.includes('street') || roles.includes('postcode')) && new Set(roles).size >= 3;
  }
  // Puts a value in a box or picks it in a list (country, month, year, state).
  function setField(el, v) {
    if (v == null || v === '') return false;
    if (el.tagName !== 'SELECT') { setValue(el, v); return true; }
    const want = String(v).trim().toLowerCase();
    const num = /^\d+$/.test(want) ? +want : null;
    const opt = [...el.options].find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want)
      || (num != null && [...el.options].find((o) => /^\d+$/.test(o.value.trim()) && +o.value === num))
      || (num != null && [...el.options].find((o) => /^\d+$/.test(o.text.trim()) && +o.text.trim() === num))
      || (want.length > 2 && [...el.options].find((o) => o.text.trim().toLowerCase().startsWith(want)));
    if (!opt) return false;
    filling = true;
    setTimeout(() => { filling = false; }, 0);
    el.focus();
    el.value = opt.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function fillCard(box, c) {
    const scope = scopeOf(box);
    const [mm, yy] = String(c.exp || '').split('/');
    let n = 0;
    for (const el of fieldsIn(scope)) {
      const role = cardRole(el, scope);
      if (!role) continue;
      let v = '';
      if (role === 'number') v = c.number;
      else if (role === 'cvc') v = c.cvc;
      else if (role === 'holder') v = c.holder;
      else if (role === 'month') v = mm;
      else if (role === 'year') {
        if (el.tagName === 'SELECT') { if (yy && (setField(el, '20' + yy) || setField(el, yy))) n++; continue; }
        v = yy && (el.maxLength === 4 || /yyyy/.test(words(el))) ? '20' + yy : yy;
      } else if (role === 'exp' && mm && yy) {
        const ph = String(el.placeholder || '').toLowerCase();
        const full = /yyyy/.test(ph) || /yyyy/.test(words(el));
        v = `${mm}${/\s\/\s/.test(ph) ? ' / ' : '/'}${full ? '20' : ''}${yy}`;
      }
      if (setField(el, v)) n++;
    }
    filling = true; box.focus(); setTimeout(() => { filling = false; }, 0);
    dismissed = box;
    return n;
  }
  function fillAddress(box, a) {
    const scope = scopeOf(box);
    const parts = String(a.fullName || '').trim().split(/\s+/);
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
    const family = parts.length > 1 ? parts[parts.length - 1] : '';
    let n = 0;
    for (const el of fieldsIn(scope)) {
      const role = addrRole(el);
      if (!role) continue;
      const v = role === 'given' ? given : role === 'family' ? family : a[role];
      if (setField(el, v)) n++;
    }
    filling = true; box.focus(); setTimeout(() => { filling = false; }, 0);
    dismissed = box;
    return n;
  }

  // Apple-style strong password, e.g. "xkvbqe-Tmwz4h-pnrcdu": easy to read, ~71 bits.
  function strongPassword() {
    const rnd = (n) => { const a = new Uint32Array(1); let v; do { crypto.getRandomValues(a); v = a[0]; } while (v >= Math.floor(2 ** 32 / n) * n); return v % n; };
    const letters = 'abcdefghijkmnopqrstuvwxyz';
    const chars = Array.from({ length: 18 }, () => letters[rnd(letters.length)]);
    const pos = Array.from({ length: 18 }, (_, i) => i);
    const take = () => pos.splice(rnd(pos.length), 1)[0];
    chars[take()] = '23456789'[rnd(8)];
    const up = take();
    chars[up] = chars[up].toUpperCase();
    return [chars.slice(0, 6), chars.slice(6, 12), chars.slice(12)].map((c) => c.join('')).join('-');
  }

  // ---------- the look (inside a closed shadow root, so the page's styles can't change it) ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .card { --bg: rgba(250,250,252,.97); --fg: #1d1d1f; --mute: #6e6e73; --line: rgba(0,0,0,.08); --hover: rgba(0,0,0,.05);
      --accent: #0071e3; --accent-fg: #fff; --btn: rgba(0,0,0,.06);
      font: 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
      color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
      -webkit-backdrop-filter: blur(24px) saturate(1.8); backdrop-filter: blur(24px) saturate(1.8);
      box-shadow: 0 14px 36px rgba(0,0,0,.16), 0 2px 6px rgba(0,0,0,.08); }
    @media (prefers-color-scheme: dark) {
      .card { --bg: rgba(40,40,44,.97); --fg: #f5f5f7; --mute: #a1a1a6; --line: rgba(255,255,255,.12); --hover: rgba(255,255,255,.07);
        --accent: #0a84ff; --btn: rgba(255,255,255,.1); box-shadow: 0 14px 36px rgba(0,0,0,.5), 0 0 0 .5px rgba(0,0,0,.6); }
    }
    .menu { position: fixed; z-index: 2147483647; width: 320px; max-width: calc(100vw - 16px); padding: 5px;
      max-height: min(420px, 70vh); overflow-y: auto; transform-origin: top left; animation: in .14s ease-out; }
    .menu.up { transform-origin: bottom left; }
    @keyframes in { from { opacity: 0; transform: scale(.97) translateY(-3px); } }
    .sec { font-size: 11px; font-weight: 600; color: var(--mute); padding: 7px 9px 3px; }
    .sec:first-child { padding-top: 4px; }
    .row { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; align-items: center; padding: 6px 9px;
      border-radius: 8px; cursor: default; user-select: none; }
    .row[aria-selected="true"] { background: var(--accent); color: var(--accent-fg); }
    .row[aria-selected="true"] .sub { color: rgba(255,255,255,.82); }
    .row.busy { opacity: .6; }
    .glyph { width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; color: #fff; background: var(--g, #8e8e93); }
    .glyph svg { width: 15px; height: 15px; }
    .title, .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .title { font-weight: 500; }
    .sub { font-size: 11.5px; color: var(--mute); margin-top: 1px; }
    .mono { font-family: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace; letter-spacing: .01em; }
    .foot { display: flex; align-items: center; gap: 6px; margin: 4px 4px 0; padding: 6px 5px 3px; border-top: 1px solid var(--line);
      font-size: 11px; color: var(--mute); }
    .foot svg { width: 12px; height: 12px; }
    .banner { position: fixed; z-index: 2147483647; top: 14px; right: 14px; width: 344px; max-width: calc(100vw - 28px);
      padding: 14px; display: grid; grid-template-columns: 38px minmax(0, 1fr); gap: 4px 12px; animation: drop .22s cubic-bezier(.2,.9,.3,1.2); }
    @keyframes drop { from { opacity: 0; transform: translateY(-10px); } }
    .banner.out { opacity: 0; transform: translateY(-8px); transition: opacity .18s, transform .18s; }
    .app { width: 38px; height: 38px; border-radius: 9px; background: linear-gradient(160deg, #4f8cff, #2b5fd9); display: grid; place-items: center;
      grid-row: span 2; box-shadow: inset 0 0 0 .5px rgba(255,255,255,.25); }
    .app svg { width: 24px; height: 24px; }
    .app.ok { background: linear-gradient(160deg, #3ccf6e, #1d8f47); }
    .b-title { font-size: 13.5px; font-weight: 600; align-self: end; overflow-wrap: anywhere; }
    .b-sub { color: var(--mute); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .actions { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; margin-top: 10px; }
    .actions .grow { flex: 1; }
    button { font: inherit; font-size: 12.5px; font-weight: 500; border: 0; border-radius: 7px; padding: 5px 12px; cursor: default;
      color: var(--fg); background: var(--btn); }
    button:hover { filter: brightness(.96); }
    button.primary { background: var(--accent); color: var(--accent-fg); }
    button.link { background: none; padding: 5px 2px; color: var(--mute); font-weight: 400; }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .menu, .banner { animation: none; } .banner.out { transition: none; } }
  `;
  const SVG = {
    user: '<circle cx="10" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4 16.5c.8-3 3.2-4.6 6-4.6s5.2 1.6 6 4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    key: '<circle cx="7" cy="12.5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m9.5 10 6-6m-2.4 2.4 1.9 1.9m-3.9.1 1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    at: '<circle cx="10" cy="10" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M13 10v1.2a2.3 2.3 0 0 0 4.6 0V10A7.6 7.6 0 1 0 14 16.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    mail: '<rect x="3" y="5" width="14" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m3.8 6.3 6.2 4.6 6.2-4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    lock: '<rect x="4.5" y="9" width="11" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M7 9V6.8a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    plus: '<path d="M10 4.5v11M4.5 10h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    card: '<rect x="2.6" y="4.6" width="14.8" height="10.8" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M2.8 8.2h14.4" stroke="currentColor" stroke-width="2"/>',
    home: '<path d="M3.6 9.2 10 3.8l6.4 5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.4 8v7.6h3.4v-4.4h2.4v4.4h3.4V8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    vault: '<rect x="15" y="27" width="34" height="25" rx="6" fill="#fff"/><path d="M22 27v-5.5a10 10 0 0 1 20 0V27" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="38" r="3.6" fill="#2b5fd9"/><rect x="30.4" y="38" width="3.2" height="7" rx="1.6" fill="#2b5fd9"/>',
    check: '<path d="m19 33 9 9 17-19" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  const svg = (name, box = '0 0 20 20') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', box); s.setAttribute('aria-hidden', 'true'); s.innerHTML = SVG[name]; return s; };
  function el(tag, cls, ...kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
    return e;
  }
  function makeHost() {
    const host = document.createElement('vault-helper');
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style);
    (document.body || document.documentElement).append(host);
    return { host, root };
  }

  // ---------- the menu under a box ----------
  function focused() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }
  let menu = null; // { host, root, box, rows: [{ el, run }], sel }
  let dismissed = null; // the box whose menu was closed with Esc (it opens again on a click)
  let cache = null;    // { at, data }
  async function suggestions() {
    if (cache && Date.now() - cache.at < 15000) return cache.data;
    const data = await send({ type: 'vault-suggest' });
    cache = { at: Date.now(), data };
    return data;
  }
  function closeMenu() {
    if (!menu) return;
    menu.host.remove();
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    menu = null;
  }
  function place() {
    if (!menu) return;
    if (!menu.box.isConnected || !visible(menu.box)) return closeMenu();
    const r = menu.box.getBoundingClientRect();
    const card = menu.card;
    const h = card.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const up = below < h + 12 && r.top > below;
    card.classList.toggle('up', up);
    card.style.top = (up ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
    card.style.left = Math.max(8, Math.min(r.left, window.innerWidth - card.offsetWidth - 8)) + 'px';
  }
  function select(i) {
    if (!menu || !menu.rows.length) return;
    menu.sel = (i + menu.rows.length) % menu.rows.length;
    menu.rows.forEach((r, k) => r.el.setAttribute('aria-selected', String(k === menu.sel)));
    menu.rows[menu.sel].el.scrollIntoView({ block: 'nearest' });
  }
  function row(glyph, color, title, sub, run, mono, fixed) {
    const g = el('span', 'glyph', svg(glyph));
    g.style.setProperty('--g', color);
    const r = el('div', 'row', g, el('div', '', el('div', 'title' + (mono ? ' mono' : ''), title), sub ? el('div', 'sub', sub) : null));
    r.setAttribute('role', 'option');
    return { el: r, run, fixed: !!fixed }; // fixed rows stay while typing filters the others
  }

  async function openMenu(box) {
    const scope = scopeOf(box);
    const pw = isPw(box);
    const kind = pw ? pwKind(box, scope) : null;
    const signup = pw ? kind === 'new' : looksLikeSignup(scope) || inputsIn(scope).some((i) => isPw(i) && pwKind(i, scope) === 'new');
    const wrole = pw ? null : cardRole(box, scope) ? 'card' : addrRole(box) && addressForm(scope) && !scope.querySelector('input[type=password]') ? 'address' : null;
    const data = await suggestions();
    if (focused() !== box || dismissed === box) return; // the user moved on, or pressed Esc meanwhile
    if (!data || (data.state !== 'ok' && data.state !== 'locked')) return closeMenu(); // not connected, or Vault isn't running
    const parts = []; // [section title | null, rows]
    if (wrole && data.state === 'locked') {
      parts.push([null, [row('lock', '#6e6e73', 'Unlock Vault', wrole === 'card' ? 'to see your cards' : 'to see your addresses', () => send({ type: 'vault-unlock' }), false, true)]]);
    } else if (wrole) {
      const card = wrole === 'card';
      const list = (data.wallet || []).filter((w) => w.type === wrole);
      if (list.length) {
        parts.push([card ? 'Cards' : 'Addresses', list.map((w) => row(card ? 'card' : 'home', card ? '#1a3fa0' : '#0f8a7a', w.name, w.summary, async () => {
          const r = await send({ type: 'vault-wallet-fill', id: w.id });
          if (r) (card ? fillCard : fillAddress)(box, r);
        }))]);
      } else {
        parts.push([null, [row('plus', '#8e8e93', card ? 'Add a card to Vault' : 'Add an address to Vault', 'Vault fills it here next time', () => send({ type: 'vault-show', what: 'wallet' }), false, true)]]);
      }
    }
    if (!wrole && pw && kind === 'new') {
      const pass = strongPassword();
      parts.push(['Strong password', [row('key', '#1d8f47', pass, 'Vault saves it when you sign up', () => fillNewPassword(box, pass), true, true)]]);
    }
    if (!wrole && data.state === 'locked' && !(pw && kind === 'new')) {
      parts.push([null, [row('lock', '#6e6e73', 'Unlock Vault', 'to see your logins and email addresses', () => send({ type: 'vault-unlock' }), false, true)]]);
    }
    if (!wrole && data.state === 'ok') {
      const logins = data.logins || [];
      if (logins.length && !(pw && kind === 'new')) {
        parts.push(['Logins for ' + data.site, logins.map((l) => row('user', '#0a6cff', l.username || 'No user name', l.title, async () => {
          const r = await send({ type: 'vault-fill', id: l.id });
          if (r && r.username != null) fillLogin(box, r.username, r.password);
        }))]);
      }
      if (!pw && (signup || !logins.length)) {
        const priv = data.private || { modes: [] };
        const made = priv.modes.map((m) => {
          const rw = row('plus', '#0b8aa0', m.label, m.sub, async () => {
            rw.el.classList.add('busy');
            rw.el.querySelector('.sub').textContent = 'Making the address…';
            const r = await send({ type: 'vault-new-address', mode: m.mode, service: m.service });
            if (r && r.address) { setValue(box, r.address); cache = null; closeMenu(); } else if (rw.el.isConnected) {
              rw.el.classList.remove('busy');
              rw.el.querySelector('.sub').textContent = 'Couldn’t make one right now. Try again in Vault.';
            }
            return 'keep';
          }, false, true);
          return rw;
        });
        if (!priv.modes.length && priv.setup) made.push(row('plus', '#8e8e93', 'Throwaway address', 'Set up throwaway and hidden addresses in Vault', () => send({ type: 'vault-show', what: 'mail-setup' }), false, true));
        const own = (data.emails || []).map((a) => row('at', '#5856d6', a, 'Your email', () => { setValue(box, a); }));
        if (made.length || own.length) parts.push([signup ? 'Sign up with' : 'Email addresses', [...made, ...own]]);
      }
    }
    closeMenu();
    if (!parts.length) return;
    const { host, root } = makeHost();
    const card = el('div', 'card menu');
    card.setAttribute('role', 'listbox');
    card.setAttribute('aria-label', 'Vault');
    const rows = [];
    for (const [title, list] of parts) {
      if (title) card.append(el('div', 'sec', title));
      for (const r of list) { card.append(r.el); rows.push(r); }
    }
    card.append(el('div', 'foot', svg('lock'), 'Vault'));
    root.append(card);
    menu = { host, root, card, box, rows, sel: -1 };
    rows.forEach((r, i) => {
      r.el.addEventListener('mousedown', (e) => e.preventDefault()); // keep the focus in the page's box
      r.el.addEventListener('mousemove', () => { if (menu && menu.sel !== i) select(i); });
      r.el.addEventListener('click', (e) => { if (e.isTrusted) pick(r); });
    });
    card.addEventListener('mousedown', (e) => e.preventDefault());
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
  }
  async function pick(r) {
    const keep = await r.run();
    if (keep !== 'keep') closeMenu();
  }

  function candidate(t) {
    if (!(t instanceof HTMLInputElement) || !usable(t)) return false;
    if (t.type === 'password') pwSeen.add(t);
    if (isPw(t) || isUserBox(t)) return true;
    const scope = scopeOf(t);
    return !!cardRole(t, scope) || (!!addrRole(t) && addressForm(scope));
  }
  document.addEventListener('focusin', (e) => {
    const t = e.composedPath()[0];
    if (filling) return;
    if (!e.isTrusted || !candidate(t)) return closeMenu();
    if (menu && menu.box === t) return;
    if (dismissed === t) return;
    openMenu(t);
  }, true);
  document.addEventListener('mousedown', (e) => {
    const t = e.composedPath()[0];
    if (!e.isTrusted) return;
    if (menu && (t === menu.host || e.composedPath().includes(menu.host))) return;
    // A click on the box that already has the focus (no focusin comes): open the menu again.
    if (t === focused() && !menu && candidate(t)) { dismissed = null; openMenu(t); return; }
    if (dismissed && t !== dismissed) dismissed = null;
    if (menu && menu.box !== t) closeMenu();
  }, true);
  document.addEventListener('focusout', (e) => {
    if (menu && e.composedPath()[0] === menu.box) setTimeout(() => { if (menu && document.activeElement !== menu.box) closeMenu(); }, 120);
  }, true);
  document.addEventListener('input', (e) => {
    if (!menu || e.composedPath()[0] !== menu.box || !e.isTrusted) return;
    // Typing filters the email and login rows to what starts the same way; nothing left closes the menu.
    const v = menu.box.value.trim().toLowerCase();
    let shown = 0;
    for (const r of menu.rows) {
      const t = r.el.querySelector('.title').textContent.toLowerCase();
      const hide = !!v && !r.fixed && !t.startsWith(v);
      r.el.hidden = hide;
      if (!hide) shown++;
    }
    if (!shown || (v && isPw(menu.box) && !menu.rows.some((r) => r.fixed))) closeMenu();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    const t = e.composedPath()[0];
    if (menu && t === menu.box) {
      const vis = menu.rows.map((r, i) => (r.el.hidden ? -1 : i)).filter((i) => i >= 0);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!vis.length) return;
        e.preventDefault(); e.stopPropagation();
        const at = vis.indexOf(menu.sel);
        const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : vis.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : vis.length - 1)) % vis.length;
        select(vis[next]);
        return;
      }
      if (e.key === 'Enter' && menu.sel >= 0 && !menu.rows[menu.sel].el.hidden) { e.preventDefault(); e.stopPropagation(); pick(menu.rows[menu.sel]); return; }
      if (e.key === 'Escape') { e.stopPropagation(); dismissed = menu.box; closeMenu(); return; }
    }
    if (e.key === 'Escape' && !menu && t instanceof HTMLInputElement) dismissed = t; // before the menu showed up
    if (e.key === 'Enter' && t instanceof HTMLInputElement) setTimeout(() => capture(scopeOf(t)), 0);
  }, true);

  // ---------- after a form is sent: offer to save ----------
  let watching = null;
  let leaving = false; // the page is going away: a sent form leaves with it, which proves nothing
  const stopWatching = () => { leaving = true; clearInterval(watching); };
  window.addEventListener('beforeunload', stopWatching);
  window.addEventListener('pagehide', stopWatching);
  window.addEventListener('pageshow', () => { leaving = false; });
  function capture(scope) {
    if (!scope) return;
    const all = [...scope.querySelectorAll('input')];
    const pws = all.filter((i) => isPw(i) && i.value);
    const user = all.find((i) => isUserBox(i) && i.value.trim());
    const username = user ? user.value.trim() : '';
    if (!pws.length) { if (username) send({ type: 'vault-step-user', username }); return; } // a first step: email now, password next
    const kinds = pws.map((p) => pwKind(p, scope));
    const fresh = pws.filter((_, i) => kinds[i] === 'new');
    const cur = pws.filter((_, i) => kinds[i] === 'current');
    let password, kind;
    if (fresh.length) {
      password = fresh[0].value;
      if (fresh.some((p) => p.value !== password)) return; // the confirmation doesn't match: the site will say so
      kind = cur.length ? 'change' : 'signup';
    } else { password = cur[0].value; kind = 'login'; }
    send({ type: 'vault-captured', username, password, kind });
    // The site took it once the form is gone (or the page changed, which the next page reports).
    const box = fresh[0] || cur[0];
    const typed = box.value;
    clearInterval(watching);
    let n = 0;
    watching = setInterval(() => {
      n++;
      if (leaving) return clearInterval(watching);
      if (!box.isConnected || !visible(box) || box.value !== typed) { clearInterval(watching); send({ type: 'vault-form-gone' }); }
      else if (n > 20) clearInterval(watching);
    }, 500);
  }
  document.addEventListener('submit', (e) => { if (e.target instanceof HTMLFormElement) capture(e.target); }, true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const b = e.composedPath()[0] instanceof Element && e.composedPath()[0].closest('button,input[type=submit],input[type=button],[role=button],a');
    if (!b || (menu && e.composedPath().includes(menu.host))) return;
    const label = (b.textContent || b.value || b.getAttribute('aria-label') || '').trim().toLowerCase();
    if (b.type === 'submit' || /sign|log|continue|next|create|register|join|submit|save|update|change|done|start|войд|вход|регист|напред|продълж/.test(label)) {
      const scope = b.form || scopeOf(b);
      if (scope && scope.querySelector('input')) setTimeout(() => capture(scope), 0);
    }
  }, true);

  // ---------- the save banner (top frame only) ----------
  let banner = null;
  function closeBanner(now) {
    if (!banner) return;
    const b = banner;
    banner = null;
    if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) return b.host.remove();
    b.card.classList.add('out');
    setTimeout(() => b.host.remove(), 200);
  }
  function showBanner(o) {
    closeBanner(true);
    const { host, root } = makeHost();
    const card = el('div', 'card banner');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Vault');
    const app = el('div', 'app', svg('vault', '0 0 64 64'));
    const title = el('div', 'b-title');
    const sub = el('div', 'b-sub');
    const actions = el('div', 'actions');
    card.append(app, title, sub, actions);
    root.append(card);
    banner = { host, card };
    const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', (e) => { if (e.isTrusted) fn(); }); return b; };
    const answer = async (action) => {
      if (action !== 'save') { send({ type: 'vault-answer', action }); return closeBanner(); }
      actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const r = await send({ type: 'vault-answer', action: 'save' });
      if (r && r.ok) return done(r.title);
      if (r && r.locked) {
        sub.textContent = 'Unlock Vault and it saves right away.';
        actions.replaceChildren(el('span', 'grow'), button('Not Now', '', () => answer('not-now')), button('Unlock Vault', 'primary', () => send({ type: 'vault-unlock' })));
        return;
      }
      sub.textContent = 'Vault couldn’t save it. Is Vault open?';
      actions.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    };
    const done = (name) => {
      app.classList.add('ok');
      app.replaceChildren(svg('check', '0 0 64 64'));
      title.textContent = o.update ? 'Password updated in Vault' : 'Saved to Vault';
      sub.textContent = name || o.site;
      actions.remove();
      setTimeout(() => closeBanner(), 2600);
    };
    banner.done = done;
    title.textContent = o.update ? `Update the password for ${o.site}?` : `Save this login for ${o.site}?`;
    sub.textContent = (o.username || 'No user name') + (o.update ? ' · the old one stays in its history' : ' · ••••••••');
    actions.append(
      o.update ? el('span', 'grow') : button('Never for This Site', 'link grow', () => answer('never')),
      button('Not Now', '', () => answer('not-now')),
      button(o.update ? 'Update' : 'Save', 'primary', () => answer('save')));
    if (o.locked) sub.textContent = (o.username || 'No user name') + ' · Vault is locked';
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!TOP || !msg || typeof msg !== 'object') return;
    if (msg.type === 'vault-offer') showBanner(msg);
    if (msg.type === 'vault-saved' && banner && banner.done) banner.done(msg.title);
    if (msg.type === 'vault-offer-gone') closeBanner();
  });
  // A new page: maybe the sign-in on the page before worked, and there's a login to offer.
  if (TOP) send({ type: 'vault-page' }).then((o) => { if (o && o.offer) showBanner(o.offer); });
})();
