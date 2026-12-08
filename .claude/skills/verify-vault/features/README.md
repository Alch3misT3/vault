# What Vault does, and how it is tested

| Feature | Code | Covered by |
|---|---|---|
| [Opening, locking, the vault file](opening-and-locking.md) | `vault.js`, `vaultfile.js`, `src/lock.js` | smoke, `make`/`open`, probes |
| [Accounts: reading, editing, deleting](accounts.md) | `src/account.js`, `src/list.js`, `src/state.js` | walk, probes, smoke |
| [Browser extension](browser-extension.md) | `bridge.js`, `browser-extension/` | `browser`, walk, probes |
| [Generated email and mail](mail.md) | `mail/`, `src/mail.js` | smoke (fake services), probes |
| Password changes, queue, breach check | `pwchange.js`, `src/changes.js` | walk (`security`), smoke |
| Wallet | `src/wallet.js`, `src/cards.js` | walk (`wallet`), probes |
| Quick search | `quickpanel.js`, `src/quick.js` | walk (`otherWindows`), smoke |
| Passkeys: unlocking Vault, and for websites | `src/passkeys.js`, `passkeyprompt.js`, `passkeys.js` | smoke (virtual authenticators), walk |
| Site logos | `logos.js` | smoke (local test websites) |
| Updates, the built app | `updates.js`, `main.js` | `packaged.mjs` (finds and downloads a real release; installs nothing) |
| Tray, start with Windows, the installer itself | `main.js`, `package.json` | **not covered** |
