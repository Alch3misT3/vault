// Same screens, same saved data, same requests? Compares two recordings made by walk.js.
//   node compare.mjs <recording before> <recording after>
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [a, b] = process.argv.slice(2);
const files = [...new Set([...readdirSync(a), ...readdirSync(b)])].sort();
// Made new by the main process on every run: ids, keys and the like. Everything else must match exactly.
const plain = (s) =>
  s
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, 'UUID')
    .replace(/"(credentialId|privateKey|created|lastUsed|id)": ?("[^"]{40,}"|\d{13})/g, '"$1":X')
    .replace(/"exportedAt": "[^"]+"/, '"exportedAt": X')
    .replace(/vault-smoke-\d+/g, 'vault-smoke-N')
    .replace(/browser:saved \["[0-9a-f]{16}"/g, 'browser:saved ["REQUEST"')
    .replace(/<!--.*?-->/g, '') // what nobody sees: comments and empty lines of the page
    .split('\n')
    .filter((line) => line.trim());
let different = 0;
const say = (text) => different <= 20 && console.log(text);
for (const f of files) {
  if (!existsSync(join(a, f)) || !existsSync(join(b, f))) {
    different++;
    say(`${f}: only in ${existsSync(join(a, f)) ? 'before' : 'after'}`);
    continue;
  }
  const [x, y] = [a, b].map((d) => plain(readFileSync(join(d, f), 'utf8')));
  const at = x.findIndex((line, i) => line !== y[i]);
  if (at < 0 && x.length === y.length) continue;
  different++;
  const i = at < 0 ? x.length : at;
  say(`${f}: line ${i + 1}\n    before: ${(x[i] ?? '(nothing)').slice(0, 260)}\n    after:  ${(y[i] ?? '(nothing)').slice(0, 260)}`);
}
console.log(different ? `\n${different} of ${files.length} recorded files differ` : `Identical: ${files.length} recorded files`);
process.exit(different ? 1 : 0);
