// Random Meowdoku puzzle generator (used for the demo board and the tests).
import { createPuzzle, findSolutions } from './solver.js';

/** Small seeded PRNG (mulberry32) so puzzles are reproducible. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(a, rand) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A random placement of n non-touching cats, one per row and column. */
function randomCats(n, rand) {
  const cols = new Array(n);
  const used = new Uint8Array(n);
  const rec = (r) => {
    if (r === n) return true;
    for (const c of shuffle([...Array(n).keys()], rand)) {
      if (used[c] || (r > 0 && Math.abs(cols[r - 1] - c) <= 1)) continue;
      used[c] = 1; cols[r] = c;
      if (rec(r + 1)) return true;
      used[c] = 0;
    }
    return false;
  };
  return rec(0) ? cols : null;
}

/** Grow n regions outward from the cats until the board is covered. */
function growRegions(n, cols, rand) {
  const grid = Array.from({ length: n }, () => new Array(n).fill(-1));
  const frontier = [];
  cols.forEach((c, r) => { grid[r][c] = r; frontier.push([r, c]); });
  let left = n * n - n;
  while (left > 0) {
    const k = Math.floor(rand() * frontier.length);
    const [r, c] = frontier[k];
    const dirs = shuffle([[1, 0], [-1, 0], [0, 1], [0, -1]], rand);
    let grew = false;
    for (const [dr, dc] of dirs) {
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= n || cc >= n || grid[rr][cc] !== -1) continue;
      grid[rr][cc] = grid[r][c];
      frontier.push([rr, cc]);
      left--;
      grew = true;
      break;
    }
    if (!grew) frontier.splice(k, 1);
  }
  return grid;
}

/** Is region `g` still connected after removing cell (r0,c0)? */
function connectedWithout(grid, g, r0, c0) {
  const n = grid.length;
  const cells = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (grid[r][c] === g && (r !== r0 || c !== c0)) cells.push([r, c]);
  if (!cells.length) return false;
  const seen = new Set([cells[0].join()]);
  const stack = [cells[0]];
  while (stack.length) {
    const [r, c] = stack.pop();
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr, cc = c + dc, key = rr + ',' + cc;
      if (rr < 0 || cc < 0 || rr >= n || cc >= n || seen.has(key)) continue;
      if (grid[rr][cc] !== g || (rr === r0 && cc === c0)) continue;
      seen.add(key);
      stack.push([rr, cc]);
    }
  }
  return seen.size === cells.length;
}

const toStrings = (g) => g.map((row) => row.map((v) => String.fromCharCode(65 + v)).join(''));

/**
 * Generate a puzzle with exactly one solution.
 * Grows random regions around a random cat layout, then repairs it: while
 * another solution exists, one of that solution's cells is handed to a
 * neighboring region (the intended solution always stays valid).
 * Returns { grid: string[] (letters), solution: number[] (cells) }.
 */
export function generatePuzzle(n, seed = Date.now(), { maxTries = 200, maxRepairs = 60 } = {}) {
  const rand = rng(seed);
  for (let t = 0; t < maxTries; t++) {
    const cols = randomCats(n, rand);
    if (!cols) continue;
    const g = growRegions(n, cols, rand);
    const seeds = new Set(cols.map((c, r) => r * n + c));
    for (let k = 0; k <= maxRepairs; k++) {
      const { solutions, complete } = findSolutions(createPuzzle(toStrings(g)), { limit: 2 });
      if (!complete) break;
      if (solutions.length === 1) return { grid: toStrings(g), solution: solutions[0] };
      const other = solutions.find((s) => s.some((i) => !seeds.has(i)));
      const moves = [];
      for (const i of other) {
        if (seeds.has(i)) continue;
        const r = (i / n) | 0, c = i % n, from = g[r][c];
        if (!connectedWithout(g, from, r, c)) continue;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= n || cc >= n || g[rr][cc] === from) continue;
          moves.push([r, c, g[rr][cc]]);
        }
      }
      if (!moves.length) break;
      const [r, c, to] = moves[Math.floor(rand() * moves.length)];
      g[r][c] = to;
    }
  }
  throw new Error(`Could not generate a ${n}×${n} puzzle.`);
}
