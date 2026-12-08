// Runs the verify scripts on a copy of Vault, always with a throw-away vault in the temp folder.
//   node run.mjs copy <git ref | staged> <new folder>  a copy of that version to test (staged: what would be committed)
//   node run.mjs smoke <folder>                         the app's own self-test (about 4 minutes)
//   node run.mjs browser <folder>                       the same, plus the extension in a real Edge with its own profile
//   node run.mjs walk <folder> <recording folder>       every screen, written down (compare.mjs compares two)
//   node run.mjs probes <folder> [part of a name]       bugs that must not come back
//   node run.mjs make|open <folder> <vault folder>      a vault made by one version, opened by another
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
const [what, target, more] = process.argv.slice(2);

// Never deletes anything: the copy holds a link to the real node_modules, so it always goes into a new folder.
function copy(ref, folder) {
  if (existsSync(folder)) throw new Error(`${folder} is already there: pick a new name`);
  mkdirSync(folder, { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: repo, maxBuffer: 1 << 28 });
  const tree = ref === 'staged' ? git('write-tree').toString().trim() : ref;
  const files = git('ls-tree', '-r', '-z', '--name-only', tree).toString().split('\0').filter(Boolean);
  for (const f of files) {
    mkdirSync(dirname(join(folder, f)), { recursive: true });
    writeFileSync(join(folder, f), git('cat-file', 'blob', `${tree}:${f}`)); // the exact bytes git keeps
  }
  symlinkSync(join(repo, 'node_modules'), join(folder, 'node_modules'), 'junction');
  // Versions from before this skill: the two lines it needs from the test entry.
  const patch = (file, has, from, to) => {
    const text = readFileSync(join(folder, file), 'utf8');
    if (!text.includes(has)) writeFileSync(join(folder, file), text.replace(from, to));
  };
  patch('scripts/smoke.js', 'VAULT_SMOKE_SCRIPT', 'getLogos, test }) {', '$&\n  if (process.env.VAULT_SMOKE_SCRIPT) return require(path.resolve(process.env.VAULT_SMOKE_SCRIPT))(arguments[0]);');
  patch('main.js', 'testWorkArea, passkeyRequest', 'test: { testWorkArea, PW,', 'test: { testWorkArea, passkeyRequest, PW,');
  console.log(`${ref} (${files.length} files) is in ${folder}`);
}

function electron(folder, env) {
  const app = spawn(join(folder, 'node_modules/electron/dist/electron.exe'), ['.', '--smoke'], { cwd: folder, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const limit = setTimeout(() => { console.log('STOPPED  no end after 9 minutes'); app.kill(); }, 9 * 60 * 1000);
  const show = (d) => { for (const line of String(d).split(/\r?\n/)) if (line && !/FIDO:|trace-warnings/.test(line) && !(/^(smoke|browser)$/.test(what) && line.startsWith('PASS'))) console.log(line.slice(0, 500)); };
  app.stdout.on('data', show);
  app.stderr.on('data', show);
  app.on('exit', (code) => { clearTimeout(limit); process.exitCode = code ?? 1; });
}

const script = (name) => ({ VAULT_SMOKE_SCRIPT: join(here, name) });
if (what === 'copy') copy(target, resolve(more));
else if (what === 'smoke') electron(resolve(target), {});
else if (what === 'browser') electron(resolve(target), { VAULT_EXT_E2E: '1', VAULT_E2E_PAGES_ONLY: '1' });
else if (what === 'walk') electron(resolve(target), { ...script('walk.js'), VAULT_WALK_OUT: resolve(more) });
else if (what === 'probes') electron(resolve(target), { ...script('probes.js'), VAULT_PROBE: more ?? '' });
else if (what === 'make' || what === 'open') electron(resolve(target), { ...script('existing-vault.js'), VAULT_EXISTING: resolve(more), VAULT_EXISTING_DO: what });
else console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 7).join('\n'));
