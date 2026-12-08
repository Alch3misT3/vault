// Tries a built Vault (win-unpacked from electron-builder): does it start, make a vault, lock, unlock and find updates?
//   node packaged.mjs <win-unpacked folder> <new data folder> [latest | update]
//     latest: it is newer than the newest release.  update: it is older, and must download the newest one.
//
// The built app has no test mode, so this keeps it away from the real Vault by itself:
// - its own data folder (--user-data-dir), and it stops before starting if that folder isn't new;
// - a file where the browsers' registration would go, so the real extension stays connected;
// - its own folder for downloaded updates, and it is ended hard, so nothing gets installed.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, data, expected = 'latest'] = [resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4]];
if (existsSync(data)) throw new Error(`${data} is already there: pick a new name`);
mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'NativeMessagingHosts'), 'in the way on purpose');
mkdirSync(join(data, 'Browser Extension')); // an extension folder from an older version: Vault refreshes it
const yml = join(folder, 'resources', 'app-update.yml');
const text = readFileSync(yml, 'utf8');
if (!/updaterCacheDirName: vault-updater-test/.test(text)) writeFileSync(yml, text.replace(/updaterCacheDirName: .*/, 'updaterCacheDirName: vault-updater-test'));
if (!/updaterCacheDirName: vault-updater-test/.test(readFileSync(yml, 'utf8'))) throw new Error('updates would land in the real folder');

const port = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const app = spawn(join(folder, 'Vault.exe'), ['--hidden', `--user-data-dir=${data}`, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${more ? '  — ' + more : ''}`); };

// ---- the window, over the DevTools protocol ----
const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page');
async function run(code, page = 'index.html') {
  const target = (await pages()).find((t) => t.url.endsWith('/' + page));
  if (!target) throw new Error('no window ' + page);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('window gone')); });
  const reply = await new Promise((r, j) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.onclose = () => j(new Error('window gone')); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true } })); });
  ws.onclose = null;
  ws.close();
  if (reply.result.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'error in the window');
  return reply.result.result.value;
}
async function until(expr, ms = 15000, page) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(150)) try { if (await run(`return (${expr});`, page)) return true; } catch { /* starting, or starting over */ }
  return false;
}
const type = (id, value) => run(`const el = document.getElementById('${id}'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true }));`);
const click = (id) => run(`document.getElementById('${id}').click();`).catch(() => {});
const MASTER = 'a made-up master password';

try {
  check('it starts and shows the welcome tour (so it is not looking at an existing vault)', await until("!document.getElementById('welcome').hidden"));
  const info = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${app.pid}").CommandLine | ConvertTo-Json`]).toString());
  check('it runs with its own data folder', info.includes(data));
  for (let i = 0; i < 3; i++) { await click('welcomeNext'); await wait(700); }
  await type('pw1', MASTER); await type('pw2', MASTER); await click('createGo');
  check('a vault is made in that folder', (await until("!document.getElementById('app').hidden")) && existsSync(join(data, 'vault.json')));
  await click('addBtn'); await until("!!document.getElementById('f-title')");
  await type('f-title', 'Netflix'); await type('f-user', 'someone@example.com'); await type('f-pw', 'made-Up-pass-1'); await run('saveEdit();');
  check('an account can be saved', await until("state.mode === 'view' && state.items.length === 1 && /Netflix/.test(document.getElementById('list').textContent)"));
  check('the file is encrypted', !/Netflix|someone@example|made-Up/.test(readFileSync(join(data, 'vault.json'), 'utf8')));
  await click('lockBtn');
  check('locking starts the window over, empty', await until("!document.getElementById('lock').hidden && document.getElementById('app').hidden && state.items.length === 0"));
  await wait(2500);
  await type('pw1', 'wrong'); await click('unlockGo');
  check('a wrong password is refused', await until("/Wrong password/.test(document.getElementById('lockError').textContent)"));
  await type('pw1', MASTER); await click('unlockGo');
  check('the right one opens it', await until("!document.getElementById('app').hidden && state.items[0] && state.items[0].password === 'made-Up-pass-1'"));
  check('quick search is ready in the background', await until("typeof st === 'object'", 5000, 'quick.html'));
  check('no source maps, no DevTools, no Node in the page', await run("return typeof require === 'undefined' && typeof process === 'undefined';"));

  const source = fileURLToPath(new URL('../../../../browser-extension/', import.meta.url));
  const files = readdirSync(source, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(source.length));
  const stale = files.filter((f) => { const copy = join(data, 'Browser Extension', f); return !existsSync(copy) || !readFileSync(copy).equals(readFileSync(join(source, f))); });
  check('the browser extension’s folder is refreshed', files.length > 8 && !stale.length, stale.join(', '));
  check('the browsers’ relay program is in the package', existsSync(join(folder, 'resources', 'vault-native-host.exe')));

  const version = await run('return (await vault.updateState()).version;');
  await run('vault.checkUpdates();');
  const status = () => run('return vault.updateState();');
  if (expected === 'latest') {
    const ok = await until("(await vault.updateState()).status === 'latest'", 60000);
    check('the update check answers “up to date”', ok, JSON.stringify(await status()));
  } else {
    const found = await until("['downloading', 'ready'].includes((await vault.updateState()).status)", 60000);
    check('it finds the newest release and downloads it', found, JSON.stringify(await status()));
    const ready = await until("(await vault.updateState()).status === 'ready'", 5 * 60000);
    check('the download is checked and ready to install', ready, JSON.stringify(await status()));
    check('the window offers the restart', await until("!document.getElementById('updateBar').hidden && document.getElementById('updateGo').textContent === 'Restart'"), version ?? '');
  }
  const log = existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8').trim().split('\n') : [];
  const surprises = log.filter((l) => l && !/native host setup failed: EEXIST|Cannot download differentially/.test(l));
  check('nothing unexpected in the log', !surprises.length, surprises.join(' | ').slice(0, 300));
} catch (e) { check('the test stopped', false, e.message); }
try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
