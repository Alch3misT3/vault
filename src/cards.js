'use strict';
// What a Wallet entry holds, and what a card number says about its card.
// Shared by the window (src/wallet.js) and the main process (bridge.js, for the browser extension).
(function (root) {
  const FIELDS = {
    card: [
      { k: 'holder', label: 'Name on card', ph: 'As printed on the card' },
      { k: 'number', label: 'Card number', ph: '1234 5678 9012 3456', secret: true, mono: true, numeric: true },
      { k: 'exp', label: 'Expires', ph: 'MM/YY', mono: true },
      { k: 'cvc', label: 'Security code', ph: 'CVC', secret: true, mono: true, numeric: true },
    ],
    address: [
      { k: 'fullName', label: 'Full name', ph: 'First and last name' },
      { k: 'company', label: 'Company', ph: 'Optional', optional: true },
      { k: 'street', label: 'Street address', ph: 'Street and number' },
      { k: 'street2', label: 'Apt, suite, floor', ph: 'Optional', optional: true },
      { k: 'city', label: 'City' },
      { k: 'region', label: 'State or region', ph: 'Optional', optional: true },
      { k: 'postcode', label: 'Postcode' },
      { k: 'country', label: 'Country' },
      { k: 'phone', label: 'Phone' },
      { k: 'email', label: 'Email' },
    ],
  };
  const KIND = { card: 'Card', address: 'Address' };

  const digits = (s) => String(s || '').replace(/\D/g, '');
  const BRANDS = [
    ['Visa', /^4/], ['Mastercard', /^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/], ['American Express', /^3[47]/],
    ['Maestro', /^(5018|5020|5038|56|57|58|6304|6759|676[1-3])/], ['Discover', /^6(011|5|4[4-9])/],
    ['JCB', /^35(2[89]|[3-8])/], ['Diners Club', /^3(0[0-5]|[689])/], ['UnionPay', /^62/],
  ];
  // 'Card' for a number of a brand Vault doesn't know, and for no number at all.
  const brand = (num) => (BRANDS.find(([, re]) => re.test(digits(num))) || ['Card'])[0];
  // "Visa •••• 1111", or '' without a number.
  const short = (num) => { const last4 = digits(num).slice(-4); return last4 ? `${brand(num)} •••• ${last4}` : ''; };

  root.cards = { FIELDS, KIND, digits, brand, short };
})(typeof window !== 'undefined' ? window : module.exports);
