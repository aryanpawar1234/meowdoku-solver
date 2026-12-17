import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPuzzle, solve, findSolutions } from '../js/solver.js';
import { generatePuzzle } from '../js/generate.js';

const LEVEL = ['PGYYY', 'PYYYL', 'PBYYL', 'PBYYL', 'PBBYL'];
const at = (n, r, c) => r * n + c;

test('solves a 5×5 board to its known answer', () => {
  const p = createPuzzle(LEVEL);
  const res = solve(p);
  assert.equal(res.status, 'solved');
  assert.equal(res.unique, true);
  const want = [at(5, 0, 1), at(5, 1, 3), at(5, 2, 0), at(5, 3, 4), at(5, 4, 2)];
  assert.deepEqual([...res.order].sort((a, b) => a - b), want);
  // the one-cell region is the obvious first move
  assert.equal(res.order[0], at(5, 0, 1));
});

test('rejects boards with the wrong number of regions or a ragged shape', () => {
  assert.throws(() => createPuzzle(['AAB', 'AAB', 'AAB']), /needs 3 color regions/);
  assert.throws(() => createPuzzle(['AB', 'A']), /Row 2/);
});

test('reports boards with no solution', () => {
  const res = solve(createPuzzle(['AB', 'AB']));
  assert.equal(res.status, 'unsolvable');
  assert.equal(res.solution, null);
});

test('flags boards with more than one solution', () => {
  // regions equal to rows: every valid non-touching layout works
  const p = createPuzzle(['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE']);
  assert.equal(findSolutions(p, { limit: 2 }).solutions.length, 2);
  const res = solve(p);
  assert.equal(res.unique, false);
  assert.equal(res.status, 'solved');
});

for (const n of [5, 6, 7, 8, 9, 10]) {
  test(`every deduction is sound on random ${n}×${n} puzzles`, () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { grid, solution } = generatePuzzle(n, seed * 1013 + n);
      const p = createPuzzle(grid);
      const res = solve(p);
      const sol = new Set(solution);
      assert.equal(res.status, 'solved', grid.join('/'));
      assert.deepEqual([...res.order].sort((a, b) => a - b), solution);
      for (const s of res.steps) {
        if (s.type === 'place') assert.ok(sol.has(s.cell), `placed a wrong cat in step ${s.id}`);
        for (const j of s.removed) assert.ok(!sol.has(j), `ruled out a solution cell in step ${s.id} (${s.rule ?? s.type})`);
      }
      // every cell is accounted for: a cat or ruled out exactly once
      for (let i = 0; i < p.N; i++) assert.ok(sol.has(i) ? res.placedBy[i] >= 0 : res.outBy[i] >= 0);
    }
  });
}
