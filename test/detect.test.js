import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBoard } from '../js/detect.js';
import { renderBoard } from '../js/sample-board.js';
import { generatePuzzle, rng } from '../js/generate.js';
import { createPuzzle, findSolutions } from '../js/solver.js';

/** Relabel regions by first appearance so two readings can be compared. */
function canonical(grid) {
  const map = new Map();
  return grid.map((row) => [...row].map((v) => {
    if (!map.has(v)) map.set(v, String.fromCharCode(65 + map.size));
    return map.get(v);
  }).join(''));
}

const toGrid = (b) => Array.from({ length: b.n }, (_, r) => b.regions.slice(r * b.n, (r + 1) * b.n).map((g) => String.fromCharCode(65 + g)).join(''));

const solvable = (b) => {
  try {
    const r = findSolutions(createPuzzle(toGrid(b)), { limit: 2 });
    return r.complete && r.solutions.length === 1;
  } catch {
    return false;
  }
};

/** Random ✕ marks and a few correct cats, like a game in progress. */
function marksFor(n, solution, seed) {
  const rand = rng(seed);
  const marks = {};
  for (let i = 0; i < n * n; i++) if (rand() < 0.25) marks[i] = 'x';
  solution.slice(0, Math.ceil(n / 3)).forEach((i) => { marks[i] = 'cat'; });
  return marks;
}

for (const style of ['tiles', 'lines']) {
  test(`reads ${style}-style boards of every size`, () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      const { grid, solution } = generatePuzzle(n, 500 + n);
      const img = renderBoard(grid, { style, noise: 5, seed: n, width: 540, height: 960 });
      const d = detectBoard(img, { accept: solvable });
      assert.ok(d.ok, `${style} ${n}×${n}: ${d.message}`);
      assert.equal(d.n, n);
      assert.deepEqual(canonical(toGrid(d)), canonical(grid), `${style} ${n}×${n}`);
      // the box should hug the real board
      assert.ok(Math.abs(d.box.x - img.board.x) < img.board.w / n / 3, 'box x');
      assert.ok(Math.abs(d.box.w - img.board.w) < img.board.w / n / 2, 'box w');
      void solution;
    }
  });
}

test('reads boards covered in ✕ marks and cats', () => {
  for (const n of [6, 8, 9]) {
    const { grid, solution } = generatePuzzle(n, 900 + n);
    const img = renderBoard(grid, { marks: marksFor(n, solution, n), noise: 6, seed: n, width: 540, height: 960 });
    const d = detectBoard(img, { accept: solvable });
    assert.ok(d.ok, `${n}×${n}: ${d.message}`);
    assert.deepEqual(canonical(toGrid(d)), canonical(grid), `${n}×${n} with marks`);
  }
});

test('reads a tight crop with no background around the board', () => {
  const { grid } = generatePuzzle(7, 77);
  const full = renderBoard(grid, { width: 500, height: 900 });
  const { x, y, w, h } = full.board;
  const cw = Math.round(w) + 4, ch = Math.round(h) + 4, ox = Math.round(x) - 2, oy = Math.round(y) - 2;
  const data = new Uint8ClampedArray(cw * ch * 4);
  for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
    const s = ((oy + yy) * full.width + ox + xx) * 4, t = (yy * cw + xx) * 4;
    data.set(full.data.subarray(s, s + 4), t);
  }
  const d = detectBoard({ width: cw, height: ch, data }, { accept: solvable });
  assert.ok(d.ok, d.message);
  assert.deepEqual(canonical(toGrid(d)), canonical(grid));
});

test('says so when there is no board', () => {
  const W = 300, H = 300, data = new Uint8ClampedArray(W * H * 4).fill(240);
  const d = detectBoard({ width: W, height: H, data });
  assert.equal(d.ok, false);
});
