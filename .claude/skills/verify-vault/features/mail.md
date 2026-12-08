# Generated email and mail

## Sub-features

- One-time inboxes (mail.tm), hidden addresses (SimpleLogin, addy.io, Firefox Relay, read over IMAP), addresses on the owner's domain (a Cloudflare Worker).
- Reading mail in Vault: cleaned HTML in a sandboxed frame, codes shown big.

## How to get to it (user POV)

••• → Email Addresses. The Mail tab appears once something is set up.

## Driving it with run.mjs

- `smoke` runs every service as a local fake, and the Worker with wrangler. `VAULT_SMOKE_ONLY=mail npm run smoke` runs only the mail part.
- `walk` step `mailScreens`; `probes <folder> mail`.

## Gotchas

- A check can still be running when Vault locks, or when an address is deleted. What comes back late must change nothing (`mail/store.js`, `patchAddr` in `mail/index.js`).
- Mail fetched from a one-time inbox or the Worker is gone there afterwards: the local file is the only copy.
