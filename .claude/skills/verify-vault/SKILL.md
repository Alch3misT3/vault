---
name: verify-vault
description: Prove that Vault (the Electron password manager in this repo) still works, or works the same, after a change. Drives the real app with a throw-away vault, records every screen, checks bugs that must not come back, and opens a vault made by another version. Use before every commit that touches the app, and whenever a bug is reported.
---

# Verify Vault

Vault runs for real, in its own window, with a throw-away vault in the temp folder. **Never** start it with
`npm start` or `Open Vault.cmd` to test something: without `--smoke` it opens the owner's real vault. Never read,
copy or open `%APPDATA%\Vault`.

Everything goes through `scripts/run.mjs` (run it without arguments for the list). It works on a **copy** of a
version, so you test exactly what you commit:

```
git add -A
node .claude/skills/verify-vault/scripts/run.mjs copy staged <new folder>
```

The folder must be new (the copy holds a link to the real `node_modules`, so nothing is ever deleted for you).
Put copies and recordings outside the repo.

## Doctor

`node run.mjs probes <folder> "month 13"` takes 20 seconds and ends with `1/1 probes passed`. If it doesn't start:
`npm install` in the repo (Electron missing), or another test is still running.

## Which test for what

| Change | Run |
|---|---|
| Anything | `smoke` (the app's own 407 checks, 4 minutes) |
| Code moved or rewritten, same behaviour wanted | `walk` on the version before and after, then `compare.mjs` |
| A bug fixed | add a probe that fails on the old version, then `probes` |
| `vault.js`, `vaultfile.js`, `mail/store.js`, `logos.js` | `make` with the released version, `open` with the new one, then `open` the released one on `<vault folder>/changed` |
| `bridge.js`, `nativehost.js`, `browser-extension/` | `browser` (real Edge, own profile) and `walk` (records what the extension gets) |

| Before a release | build outside the repo (`npx electron-builder --win nsis --publish never -c.directories.output=<folder>`), then `node packaged.mjs <folder>/win-unpacked <new data folder>`; once more with `-c.extraMetadata.version=<older>` and `update`, to prove the new version can still update itself |

One test at a time: they share the clipboard and the second screen.

```
node run.mjs copy v1.7.1 ../old && node run.mjs walk ../old ../rec-old
node run.mjs copy staged ../new && node run.mjs walk ../new ../rec-new
node compare.mjs ../rec-old ../rec-new        # "Identical: 296 recorded files", or the first line that differs per file
```

A difference is fine only when you can say which change made it.

## How it drives the app

`scripts/driver.js` clicks, types and presses keys in the page, by selector or by the words on a button, and waits
until nothing is underway. The window's clock and random numbers are fixed, so the same code gives the same pages.
Evidence: one `.html` per screen (structure, field values, focus, colours), `.json` with the decrypted test vault,
`calls.txt` with every call to the main process, `extension-replies.txt`, the exported files. Errors inside a window
fail the run even when the screen looks right.

`pairBrowser()` is a browser with the Vault extension, without the browser.

## Cleanup

Each run deletes its own throw-away vault and quits. Copies and recordings stay: they are the proof.

See [features/README.md](features/README.md) for what there is to test and how to reach it.
