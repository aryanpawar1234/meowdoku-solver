import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPuzzle, solve } from '../js/solver.js';
import { explain, toText } from '../js/explain.js';
import { generatePuzzle } from '../js/generate.js';

const LEVEL = ['PGYYY', 'PYYYL', 'PBYYL', 'PBYYL', 'PBBYL'];

test('each cat explains every other cell of its deciding unit', () => {
  const p = createPuzzle(LEVEL);
  const res = solve(p);
  const cats = explain(p, res);
  assert.equal(cats.length, 5);
  for (const c of cats) {
    const unitCells = p.units[c.unit.kind][c.unit.index];
    assert.ok(unitCells.includes(c.cell));
    assert.deepEqual(c.others.map((o) => o.cell), unitCells.filter((j) => j !== c.cell));
    for (const o of c.others) {
      // a reason can only rely on what was known before this cat was found
      assert.ok(o.stepId < c.stepId, `reason for ${o.cell} comes after the cat`);
      const text = toText(o.reason, p.n);
      assert.ok(text.length > 10 && !/undefined|NaN/.test(text), text);
    }
  }
});

test('explanations read naturally', () => {
  const p = createPuzzle(LEVEL);
  const names = ['Blue', 'Green', 'Lavender', 'Pink', 'Yellow'];
  const cats = explain(p, solve(p));
  const first = cats[0];
  assert.equal(toText(first.headline, p.n, names), 'Green has only one box, so its cat goes here.');
  const blue = cats.find((c) => names[c.region] === 'Blue');
  assert.equal(toText(blue.headline, p.n, names), 'The only box left for Blue.');
  assert.match(toText(blue.others[0].reason, p.n, names), /^Same column as the cat at R1 C2\.$/);
});

test('explanations stay well-formed on harder puzzles', () => {
  for (const [n, seed] of [[8, 3], [9, 11], [10, 7], [11, 5]]) {
    const { grid } = generatePuzzle(n, seed);
    const p = createPuzzle(grid);
    const res = solve(p);
    for (const c of explain(p, res)) {
      for (const t of [c.headline, c.lead, ...c.others.map((o) => o.reason)]) {
        const text = toText(t, p.n);
        assert.ok(!/undefined|NaN|\[object/.test(text), text);
      }
    }
  }
});
