import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPuzzle, solve, CAT, OUT, OPEN } from '../js/solver.js';
import { buildMoves, cellRanges, clearGroups, whatIfFrames } from '../js/walkthrough.js';
import { toText } from '../js/explain.js';
import { generatePuzzle } from '../js/generate.js';

// Level 256 (10×10), the board the move order below was checked against by hand
const L256 = [
  'AAAAABBBBB', 'AAAAABBBBB', 'AAAACBBBBB', 'ACCCCBBDBB', 'CCCCDDDDDE',
  'CCCFFFGDDE', 'HHHFFFGGDE', 'HHIFFFGDDE', 'HJJFFGGGEE', 'JJJFFGGGEE',
];
const NAMES = 'ABCDEFGHIJ'.split('');
const at = (r, c) => (r - 1) * 10 + (c - 1);

test('Level 256 opens the way a person solves it', () => {
  const p = createPuzzle(L256);
  const res = solve(p);
  const { moves } = buildMoves(p, res);
  const [m1, m2, m3, m4, m5] = moves;

  // 1. the one-box color: a cat on R8 C3
  assert.equal(m1.kind, 'cat');
  assert.equal(m1.cell, at(8, 3));
  assert.equal(m1.tag, 'Cat found');

  // 2. cross out its row, column and the boxes touching it
  assert.equal(m2.kind, 'clear');
  assert.equal(m2.cell, at(8, 3));
  assert.ok(m2.removed.includes(at(8, 1)) && m2.removed.includes(at(1, 3)) && m2.removed.includes(at(9, 4)));
  assert.equal(m2.focus.reach, at(8, 3)); // its row, column and the boxes around it are lit

  // 3. the H color only fits in column 1, so the rest of column 1 is crossed out
  assert.equal(m3.kind, 'cross');
  assert.equal(m3.rule, 'confine');
  assert.deepEqual(cellRanges(10, m3.removed), ['R1–R6 C1', 'R10 C1']);
  assert.deepEqual(m3.deps, [1]);

  // 4. J has one box left: R10 C2. Its last other box went in step 3.
  assert.equal(m4.kind, 'cat');
  assert.equal(m4.cell, at(10, 2));
  assert.deepEqual(m4.deps, [2]);
  assert.match(toText(m4.depsText, 10, NAMES), /R10 C1.*step 3/);

  // 5. cross out around it
  assert.equal(m5.kind, 'clear');
  assert.equal(m5.cell, at(10, 2));
});

test('moves replay into the solution, one change at a time', () => {
  for (const [n, seed] of [[6, 3], [8, 11], [9, 5], [10, 21], [11, 2]]) {
    const { grid, solution } = generatePuzzle(n, seed);
    const p = createPuzzle(grid);
    const res = solve(p);
    const { moves, crossedIn } = buildMoves(p, res);
    let prev = new Uint8Array(p.N);
    moves.forEach((m, k) => {
      assert.ok(['cat', 'clear', 'cross'].includes(m.kind));
      assert.ok(m.fresh.length > 0, `move ${k + 1} changes nothing`);
      for (let i = 0; i < p.N; i++) {
        if (m.fresh.includes(i)) {
          assert.equal(prev[i], 0, `move ${k + 1} touches a box that was already decided`);
          assert.equal(m.after[i], m.kind === 'cat' ? CAT : OUT);
        } else {
          assert.equal(m.after[i], prev[i]);
        }
      }
      for (const d of m.deps) assert.ok(d < k, `move ${k + 1} depends on a later move`);
      assert.ok(toText(m.title, n, NAMES).length > 0);
      assert.ok(toText(m.body, n, NAMES).length > 0);
      if (m.kind === 'clear') assert.equal(moves[k - 1].kind, 'cat');
      prev = m.after;
    });
    const cats = [...prev.keys()].filter((i) => prev[i] === CAT).sort((a, b) => a - b);
    assert.deepEqual(cats, [...solution].sort((a, b) => a - b), `${n}×${n} seed ${seed}`);
    assert.equal(moves.filter((m) => m.kind === 'cat').length, n);
    for (let i = 0; i < p.N; i++) assert.equal(crossedIn[i] >= 0, prev[i] === OUT);
  }
});

test('cellRanges uses the longest straight runs', () => {
  assert.deepEqual(cellRanges(10, [at(1, 3), at(2, 3), at(3, 3), at(4, 3)]), ['R1–R4 C3']);
  assert.deepEqual(cellRanges(10, [at(10, 4), at(10, 5), at(10, 6)]), ['R10 C4–C6']);
  assert.deepEqual(cellRanges(10, [at(3, 4)]), ['R3 C4']);
  // a row run doesn't wrap onto the next row
  assert.deepEqual(cellRanges(5, [4, 5]), ['R1 C5', 'R2 C1']);
});

test('clearGroups splits a clear move into row, column and touching boxes', () => {
  const p = createPuzzle(L256);
  const { moves } = buildMoves(p, solve(p));
  const groups = clearGroups(p, moves[1]);
  const byLabel = Object.fromEntries(groups.map((g) => [g.label, g.text]));
  assert.equal(byLabel['Row 8'], 'C1–C2, C4–C10');
  assert.equal(byLabel['Column 3'], 'R1–R7, R9–R10');
  assert.ok(byLabel.Touching.includes('R7 C2') && byLabel.Touching.includes('R9 C4'));
  assert.equal(groups.reduce((a, g) => a + g.text.split(', ').length, 0) > 0, true);
});

test('Explain plays a what-if out until the watched unit is empty, then ends on the real board', () => {

  let seen = { contradiction: 0, attack: 0 };
  for (const [n, seed] of [[8, 6], [9, 38], [8, 7310], [10, 33], [11, 3]]) {
    const { grid } = generatePuzzle(n, seed);
    const p = createPuzzle(grid);
    const { moves } = buildMoves(p, solve(p));
    moves.forEach((m, k) => {
      if (m.rule !== 'contradiction' && m.rule !== 'attack') return;
      seen[m.rule]++;
      const before = k > 0 ? moves[k - 1].after : new Uint8Array(p.N);
      const { watch, beats, frames } = whatIfFrames(p, before, m);
      const tested = m.rule === 'contradiction' ? [m.cell] : m.cells;
      assert.deepEqual(watch, m.rule === 'contradiction' ? m.dead : m.victim);
      // one dead end per tested box, and the watched unit really is empty there
      const deads = frames.filter((f) => f.dead);
      assert.equal(deads.length, tested.length);
      for (const f of deads) assert.equal(f.left, 0);
      // pretend crosses only land on boxes that were open, never on the real board
      for (const f of frames) {
        for (const j of f.hypOut) assert.equal(before[j], OPEN);
        assert.ok(f.beat >= 0 && f.beat < beats.length);
        assert.ok(f.delay > 0);
      }
      // a what-if's forced cats appear in the solver's order
      if (m.rule === 'contradiction') assert.deepEqual(deads[0].hypCats, [m.cell, ...m.chain.map((c) => c.cell)]);
      // and it all ends on the board as it is after the move
      assert.deepEqual([...frames.at(-1).base], [...m.after]);
      assert.deepEqual(frames.at(-1).hypOut, []);
    });
  }
  assert.ok(seen.contradiction > 0 && seen.attack > 0);
});

test('What if steps say where to look, and how the other boxes’ tests would go', () => {
  const kinds = new Set();
  for (const [n, seed] of [[8, 6], [9, 38], [10, 33], [11, 3]]) {
    const { grid } = generatePuzzle(n, seed);
    const p = createPuzzle(grid);
    const res = solve(p);
    const solution = new Set(res.solution);
    const { moves } = buildMoves(p, res);
    const units = ['region', 'row', 'col'].flatMap((kind) => p.units[kind]);
    moves.forEach((m, k) => {
      if (m.rule !== 'contradiction') return;
      const before = k > 0 ? moves[k - 1].after : new Uint8Array(p.N);
      const open = (cells, s) => cells.filter((j) => s[j] === OPEN);

      // A is the box tested, and every listed box really leaves some unit one box
      assert.equal(m.where.items[0].cell, m.cell);
      assert.equal(m.where.items[0].label, 'A');
      assert.deepEqual(m.focus.marks.map((mk) => mk.cell), m.where.items.map((it) => it.cell));
      for (const t of [{ cell: m.cell, look: m.look, chain: m.chain }, ...m.options]) {
        const cells = open(p.units[t.look.unit.kind][t.look.unit.index], before);
        const kept = cells.filter((j) => !p.inZone[t.cell * p.N + j]);
        assert.ok(cells.length >= 2);
        assert.deepEqual(kept, [t.chain[0].cell]);
      }

      // each other box plays out to its verdict, then the board is put back
      m.options.forEach((o, i) => {
        const item = m.whyNot.items[i];
        kinds.add(item.kind);
        const { watch, frames } = whatIfFrames(p, before, m, { option: i });
        assert.deepEqual([...frames.at(-1).base], [...before]);
        assert.deepEqual(frames.at(-1).hypCats, []);
        const last = frames.filter((f) => f.hypCats.length).at(-1);
        assert.deepEqual(last.hypCats, [o.cell, ...o.chain.map((c) => c.cell)]);
        const hyp = before.slice();
        for (const j of last.hypOut) hyp[j] = OUT;
        for (const j of last.hypCats) hyp[j] = CAT;
        const free = units.filter((u) => !u.some((j) => hyp[j] === CAT)).map((u) => open(u, hyp).length);
        if (o.outcome === 'dead') {
          assert.deepEqual(watch, o.dead);
          assert.equal(frames.filter((f) => f.dead).length, 1);
          assert.ok(free.includes(0));
          assert.equal(item.kind, o.chain.length > m.chain.length ? 'longer' : 'same');
        } else {
          assert.equal(watch, null);
          assert.equal(frames.filter((f) => f.dead).length, 0);
          if (o.outcome === 'stuck') {
            assert.equal(item.kind, 'stuck');
            assert.ok(free.length > 0 && free.every((c) => c >= 2)); // nothing forced, nothing run out
          } else {
            assert.equal(item.kind, 'solved');
            assert.equal(free.length, 0);
            assert.ok(last.hypCats.every((j) => solution.has(j)) && solution.has(o.cell));
          }
        }
      });
    });
  }
  assert.deepEqual([...kinds].sort(), ['longer', 'same', 'solved', 'stuck']);
});
