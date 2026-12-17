// Meowdoku logic solver.
//
// Rules: exactly one cat in every row, every column and every color region,
// and no two cats may touch, not even diagonally.
//
// The solver works the way a person does. It tracks which cells can still hold
// a cat, always applies the simplest deduction available, and records *why*
// every cell was ruled out. That record is what the explanations are built from.
//
// Pure module: no DOM, runs in browsers and in Node.

export const OPEN = 0;
export const CAT = 1;
export const OUT = 2;

export const KINDS = ['region', 'row', 'col'];

/**
 * Build a puzzle from a square grid of region labels.
 * Accepts an array of strings ("AABB") or an array of arrays of numbers/letters.
 */
export function createPuzzle(grid) {
  if (!Array.isArray(grid) || grid.length === 0) throw new Error('The board is empty.');
  const n = grid.length;
  const flat = [];
  for (let r = 0; r < n; r++) {
    const row = typeof grid[r] === 'string' ? [...grid[r]] : grid[r];
    if (!Array.isArray(row) || row.length !== n) {
      throw new Error(`Row ${r + 1} has ${row?.length ?? 0} cells, but a ${n}×${n} board needs ${n}.`);
    }
    flat.push(...row);
  }
  const labels = [...new Set(flat)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (labels.length !== n) {
    throw new Error(`A ${n}×${n} board needs ${n} color regions, but ${labels.length} were found.`);
  }
  const index = new Map(labels.map((l, i) => [l, i]));
  const N = n * n;
  const region = new Int16Array(N);
  flat.forEach((l, i) => { region[i] = index.get(l); });

  const units = { region: [], row: [], col: [] };
  for (let u = 0; u < n; u++) { units.region.push([]); units.row.push([]); units.col.push([]); }
  for (let i = 0; i < N; i++) {
    units.region[region[i]].push(i);
    units.row[(i / n) | 0].push(i);
    units.col[i % n].push(i);
  }

  // zone[i] lists every cell that a cat on i rules out.
  const zone = [];
  const inZone = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) {
    const ri = (i / n) | 0, ci = i % n, list = [];
    for (let j = 0; j < N; j++) {
      if (j === i) continue;
      const rj = (j / n) | 0, cj = j % n;
      if (ri === rj || ci === cj || region[i] === region[j] ||
          (Math.abs(ri - rj) <= 1 && Math.abs(ci - cj) <= 1)) {
        list.push(j);
        inZone[i * N + j] = 1;
      }
    }
    zone.push(list);
  }

  return { n, N, region, labels, units, zone, inZone };
}

export const rowOf = (p, i) => (i / p.n) | 0;
export const colOf = (p, i) => i % p.n;

export function unitOf(p, kind, i) {
  if (kind === 'region') return p.region[i];
  if (kind === 'row') return (i / p.n) | 0;
  return i % p.n;
}

/** Which rule makes a cat on `cat` rule out `cell`? (row, col, touch, region) */
export function relation(p, cat, cell) {
  const n = p.n;
  const rc = (cat / n) | 0, cc = cat % n, rj = (cell / n) | 0, cj = cell % n;
  if (rc === rj) return 'row';
  if (cc === cj) return 'col';
  if (Math.abs(rc - rj) <= 1 && Math.abs(cc - cj) <= 1) return 'touch';
  return 'region';
}

// ---------------------------------------------------------------- state ---

class State {
  constructor(p, src) {
    this.p = p;
    if (src) {
      this.s = src.s.slice();
      this.cats = src.cats;
      this.catIn = { region: src.catIn.region.slice(), row: src.catIn.row.slice(), col: src.catIn.col.slice() };
    } else {
      this.s = new Uint8Array(p.N);
      this.cats = 0;
      this.catIn = { region: new Int16Array(p.n).fill(-1), row: new Int16Array(p.n).fill(-1), col: new Int16Array(p.n).fill(-1) };
    }
  }

  clone() { return new State(this.p, this); }

  open(kind, u) {
    const out = [];
    for (const j of this.p.units[kind][u]) if (this.s[j] === OPEN) out.push(j);
    return out;
  }

  openCount(kind, u) {
    let k = 0;
    for (const j of this.p.units[kind][u]) if (this.s[j] === OPEN) k++;
    return k;
  }

  /** Put a cat on i; returns the open cells it rules out. */
  place(i) {
    const p = this.p;
    this.s[i] = CAT;
    this.cats++;
    for (const kind of KINDS) this.catIn[kind][unitOf(p, kind, i)] = i;
    const removed = [];
    for (const j of p.zone[i]) if (this.s[j] === OPEN) { this.s[j] = OUT; removed.push(j); }
    return removed;
  }

  /** A unit with no cat and nowhere left to put one, or null. */
  deadUnit() {
    for (const kind of KINDS) {
      for (let u = 0; u < this.p.n; u++) {
        if (this.catIn[kind][u] < 0 && this.openCount(kind, u) === 0) return { kind, index: u };
      }
    }
    return null;
  }

  /** First unit (regions, then rows, then columns) with exactly one open cell. */
  single() {
    for (const kind of KINDS) {
      for (let u = 0; u < this.p.n; u++) {
        if (this.catIn[kind][u] >= 0) continue;
        const open = this.open(kind, u);
        if (open.length === 1) return { cell: open[0], unit: { kind, index: u } };
      }
    }
    return null;
  }
}

// ------------------------------------------------------------- search ---

/**
 * Find up to `limit` solutions by search (used to verify the puzzle and
 * as a last resort). Returns { solutions, complete } where complete=false
 * means the node budget ran out before the search finished.
 */
export function findSolutions(p, { limit = 2, from = null, maxNodes = 300000 } = {}) {
  const solutions = [];
  let nodes = 0, aborted = false;

  function dfs(st) {
    if (solutions.length >= limit || aborted) return;
    if (++nodes > maxNodes) { aborted = true; return; }
    // propagate forced placements
    for (;;) {
      if (st.deadUnit()) return;
      const s = st.single();
      if (!s) break;
      st.place(s.cell);
    }
    if (st.cats === p.n) {
      const sol = [];
      for (let i = 0; i < p.N; i++) if (st.s[i] === CAT) sol.push(i);
      solutions.push(sol);
      return;
    }
    // branch on the tightest unit
    let best = null, bestCount = Infinity;
    for (const kind of KINDS) {
      for (let u = 0; u < p.n; u++) {
        if (st.catIn[kind][u] >= 0) continue;
        const c = st.openCount(kind, u);
        if (c < bestCount) { bestCount = c; best = { kind, u }; }
      }
    }
    for (const cell of st.open(best.kind, best.u)) {
      const next = st.clone();
      next.place(cell);
      dfs(next);
      if (solutions.length >= limit || aborted) return;
    }
  }

  dfs(from ? from.clone() : new State(p));
  return { solutions, complete: !aborted };
}

// -------------------------------------------------------------- logic ---

const PAIRS = [
  ['region', 'row'], ['region', 'col'],
  ['row', 'region'], ['col', 'region'],
  ['row', 'col'], ['col', 'row'],
];

function popcount(m) {
  let c = 0;
  while (m) { m &= m - 1; c++; }
  return c;
}

function bits(m) {
  const out = [];
  for (let b = 0; m; b++, m >>>= 1) if (m & 1) out.push(b);
  return out;
}

/**
 * Solve step by step, recording every deduction.
 *
 * Result:
 *  status:     'solved' | 'unsolvable' | 'stuck'
 *  unique:     true if the puzzle has exactly one solution
 *  solution:   cells holding cats (from search), or null
 *  steps:      deduction log. Each step is either
 *    { type:'place', cell, unit:{kind,index}, method:'single'|'guess', removed:[cells], rels:[relation per removed cell], tried? }
 *    { type:'eliminate', rule:'confine'|'attack'|'contradiction', removed:[cells], ...details }
 *  order:      cat cells in the order they were found
 *  outBy[i]:   id of the step that ruled cell i out (-1 if never)
 *  placedBy[i]: id of the step that put a cat on i (-1 if none)
 */
export function solve(p, { maxChain = 0 } = {}) {
  const { n, N } = p;
  const search = findSolutions(p, { limit: 2 });
  const result = {
    status: 'solved',
    unique: search.complete && search.solutions.length === 1,
    solutionCount: search.complete ? search.solutions.length : null,
    solution: search.solutions[0] ?? null,
    steps: [],
    order: [],
    outBy: new Int32Array(N).fill(-1),
    placedBy: new Int32Array(N).fill(-1),
  };
  if (!search.solutions.length) {
    result.status = 'unsolvable';
    return result;
  }
  const solutionSet = new Set(result.solution);
  const st = new State(p);
  const chainLimit = maxChain || n;

  const record = (step) => {
    step.id = result.steps.length;
    result.steps.push(step);
    for (const j of step.removed) result.outBy[j] = step.id;
    if (step.type === 'place') {
      result.placedBy[step.cell] = step.id;
      result.order.push(step.cell);
    }
    return true;
  };

  const placeStep = (cell, unit, method, extra = {}) => {
    const removed = st.place(cell);
    return record({ type: 'place', cell, unit, method, removed, rels: removed.map((j) => relation(p, cell, j)), ...extra });
  };

  const eliminate = (cells, data) => {
    for (const j of cells) st.s[j] = OUT;
    return record({ type: 'eliminate', removed: cells, ...data });
  };

  // 1. A unit with a single open cell: the cat must go there.
  function single() {
    const s = st.single();
    return s ? placeStep(s.cell, s.unit, 'single') : false;
  }

  // Several moves can be available at the same difficulty. Like a person,
  // prefer one that immediately leaves some color, row or column with a
  // single open box (so a cat can be placed next), then the one that crosses
  // out the most boxes.
  const leadsToCat = (removed) => {
    const sim = st.clone();
    for (const j of removed) sim.s[j] = OUT;
    return sim.single() !== null;
  };

  // 2/4. k units of one kind whose open cells all lie inside k units of
  //      another kind: those k units use up the other k, so every other
  //      open cell in them is ruled out. Smallest k first.
  function confineCandidates(k) {
    const out = [];
    for (const [src, dst] of PAIRS) {
      if (k === 1 && src !== 'region' && dst !== 'region') continue; // that is just a single
      const free = [];
      for (let u = 0; u < n; u++) if (st.catIn[src][u] < 0) free.push(u);
      if (k >= free.length) continue;
      const masks = free.map((u) => {
        let m = 0;
        for (const j of st.open(src, u)) m |= 1 << unitOf(p, dst, j);
        return m;
      });
      const pick = [];
      const rec = (start, mask) => {
        if (popcount(mask) > k) return;
        if (pick.length === k) {
          if (popcount(mask) !== k) return;
          const chosen = pick.map((x) => free[x]);
          const chosenSet = new Set(chosen);
          const removed = [];
          for (const d of bits(mask)) {
            for (const j of st.open(dst, d)) if (!chosenSet.has(unitOf(p, src, j))) removed.push(j);
          }
          if (removed.length) {
            const open = chosen.flatMap((u) => st.open(src, u));
            out.push({ removed: removed.sort((a, b) => a - b), src: { kind: src, units: chosen }, dst: { kind: dst, units: bits(mask) }, open, k });
          }
          return;
        }
        for (let x = start; x < free.length; x++) {
          pick.push(x);
          rec(x + 1, mask | masks[x]);
          pick.pop();
        }
      };
      rec(0, 0);
    }
    return out;
  }

  function confine(kmin, kmax) {
    for (let k = kmin; k <= kmax; k++) {
      const cands = confineCandidates(k);
      if (!cands.length) continue;
      let best = null, bestScore = -Infinity;
      for (const c of cands) {
        const score = (leadsToCat(c.removed) ? 1000 : 0) + c.removed.length;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      const { removed, ...rest } = best;
      return eliminate(removed, { rule: 'confine', ...rest });
    }
    return false;
  }

  // 3. A cell whose cat would rule out every open cell of some other unit.
  //    One cell per step, so that simpler rules get a chance in between.
  //    Prefers a move that leads to a cat, then the smallest victim unit.
  function attack() {
    let best = null, bestScore = -Infinity;
    for (let x = 0; x < N; x++) {
      if (st.s[x] !== OPEN) continue;
      for (const kind of KINDS) {
        for (let u = 0; u < n; u++) {
          if (st.catIn[kind][u] >= 0 || unitOf(p, kind, x) === u) continue;
          const open = st.open(kind, u);
          if (!open.length || !open.every((j) => p.inZone[x * N + j])) continue;
          const score = (leadsToCat([x]) ? 1000 : 0) - open.length;
          if (score > bestScore) { bestScore = score; best = { cell: x, victim: { kind, index: u }, open }; }
        }
      }
    }
    return best ? eliminate([best.cell], { rule: 'attack', ...best }) : false;
  }

  // 5. What if. Suppose a cat on x and follow only FORCED cats (the last
  //    box of some color, row or column), never a second choice. A test
  //    succeeds if it hits a dead end (some unit has no box left: x is out)
  //    or fills the whole board (x is a cat). Otherwise it proves nothing.
  //    Every open box is tested; the step uses the dead end a person can
  //    check most easily: fewest forced cats, then the unit that runs out
  //    being the tightest, then x crossing out most of that unit itself.
  //    It also records the boxes a person would be drawn to (a cat there
  //    would leave some color, row or column one box, forcing its cat) and
  //    how their tests go, so the walkthrough can show why they aren't used.

  /** How a box hits a unit: its open boxes, and how many of them x would cross out. */
  const hit = (x, unit) => {
    const open = st.open(unit.kind, unit.index);
    return { unit, open: open.length, seen: open.filter((j) => p.inZone[x * N + j]).length };
  };
  const lookKey = (h) => [h.open - h.seen, h.open, -h.seen];
  const before = (a, b) => { for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] < b[k]; return false; };

  /**
   * Why x stands out to a person: a cat on it would leave some color, row
   * or column with a single open box, so that one's cat is forced at once.
   * The tightest such unit, or null.
   */
  function lookOf(x) {
    let best = null;
    for (const kind of KINDS) {
      for (let u = 0; u < n; u++) {
        if (st.catIn[kind][u] >= 0 || unitOf(p, kind, x) === u) continue;
        const h = hit(x, { kind, index: u });
        if (h.open < 2 || h.open - h.seen !== 1) continue;
        if (!best || before(lookKey(h), lookKey(best))) best = h;
      }
    }
    return best;
  }

  /** Suppose a cat on x and follow forced cats, starting with the one its look forces. */
  function testBox(x) {
    const look = lookOf(x);
    const sim = st.clone();
    sim.place(x);
    const chain = [];
    let dead = sim.deadUnit();
    while (!dead && chain.length < chainLimit) {
      const s = !chain.length && look ? { cell: sim.open(look.unit.kind, look.unit.index)[0], unit: look.unit } : sim.single();
      if (!s) break;
      sim.place(s.cell);
      chain.push(s);
      dead = sim.deadUnit();
    }
    return { cell: x, look, chain, dead, outcome: dead ? 'dead' : sim.cats === n ? 'solved' : 'stuck' };
  }

  function contradiction() {
    const tests = [];
    for (let x = 0; x < N; x++) if (st.s[x] === OPEN) tests.push(testBox(x));
    let best = null, bestKey = null;
    for (const t of tests) {
      if (t.outcome !== 'dead') continue;
      const h = hit(t.cell, t.dead);
      const key = [t.chain.length, h.open, -h.seen, t.cell];
      if (!best || before(key, bestKey)) { best = t; bestKey = key; }
    }
    if (!best) return false;
    const options = tests
      .filter((t) => t.cell !== best.cell && t.look)
      .sort((a, b) => (before(lookKey(a.look), lookKey(b.look)) ? -1 : before(lookKey(b.look), lookKey(a.look)) ? 1 : a.cell - b.cell))
      .slice(0, 3);
    return eliminate([best.cell], { rule: 'contradiction', cell: best.cell, chain: best.chain, dead: best.dead, look: best.look, options });
  }

  // 6. Last resort: take the next cat from the searched solution, choosing
  //    the unit with the fewest options, and note that the others were tried.
  function guess() {
    let best = null, bestCount = Infinity;
    for (const kind of KINDS) {
      for (let u = 0; u < n; u++) {
        if (st.catIn[kind][u] >= 0) continue;
        const open = st.open(kind, u);
        const cell = open.find((j) => solutionSet.has(j));
        if (cell !== undefined && open.length < bestCount) { bestCount = open.length; best = { cell, unit: { kind, index: u }, open }; }
      }
    }
    if (!best) return false;
    const tried = best.open.filter((j) => j !== best.cell).map((j) => {
      const sim = st.clone();
      sim.place(j);
      const res = findSolutions(p, { limit: 1, from: sim });
      return { cell: j, works: res.solutions.length > 0 };
    });
    return placeStep(best.cell, best.unit, 'guess', { tried });
  }

  let guard = 0;
  while (st.cats < n && guard++ < 4 * N) {
    if (st.deadUnit()) { result.status = 'stuck'; break; }
    // simplest first: last box, line lock, small group locks, would-block,
    // big group locks, what-if, and only then trial and error
    if (single() || confine(1, 1) || confine(2, 3) || attack() || confine(4, n - 2) || contradiction() || guess()) continue;
    result.status = 'stuck';
    break;
  }
  if (st.cats < n && result.status === 'solved') result.status = 'stuck';
  return result;
}

/** How hard was it? Counts the techniques the solver needed. */
export function techniqueSummary(result) {
  const counts = {};
  for (const s of result.steps) {
    const key = s.type === 'place' ? (s.method === 'guess' ? 'guess' : 'single') : (s.rule === 'confine' && s.k > 1 ? 'confine-k' : s.rule);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}
