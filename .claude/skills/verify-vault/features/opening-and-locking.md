# Opening, locking, the vault file

## Sub-features

- First run: a three-page tour, then one master password. Unlocking by password, by passkey, from quick search, from the passkey prompt and from the browser.
- Locking: the button, Ctrl+L, 5 minutes idle, Windows locking or sleeping. Every window that showed data starts over in a fresh process.
- Saving, `vault.json.bak`, encrypted backup and restore, changing the master password, vaults from Vault 1.3 and older.

## How to get to it (user POV)

Start Vault. ••• → Back Up Vault / Restore From Backup / Change Master Password.

## Driving it with run.mjs

- `make` and `open` (see SKILL.md): a vault from another version, both ways. This is the test that matters most.
- `walk` steps `firstRun`, `dialogs`, `locking`; `probes <folder> locks`.

## Gotchas

- How the vault is encrypted and stored changes only when the owner asks for it. `vaultfile.js` is the format.
- The caches next to the vault (logos, mail) must never stop it from locking.
- A window that restarts while the vault is open shows the open vault: `src/start.js` has to be the last script.
