'use strict';
/* Verification codes (2FA) on screen. The codes themselves: otp.js. */

// ---------- verification codes ----------
async function hmacWeb(alg, key, msg) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }[alg] }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, msg));
}
const otpOf = (it) => window.otp.configOf(it);
const otpCode = (cfg) => window.otp.code(cfg, hmacWeb);

// Every second: refresh the visible codes and their countdown rings.
async function tickCodes() {
  const els = document.querySelectorAll('[data-otp]');
  for (const el of els) {
    const it = state.items.find((x) => x.id === el.dataset.otp);
    const cfg = it && otpOf(it);
    if (!cfg) continue;
    const left = window.otp.remaining(cfg);
    const code = window.otp.pretty(await otpCode(cfg));
    const txt = el.querySelector('.otp-code');
    if (txt && txt.textContent !== code) {
      const fresh = /\d/.test(txt.textContent); // a new code, not the first fill
      txt.textContent = code;
      if (fresh) { txt.classList.remove('tick'); void txt.offsetWidth; txt.classList.add('tick'); }
    }
    const ring = el.querySelector('.otp-ring');
    if (ring) {
      const frac = left / cfg.period;
      const prev = parseFloat(ring.dataset.left || '0');
      ring.dataset.left = String(frac);
      // a new period: the ring refills with a spring instead of sweeping backwards
      if (frac > prev + 0.02) { ring.classList.add('refill'); clearTimeout(ring._refill); ring._refill = setTimeout(() => ring.classList.remove('refill'), 700); }
      ring.style.setProperty('--left', String(frac));
      ring.classList.toggle('ending', left <= 5);
      ring.title = `New code in ${left} s`;
    }
  }
}
setInterval(tickCodes, 1000);
function otpRing() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'otp-ring');
  s.setAttribute('viewBox', '0 0 20 20');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<circle cx="10" cy="10" r="8" class="track"/><circle cx="10" cy="10" r="8" class="left" pathLength="100"/>';
  return s;
}
