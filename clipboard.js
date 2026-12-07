'use strict';
// Copied secrets clear themselves. Only a hash of the copied secret is kept, to recognise it later: the
// clipboard is cleared only if it still holds that secret. (Electron 45's clipboard calls return Promises.)

const crypto = require('crypto');

module.exports = function createClipboard({ clipboard, clearMs }) {
  let timer = null;
  let secretHash = null;
  const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

  async function copy(text, isSecret) {
    await clipboard.writeText(String(text));
    clearTimeout(timer);
    secretHash = isSecret ? sha(text) : null;
    if (isSecret) timer = setTimeout(clear, clearMs);
  }
  async function clear() {
    clearTimeout(timer);
    const h = secretHash;
    secretHash = null;
    if (h && sha(await clipboard.readText()) === h) await clipboard.clear();
  }
  return { copy, clear, holdsSecret: () => !!secretHash };
};
