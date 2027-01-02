// Chooses an outfit. Pure functions only, so they can be tested without a browser.

export const TYPES = ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'];

export const outfitKey = (items) => items.map((i) => i.id).sort().join('|');

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Stable 0..1 number from text, so the same day always gives the same pick.
function hash01(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function hue(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function colourPenalty(items) {
  const bright = items.filter((i) => !i.neutral);
  let p = 0;
  for (let a = 0; a < bright.length; a++)
    for (let b = a + 1; b < bright.length; b++) {
      const diff = Math.abs(hue(bright[a].color) - hue(bright[b].color));
      if (Math.min(diff, 360 - diff) > 30) p += 2;
    }
  const patterned = items.filter((i) => i.pattern).length;
  return p + Math.max(0, patterned - 1) * 3;
}

const RECENT = { top: 4, dress: 4, bottom: 4, shoes: 0.5, outerwear: 3, accessory: 0 };

// Which warmth (1 light, 2 medium, 3 warm) suits the day.
export const wantedWarmth = (high) => (high >= 22 ? 1 : high >= 12 ? 2 : 3);
export const needsLayer = (w) => w.low < 12 || w.high < 15 || w.rain >= 50;

// Whether a styled look suits the day. A layer over a medium or warm top makes it warmer overall.
export function suitsWeather(look, weather) {
  const want = wantedWarmth(weather.high);
  const body = Math.max(...look.filter((i) => i.type === 'top' || i.type === 'dress').map((i) => i.warmth));
  const layer = look.find((i) => i.type === 'outerwear');
  const feel = layer ? Math.min(3, Math.max(body, layer.warmth) + (body > 1 ? 1 : 0)) : body;
  const ok = Math.abs(feel - want) < 2 && look.every((i) => i.type !== 'bottom' || Math.abs(i.warmth - want) < 2) &&
    (layer || body === 3 || !needsLayer(weather));
  return ok ? 2 - 2 * Math.abs(feel - want) : null;
}

/**
 * looks: styled outfits, [{ids, dressiness}]. These are used first; mixing by rule is the fallback.
 * items: the closet. history: [{date, ids, status: 'worn' | 'skipped'}].
 * weather: {high, low, rain} in °C and %. dressiness: 1 casual, 2 smart, 3 dressy.
 * Returns the best list of items, or null if nothing is left to suggest.
 */
export function pickOutfit({ items, looks = [], history, weather, dressiness, date }) {
  const by = Object.fromEntries(TYPES.map((t) => [t, items.filter((i) => i.type === t)]));
  const want = wantedWarmth(weather.high);

  const lastWorn = {}, taste = {}, wornKeys = {};
  const skippedKeys = new Set(), skippedPieces = {};
  for (const h of history) {
    const key = [...h.ids].sort().join('|');
    const ago = daysBetween(h.date, date);
    if (h.status === 'worn') {
      wornKeys[key] = Math.min(wornKeys[key] ?? Infinity, ago);
      for (const id of h.ids) lastWorn[id] = Math.min(lastWorn[id] ?? Infinity, ago);
    } else if (ago === 0) {
      skippedKeys.add(key);
      for (const id of h.ids) skippedPieces[id] = (skippedPieces[id] || 0) + 1;
    }
    const delta = h.status === 'worn' ? 0.6 : -0.6;
    for (const a of h.ids) for (const b of h.ids) if (a < b) taste[a + '|' + b] = (taste[a + '|' + b] || 0) + delta;
  }

  const itemScore = (i) => {
    const off = Math.abs(i.warmth - want);
    // Jeans are fine on a cold day; shorts are not.
    let s = -(i.type === 'bottom' ? [0, 1, 6][off] : 2 * off) - 2 * Math.abs(i.dressiness - dressiness);
    const ago = lastWorn[i.id];
    if (ago !== undefined && ago < 7) s -= RECENT[i.type] * (1 - ago / 7);
    if (i.type !== 'shoes' && i.type !== 'outerwear') s -= 1.5 * (skippedPieces[i.id] || 0);
    return s;
  };
  const base = new Map(items.map((i) => [i.id, itemScore(i)]));

  const byId = new Map(items.map((i) => [i.id, i]));
  let styled = null, styledScore = -Infinity;
  for (const { ids, dressiness: d } of looks) {
    const look = ids.map((id) => byId.get(id));
    if (d !== dressiness || look.includes(undefined)) continue;
    const key = outfitKey(look), fit = suitsWeather(look, weather);
    if (fit === null || skippedKeys.has(key)) continue;
    let s = fit + 1.5 * hash01(date + key);
    for (const i of look) {
      const ago = lastWorn[i.id];
      if (ago < 7) s -= RECENT[i.type] * (1 - ago / 7);
      s -= 1.5 * (skippedPieces[i.id] || 0);
    }
    if (wornKeys[key] < 21) s -= 8;
    const sorted = [...ids].sort();
    for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length; b++)
      s += Math.max(-2, Math.min(2, taste[sorted[a] + '|' + sorted[b]] || 0));
    if (s > styledScore) { styledScore = s; styled = look; }
  }
  if (styled) return styled;

  const bodies = by.dress.map((d) => [d]);
  for (const t of by.top) for (const b of by.bottom) bodies.push([t, b]);
  const shoes = by.shoes.length ? by.shoes : [null];
  const layers = needsLayer(weather) && by.outerwear.length ? by.outerwear : [null];

  let best = null, bestScore = -Infinity;
  for (const body of bodies) for (const shoe of shoes) for (const layer of layers) {
    const outfit = [...body, shoe, layer].filter(Boolean);
    const key = outfitKey(outfit);
    if (skippedKeys.has(key)) continue;
    // A dress is one piece where separates are two, so average the body's score.
    let s = body.reduce((n, i) => n + base.get(i.id), 0) / body.length * 2;
    if (shoe) s += base.get(shoe.id);
    if (layer) s += base.get(layer.id);
    s -= colourPenalty(outfit);
    if (wornKeys[key] < 21) s -= 3;
    const ids = outfit.map((i) => i.id).sort();
    for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++)
      s += Math.max(-2, Math.min(2, taste[ids[a] + '|' + ids[b]] || 0));
    s += 1.5 * hash01(date + key);
    if (s > bestScore) { bestScore = s; best = outfit; }
  }
  return best;
}
