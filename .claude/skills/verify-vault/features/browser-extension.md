# Browser extension

## Sub-features

- Pairing with a one-time code; the popup (search, fill, copy, 2FA code); the menu under sign-in, sign-up and checkout boxes; "Save this login?".
- Passkeys for websites, confirmed in Vault's own window.

## How to get to it (user POV)

••• → Connect a Browser. Then the Vault icon in the browser, or a click into a sign-in box.

## Driving it with run.mjs

- `browser`: the real extension in Edge with a throw-away profile and its own registration.
- `walk` step `browserExtension` asks every question and writes the answers to `extension-replies.txt`.

## Gotchas

- Browsers load a new extension only after a restart, so an old extension talks to a new Vault for a while: keep every reply field it reads.
- `browser-extension/links.js` is a copy of `src/links.js` (the folder must stand on its own).
- A login belongs to a site's owner, not to a domain ending: alice.github.io is not bob.github.io (`siteOf` in `bridge.js`).
