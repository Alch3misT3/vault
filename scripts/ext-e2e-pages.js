'use strict';
// Real-browser check of the in-page helper (browser-extension/autofill.js), part of ext-e2e.js.
// A small shop runs on this PC at https://shop.test (a throw-away certificate; the test browser maps
// shop.test to 127.0.0.1 and accepts it). Every click and key press is a real input event from the
// browser (DevTools Input domain), so the helper sees them exactly as it would see a person's.
//   sign-up: the email menu (your addresses), a strong password, then "Save this login?" → Save
//   login:   the menu offers the saved login and fills it; a wrong password offers nothing;
//            a new password offers "Update the password?" → Update (the old one goes to the history)
//   locked:  the menu offers "Unlock Vault"

const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const OPENSSL = ['openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\Git\\ucrt64\\bin\\openssl.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe'];

// A certificate for shop.test, made for this run only.
function makeCert(dir) {
  const key = path.join(dir, 'shop.key');
  const crt = path.join(dir, 'shop.crt');
  for (const exe of OPENSSL) {
    try {
      execFileSync(exe, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1',
        '-subj', '/CN=shop.test', '-addext', 'subjectAltName=DNS:shop.test'], { stdio: 'ignore', timeout: 20000 });
      return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
    } catch {}
  }
  return null;
}

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px system-ui,sans-serif;margin:60px auto;width:360px;color:#222}label{display:block;margin:14px 0 4px}
input{width:100%;box-sizing:border-box;padding:9px 10px;font:inherit;border:1px solid #bbb;border-radius:6px}
button{margin-top:18px;padding:9px 16px;font:inherit;border:0;border-radius:6px;background:#2a6;color:#fff}.err{color:#c00}</style></head><body>${body}</body></html>`;
const SIGNUP = page('Create your account · Shop', `<h1>Create your account</h1><form method="post" action="/signup">
  <label for="email">Email</label><input id="email" type="email" name="email" autocomplete="email">
  <label for="pw">Password</label><input id="pw" type="password" name="password" autocomplete="new-password">
  <label for="pw2">Confirm password</label><input id="pw2" type="password" name="confirm">
  <button id="go">Create account</button></form>`);
const LOGIN = (err) => page('Sign in · Shop', `<h1>Sign in</h1>${err ? '<p class="err" id="err">That password isn’t right.</p>' : ''}<form method="post" action="/login">
  <input id="email" type="email" name="email" placeholder="Email">
  <input id="pw" type="password" name="password" placeholder="Password" style="margin-top:10px">
  <button id="go">Sign in</button></form>`);
const CHECKOUT = page('Checkout · Shop', `<h1>Checkout</h1><form method="post" action="/paid">
  <h2>Shipping address</h2>
  <label for="first">First name</label><input id="first" name="first_name">
  <label for="last">Last name</label><input id="last" name="last_name">
  <label for="street">Address</label><input id="street" name="address1" autocomplete="shipping address-line1">
  <label for="city">City</label><input id="city" name="city">
  <label for="zip">ZIP / Postal code</label><input id="zip" name="zip">
  <label for="country">Country</label><select id="country" name="country"><option value="">Choose…</option><option value="DE">Germany</option><option value="BG">Bulgaria</option><option value="US">United States</option></select>
  <label for="phone">Phone</label><input id="phone" name="phone" type="tel">
  <h2>Payment</h2>
  <label for="ccname">Name on card</label><input id="ccname" autocomplete="cc-name">
  <label for="ccnum">Card number</label><input id="ccnum" autocomplete="cc-number" inputmode="numeric">
  <label for="ccmm">Expiry month</label><select id="ccmm" autocomplete="cc-exp-month"><option value="">MM</option>${Array.from({ length: 12 }, (_, i) => `<option>${String(i + 1).padStart(2, '0')}</option>`).join('')}</select>
  <label for="ccyy">Expiry year</label><select id="ccyy" autocomplete="cc-exp-year"><option value="">YYYY</option>${Array.from({ length: 10 }, (_, i) => `<option>${2026 + i}</option>`).join('')}</select>
  <label for="cvc">Security code</label><input id="cvc" autocomplete="cc-csc">
  <button id="pay">Pay</button></form>`);
const DONE = (t) => page(t, `<h1 id="done">${t}</h1><p>You’re in.</p>`);

function startShop(tls) {
  const server = https.createServer(tls, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const f = Object.fromEntries(new URLSearchParams(body));
      const html = (h) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(h); };
      const go = (to) => { res.writeHead(303, { location: to }); res.end(); };
      if (req.url === '/signup' && req.method === 'POST') return go('/welcome');
      if (req.url === '/login' && req.method === 'POST') return f.password === 'wrong-pass' ? html(LOGIN(true)) : go('/home');
      if (req.url === '/signup') return html(SIGNUP);
      if (req.url === '/login') return html(LOGIN(false));
      if (req.url === '/welcome') return html(DONE('Welcome to Shop'));
      if (req.url === '/home') return html(DONE('Your orders'));
      if (req.url === '/checkout') return html(CHECKOUT);
      res.writeHead(404); res.end();
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// Browser flags the shop needs; the shop itself starts in run().
let shop = null;
async function prepare() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-shop-'));
  const tls = makeCert(dir);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  if (!tls) return { flags: [], ok: false };
  shop = await startShop(tls);
  return { flags: ['--host-resolver-rules=MAP shop.test 127.0.0.1', '--ignore-certificate-errors'], ok: true, origin: `https://shop.test:${shop.address().port}` };
}

async function run(o) {
  try { return await steps(o); } finally {
    // the test account goes, whatever happened
    await o.js("(async () => { if (!window.__vaultState.items.some((x) => x.title === 'shop.test')) return; window.__vaultState.items = window.__vaultState.items.filter((x) => x.title !== 'shop.test'); await persist(); render(); })()").catch(() => {});
  }
}
async function steps({ pg, sw, origin, check, wait, js, waitFor, master, relock }) {
  const send = pg.send;
  // The extension's own world in the page, to ask its background the way the helper does (diagnostics).
  const worlds = [];
  pg.ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method === 'Runtime.executionContextCreated' && d.params.context.auxData && d.params.context.auxData.type === 'isolated') worlds.push(d.params.context); });
  async function diag() {
    const ctx = worlds.filter((c) => /Vault/.test(c.name)).pop();
    if (!ctx) return 'no extension world';
    const id = await js("(window.__vaultState.items.find((x) => x.title === 'shop.test') || {}).id");
    const r = await send('Runtime.evaluate', { contextId: ctx.id, awaitPromise: true, returnByValue: true,
      expression: `chrome.runtime.sendMessage({ type: 'vault-fill', id: ${JSON.stringify(id)} }).then((r) => JSON.stringify(r && Object.keys(r)), (e) => 'error ' + e.message)` });
    return r.result && r.result.result ? r.result.result.value : JSON.stringify(r);
  }
  // The helper's menu and banner live in a closed shadow root: read them through DevTools (pierce).
  async function helperNodes() {
    const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
    const out = [];
    const walk = (n, inside) => {
      if (!n) return;
      if (n.nodeName === 'VAULT-HELPER') inside = true;
      if (inside) out.push(n);
      for (const c of n.children || []) walk(c, inside);
      for (const s of n.shadowRoots || []) walk(s, inside);
    };
    walk(doc.result && doc.result.root, false);
    return out;
  }
  const textOf = (n) => (n.nodeType === 3 ? n.nodeValue : n.nodeName === 'STYLE' ? '' : (n.children || []).concat(n.shadowRoots || []).map(textOf).join(' '));
  const cls = (n) => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : ''; };
  async function helperText() {
    const nodes = await helperNodes();
    const top = nodes.find((n) => n.nodeName === 'VAULT-HELPER');
    return top ? textOf(top).replace(/\s+/g, ' ').trim() : '';
  }
  const helperHas = async (re, ms = 6000) => { const t = Date.now(); let s = ''; while (Date.now() - t < ms) { s = await helperText(); if (re.test(s)) return true; await wait(150); } return false; };
  // Where a node is on screen (works inside the closed shadow root, through DevTools).
  async function centerOf(n) {
    const obj = await send('DOM.resolveNode', { backendNodeId: n.backendNodeId });
    const id = obj.result && obj.result.object && obj.result.object.objectId;
    if (!id) return null;
    const r = await send('Runtime.callFunctionOn', { objectId: id, returnByValue: true,
      functionDeclaration: 'function () { const r = this.getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; }' });
    return r.result && r.result.result ? r.result.result.value : null;
  }
  // Click the helper row (or button) whose text matches (waits a moment for it to appear).
  async function clickHelper(re, kind = 'row') {
    for (let i = 0; i < 20; i++) {
      const nodes = await helperNodes();
      const n = nodes.find((x) => (kind === 'row' ? /\brow\b/.test(cls(x)) : x.nodeName === 'BUTTON') && re.test(textOf(x).trim()));
      const at = n && (await centerOf(n));
      if (at) { await mouse(at[0], at[1]); return true; }
      await wait(150);
    }
    return false;
  }
  async function mouse(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async function clickEl(sel) {
    const r = await pg.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await wait(120);
    await mouse(r[0], r[1]);
  }
  const typeText = (text) => send('Input.insertText', { text });
  const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: code === 'Escape' ? 27 : 13 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: code === 'Escape' ? 27 : 13 }); };
  const val = (sel) => pg.evaluate(`document.querySelector(${JSON.stringify(sel)}).value`);
  async function open(p) {
    await send('Page.navigate', { url: origin + p });
    await pg.until(`location.pathname === ${JSON.stringify(p)} && document.readyState === 'complete' && !!document.querySelector('h1')`, 10000);
    await wait(500); // the helper starts once the page is idle
  }
  const items = () => js("JSON.stringify(window.__vaultState.items.filter((x) => x.title === 'shop.test'))").then((s) => JSON.parse(s || '[]'));
  const shot = (n) => pg.shot(n);

  // ---- sign-up ----
  await open('/signup');
  await clickEl('#email');
  const emails = await helperHas(/Sign up with .*@.*Your email/);
  check('[page] sign-up: clicking Email offers your own email addresses', emails, await helperText());
  await shot('60-ext-signup-emails');
  await clickHelper(/Your email/);
  const email = await val('#email');
  check('[page] sign-up: picking one fills the Email box', /^[^@\s]+@[^@\s]+$/.test(email), email);
  await clickEl('#pw');
  check('[page] sign-up: the password box offers a strong password', await helperHas(/Strong password [a-z0-9A-Z]{6}-[a-z0-9A-Z]{6}-[a-z0-9A-Z]{6}/), await helperText());
  await shot('61-ext-signup-password');
  await clickHelper(/Strong password|Vault saves it/);
  const pw = await val('#pw');
  check('[page] sign-up: it fills the password and its confirmation', /^[a-zA-Z0-9]{6}-[a-zA-Z0-9]{6}-[a-zA-Z0-9]{6}$/.test(pw) && (await val('#pw2')) === pw, pw.length + ' chars');
  await clickEl('#go');
  await pg.until("location.pathname === '/welcome'", 10000);
  const offered = await helperHas(/Save this login for shop\.test\?/, 8000);
  check('[page] after signing up, the next page asks to save the login', offered, await helperText());
  check('[page] the offer shows the user name, never the password', offered && (await helperText()).includes(email) && !(await helperText()).includes(pw));
  await shot('62-ext-save-offer');
  await clickHelper(/^Save$/, 'button');
  const saved = await waitFor(`window.__vaultState.items.some((x) => x.title === 'shop.test' && x.username === ${JSON.stringify(email)} && x.password === ${JSON.stringify(pw)})`, 8000);
  check('[page] Save puts the account in Vault (site, user name, password)', saved);
  check('[page] the banner confirms it', await helperHas(/Saved to Vault/));
  await shot('63-ext-saved');
  const acct = (await items())[0] || {};
  check('[page] the saved account opens the site', acct.website === origin, acct.website);

  // ---- sign in ----
  await open('/login');
  await clickEl('#email');
  check('[page] sign-in: clicking Email offers the saved login', await helperHas(new RegExp('Logins for shop\\.test .*' + email.replace(/[.+]/g, '\\$&'))), await helperText());
  await shot('64-ext-login-menu');
  await clickHelper(new RegExp(email.replace(/[.+]/g, '\\$&')));
  const filled = await pg.until(`document.getElementById('email').value === ${JSON.stringify(email)} && document.getElementById('pw').value === ${JSON.stringify(pw)}`, 5000);
  await wait(300);
  check('[page] after filling, no menu covers the Sign In button', !/Logins for|Strong password/.test(await helperText()), await helperText());
  check('[page] sign-in: picking it fills the user name and password', filled, filled ? '' : JSON.stringify([await val('#email'), (await val('#pw')).length, await diag()]));
  // a wrong password: the site says no, Vault offers nothing
  await pg.evaluate("document.getElementById('pw').value = ''");
  await clickEl('#pw');
  await typeText('wrong-pass');
  await clickEl('#go');
  await pg.until("!!document.getElementById('err')", 10000);
  await wait(2500);
  check('[page] a sign-in the site turned down is not offered', !/Save this login|Update the password/.test(await helperText()), await helperText());
  // a new password (changed on another device, say): offer to update
  await pg.evaluate("document.getElementById('email').value = ''; document.getElementById('pw').value = ''");
  await clickEl('#email');
  await helperHas(/Logins for/);
  await typeText(email);
  await key('Escape', 'Escape'); // the menu covers the password box; a person closes it (or uses Tab)
  check('[page] Esc closes the menu', await pg.until('true', 300) && !/Logins for/.test(await helperText()));
  await clickEl('#pw');
  await typeText('Shop-New-pass-9');
  await clickEl('#go');
  await pg.until("location.pathname === '/home'", 10000);
  const upd = await helperHas(/Update the password for shop\.test\?/, 8000);
  check('[page] a new password for a saved account asks to update it', upd, upd ? '' : await sw.evaluate("chrome.storage.session.get(null).then((o) => JSON.stringify(Object.entries(o).map(([k, v]) => [k, v.username, (v.password || '').length, v.kind, v.shown, v.url])))"));
  await shot('65-ext-update-offer');
  await clickHelper(/^Update$/, 'button');
  const updated = await waitFor(`(() => { const x = window.__vaultState.items.find((i) => i.title === 'shop.test'); return x && x.password === 'Shop-New-pass-9' && x.history && x.history[0].value === ${JSON.stringify(pw)}; })()`, 8000);
  check('[page] Update saves it and keeps the old one in the history', updated);
  // the same login again: nothing to ask
  await open('/login');
  await clickEl('#email');
  await helperHas(/Logins for/);
  await clickHelper(new RegExp(email.replace(/[.+]/g, '\\$&')));
  await pg.until("document.getElementById('pw').value === 'Shop-New-pass-9'", 5000);
  await clickEl('#go');
  check('[page] the filled login signs in', await pg.until("location.pathname === '/home'", 10000));
  await wait(2000);
  check('[page] a login Vault already has is not offered again', !/Save this login|Update the password/.test(await helperText()), await helperText());

  // ---- checkout: addresses and cards from the Wallet ----
  await open('/checkout');
  await clickEl('#street');
  const addrMenu = await helperHas(/Addresses .*Home .*Work 2/);
  check('[page] checkout: clicking Address offers your addresses by name', addrMenu, await helperText());
  await shot('67-ext-checkout-addresses');
  await clickHelper(/^.*Work 2/);
  const addr = await pg.until("document.getElementById('street').value === '5 Rakovski St' && document.getElementById('city').value === 'Plovdiv' && document.getElementById('zip').value === '4000' && document.getElementById('country').value === 'BG' && document.getElementById('first').value === 'Ana' && document.getElementById('last').value === 'Petrova' && document.getElementById('phone').value === '+359 32 000 000'", 5000);
  check('[page] checkout: picking one fills every line (names split, country picked in the list)', addr, addr ? '' : await pg.evaluate("JSON.stringify(['first','last','street','city','zip','country','phone'].map((i) => document.getElementById(i).value))"));
  await clickEl('#ccnum');
  const cardMenu = await helperHas(/Cards .*Work 1 .*Visa •••• 1111/);
  check('[page] checkout: clicking Card number offers your cards (last 4 digits only)', cardMenu && !(await helperText()).includes('4111 1111'), await helperText());
  await shot('68-ext-checkout-cards');
  await clickHelper(/Work 1/);
  const card = await pg.until("document.getElementById('ccnum').value === '4111111111111111' && document.getElementById('ccname').value === 'Ana Petrova' && document.getElementById('ccmm').value === '08' && document.getElementById('ccyy').value === '2029' && document.getElementById('cvc').value === '123'", 5000);
  check('[page] checkout: picking a card fills number, name, expiry and code', card, card ? '' : await pg.evaluate("JSON.stringify(['ccname','ccnum','ccmm','ccyy','cvc'].map((i) => (document.getElementById(i).value || '').replace(/\d(?=\d{4})/g, '*')))"));
  await wait(300);
  await shot('69-ext-checkout-filled');

  // ---- locked ----
  await relock();
  await open('/login');
  await clickEl('#email');
  check('[page] Vault locked: the menu offers to unlock it', await helperHas(/Unlock Vault/), await helperText());
  await shot('66-ext-locked-menu');
  await sw.evaluate(`VaultClient.rpc('unlock', { password: ${JSON.stringify(master)} }).then((r) => r.ok)`);
  await waitFor("!document.getElementById('app').hidden");

  // clean up: the test account goes
  await js("(async () => { window.__vaultState.items = window.__vaultState.items.filter((x) => x.title !== 'shop.test'); await persist(); render(); })()");
  return ['Shop-New-pass-9', pw];
}

function stop() { if (shop) { shop.close(); shop = null; } }

module.exports = { prepare, run, stop };
