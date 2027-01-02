import test from 'node:test';
import assert from 'node:assert/strict';
import { pickOutfit, outfitKey } from '../docs/picker.js';
import { sampleCloset } from '../docs/drawings.js';

const items = sampleCloset();
const cold = { high: 2, low: -5, rain: 10 }, hot = { high: 29, low: 20, rain: 0 };
const pick = (o = {}) => pickOutfit({ items, history: [], weather: cold, dressiness: 1, date: '2026-12-30', ...o });
const types = (o) => o.map((i) => i.type);
const wore = (o, date, status = 'worn') => ({ date, status, ids: o.map((i) => i.id) });

test('every pick is a wearable outfit', () => {
  for (const weather of [cold, hot]) for (const dressiness of [1, 2, 3]) for (let d = 1; d <= 28; d++) {
    const t = types(pick({ weather, dressiness, date: `2026-02-${String(d).padStart(2, '0')}` }));
    assert.ok(t.includes('dress') !== (t.includes('top') && t.includes('bottom')), t.join());
    assert.equal(t.filter((x) => x === 'shoes').length, 1);
    assert.equal(t.includes('outerwear'), weather === cold);
  }
});

test('same day gives the same pick', () => assert.equal(outfitKey(pick()), outfitKey(pick())));

test('clothes suit the weather', () => {
  assert.ok(pick({ weather: hot }).every((i) => i.warmth <= 2));
  assert.ok(!pick().some((i) => i.name === 'Linen shorts'));
});

test('rain adds a layer on a mild day', () =>
  assert.ok(types(pick({ weather: { high: 20, low: 14, rain: 80 } })).includes('outerwear')));

test('does not repeat yesterday\'s outfit', () => {
  const first = pick();
  const next = pick({ date: '2026-12-31', history: [wore(first, '2026-12-30')] });
  assert.notEqual(outfitKey(first), outfitKey(next));
});

test('"Try another" never repeats, then runs out cleanly', () => {
  const few = items.filter((i) => ['sample-1', 'sample-2', 'sample-6', 'sample-7'].includes(i.id));
  const history = [], seen = new Set();
  for (let n = 0; n < 4; n++) {
    const o = pick({ items: few, history });
    assert.ok(!seen.has(outfitKey(o)));
    seen.add(outfitKey(o));
    history.push(wore(o, '2026-12-30', 'skipped'));
  }
  assert.equal(pick({ items: few, history }), null);
});

test('no outfit from a closet that cannot make one', () => {
  assert.equal(pick({ items: [] }), null);
  assert.equal(pick({ items: items.filter((i) => i.type === 'top') }), null);
});

test('works without shoes or outerwear', () =>
  assert.ok(pick({ items: items.filter((i) => ['top', 'bottom'].includes(i.type)) }).length === 2));

const L = (dressiness, ...ns) => ({ dressiness, ids: ns.map((n) => 'sample-' + n) });
const looks = [L(1, 4, 6, 15), L(1, 5, 6, 15), L(1, 1, 9, 14), L(2, 4, 8, 15)];

test('styled looks come first and suit the weather', () => {
  assert.ok(['sample-4', 'sample-5'].includes(pick({ looks })[0].id));
  assert.equal(outfitKey(pick({ looks, weather: hot })), [...looks[2].ids].sort().join('|'));
  assert.equal(outfitKey(pick({ looks, dressiness: 2 })), [...looks[3].ids].sort().join('|'));
});

test('falls back to mixing when styled looks run out or lose a piece', () => {
  const history = looks.slice(0, 2).map((l) => ({ date: '2026-12-30', status: 'skipped', ids: l.ids }));
  const o = outfitKey(pick({ looks, history }));
  assert.ok(o && !looks.some((l) => [...l.ids].sort().join('|') === o));
  assert.ok(pick({ looks: [L(1, 99, 6)] }));
});

test('a styled look can include accessories, and mixing by rule ignores them', () => {
  const belt = { ...items[0], id: 'belt', type: 'accessory', name: 'Brown belt', warmth: 1 };
  const closet = [...items, belt], ids = [...looks[0].ids, 'belt'];
  assert.equal(outfitKey(pick({ items: closet, looks: [{ ids, dressiness: 1 }] })), [...ids].sort().join('|'));
  assert.ok(!types(pick({ items: closet })).includes('accessory'));
  assert.ok(pick({ items: closet, looks: [{ ids, dressiness: 1 }], history: [wore([belt], '2026-12-29')] }));
});
