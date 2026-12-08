'use strict';
// Does this version open a vault that another version made, and can that version still open it afterwards?
//   VAULT_EXISTING = folder for the files
//   VAULT_EXISTING_DO = make   this version makes a vault full of made-up data and leaves a copy of its files
//                       open   this version opens a copy of those files, checks everything, changes one
//                              account and leaves the result in the folder's "changed" subfolder
// Always in a throw-away data folder. Never point it at a real vault.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const createDriver = require('./driver');

const FILES = ['vault.json', 'vault.json.bak', 'mail.vault', 'settings.json'];
const PRF = Buffer.alloc(32, 7); // what a made-up passkey answers
const PASSKEY = 'existing-vault-test-passkey';

module.exports = async function existingVault(ctx) {
  const { app, win, test } = ctx;
  const dir = process.env.VAULT_EXISTING;
  const doing = process.env.VAULT_EXISTING_DO;
  const VF = require(path.join(app.getAppPath(), 'vaultfile'));
  const d = createDriver(ctx);
  const { page, wait } = d;
  const here = (f) => path.join(app.getPath('userData'), f);
  let bad = 0;
  const check = (name, ok, more) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !more ? '' : '  — ' + more}`); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const messages = () => test.getMail()._store.list().map((m) => ({ ...m }));
  const leave = (to) => {
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(to, { recursive: true });
    for (const f of FILES) if (fs.existsSync(here(f))) fs.copyFileSync(here(f), path.join(to, f));
  };
  // The shape of the file: names, order, sizes and settings of everything in it, without the random parts.
  const shape = (v) => (Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => [k, k === 'data' ? 'DATA' : shape(x)]) : typeof v === 'string' && /^[A-Za-z0-9+/]{16,}=*$/.test(v) ? `${Buffer.from(v, 'base64').length} bytes` : typeof v === 'number' && v > 1e12 ? 'time' : v);
  const fileShape = (f) => shape(JSON.parse(fs.readFileSync(f, 'utf8')));

  try {
    if (doing === 'make') {
      await d.start();
      await page.click('Steam'); await page.key('Ctrl+d'); await wait(200);
      await page.click('GitHub'); await page.click('Edit'); await page.type('#f-pw', 'a-Newer-gh-pass-1'); await page.type('.notes-edit textarea', 'бележка "с кавички" 😀\nsecond line'); await page.click('Done'); await wait(250);
      await page.click('Discord'); await page.click('Edit'); await page.click('Delete Account'); await wait(80); await page.click('#alertOk'); await wait(300);
      await page.click('#view-wallet'); await wait(80); await page.click('New Card'); await wait(80); await page.type('#w-name', 'Work Visa'); await page.type('#w-number', '4111111111111111'); await page.type('#w-exp', '08/29'); await page.type('#w-cvc', '123'); await page.click('#w-done'); await wait(300);
      const made = test.passkeyRequest({ op: 'create', origin: 'https://www.shop.example', requestId: 'r', browser: 'Edge', options: { rp: { id: 'shop.example', name: 'Shop' }, user: { id: 'dXNlcjE', name: 'ana@example.com', displayName: 'Ana' }, challenge: 'A'.repeat(43), pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } });
      await wait(800); await d.on(test.getPrompt).click('#pGo'); await made;
      await page.run("await mailApi('set-temp', true);");
      test.getMail()._store.add([{ id: 'm1', addrId: 'a1', from: { name: 'Site', address: 'no-reply@site.test' }, subject: 'Код 482913', to: [], date: 1, receivedAt: 1, text: 'текст', html: '', code: '482913', snippet: '', seen: false, attachments: [] }]);
      // a passkey that unlocks Vault, wrapped by this version's own code
      const f = JSON.parse(fs.readFileSync(here('vault.json'), 'utf8'));
      f.keys.passkeys = [VF.passkeyEntry({ id: PASSKEY, name: 'My phone', transports: ['hybrid'], salt: crypto.randomBytes(32), prf: Buffer.from(PRF), K: test.getSession().key })];
      fs.writeFileSync(here('vault.json'), JSON.stringify(f));
      await page.run('await persist();'); await wait(200);
      leave(dir);
      fs.writeFileSync(path.join(dir, 'expected.json'), JSON.stringify({ madeBy: app.getVersion(), payload: d.payload(), mail: messages() }));
      const { items, passkeys, ui } = d.payload();
      check('made a vault to open later', items.length === 10 && passkeys.length === 1 && ui.wallet.length === 1 && messages().length === 1, JSON.stringify({ items: items.length }));
    } else {
      const want = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
      for (const f of FILES) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), here(f));
      const original = fs.readFileSync(here('vault.json'), 'utf8');
      await d.start({ accounts: false });
      check('it shows the lock screen, not the welcome tour', (await page.text('#lockTitle')) === 'Vault is locked' && (await page.get("document.getElementById('welcome').hidden")));
      await page.type('#pw1', 'wrong password'); await page.click('#unlockGo'); await page.until("document.getElementById('lockError').textContent.length > 0");
      check('a wrong password is refused and the file stays untouched', fs.readFileSync(here('vault.json'), 'utf8') === original);
      await d.unlock();
      check('opening it alone changes nothing in the file', fs.readFileSync(here('vault.json'), 'utf8') === original);
      check('every account, password, history, note, passkey, card and setting is there', same(d.payload(), want.payload));
      check('the window has exactly those accounts', same((await page.get('state.items')).map((x) => x.id).sort(), want.payload.items.map((x) => x.id).sort()));
      check('the stored mail opens', same(messages(), want.mail));
      await d.lock();
      const byPasskey = await page.run(`return vault.unlockPasskey(${JSON.stringify(PASSKEY)}, ${JSON.stringify(PRF.toString('base64'))});`);
      check('the passkey that unlocked it still does', byPasskey.ok === true && byPasskey.items.length === want.payload.items.length, JSON.stringify(byPasskey).slice(0, 100));
      // (unlocked behind the window's back: it starts over and finds the vault open)
      win.webContents.reload(); await page.until("!document.getElementById('app').hidden"); await wait(400);
      await d.lock(); await d.unlock();
      await page.click('PayPal'); await page.click('Edit'); await page.type('#f-pw', 'changed-by-' + Date.now()); await page.click('Done'); await wait(300);
      check('after a save the file has the same form (fields, order, sizes, scrypt settings)', same(fileShape(here('vault.json')), shape(JSON.parse(original))));
      check('the version before the save is kept as vault.json.bak', fs.readFileSync(here('vault.json.bak'), 'utf8') === original);
      const now = d.payload();
      const other = (p) => ({ ...p, items: p.items.filter((x) => x.title !== 'PayPal') });
      check('the save changed that one account and nothing else', same(other(now), other(want.payload)) && now.items.find((x) => x.title === 'PayPal').history[0].value === want.payload.items.find((x) => x.title === 'PayPal').password);
      leave(path.join(dir, 'changed'));
      fs.writeFileSync(path.join(dir, 'changed', 'expected.json'), JSON.stringify({ madeBy: app.getVersion(), payload: now, mail: messages() }));
    }
  } catch (e) { check('the test stopped', false, e.stack); }
  check('no errors in the window', !d.errors.length, d.errors.join(' | '));
  console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
  win.hide();
  try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  app.exit(bad ? 1 : 0);
};
