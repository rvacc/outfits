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
