'use strict';
// Wallet: cards and addresses in the app (add, name, rename, copy, delete), and what the browser
// extension may ask about them (names for the menu; the full entry only for an https page).

const CARD = '4111111111111111'; // a standard test card number
const CARD2 = '5555555555554444';

module.exports = async function smokeWallet({ js, wait, waitFor, shot, check, clipboard, VC }) {
  const setInput = (id, v) => js(`(() => { const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('blur')); })()`);

  await js("setView('wallet')");
  await wait(300);
  check('wallet: the Wallet view has its own tab', await js("!!document.getElementById('view-wallet') && window.__vaultState.view === 'wallet'"));
  check('wallet: empty, it explains itself and offers New Card / New Address', await js("/Cards and addresses/.test(document.getElementById('detail').textContent) && /New Card/.test(document.getElementById('detail').textContent)"));

  // a card
  await js("walletNew('card')");
  await waitFor("!!document.getElementById('w-number')");
  check('wallet: a new card gets a name to start with (Card 1)', await js("document.getElementById('w-name').value === 'Card 1'"));
  await setInput('w-name', 'Business Visa');
  await setInput('w-holder', 'Ana Petrova');
  await setInput('w-number', '4111 1111 1111 1112'); // one digit off
  await setInput('w-exp', '8/2029');
  await setInput('w-cvc', '123');
  await js('walletSave()');
  check('wallet: a mistyped card number is caught', await js("window.__vaultState.mode === 'wnew' && document.getElementById('w-number').classList.contains('field-error')"));
  await setInput('w-number', '4111 1111 1111 1111');
  await js('walletSave()');
  await waitFor("window.__vaultState.mode === 'view'");
  const saved = await js("JSON.stringify(window.__vaultState.wallet.map((x) => x.wallet))");
  const w = JSON.parse(saved)[0] || {};
  check('wallet: the card is saved (digits only, expiry as MM/YY)', w.number === CARD && w.exp === '08/29' && w.cvc === '123' && w.name === 'Business Visa', saved.replace(/\d{12}/, '…'));
  check('wallet: the list shows the brand and last 4 digits only', await js("/Visa •••• 1111 · 08\\/29/.test(document.getElementById('list').textContent) && !document.getElementById('list').textContent.includes('4111 1111')"));
  check('wallet: the detail shows the card picture, number hidden', await js("!!document.querySelector('.pay-card') && /•••• 1111/.test(document.querySelector('.pay-card').textContent) && !document.getElementById('detail').textContent.includes('4111111111111111')"));
  await wait(400);
  await shot('70-wallet-card');
  // copy the number from the app: the digits, cleared later like a password
  await clipboard.clear();
  await js("[...document.querySelectorAll('#detail .field-row')].find((r) => /Card number/.test(r.textContent)).querySelector('[data-copy]').click()");
  await wait(250);
  check('wallet: Copy puts the card number (digits only) on the clipboard', (await clipboard.readText()) === CARD);
  // rename
  await js("startEdit(current())");
  await waitFor("!!document.getElementById('w-name')");
  await setInput('w-name', 'Work 1');
  await js('walletSave()');
  await waitFor("window.__vaultState.mode === 'view'");
  check('wallet: renaming keeps everything else', await js("(() => { const x = window.__vaultState.wallet[0]; return x.title === 'Work 1' && x.wallet.number === '4111111111111111'; })()"));

  // a second card and two addresses
  await js(`(async () => {
    const now = Date.now();
    const list = window.__vaultState.wallet.map((x) => x.wallet);
    list.push({ id: 'wc2', wtype: 'card', name: 'Personal Mastercard', holder: 'Ana Petrova', number: '${CARD2}', exp: '01/30', cvc: '987', notes: '', createdAt: now, updatedAt: now });
    list.push({ id: 'wa1', wtype: 'address', name: 'Home', fullName: 'Ana Petrova', company: '', street: '12 Vitosha Blvd', street2: 'Apt 4', city: 'Sofia', region: '', postcode: '1000', country: 'Bulgaria', phone: '+359 888 123 456', email: 'ana@example.com', notes: '', createdAt: now, updatedAt: now });
    list.push({ id: 'wa2', wtype: 'address', name: 'Work 2', fullName: 'Ana Petrova', company: 'Taneva Finance', street: '5 Rakovski St', street2: '', city: 'Plovdiv', region: '', postcode: '4000', country: 'Bulgaria', phone: '+359 32 000 000', email: 'office@example.com', notes: 'Reception on the 2nd floor', createdAt: now, updatedAt: now });
    await saveWallet(list); render();
  })()`);
  await waitFor("window.__vaultState.wallet.length === 4");
  check('wallet: several cards and addresses, each with its own name', await js("['Work 1', 'Personal Mastercard', 'Home', 'Work 2'].every((n) => document.getElementById('list').textContent.includes(n))"));
  check('wallet: cards are listed before addresses', await js("(() => { const t = [...document.querySelectorAll('#list .row .row-title')].map((r) => r.textContent); return t.indexOf('Personal Mastercard') < t.indexOf('Home') && t.indexOf('Work 1') < t.indexOf('Work 2'); })()"));
  await js("select('w-wa2')");
  await wait(300);
  await clipboard.clear();
  await js("document.getElementById('copyAddress').click()");
  await wait(250);
  check('wallet: Copy Address copies the whole address, one line each', (await clipboard.readText()) === 'Ana Petrova\nTaneva Finance\n5 Rakovski St\n4000 Plovdiv\nBulgaria');
  await shot('71-wallet-address');
  // search inside the Wallet
  await js("(() => { const q = document.getElementById('q'); q.value = 'plovdiv'; q.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await wait(250);
  check('wallet: search finds an address by its city', await js("document.querySelectorAll('#list .row').length === 1 && /Work 2/.test(document.getElementById('list').textContent)"));
  await js("(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); })()");

  // what the extension may see
  if (VC) {
    const sug = await VC.rpc('suggest', { url: 'https://shop.example/checkout' });
    check('wallet: the extension’s menu gets names and last 4 digits, never a number or code', Array.isArray(sug.wallet) && sug.wallet.length === 4 && sug.wallet.some((x) => x.name === 'Work 1' && /Visa •••• 1111/.test(x.summary)) && !JSON.stringify(sug).includes(CARD) && !JSON.stringify(sug).includes('"987"'), JSON.stringify(sug.wallet));
    const fill = await VC.rpc('wallet-fill', { id: 'wc2', url: 'https://shop.example/checkout' });
    check('wallet: picking a card gives the page the card', fill.type === 'card' && fill.number === CARD2 && fill.exp === '01/30' && fill.cvc === '987');
    check('wallet: never on a plain http page', (await VC.rpc('wallet-fill', { id: 'wc2', url: 'http://shop.example/checkout' })).error === 'site');
  }

  // delete (asks first)
  await js("select('w-wc2')");
  await wait(200);
  js("deleteItem(current())");
  await waitFor("document.querySelector('dialog[open]') && /Delete “Personal Mastercard”/.test(document.querySelector('dialog[open]').textContent)");
  await js("document.getElementById('alertOk').click()");
  check('wallet: Delete asks, then removes it', await waitFor("window.__vaultState.wallet.length === 3", 3000));
  await js("setView('all')");
  return [CARD, CARD2, '4111 1111 1111 1111'];
};
