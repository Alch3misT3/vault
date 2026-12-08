'use strict';
// Things that once went wrong (or nearly did), each checked the way a person would run into it.
// Every probe starts from the same vault of 10 imported accounts and cleans up after itself.

const fs = require('fs');
const path = require('path');
const createDriver = require('./driver');

module.exports = async function probes(ctx) {
  const { app, win, test } = ctx;
  const d = createDriver(ctx);
  const { page, wait } = d;
  const only = process.env.VAULT_PROBE;
  let bad = 0; let ran = 0;
  const item = (title) => d.payload().items.find((x) => x.title === title);
  const userData = (f) => path.join(app.getPath('userData'), f);

  async function probe(name, fn) {
    if (only && !name.includes(only)) return;
    ran++;
    try { await fn(); console.log('PASS  ' + name); } catch (e) { bad++; console.log('FAIL  ' + name + '  — ' + e.message); }
    // back to a quiet screen for the next one
    for (let i = 0; i < 4 && (await page.get("!document.getElementById('app').hidden && (!!document.querySelector('dialog[open]') || state.mode !== 'view')")); i++) {
      await page.run("const d = document.querySelector('dialog[open]'); if (d) d.close(document.getElementById('alert').open ? 'ok' : ''); else (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
      await wait(120);
    }
    if (!(await page.get("document.getElementById('app').hidden"))) await page.click('#view-all');
    await wait(150);
  }
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  const startEditing = async (title, notes) => {
    await page.click(title); await page.click('Edit');
    await page.type('.notes-edit textarea', notes);
  };
  const stillEditing = async (notes) => (await page.get("document.querySelector('.notes-edit textarea') && document.querySelector('.notes-edit textarea').value")) === notes;

  try {
    await d.start();

    await probe('edits survive starring another account from its right-click menu', async () => {
      await startEditing('GitHub', 'half-written note');
      await page.rightClick('Steam'); await page.click('Add to Favorites'); await wait(250);
      expect(item('Steam').favorite === true, 'Steam was not starred');
      expect(await stillEditing('half-written note'), 'the half-written note is gone');
      await page.key('Ctrl+s'); await wait(250);
      expect(item('GitHub').notes === 'half-written note', 'the note was not saved');
    });

    await probe('edits survive starring the same account from its right-click menu', async () => {
      await startEditing('Riot Games', 'typed while starring');
      await page.rightClick('Riot Games'); await page.click('Add to Favorites'); await wait(250);
      expect(await stillEditing('typed while starring'), 'the typed note is gone');
      await page.key('Ctrl+s'); await wait(250);
      expect(item('Riot Games').notes === 'typed while starring' && item('Riot Games').favorite === true, 'note or star was lost: ' + JSON.stringify(item('Riot Games')));
    });

    await probe('“Discard changes?” → Cancel really keeps the edits (right-click → Edit on another account)', async () => {
      await startEditing('GitHub', 'do not lose me');
      await page.rightClick('Steam'); await page.click('Edit'); await wait(200);
      expect(await page.get("document.getElementById('alert').open"), 'it did not ask');
      await page.click('Cancel'); await wait(250);
      expect(await stillEditing('do not lose me'), 'Cancel threw the edits away');
    });

    await probe('edits survive deleting another account from its right-click menu', async () => {
      await startEditing('GitHub', 'still here');
      await page.rightClick('Supabase'); await page.click('Delete…'); await wait(150);
      await page.click('#alertOk'); await wait(300);
      expect(item('Supabase').deletedAt, 'Supabase was not deleted');
      expect(await stillEditing('still here'), 'the edits are gone');
      await page.key('Ctrl+s'); await wait(250);
      expect(item('GitHub').notes === 'still here', 'the edits were not saved');
    });

    await probe('the change queue never mixes two accounts’ password histories', async () => {
      // two weak passwords, so Security has a queue
      for (const [t, pw] of [['Discord', 'Summer2024!'], ['PayPal', 'Winter2023!']]) {
        await page.click(t); await page.click('Edit'); await page.type('#f-pw', pw); await page.key('Ctrl+s'); await wait(250);
      }
      await page.click('#view-security'); await wait(200);
      const order = await page.get("[...document.querySelectorAll('#list .row .row-title')].map((x) => x.textContent)");
      const other = order[0] === 'PayPal' ? 'Discord' : 'PayPal'; // not the one the queue starts with
      await page.click(other); await page.click('Edit'); await page.type('.notes-edit textarea', 'edited during the queue');
      await page.click('#queueGo'); await wait(300);
      if (await page.get("document.getElementById('alert').open")) { await page.click('Cancel'); await wait(200); }
      const mine = item(other).history.map((x) => x.value);
      await page.key('Ctrl+s'); await wait(300);
      const now = (item(other).history || []).map((x) => x.value);
      expect(JSON.stringify(now) === JSON.stringify(mine), `${other} got another account's password in its history: ${JSON.stringify(now)}`);
      expect(item(other).notes === 'edited during the queue', 'the edits were lost');
    });

    await probe('a password saved from the browser survives an open edit of that account', async () => {
      await startEditing('Cloudflare', 'note typed meanwhile');
      const id = item('Cloudflare').id;
      const before = item('Cloudflare').password;
      win.webContents.send('browser-save', 'probe', { id, host: 'dash.cloudflare.com', origin: 'https://dash.cloudflare.com', username: 'admin@example.com', password: 'New-from-site-1', browser: 'Edge' });
      await wait(400);
      expect(item('Cloudflare').password === 'New-from-site-1', 'the browser save itself failed');
      await page.key('Ctrl+s'); await wait(300);
      const now = item('Cloudflare');
      expect(now.password === 'New-from-site-1', 'saving the edit put the old password back');
      expect(now.notes === 'note typed meanwhile', 'the note was lost');
      expect(now.history.map((x) => x.value).join() === before, 'wrong history: ' + JSON.stringify(now.history));
    });

    await probe('wallet: “Edit or Rename” on another entry asks before dropping edits', async () => {
      await page.click('#view-wallet'); await wait(150);
      for (const name of ['Home', 'Office']) {
        await page.click('#addBtn'); await page.click('New Address'); await wait(80);
        await page.type('#w-name', name); await page.type('#w-city', 'Sofia'); await page.key('Ctrl+s'); await wait(250);
      }
      await page.click('Home'); await page.click('Edit'); await page.type('#w-street', 'Long street 1');
      await page.rightClick('Office'); await page.click('Edit or Rename'); await wait(200);
      expect(await page.get("document.getElementById('alert').open"), 'it did not ask');
      await page.click('Cancel'); await wait(200);
      expect((await page.get("document.getElementById('w-street').value")) === 'Long street 1', 'the edits are gone');
      await page.rightClick('Office'); await page.click('Delete…'); await wait(120); await page.click('#alertOk'); await wait(250);
      expect((await page.get("document.getElementById('w-street') && document.getElementById('w-street').value")) === 'Long street 1', 'deleting Office threw away the edits of Home');
    });

    await probe('wallet: the keyboard menu opens at the entry, not in the corner', async () => {
      await page.click('#view-wallet'); await wait(150);
      if (!(await page.see('Home'))) { await page.click('#addBtn'); await page.click('New Address'); await wait(80); await page.type('#w-name', 'Home'); await page.key('Ctrl+s'); await wait(250); }
      await page.click('Home'); await page.blur(); await page.key('ContextMenu'); await wait(120);
      const r = await page.get("(() => { const m = document.querySelector('.menu').getBoundingClientRect(); const row = document.querySelector('#list .row[aria-selected=true]').getBoundingClientRect(); return { menu: m.top, row: row.top }; })()");
      await page.key('Escape'); await wait(250);
      expect(r.menu >= r.row, `the menu is at ${Math.round(r.menu)} px, the entry at ${Math.round(r.row)} px`);
    });

    await probe('wallet: month 13 is not an expiry date', async () => {
      await page.click('#view-wallet'); await wait(150);
      await page.click('#addBtn'); await page.click('New Card'); await wait(80);
      await page.type('#w-name', 'Thirteen'); await page.type('#w-exp', '13/29'); await page.key('Ctrl+s'); await wait(250);
      expect(await page.see('#w-exp'), 'a card that expires in month 13 was saved');
    });

    await probe('the Mail tab is there as soon as email addresses are set up', async () => {
      await page.click('#moreBtn'); await page.click('Email Addresses…'); await page.until("document.getElementById('mailDlg').open");
      await page.click('#tempToggle'); await wait(250); await page.click('Done'); await wait(150);
      const there = await page.see('#view-mail');
      await page.click('#moreBtn'); await page.click('Email Addresses…'); await page.until("document.getElementById('mailDlg').open");
      await page.click('#tempToggle'); await wait(250); await page.click('Done'); await wait(150);
      expect(there, 'no Mail tab until something else is clicked');
    });

    await probe('Vault locks even when the logo cache can’t be written', async () => {
      fs.rmSync(userData('logos.vault.tmp'), { force: true });
      fs.mkdirSync(userData('logos.vault.tmp')); // writing the cache now fails
      await page.run('await api.logos(["example.com"]);');
      try { test.lockVault(); } catch { /* the probe looks at the result */ }
      await wait(100);
      const open = !!test.getSession();
      fs.rmSync(userData('logos.vault.tmp'), { recursive: true, force: true });
      if (open) test.lockVault();
      await wait(2600);
      await d.unlock();
      expect(!open, 'the vault stayed unlocked');
    });

    await probe('a restore that can’t be written leaves vault and mail as they were', async () => {
      const mail = test.getMail();
      mail._store.add([{ id: 'm_probe', addrId: 'x', from: { name: '', address: 'a@b.c' }, subject: 'keep me', receivedAt: 1, date: 1 }]);
      const copy = userData('probe.vault');
      fs.copyFileSync(ctx.vaultPath(), copy);
      fs.mkdirSync(ctx.vaultPath() + '.tmp'); // writing the vault file now fails
      ctx.smokeIO.importPath = copy;
      const r = await page.run('return api.restore();');
      fs.rmSync(ctx.vaultPath() + '.tmp', { recursive: true, force: true });
      expect(r && r.ok === false, 'the restore claims it worked');
      expect(!/not a Vault backup/.test(r.error), 'a good backup is called “not a Vault backup”');
      expect(mail._store.has('m_probe'), 'the stored mail was deleted although nothing was restored');
      mail._store.remove((m) => m.id === 'm_probe');
    });

    await probe('an inbox deleted during a mail check stays deleted', async () => {
      const mail = test.getMail();
      const rec = { id: 'ad_probe', mode: 'temp', service: 'mailtm', address: 'probe@tempmail.test', secret: { password: 'p', accountId: 'a', token: 't' }, entryId: null, state: 'on', created: 1, site: '' };
      await page.run("await mailApi('set-temp', true);");
      // a slow mail.tm that has already forgotten this inbox
      const http = require('http');
      const s = http.createServer((req, res) => setTimeout(() => { res.writeHead(req.method === 'DELETE' ? 204 : 401); res.end(); }, req.method === 'DELETE' ? 0 : 500));
      await new Promise((r) => s.listen(0, '127.0.0.1', r));
      const base = mail._test.base.mailtm;
      mail._test.base.mailtm = 'http://127.0.0.1:' + s.address().port;
      test.getExtra().mail.addrs = { ad_probe: rec };
      const checking = mail.check('temp');
      await wait(100);
      await mail.remove('ad_probe').catch(() => {});
      const gone = !(test.getExtra().mail.addrs || {}).ad_probe;
      await checking;
      const back = !!(test.getExtra().mail.addrs || {}).ad_probe;
      mail._test.base.mailtm = base; s.close();
      await page.run("await mailApi('set-temp', false);");
      expect(gone, 'it was not deleted in the first place');
      expect(!back, 'the deleted inbox came back as “expired”');
    });

    await probe('stored mail survives Vault locking in the middle of a mail check', async () => {
      const mail = test.getMail();
      mail._store.add([{ id: 'm_old', addrId: 'x', from: { name: '', address: 'a@b.c' }, subject: 'an old message', receivedAt: 1, date: 1 }]);
      const http = require('http');
      const s = http.createServer((req, res) => setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[{"id":"1"}]'); }, 600));
      await new Promise((r) => s.listen(0, '127.0.0.1', r));
      const base = mail._test.base.mailtm;
      mail._test.base.mailtm = 'http://127.0.0.1:' + s.address().port;
      test.getExtra().mail = { ...test.getExtra().mail, addrs: { ad_slow: { id: 'ad_slow', mode: 'temp', service: 'mailtm', address: 'slow@tempmail.test', secret: { password: 'p', accountId: 'a', token: 't' }, entryId: null, state: 'on', created: 1, site: '' } } };
      const checking = mail.check('temp');
      await wait(150);
      test.lockVault();
      await checking;
      s.close(); mail._test.base.mailtm = base;
      await wait(2400);
      await d.unlock();
      const kept = mail._store.has('m_old');
      expect(kept, 'the stored mail is gone');
      mail._store.remove((m) => m.id === 'm_old');
    });

    await probe('a mail file that can’t be opened is set aside, not overwritten', async () => {
      const mail = test.getMail();
      const msg = (id) => ({ id, addrId: 'x', from: { name: '', address: 'a@b.c' }, subject: id, receivedAt: 1, date: 1 });
      mail._store.add([msg('m_damaged')]);
      await d.lock();
      const text = fs.readFileSync(userData('mail.vault'), 'utf8');
      const box = JSON.parse(text); box.tag = Buffer.alloc(16).toString('base64');
      fs.writeFileSync(userData('mail.vault'), JSON.stringify(box));
      await d.unlock();
      mail._store.add([msg('m_new')]);
      const aside = fs.readdirSync(app.getPath('userData')).some((f) => f !== 'mail.vault' && f.startsWith('mail.vault') && fs.readFileSync(userData(f), 'utf8') === JSON.stringify(box));
      expect(mail._store.has('m_new'), 'new mail can’t be stored any more');
      expect(aside, 'the old file was overwritten');
    });

    await probe('a login saved for one github.io site is never offered on someone else’s', async () => {
      await page.click('#addBtn'); await page.type('#f-title', 'Alice'); await page.type('#f-web', 'alice.github.io'); await page.type('#f-user', 'alice'); await page.type('#f-pw', 'Al1ce-secret-pass'); await page.key('Ctrl+s'); await wait(250);
      const b = await d.pairBrowser();
      const { id } = item('Alice');
      const own = await b.ask('fill-login', { id, url: 'https://alice.github.io/login' });
      const other = await b.ask('fill-login', { id, url: 'https://mallory.github.io/login' });
      const offered = await b.ask('suggest', { url: 'https://mallory.github.io/login' });
      const www = await b.ask('suggest', { url: 'https://accounts.google.com/' });
      b.unpair();
      expect(own.password === 'Al1ce-secret-pass', 'it is no longer filled on its own site');
      expect(www.logins.some((x) => x.title === 'Google'), 'google.com no longer matches accounts.google.com');
      expect(!other.password && !offered.logins.length, 'mallory.github.io gets Alice’s password');
    });

    await probe('the list of public domains works with Windows line endings', async () => {
      const file = path.join(app.getAppPath(), 'passkeys.js');
      const real = fs.readFileSync;
      let r;
      try {
        fs.readFileSync = (f, ...a) => { const t = real(f, ...a); return String(f).endsWith('psl.txt') ? String(t).replace(/\r?\n/g, '\r\n') : t; };
        delete require.cache[file];
        r = require(file).checkRp('https://someone.github.io', 'github.io');
      } finally { fs.readFileSync = real; delete require.cache[file]; }
      expect(r.ok === false, 'a github.io page may claim passkeys for all of github.io');
    });
  } catch (e) { bad++; console.log('FAIL  the probes stopped  — ' + e.stack); }
  console.log(`\n${ran - bad}/${ran} probes passed`);
  try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  if (d.errors.length) console.log(`${d.errors.length} errors in the window`);
  app.exit(bad || d.errors.length ? 1 : 0);
};
