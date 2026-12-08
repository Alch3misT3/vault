# Accounts: reading, editing, deleting

## Sub-features

- Views (All, Favorites, Codes, Security, Deleted, Passkeys, Wallet, Mail), search, stacks of accounts for one site.
- Edit with Ctrl+E, the button, or right-click; password generator, 2FA codes, extra fields, history of 10.
- Deleted accounts stay 30 days.

## How to get to it (user POV)

Pick a row. Right-click it, or press the Menu key, for everything else.

## Driving it with run.mjs

- `walk` steps `browsing`, `keyboard`, `editing`, `menus`, `stacks`; `probes <folder> edits`.
- What a view lists is the `VIEWS` table (`src/list.js`); what an entry can do is `KINDS` (`src/state.js`).

## Gotchas

- The list stays usable while something is being edited. Anything that replaces the draft starts with `if (editing() && !(await cancelEdit())) return;`; anything that changes another account leaves the draft alone (`updateItem`).
- That line waits only while editing. Waiting always would let two quick actions swap places.
