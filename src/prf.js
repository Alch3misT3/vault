'use strict';
/* Unlocking Vault with a passkey (WebAuthn PRF), on the lock screen and in the passkey prompt.
   Windows shows its own dialog (phone by QR code, Windows Hello PIN, USB security key). The passkey's PRF
   output is the secret: Vault uses it to unwrap the vault key. */

const bytesOf = (b64s) => Uint8Array.from(atob(b64s), (c) => c.charCodeAt(0));
const fromB64url = (s) => bytesOf(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
const b64of = (buf) => { let s = ''; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s); };
const prfOut = (cred) => { const p = cred && cred.getClientExtensionResults().prf; return p && p.results && p.results.first ? p.results.first : null; };
const credentialRef = (p) => ({ type: 'public-key', id: fromB64url(p.id), ...(p.transports.length ? { transports: p.transports } : {}) });

// choices: the passkeys that unlock this vault, [{ id, salt, transports }]. Answers { id, prf } for the main
// process, or null when the passkey gave no PRF output. Throws when the user cancels.
async function askUnlockPasskey(choices) {
  const evalByCredential = Object.fromEntries(choices.map((p) => [p.id, { first: bytesOf(p.salt) }]));
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required', timeout: 120000,
    allowCredentials: choices.map(credentialRef), extensions: { prf: { evalByCredential } },
  } });
  const out = prfOut(cred);
  return out ? { id: cred.id, prf: b64of(out) } : null;
}
