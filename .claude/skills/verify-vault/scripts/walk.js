'use strict';
// Walks through every screen of Vault with fixed data and writes down what each one shows (page structure,
// field values, focus), what was saved, which links were opened and what the window asked of the main
// process. compare.mjs then says whether two versions of Vault behave the same.
//   VAULT_WALK_OUT = folder for the recording

const fs = require('fs');
const path = require('path');
const createDriver = require('./driver');

module.exports = async function walk(ctx) {
  const { app, win, opened, showQuick, getQuick, test } = ctx;
  const out = process.env.VAULT_WALK_OUT;
  fs.rmSync(out, { recursive: true, force: true });
  const d = createDriver(ctx, out);
  const { page, wait, snap, saveData, MASTER } = d;
  const ok = async () => { await page.click('#alertOk'); await wait(150); await d.settle(); };
  let failed = false;

  const steps = {
    async firstRun() {
      await d.start({ accounts: false });
      await snap('welcome-1'); await page.click('#welcomeNext'); await wait(120);
      await snap('welcome-2'); await page.click('#welcomeBack'); await wait(120); await snap('welcome-back');
      await page.click('#welcomeNext'); await page.key('ArrowRight'); await wait(120); await snap('welcome-3');
      await page.click('#welcomeNext'); await page.until("!document.getElementById('lockForm').hidden");
      await snap('create-empty');
      for (const pw of ['short', 'password', 'longer pass', 'Longer pass 22']) { await page.type('#pw1', pw); await snap('create-strength'); }
      await page.type('#pw1', MASTER); await page.type('#pw2', 'something else'); await snap('create-mismatch');
      await page.type('#pw2', MASTER); await snap('create-ready');
      await page.click('#createGo'); await page.until("!document.getElementById('app').hidden"); await wait(500);
      await snap('empty-vault');
      for (const v of ['favorites', 'codes', 'security', 'deleted', 'passkeys', 'wallet', 'all']) { await page.click('#view-' + v); await wait(120); await snap('empty-' + v); }
      await page.type('#q', 'zzz'); await snap('empty-search'); await page.click('#qClear'); await snap('empty-search-cleared');
    },
    async imports() {
      for (const f of ['apple.csv', 'chrome.csv', 'bitwarden.csv', 'onepassword.csv', 'lastpass.csv', 'excel-semicolon.csv', 'bitwarden.json']) {
        await d.importFile(f); await snap('import-asks-' + f);
        if (f === 'chrome.csv') { await page.click('Cancel'); await wait(150); await snap('import-cancelled'); await d.importFile(f); }
        await page.click('#importGo'); await wait(250); await snap('imported-' + f);
      }
      await d.importFile('apple.csv'); await snap('import-nothing-new'); await page.click('OK');
      await d.importFile('bad.csv'); await snap('import-bad-file'); await page.click('OK');
      await saveData('after-imports');
    },
    async browsing() {
      const titles = await page.get("[...document.querySelectorAll('#list .row .row-title')].map((x) => x.textContent)");
      for (const t of titles) { await page.click(t); await wait(80); await snap('account-' + t.replace(/[^a-zа-я0-9]/gi, '')); }
      await page.click('GitHub'); await page.click('Show Password'); await snap('revealed'); await page.click('Hide Password'); await snap('hidden-again');
      await page.click('Copy User name'); await wait(80); await snap('copied-user');
      await page.click('Copy Password'); await wait(80); await snap('copied-password');
      await page.click('Copy verification code'); await wait(80); await snap('copied-code');
      await page.click('Open Login Page'); await wait(80); await snap('opened-link');
      await page.double('Steam'); await wait(80);
      for (const q of ['net', 'example', 'git hub', 'R', 'pin', 'ABCD', 'спиди', 'zzzz', ' ']) { await page.type('#q', q); await wait(60); await snap('search-' + q.trim().replace(/ /g, '_')); }
      await page.key('Escape'); await snap('search-escape');
      await page.type('#q', 'net'); await page.key('Enter'); await wait(80); await page.click('#qClear');
      await saveData('after-browsing');
    },
    async keyboard() {
      await page.click('#q');
      for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'Ctrl+d', 'Ctrl+o', 'Ctrl+Shift+C', 'Ctrl+Shift+U']) { await page.key(k); await wait(150); await snap('key-' + k.replace(/\+/g, '-')); }
      await page.key('Ctrl+e'); await snap('key-edit'); await page.key('Escape'); await wait(100); await snap('key-edit-escape');
      for (let i = 1; i <= 7; i++) { await page.key('Ctrl+' + i); await wait(120); await snap('key-view-' + i); }
      await page.key('Ctrl+1'); await page.blur(); await page.key('Delete'); await wait(120); await snap('key-delete-asks'); await page.click('Cancel'); await wait(80);
      await page.key('ContextMenu'); await wait(100); await snap('key-menu');
      for (const k of ['ArrowDown', 'End', 'Home', 'e']) { await page.key(k); await snap('key-menu-' + k); }
      await page.key('Escape'); await wait(250);
      for (const c of ['new', 'find', 'import', 'export', 'backup', 'generator', 'browser', 'change-password', 'passkeys', 'check-updates']) {
        ctx.smokeIO.importPath = path.join(app.getAppPath(), 'test-fixtures', 'apple.csv');
        await page.reseed(); win.webContents.send('menu', c); await wait(350); await snap('app-menu-' + c);
        if (await page.get("!!document.querySelector('dialog[open]')")) await page.run("document.querySelector('dialog[open]').close('');");
        else if (c === 'new') await page.key('Escape');
        await wait(150);
      }
    },
    async editing() {
      await page.click('#addBtn'); await wait(60); await snap('new'); await page.key('Ctrl+s'); await wait(60); await snap('new-needs-a-name');
      await page.type('#f-web', 'twitch.tv'); await snap('new-link'); await page.type('#f-web', 'not a site'); await snap('new-no-link');
      await page.type('#f-web', 'twitch.tv'); await page.type('#f-title', 'Twitch'); await page.type('#f-user', ' streamer@example.com ');
      await page.click('Suggest a strong password'); await snap('new-suggested');
      await page.click('Show password').catch(() => page.click('Hide password')); await snap('new-password-toggled');
      await page.click('Password options'); await wait(80); await snap('new-generator');
      await page.check('#genForm input[value="words"]'); await snap('generator-words'); await page.type('#genLen', '7'); await snap('generator-7-words');
      await page.check('#genForm input[value="random"]'); await snap('generator-random'); await page.type('#genLen', '40'); await page.check('#genSym', false); await snap('generator-40-no-symbols');
      await page.click('#genAgain'); await snap('generator-again'); await page.click('#genGo'); await wait(100); await snap('new-generated');
      await page.click('#addField'); await page.type('[data-field="0"]', 'Stream key'); await page.type('Stream key value', 'live_123').catch(() => page.type('Field value', 'live_123'));
      await page.click('#addField'); await snap('new-fields'); await page.click('Secret'); await snap('new-field-not-secret');
      await page.click('#otpSetup'); await wait(60); await page.type('#f-otp', 'not a key!'); await snap('otp-bad'); await page.key('Ctrl+s'); await wait(60); await snap('otp-refused');
      await page.type('#f-otp', 'jbsw y3dp ehpk 3pxp'); await snap('otp-good');
      await page.type('.notes-edit textarea', 'OBS uses this key\n\n  '); await page.click('Done'); await wait(250); await snap('saved'); await saveData('after-new-account');
      await page.click('Edit'); await page.type('#f-pw', 'brand-new-Pass-42x'); await page.click('Remove verification code'); await snap('edit-removed-otp');
      await page.click('Cancel'); await wait(80); await snap('discard-asks'); await page.click('#alert .btn-secondary'); await wait(80); await snap('discard-kept');
      await page.click('Done'); await wait(250); await snap('edited'); await page.click('.disclosure'); await snap('history-open'); await saveData('after-edit');
      await page.click('Edit'); await page.type('#f-title', 'Discarded'); await page.click('Cancel'); await wait(80); await ok(); await snap('discarded');
      await page.click('Edit'); await page.click('Delete Account'); await wait(80); await snap('delete-asks'); await ok(); await snap('deleted');
      await page.click('#view-deleted'); await wait(120); await snap('bin'); await page.rightClick('Twitch'); await snap('bin-menu'); await page.click('Recover'); await wait(250); await snap('recovered');
      await page.click('#view-all'); await wait(120); await page.click('Twitch'); await page.rightClick('Twitch'); await snap('row-menu'); await page.click('Delete…'); await wait(80); await ok();
      await page.click('#view-deleted'); await wait(120); await page.click('Delete Now'); await wait(80); await snap('purge-asks'); await ok(); await snap('purged'); await saveData('after-purge');
      await page.click('#view-all'); await wait(120);
    },
    async menus() {
      await page.click('GitHub');
      for (const choice of ['Copy User Name', 'Copy Password', 'Copy Verification Code', 'Open Login Page', 'Add to Favorites', 'Remove from Favorites']) { await page.rightClick('GitHub'); await page.click(choice); await wait(300); await snap('menu-' + choice.replace(/ /g, '')); }
      await page.rightClick('GitHub'); await page.click('Edit'); await wait(250); await snap('menu-edit'); await page.click('Cancel'); await wait(80);
      await page.click('#moreBtn'); await snap('more-menu'); await page.key('Escape'); await wait(250);
      for (const c of ['Download Site Logos', 'Check for Breached Passwords', 'Show Vault File', 'Check for Updates…', 'Password Generator…']) {
        await page.click('#moreBtn'); await page.click(c); await wait(350); await snap('more-' + c.replace(/[^a-z]/gi, ''));
        if (await page.get("!!document.querySelector('dialog[open]')")) await page.run("document.querySelector('dialog[open]').close('cancel');");
        await wait(100);
      }
      await page.click('#moreBtn'); await page.click('Password Generator…'); await wait(100); await page.click('#genGo'); await wait(100); await snap('generator-copied');
      await page.click('#moreBtn'); await page.click('Download Site Logos'); await wait(300); await snap('logos-on-again');
    },
    async stacks() {
      for (const [u, p] of [['anna@example.com', 'Zq9!stack-one-long'], ['bob@example.com', 'Zq9!stack-two-long'], ['anna@example.com', 'Zq9!stack-three-l']]) {
        await page.click('#addBtn'); await page.type('#f-title', 'Amazon'); await page.type('#f-web', 'amazon.com'); await page.type('#f-user', u); await page.type('#f-pw', p); await page.tick(60000); await page.click('Done'); await wait(250);
      }
      await snap('stack-open'); await page.click('.stack-row'); await wait(80); await snap('stack-closed'); await page.click('.stack-row'); await wait(80); await snap('stack-open-again');
      await page.click('#q'); await page.key('ArrowDown'); await page.key('ArrowDown'); await snap('stack-walk'); await page.type('#q', 'amaz'); await snap('stack-search'); await page.click('#qClear');
      await page.click('#view-favorites'); await wait(100); await page.click('#view-all'); await wait(100); await snap('stack-after-views');
    },
    async security() {
      for (const [t, pw] of [['Discord', 'Summer2024!'], ['PayPal', 'same-Pass-word-77'], ['Steam', 'same-Pass-word-77']]) { await page.click(t); await page.click('Edit'); await page.type('#f-pw', pw); await page.click('Done'); await wait(250); }
      await page.click('#view-security'); await wait(150); await snap('security');
      for (const t of ['Discord', 'PayPal']) { await page.click(t); await snap('security-' + t); }
      test.PW._test.base = () => 'http://127.0.0.1:9'; // no real site is asked
      await page.click('#queueGo'); await wait(250); await snap('queue-1'); await page.click('#queueSkip'); await wait(250); await snap('queue-2');
      await page.click('#changePwBtn'); await wait(600); await snap('change-opened');
      await page.tick(5000); await page.run("window.dispatchEvent(new Event('focus'));"); await wait(120); await snap('change-asks'); await page.click('#changeLater'); await wait(80); await snap('change-later');
      await page.click('#pendingYes'); await wait(350); await snap('change-worked'); await saveData('after-change');
      await page.click('#queueStop'); await wait(80); await snap('queue-stopped');
      await page.click('#view-all'); await wait(80); await page.click('#view-security'); await wait(80); await snap('queue-continue'); await page.click('#queueGo'); await wait(150);
      for (let i = 0; i < 3 && (await page.see('#queueSkip')); i++) { await page.click('#queueSkip'); await wait(250); }
      await snap('queue-done'); if (await page.see('Done')) { await page.click('Done'); await wait(120); } await snap('queue-closed');
      await page.click('#view-all'); await wait(80); await page.click('Discord'); await page.click('#changePwBtn'); await wait(600); await page.click('#pendingNo'); await wait(250); await snap('change-failed'); await saveData('after-queue');
    },
    async emailTool() {
      await page.click('#moreBtn'); await page.click('Change Email Everywhere…'); await wait(120); await snap('email-tool'); await page.click('#emFind'); await wait(60); await snap('email-needs-old');
      await page.type('#emOld', 'anna@example.com'); await page.click('#emFind'); await wait(150); await snap('email-found');
      await page.check('.em-row input'); await wait(150); await snap('email-needs-new'); await page.type('#emNew', 'new@example.com'); await wait(80);
      await page.check('.em-row input'); await wait(250); await snap('email-ticked'); await saveData('after-email-tick');
      await page.check('.em-row.done input', false); await wait(250); await snap('email-unticked'); await page.click('#emReset'); await wait(80); await snap('email-reset-asks'); await ok(); await snap('email-reset'); await page.click('#emClose'); await wait(80); await snap('email-closed');
    },
    async wallet() {
      await page.click('#view-wallet'); await wait(100); await page.click('New Card'); await wait(80); await snap('card-new');
      await page.type('#w-name', 'Business Visa'); await page.type('#w-holder', 'Ana Petrova'); await page.type('#w-number', '4111 1111 1111 1112'); await page.type('#w-exp', '8/2029'); await page.type('#w-cvc', '123');
      await page.click('#w-done'); await wait(80); await snap('card-wrong-number'); await page.type('#w-number', '4111 1111 1111 1111'); await page.type('#w-exp', 'next year'); await page.click('#w-done'); await wait(80); await snap('card-wrong-expiry');
      await page.type('#w-exp', '8/2029'); await page.click('Show Card number'); await snap('card-shown'); await page.type('#w-notes', 'subscriptions '); await page.click('#w-done'); await wait(250); await snap('card-saved');
      await page.click('Show Card number'); await snap('card-revealed'); await page.click('Copy Card number'); await wait(150); await snap('card-copied');
      for (const [n, num] of [['Amex', '378282246310005'], ['JCB', '3530111333300000'], ['Maestro', '6759649826438453'], ['Union', '6200000000000005']]) { await page.click('#addBtn'); await page.click('New Card'); await wait(80); await page.type('#w-name', n); await page.type('#w-number', num); await page.key('Ctrl+s'); await wait(250); await snap('card-' + n); }
      await page.click('#addBtn'); await page.click('New Address'); await wait(80); await snap('address-new'); await page.type('#w-name', 'Home'); await page.type('#w-fullName', 'Ana Petrova'); await page.type('#w-street', 'Main 1'); await page.type('#w-city', 'Sofia'); await page.type('#w-postcode', '1000'); await page.click('#w-done'); await wait(250); await snap('address-saved');
      await page.click('#copyAddress'); await wait(80); await snap('address-copied'); await page.rightClick('Home'); await snap('address-menu'); await page.click('Copy City'); await wait(250); await page.rightClick('Business Visa'); await snap('card-menu'); await page.click('Copy Card number'); await wait(250);
      await page.click('Home'); await page.key('Ctrl+e'); await wait(80); await page.type('#w-region', 'Sofia-grad'); await page.click('Cancel'); await wait(80); await snap('address-discard-asks'); await ok(); await snap('address-discarded');
      await page.type('#q', 'sofia'); await snap('wallet-search'); await page.click('#qClear'); await page.click('Amex'); await page.click('Delete'); await wait(80); await snap('card-delete-asks'); await ok(); await snap('card-deleted'); await saveData('after-wallet');
      await page.click('#view-all'); await wait(100);
    },
    async dialogs() {
      await page.click('#moreBtn'); await page.click('Export Passwords…'); await wait(80); await snap('export'); await page.click('#exGo'); await wait(60); await snap('export-needs-password');
      await page.type('#exPw', 'wrong'); await page.click('#exGo'); await page.until("document.getElementById('exError').textContent.length > 0 && !document.getElementById('exGo').disabled"); await wait(1200); await snap('export-wrong');
      for (const f of ['csv', 'json', 'backup']) {
        if (!(await page.get("document.getElementById('exportDlg').open"))) { await page.click('#moreBtn'); await page.click(f === 'backup' ? 'Back Up Vault…' : 'Export Passwords…'); await wait(80); }
        await page.check(`#exportForm input[value="${f}"]`); await page.type('#exPw', MASTER); await snap('export-' + f); await page.click('#exGo'); await page.until("!document.getElementById('exportDlg').open"); await snap('exported-' + f);
      }
      for (const f of fs.readdirSync(app.getPath('userData')).filter((x) => /^Vault Passwords/.test(x))) fs.writeFileSync(path.join(out, 'export' + path.extname(f)), fs.readFileSync(path.join(app.getPath('userData'), f)));
      await page.click('#moreBtn'); await page.click('Connect a Browser…'); await page.until("document.getElementById('browserDlg').open"); await wait(150); await snap('browser'); await page.click('#brCopy'); await wait(80); await page.click('#brFolder'); await wait(200); await snap('browser-folder'); await page.click('Done');
      await page.click('#moreBtn'); await page.click('Unlock With Passkey…'); await wait(150); await snap('passkeys'); await page.click('#pkAdd'); await wait(60); await snap('passkeys-needs-password'); await page.click('Done');
      await page.click('#moreBtn'); await page.click('Email Addresses…'); await page.until("document.getElementById('mailDlg').open"); await snap('mail-setup-temp');
      for (const k of ['alias', 'domain', 'temp']) { await page.check(`input[name="mailPane"][value="${k}"]`); await wait(80); await snap('mail-setup-' + k); }
      await page.click('#tempToggle'); await wait(200); await snap('mail-temp-on'); await page.click('Done'); await wait(80); await page.click('#view-codes'); await wait(100); await page.click('#view-mail'); await wait(100); await snap('mail-empty');
      await page.click('#moreBtn'); await page.click('Email Addresses…'); await page.until("document.getElementById('mailDlg').open"); await page.click('#tempToggle'); await wait(200); await page.click('Done'); await wait(100); await page.click('#view-all'); await wait(100); await snap('mail-off');
      for (const st of [{ status: 'ready', version: '9.9.9' }, { status: 'available', version: '9.9.9' }, { status: 'downloading', version: '9.9.9' }, { status: 'latest' }]) { win.webContents.send('update', st); await wait(60); await snap('update-' + st.status); }
      await page.click('#moreBtn'); await page.click('Change Master Password…'); await wait(120); await snap('master'); await page.type('#cpOld', 'wrong one'); await page.type('#cpNew', 'short'); await page.click('#cpGo'); await snap('master-short');
      await page.type('#cpNew', 'another horse'); await page.click('#cpGo'); await snap('master-mismatch'); await page.type('#cpNew2', 'another horse'); await page.click('#cpGo'); await page.until("document.getElementById('cpError').textContent.includes('wrong')"); await snap('master-wrong');
      await page.type('#cpOld', MASTER); await page.type('#cpNew', MASTER); await page.type('#cpNew2', MASTER); await page.click('#cpGo'); await page.until("!document.getElementById('changePw').open"); await snap('master-changed'); await saveData('after-master-change');
    },
    async mailScreens() {
      // Messages as the main process hands them over (the services themselves: npm run smoke).
      const mail = test.getMail();
      const rec = (id, mode, service, state, address) => ({ id, mode, service, address, state, secret: {}, entryId: null, created: 1, site: '' });
      const gh = d.payload().items.find((x) => x.title === 'GitHub').id;
      test.getExtra().mail = { ...test.getExtra().mail, temp: { on: true }, addrs: { a1: { ...rec('a1', 'temp', 'mailtm', 'on', 'one@tempmail.test'), entryId: gh }, a2: rec('a2', 'alias', 'simplelogin', 'off', 'two@alias.test') } };
      const at = Date.UTC(2026, 11, 8, 9, 0, 0);
      const msg = (id, addrId, subject, more) => ({ id, addrId, from: { name: 'Site', address: 'no-reply@site.test' }, subject, to: ['one@tempmail.test'], date: at, receivedAt: at, text: '', html: '', code: null, snippet: subject, seen: false, attachments: [], ...more });
      mail._store.add([
        msg('m1', 'a1', 'Your code', { code: '482913', text: 'Your code is 482 913. See https://site.test/a?b=1.' }),
        msg('m2', 'a2', 'Formatted', { receivedAt: at - 9e7, html: '<style>@import "x";b{color:red}</style><p onclick="x()">Hi <b>you</b> <a href="https://site.test/x">link</a><img src="https://site.test/track.gif" alt="logo"><script>1</script></p><table><tr><td bgcolor=red>x</td></tr></table>', attachments: ['a.pdf'] }),
        msg('m3', 'gone', '', { receivedAt: at - 9e8, seen: true, text: 'plain' }),
      ]);
      await page.run(`const it = state.items.find((x) => x.title === 'GitHub'); await updateItem(it, { mailAddr: { id: 'a1', mode: 'temp', service: 'mailtm' } }); await loadMail();`); await wait(150);
      await page.click('GitHub'); await wait(60); await snap('account-with-inbox'); await page.click('Edit'); await snap('edit-with-address'); await page.click('#genEmail'); await wait(100); await snap('generate-menu'); await page.key('Escape'); await wait(250); await page.key('Escape'); await wait(100);
      await page.click('#view-mail'); await wait(120); await snap('mail-list');
      for (const id of ['m1', 'm2', 'm3']) { await page.click('#row-' + id); await wait(250); await snap('mail-' + id); }
      await page.click('#row-m2'); await wait(200); await page.check('input[name="mailAs"][value="text"]'); await wait(80); await snap('mail-as-text'); await page.click('#row-m1'); await wait(150); await page.click('.mail-link'); await wait(80); await snap('mail-link-asks'); await ok();
      await page.click('#mailCodeCopy'); await wait(60); await snap('mail-code-copied'); await page.key('ArrowDown'); await wait(150); await page.blur(); await page.key('ArrowDown'); await wait(150); await snap('mail-arrow'); await page.type('#q', 'code'); await wait(60); await snap('mail-search'); await page.click('#qClear');
      await page.click('#row-m3'); await wait(150); await page.click('#mailDelete'); await wait(150); await snap('mail-deleted'); await page.click('#view-all'); await wait(100);
    },
    async browserExtension() {
      const b = await d.pairBrowser();
      const items = d.payload().items;
      const id = (t) => items.find((x) => x.title === t).id;
      const replies = [];
      const ask = async (type, args = {}) => { let r; try { r = await b.ask(type, args); } catch (e) { r = 'refused: ' + e.message; } replies.push(`${type} ${JSON.stringify(args)}\n  ${JSON.stringify(type === 'code' ? { code: !!r.code, error: r.error } : r)}`); return r; };
      const pages = ['https://www.netflix.com/login?x=1', 'https://accounts.google.com/', 'https://github.com/x', 'http://github.com/', 'http://localhost:3000/', 'https://www.amazon.com/', 'https://shop.example/', 'https://netflix.com.evil.example/', 'https://speedy.bg/', 'about:blank', 'nonsense', ''];
      await ask('status');
      for (const url of pages) { await ask('list', { url }); await ask('suggest', { url }); await ask('check-login', { url, username: 'dev-user', password: 'gh-Pa55-word' }); await ask('check-login', { url, username: '', password: 'other' }); }
      for (const query of ['git', 'a', 'example com', 'zzz', ' ']) await ask('list', { url: 'https://github.com/', query });
      for (const t of ['GitHub', 'Netflix']) for (const type of ['login', 'code', 'fill-login', 'change-login']) for (const url of ['https://github.com/login', 'http://github.com/']) await ask(type, { id: id(t), url });
      for (const what of ['username', 'password', 'code', 'notes']) await ask('copy', { id: id('Discord'), what });
      await ask('login', { id: 'nobody' }); await ask('constructor'); await ask('nothing', { id: id('GitHub') }); await ask('show', { what: 'wallet' }); await wait(200); await snap('extension-shows-wallet'); await page.click('#view-all'); await wait(100);
      for (const w of d.payload().ui.wallet) { await ask('wallet-fill', { id: w.id, url: 'https://shop.example/pay' }); await ask('wallet-fill', { id: w.id, url: 'http://shop.example/pay' }); }
      await ask('new-address', { url: 'https://shop.example/', mode: 'alias', service: 'addy' }); await ask('new-address', { url: 'https://shop.example/', mode: 'odd' });
      await ask('save-login', { url: 'https://accounts.shop.example/signup', username: 'new@me.example', password: 'Shop-pass-1' }); await wait(200); await snap('extension-saved');
      const saved = d.payload().items.find((x) => x.title === 'shop.example');
      await ask('save-login', { url: 'https://shop.example/', username: 'new@me.example', password: 'Shop-pass-2', id: saved && saved.id }); await wait(200); await snap('extension-updated');
      await ask('save-login', { url: 'https://other.example/', username: 'x', password: 'y', id: saved && saved.id }); await ask('save-login', { url: 'https://shop.example/', username: 'x', password: '' });
      await saveData('after-extension'); await page.click('#moreBtn'); await page.click('Connect a Browser…'); await page.until("document.getElementById('browserDlg').open"); await wait(150); await snap('browser-connected'); await page.click('Remove'); await wait(100); await snap('browser-remove-asks'); await page.click('#alert .btn-secondary'); await wait(100); await page.run("document.querySelectorAll('dialog[open]').forEach((x) => x.close());"); await wait(100); await d.settle();
      await d.lock(); await ask('status'); await ask('list', { url: 'https://github.com/' }); await ask('suggest', { url: 'https://github.com/' }); await ask('unlock', { password: 'nope nope' }); await ask('unlock', { password: MASTER }); await page.until("!document.getElementById('app').hidden"); await wait(400); await ask('unlock', { password: 'ignored when open' });
      fs.writeFileSync(path.join(out, 'extension-replies.txt'), replies.join('\n'));
      b.unpair();
    },
    async otherWindows() {
      showQuick(); await wait(300); const q = d.on(getQuick); await q.until('window.__quick && window.__quick.items.length > 0');
      const tidyCode = () => q.run("document.querySelectorAll('.q-code').forEach((x) => x.replaceChildren());");
      await tidyCode(); await snap('quick', q); for (const t of ['git', 'am', 'zzz', 'e']) { await q.type('#qq', t); await wait(100); await tidyCode(); await snap('quick-' + t, q); }
      for (const k of ['ArrowDown', 'ArrowUp', 'ArrowUp']) { await q.key(k); await tidyCode(); await snap('quick-' + k, q); }
      await q.type('#qq', 'git'); await wait(80); for (const k of ['Shift+Enter', 'Enter', 'Alt+Enter', 'Ctrl+Enter']) { await q.key(k); await wait(150); await tidyCode(); await snap('quick-' + k.replace('+', '-'), q); await wait(700); showQuick(); await wait(250); await q.type('#qq', 'git'); }
      getQuick().hide();
      // a website asks for passkeys
      const ask = (op, options, origin = 'https://www.shop.example') => test.passkeyRequest({ op, origin, options, requestId: op + Math.random(), browser: 'Edge' });
      const challenge = 'A'.repeat(43);
      const create = { rp: { id: 'shop.example', name: 'Shop' }, user: { id: 'dXNlcjE', name: 'ana@example.com', displayName: 'Ana' }, challenge, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] };
      if (test.passkeyRequest) {
        const p = d.on(test.getPrompt);
        const made = ask('create', create); await wait(700); await snap('prompt-create', p); await p.click('#pGo'); const c = (await made).credential;
        const again = ask('create', { ...create, excludeCredentials: [{ id: c.id }] }); await wait(500); await snap('prompt-exists', p); await p.click('#pGo'); await again;
        const second = ask('create', { ...create, user: { id: 'dXNlcjI', name: 'bob@example.com', displayName: 'Bob' } }); await wait(500); await p.click('#pGo'); await second;
        const get = ask('get', { rpId: 'shop.example', challenge }); await wait(500); await snap('prompt-get', p); await p.key('ArrowDown'); await wait(80); await snap('prompt-get-second', p); await p.click('#pCancel'); fs.writeFileSync(path.join(out, 'prompt-cancel.json'), JSON.stringify(await get));
        await wait(300); await page.click('#view-passkeys'); await wait(150); await snap('site-passkeys'); await page.click('.stack-row').catch(() => {}); await wait(80); await snap('site-passkeys-open'); await page.rightClick('ana@example.com'); await snap('site-passkey-menu'); await page.click('Delete Passkey…'); await wait(100); await snap('site-passkey-delete-asks'); await ok(); await snap('site-passkey-deleted');
        await d.lock(); const locked = ask('get', { rpId: 'shop.example', challenge }); await wait(700); await snap('prompt-locked', p); await p.type('#ppw', 'wrong pass'); await p.click('#pUnlockGo'); await p.until("document.getElementById('pErr').textContent.length > 0"); await snap('prompt-wrong', p); await p.type('#ppw', MASTER); await p.click('#pUnlockGo'); await p.until("!document.getElementById('pGet').hidden"); await wait(200); await snap('prompt-unlocked', p); await p.click('#pOther'); fs.writeFileSync(path.join(out, 'prompt-other.json'), JSON.stringify(await locked));
        await page.until("!document.getElementById('app').hidden"); await wait(400); await snap('unlocked-by-prompt');
      }
    },
    async locking() {
      await page.click('GitHub').catch(() => {}); await d.lock(); await snap('locked'); await page.type('#pw1', 'nope nope'); await page.click('#unlockGo'); await page.until("document.getElementById('lockError').textContent.length > 0"); await snap('wrong-password');
      showQuick(); await wait(400); const q = d.on(getQuick); await snap('quick-locked', q); await q.type('#qpw', 'nope'); await q.click('#qGo'); await q.until("document.getElementById('qErr').textContent.length > 0"); await snap('quick-wrong', q); await q.type('#qpw', MASTER); await q.click('#qGo'); await page.until("!document.getElementById('app').hidden"); await wait(500); getQuick().hide(); await snap('unlocked-by-quick');
      // 31 days later the bin is emptied
      await page.click('Steam'); await page.click('Edit'); await page.click('Delete Account'); await wait(80); await ok(); await page.run("const it = state.items.find((x) => x.title === 'Steam'); await updateItem(it, { deletedAt: Date.now() - 31 * 86400000 });"); await d.lock(); await d.unlock(); await snap('bin-emptied'); await saveData('after-bin');
      const backup = fs.readdirSync(app.getPath('userData')).find((f) => /\.vault$/.test(f) && /^Vault Backup/.test(f));
      ctx.smokeIO.importPath = path.join(app.getAppPath(), 'test-fixtures', 'bitwarden.json'); await page.click('#moreBtn'); await page.click('Restore From Backup…'); await wait(100); await snap('restore-asks'); await ok(); await wait(150); await snap('restore-bad-file');
      ctx.smokeIO.importPath = path.join(app.getPath('userData'), backup); await page.click('#moreBtn'); await page.click('Restore From Backup…'); await wait(100); const fresh = new Promise((r) => win.webContents.once('did-finish-load', r)); await page.click('#alertOk'); await fresh; await page.until("!document.getElementById('lock').hidden && document.getElementById('toast').textContent.length > 0"); await snap('restored-locked'); await d.unlock(); await snap('restored'); await saveData('after-restore');
    },
  };
  for (const [name, fn] of Object.entries(steps)) {
    try { await fn(); console.log('walked  ' + name); } catch (e) { failed = true; console.log(`STOPPED ${name}: ${e.message}\n${(e.stack || '').split('\n').filter((l) => /walk\.js/.test(l)).join('\n')}`); await snap('stopped-' + name).catch(() => {}); break; }
  }
  fs.writeFileSync(path.join(out, 'opened.txt'), opened.join('\n'));
  d.finish();
  try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
  app.exit(failed || d.errors.length ? 1 : 0);
};
