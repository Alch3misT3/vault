'use strict';
/* Site logos, the tile each account shows, and the colour field behind the glass. */

// ---------- site logos ----------
// Fetched by the main process from each site itself and kept encrypted with the vault.
// domain -> { src: 'data:image/png…' | null, color, bg, size }
const logos = { on: true, map: new Map() };
const domainOf = (item) => { const l = item && window.loginLink(item); return l ? l.host : ''; };
const logoOf = (item) => (logos.on ? logos.map.get(domainOf(item)) : null) || null;

// The site's real colour: from its logo, else the known brand colour, else a stable pick.
function tileColor(item) {
  if (item.wallet || item.wtype) return walletColor(item.wallet || item);
  const lg = logoOf(item);
  return (lg && lg.color) || window.brandColor(item) || hashColor(item.title || item.website || '');
}
const hexRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const lum = (hex) => { const c = hexRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
function rgbHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn; const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh * 60, s, l];
}
const hsl = (hh, s, l) => `hsl(${Math.round(hh)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
// Letter tiles: white letters need a dark-enough colour, otherwise the letter goes dark.
function tileStyle(color) {
  const light = lum(color) > 0.42;
  return { bg: color, ink: light ? '#1c1c1f' : '#fff' };
}
// The colour field behind the glass: the logo colour, kept in a range where text on the glass stays readable.
function tintColor(item) {
  const [hh, s, l] = rgbHsl(hexRgb(tileColor(item)));
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  return hsl(hh, Math.min(s, 0.85), Math.max(dark ? 0.22 : 0.3, Math.min(l, dark ? 0.5 : 0.6)));
}

function tile(item, big) {
  if (item.wallet || item.wtype) return walletTile(item, big);
  const domain = domainOf(item);
  const lg = logoOf(item);
  const cls = 'tile' + (big ? ' big' : '');
  if (lg && lg.src) {
    // a real logo; small icons sit inset on their own background instead of being blown up
    return h('div', { class: cls + ' logo' + (lg.size < (big ? 96 : 48) ? ' inset' : ''), style: `--tile:${lg.bg || '#ffffff'}`, 'data-domain': domain, 'aria-hidden': 'true' },
      h('img', { src: lg.src, alt: '', draggable: 'false' }));
  }
  const t = tileStyle(tileColor(item));
  return h('div', { class: cls, style: `--tile:${t.bg};--ink:${t.ink}`, 'data-domain': domain, 'aria-hidden': 'true' }, letterOf(item.title || item.website || '?'));
}

// New logos arrived: swap the tiles in place (no re-render, so nothing jumps or loses its scroll).
function applyLogos(update) {
  for (const [d, v] of Object.entries(update || {})) { if (v) logos.map.set(d, v); else logos.map.delete(d); }
  for (const el of document.querySelectorAll('#app .tile[data-domain]')) {
    const d = el.dataset.domain;
    if (!update || !(d in update)) continue;
    const it = el.closest('.row') ? state.items.find((x) => x.id === el.closest('.row').dataset.id)
      : state.mode !== 'view' ? state.draft : current();
    if (!it) continue;
    const fresh = tile(it, el.classList.contains('big'));
    if (el.id) fresh.id = el.id;
    el.replaceWith(fresh);
  }
  const cur = state.mode !== 'view' ? state.draft : current();
  if (cur && update && domainOf(cur) in update) setTint(cur);
}
// Ask the main process for the logos of every account (it fetches missing or week-old ones in the background).
async function requestLogos() {
  const domains = [...new Set(state.items.map(domainOf).filter(Boolean))];
  const r = await api.logos(domains);
  if (!r) return;
  logos.on = r.on;
  logos.map = new Map(Object.entries(r.map || {}));
  applyLogos(r.map);
}
async function setLogos(on) {
  const r = await api.setPref('logos', on);
  logos.on = !!(r && r.logos);
  if (!logos.on) logos.map.clear();
  render();
  if (logos.on) requestLogos();
  toast(logos.on ? 'Site logos on' : 'Site logos off · nothing is downloaded');
}
api.onLogos(applyLogos);

// The colour field behind the glass takes on the selected account's colour.
let lastShownId = null;
function setTint(item) {
  const name = item ? (item.title || item.website || '').trim() : '';
  const color = name ? tintColor(item) : '#0a6cff';
  document.documentElement.style.setProperty('--tint', color);
  const [a, b] = document.querySelectorAll('.backdrop .b1');
  const on = a.classList.contains('off') ? b : a;
  const off = on === a ? b : a;
  if (on.dataset.color === color) return;
  off.style.backgroundColor = color;
  off.dataset.color = color;
  off.classList.remove('off');
  on.classList.add('off');
}
