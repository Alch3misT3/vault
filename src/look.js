'use strict';
/* How accounts look and sort, the same in every one of Vault's windows. */

const TILE_COLORS = ['#0a6cff', '#5856d6', '#9b4dca', '#d6245a', '#d9352b', '#c25e00', '#1d8f47', '#11809a', '#3a5bd9', '#0f8a7a'];
// A stable pick for a name without a known brand colour.
function hashColor(name) {
  let x = 0;
  for (const ch of String(name).trim().toLowerCase()) x = (x * 31 + ch.codePointAt(0)) >>> 0;
  return TILE_COLORS[x % TILE_COLORS.length];
}
const letterOf = (name) => (String(name).match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
const favoritesFirst = (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0);

// A search: every word must be somewhere in the text. Answers null, or how well the title fits (0 is best).
function searchFor(query) {
  const q = query.trim().toLowerCase();
  const terms = q.split(/\s+/);
  return (title, text) => {
    const t = title.toLowerCase();
    const hay = text.toLowerCase();
    if (!terms.every((x) => hay.includes(x))) return null;
    if (t.startsWith(q)) return 0;
    if (t.split(/[\s.\-_@]+/).some((w) => w.startsWith(terms[0]))) return 1;
    return t.includes(terms[0]) ? 2 : 3;
  };
}
