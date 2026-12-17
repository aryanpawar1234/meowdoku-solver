// Turns the solver's log into a step-by-step walkthrough, the way a person
// plays: find a cat, cross out everything around it, cross out boxes that a
// lock rules out, find the next cat, and so on.
//
// Each move:
//   { kind: 'cat',   cell, unit, method, title, body, deps }
//   { kind: 'clear', cell, removed, title, body }
//   { kind: 'cross', rule, removed, title, body, deps, focus }
// with `after` (board state once the move is done: 0 open, 1 cat, 2 crossed)
// and `fresh` (the boxes this move changed).
//
// Text comes as tokens (see explain.js) so the page can render chips.

import { OPEN, CAT, OUT, rowOf, colOf, relation } from './solver.js';

const cell = (i) => ({ t: 'cell', i });
const reg = (g) => ({ t: 'region', g });
const moveRef = (m) => ({ t: 'move', m });

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const word = (k) => WORDS[k] ?? String(k);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const plural = (k, one, many) => (k === 1 ? one : many);

function joinList(items) {
  const out = [];
  items.forEach((it, k) => {
    if (k > 0) out.push(k === items.length - 1 ? ' and ' : ', ');
    out.push(...(Array.isArray(it) ? it : [it]));
  });
  return out;
}

const lineName = (kind, u) => `${kind === 'row' ? 'row' : 'column'} ${u + 1}`;
function linesName(kind, list) {
  const nums = [...list].sort((a, b) => a - b).map((u) => String(u + 1));
  const noun = kind === 'row' ? 'row' : 'column';
  return (nums.length > 1 ? noun + 's ' : noun + ' ') + joinList(nums).join('');
}
const unitTokens = (u) => (u.kind === 'region' ? [reg(u.index)] : [lineName(u.kind, u.index)]);
const colors = (list) => joinList(list.map((g) => [reg(g)]));

/**
 * Compact list of boxes: "R1–R7 C3", "R10 C4–C10", "R3 C4".
 * Greedily covers the boxes with the longest straight runs, across or down.
 */
export function cellRanges(n, cells) {
  const left = new Set(cells);
  const pieces = [];
  while (left.size) {
    let best = null;
    for (const i of left) {
      const r = (i / n) | 0, c = i % n;
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        let len = 1;
        while (left.has((r + dr * len) * n + c + dc * len) && c + dc * len < n && r + dr * len < n) len++;
        if (!best || len > best.len || (len === best.len && i < best.i)) best = { i, r, c, dr, dc, len };
      }
    }
    const { r, c, dr, dc, len } = best;
    for (let k = 0; k < len; k++) left.delete((r + dr * k) * n + c + dc * k);
    pieces.push(best);
  }
  pieces.sort((a, b) => a.i - b.i);
  return pieces.map(({ r, c, dr, len }) => {
    if (len === 1) return `R${r + 1} C${c + 1}`;
    return dr ? `R${r + 1}–R${r + len} C${c + 1}` : `R${r + 1} C${c + 1}–C${c + len}`;
  });
}

/** Boxes crossed out around a cat, grouped the way a player thinks of them. */
export function clearGroups(p, m) {
  const n = p.n;
  const r0 = rowOf(p, m.cell), c0 = colOf(p, m.cell);
  const pick = (rel) => m.removed.filter((_, k) => m.rels[k] === rel);
  const span = (list, fmt) => {
    const nums = list.sort((a, b) => a - b);
    const out = [];
    for (const v of nums) {
      const last = out[out.length - 1];
      if (last && last[1] === v - 1) last[1] = v; else out.push([v, v]);
    }
    return out.map(([a, b]) => (a === b ? fmt(a) : `${fmt(a)}–${fmt(b)}`)).join(', ');
  };
  const groups = [];
  const row = pick('row'), col = pick('col'), touch = pick('touch'), region = pick('region');
  if (row.length) groups.push({ label: `Row ${r0 + 1}`, text: span(row.map((j) => colOf(p, j)), (c) => `C${c + 1}`) });
  if (col.length) groups.push({ label: `Column ${c0 + 1}`, text: span(col.map((j) => rowOf(p, j)), (r) => `R${r + 1}`) });
  if (touch.length) groups.push({ label: 'Touching', text: touch.map((j) => `R${rowOf(p, j) + 1} C${colOf(p, j) + 1}`).join(', ') });
  if (region.length) groups.push({ label: 'Same color', region: p.region[m.cell], text: cellRanges(n, region).join(', ') });
  return groups;
}

/** Build the walkthrough. `p` is the puzzle, `res` the solver result. */
export function buildMoves(p, res) {
  const { n, N } = p;
  const steps = res.steps;
  const moves = [];
  const stepMove = new Map(); // solver step id -> index of the move that crossed boxes out for it

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === 'place') {
      moves.push({ kind: 'cat', cell: s.cell, unit: s.unit, method: s.method, tried: s.tried, stepIds: [s.id], removed: [] });
      if (s.removed.length) {
        moves.push({ kind: 'clear', cell: s.cell, removed: s.removed, rels: s.rels, stepIds: [s.id] });
      }
      stepMove.set(s.id, moves.length - 1);
      continue;
    }
    if (s.rule === 'attack') {
      // a run of "would block" moves against the same unit reads as one move
      const group = [s];
      while (i + 1 < steps.length && steps[i + 1].rule === 'attack' &&
             steps[i + 1].victim.kind === s.victim.kind && steps[i + 1].victim.index === s.victim.index) {
        group.push(steps[++i]);
      }
      moves.push({ kind: 'cross', rule: 'attack', cells: group.map((g) => g.cell), victim: s.victim, open: s.open, removed: group.flatMap((g) => g.removed), stepIds: group.map((g) => g.id) });
      for (const g of group) stepMove.set(g.id, moves.length - 1);
      continue;
    }
    moves.push({ kind: 'cross', ...s, stepIds: [s.id] });
    stepMove.set(s.id, moves.length - 1);
  }

  // board state after each move, and which move crossed out each box
  const crossedIn = new Int32Array(N).fill(-1);
  const state = new Uint8Array(N);
  moves.forEach((m, k) => {
    if (m.kind === 'cat') {
      state[m.cell] = CAT;
      m.fresh = [m.cell];
    } else {
      for (const j of m.removed) { state[j] = OUT; crossedIn[j] = k; }
      m.fresh = m.removed;
    }
    m.after = state.slice();
  });

  // which earlier moves made this one possible
  const recent = (boxes, k, limit = 2) => {
    const ids = [...new Set(boxes.map((j) => crossedIn[j]).filter((x) => x >= 0 && x < k))].sort((a, b) => b - a);
    return ids.slice(0, limit);
  };
  moves.forEach((m, k) => {
    m.deps = [];
    if (m.kind === 'cat' && m.method !== 'guess') {
      const others = p.units[m.unit.kind][m.unit.index].filter((j) => j !== m.cell);
      m.deps = recent(others, k, 1);
      m.lastBoxes = others.filter((j) => m.deps.length && crossedIn[j] === m.deps[0]);
    } else if (m.kind === 'cross' && m.rule === 'confine') {
      const inDst = (j) => m.dst.units.includes(m.dst.kind === 'region' ? p.region[j] : m.dst.kind === 'row' ? rowOf(p, j) : colOf(p, j));
      const premise = m.src.units.flatMap((u) => p.units[m.src.kind][u]).filter((j) => !inDst(j));
      m.deps = recent(premise, k);
    } else if (m.kind === 'cross' && m.rule === 'attack') {
      const premise = p.units[m.victim.kind][m.victim.index].filter((j) => !m.open.includes(j));
      m.deps = recent(premise, k);
    }
  });

  moves.forEach((m, k) => Object.assign(m, describe(p, m, k, moves)));
  return { moves, stepMove, crossedIn };
}

const LETTERS = 'ABCDEFGH';
const forced = (k) => (k === 1 ? 'one forced cat' : `${word(k)} forced cats`);

/**
 * "Where to look" for a what-if move: the boxes worth testing (a cat there
 * would leave some color, row or column a single box, so its cat is forced
 * and the test runs on its own). A is the one the step tests.
 */
function whereToLook(m) {
  const tests = [{ cell: m.cell, look: m.look, chain: m.chain }, ...(m.options || [])];
  return {
    tip: ['No easy move is left, so test a box: pretend it has a cat and follow what must happen. ' +
      'Pick a box where a cat would leave some color, row or column with just one box. ' +
      'Then that cat is forced, and the test runs on its own with no more guessing.'],
    items: tests.filter((t) => t.look).map((t, j) => ({
      label: LETTERS[j],
      cell: t.cell,
      chosen: j === 0,
      text: ['A cat here leaves ', ...unitTokens(t.look.unit), ' just one box, ', cell(t.chain[0].cell), '.'],
    })),
  };
}

/** "Why not the others?": how each other test turns out, next to the one used. */
function whyNotOthers(m, moves) {
  if (!m.options?.length) return null;
  const j = m.chain.length;
  const items = m.options.map((o, i) => {
    const k = o.chain.length;
    let verdict, kind, why;
    if (o.outcome === 'stuck') {
      verdict = 'Proves nothing';
      kind = 'stuck';
      why = [cap(forced(k)), ', then nothing else is forced and nothing has run out. ', cell(o.cell), ' could still go either way.'];
    } else if (o.outcome === 'solved') {
      const at = moves.findIndex((mv) => mv.kind === 'cat' && mv.cell === o.cell);
      verdict = k > j ? 'Finds a cat, but longer' : 'Finds a cat';
      kind = 'solved';
      why = ['Its forced cats fill the whole board, so ', cell(o.cell), ' really is a cat', ...(at >= 0 ? [', as ', moveRef(at), ' shows'] : []), '.',
        ...(k > j ? [' But that takes ', forced(k), ', and A needs only ', word(j), '.'] : [' Either test would do.'])];
    } else if (k > j) {
      verdict = 'Works, but longer';
      kind = 'longer';
      why = ['Also a dead end: ', ...unitTokens(o.dead), ' runs out, so ', cell(o.cell), ' can’t hold a cat either. But it takes ', forced(k), ', and A needs only ', word(j), '.'];
    } else {
      verdict = 'Works just as well';
      kind = 'same';
      why = [cap(forced(k)), ', then ', ...unitTokens(o.dead), ' runs out, so ', cell(o.cell), ' can’t hold a cat either. Either test would do.'];
    }
    return { label: LETTERS[i + 1], cell: o.cell, verdict, kind, why, option: i };
  });
  return {
    intro: ['A test pays off in one of two ways: it hits a dead end, so the box can’t hold a cat, or its forced cats fill the whole board, so the box is a cat. If the forced cats run out first, the test proves nothing.'],
    items,
  };
}

/** Title, body and highlights for one move. */
function describe(p, m, k, moves) {
  const n = p.n;
  const depsText = m.deps.length
    ? (m.kind === 'cat'
      ? (m.lastBoxes.length <= 2
        ? ['The last other ', plural(m.lastBoxes.length, 'box', 'boxes'), ', ', ...joinList(m.lastBoxes.map(cell)), ', ', plural(m.lastBoxes.length, 'was', 'were'), ' crossed out in ', moveRef(m.deps[0]), '.']
        : [`The last ${word(m.lastBoxes.length)} of them were crossed out in `, moveRef(m.deps[0]), '.'])
      : ['Possible because of ', ...joinList(m.deps.map((d) => [moveRef(d)])), '.'])
    : [];

  if (m.kind === 'cat') {
    const u = m.unit;
    const size = p.units[u.kind][u.index].length;
    if (m.method === 'guess') {
      return {
        tag: 'Tested',
        title: ['Testing the boxes of ', ...unitTokens(u)],
        body: ['No simple move works here, so each open box of ', ...unitTokens(u), ' was tried. Only ', cell(m.cell), ' leads to a full solution, so the cat goes there.'],
        depsText: [],
        focus: { units: [u], cells: [], ring: [m.cell] },
      };
    }
    if (u.kind === 'region' && size === 1) {
      return {
        tag: 'Cat found',
        title: [reg(u.index), ' has only one box'],
        body: ['Every color needs a cat, so ', reg(u.index), '’s cat goes on ', cell(m.cell), '.'],
        depsText: [],
        focus: { units: [u], cells: [], ring: [m.cell] },
      };
    }
    if (u.kind === 'region') {
      return {
        tag: 'Cat found',
        title: ['Only one ', reg(u.index), ' box left'],
        body: ['Every other ', reg(u.index), ' box is crossed out, so ', reg(u.index), '’s cat goes on ', cell(m.cell), '.'],
        depsText,
        focus: { units: [u], cells: [], ring: [m.cell] },
      };
    }
    return {
      tag: 'Cat found',
      title: [`Only one open box left in ${lineName(u.kind, u.index)}`],
      body: [`Every other box in ${lineName(u.kind, u.index)} is crossed out, so its cat goes on `, cell(m.cell), '.'],
      depsText,
      focus: { units: [u], cells: [], ring: [m.cell] },
    };
  }

  if (m.kind === 'clear') {
    const by = { row: 0, col: 0, region: 0, touch: 0 };
    m.rels.forEach((r) => { by[r]++; });
    const parts = [];
    if (by.row) parts.push([`the rest of row ${rowOf(p, m.cell) + 1}`]);
    if (by.col) parts.push([`the rest of column ${colOf(p, m.cell) + 1}`]);
    if (by.region) parts.push(['the other ', reg(p.region[m.cell]), ' boxes']);
    if (by.touch) parts.push([`the ${by.touch === 1 ? 'box' : word(by.touch) + ' boxes'} touching it`]);
    return {
      tag: 'Cross out',
      title: ['Cross out around the cat on ', cell(m.cell)],
      body: ['One cat per row, column and color, and cats can’t touch. So cross out ', ...joinList(parts), '.'],
      depsText: [],
      focus: { units: [], cells: [], ring: [m.cell], reach: m.cell },
    };
  }

  if (m.rule === 'confine') {
    const { src, dst } = m;
    const K = m.k;
    const dstName = dst.kind === 'region' ? colors(dst.units) : [linesName(dst.kind, dst.units)];
    const srcName = src.kind === 'region' ? colors(src.units) : [linesName(src.kind, src.units)];
    // one color in one line: outline both. Bigger groups: outline just the lines
    // (the colors' open boxes are dotted) so the outlines don't pile up.
    const units = [...src.units.map((index) => ({ kind: src.kind, index })), ...dst.units.map((index) => ({ kind: dst.kind, index }))];
    const focus = { units: K === 1 ? units : units.filter((u) => u.kind !== 'region'), cells: m.open, ring: [] };
    let title, body;
    if (src.kind === 'region') {
      const lines = linesName(dst.kind, dst.units);
      if (K === 1) {
        title = [reg(src.units[0]), ` only fits in ${lines}`];
        body = ['All of ', reg(src.units[0]), `’s open boxes are in ${lines}, so ${lines}’s cat will be `, reg(src.units[0]), `. No other color can use ${lines}: cross out its other boxes.`];
      } else {
        title = [...srcName, ` only fit in ${lines}`];
        body = [cap(word(K)), ' colors need ', word(K), ` ${dst.kind === 'row' ? 'rows' : 'columns'}, and `, ...srcName, ` only have open boxes in ${lines}. Those ${dst.kind === 'row' ? 'rows' : 'columns'} are used up by them: cross out every other box in ${lines}.`];
      }
    } else if (dst.kind === 'region') {
      const lines = linesName(src.kind, src.units);
      if (K === 1) {
        title = [cap(lines), ' only has ', reg(dst.units[0]), ' left'];
        body = [`Every open box in ${lines} is `, reg(dst.units[0]), ', so ', reg(dst.units[0]), `’s cat must be in ${lines}. Cross out the other `, reg(dst.units[0]), ' boxes.'];
      } else {
        title = [cap(lines), ' only have ', ...dstName, ' left'];
        body = [cap(lines), ` need ${word(K)} cats, and the only open boxes in them are `, ...dstName, `. So ${K === 2 ? 'both colors have' : `all ${word(K)} colors have`} their cats in ${lines}: cross out their boxes everywhere else.`];
      }
    } else {
      const lines = linesName(src.kind, src.units);
      const others = linesName(dst.kind, dst.units);
      title = [cap(lines), ` only have open boxes in ${others}`];
      body = [cap(lines), ` need ${word(K)} cats, all inside ${others}. So the cats of ${others} are in ${lines}: cross out the rest of ${others}.`];
    }
    return { tag: K === 1 ? 'Locked to a line' : 'Group lock', title, body, depsText, focus };
  }

  if (m.rule === 'attack') {
    const v = m.victim;
    const who = unitTokens(v);
    const many = m.cells.length > 1;
    return {
      tag: 'Would block',
      title: [many ? 'Cats on ' : 'A cat on ', ...joinList(m.cells.map(cell)), ' would leave ', ...who, ' no box'],
      body: [...(v.kind === 'region' ? who : [cap(who[0])]), '’s open boxes are ', ...joinList(m.open.map(cell)), `. A cat on ${many ? 'any of the crossed boxes' : 'the crossed box'} would share a line with all of them or touch them, leaving `, ...who, ' with nowhere to go.'],
      depsText,
      focus: { units: [v], cells: m.open, ring: [] },
    };
  }

  if (m.rule === 'contradiction') {
    const body = ['Suppose ', cell(m.cell), ' had a cat. Then '];
    m.chain.forEach((c) => body.push(...unitTokens(c.unit), '’s cat would have to go on ', cell(c.cell), ', then '));
    body.push(...unitTokens(m.dead), ' would have no box left. That can’t happen, so cross out ', cell(m.cell), '.');
    return {
      tag: 'What if',
      title: ['What if ', cell(m.cell), ' had a cat?'],
      body,
      depsText: [],
      where: whereToLook(m),
      whyNot: whyNotOthers(m, moves),
      focus: {
        units: [m.dead], cells: [], ring: [], ghosts: m.chain.map((c) => c.cell),
        marks: [m.cell, ...(m.options || []).map((o) => o.cell)].map((c, j) => ({ cell: c, label: LETTERS[j] })),
      },
    };
  }
  return { tag: '', title: ['Cross out'], body: [], depsText: [], focus: { units: [], cells: [], ring: [] } };
}

/**
 * The "Explain" animation for a what-if or would-block move: play the
 * supposition out on the board, box by box, until some color, row or
 * column (the one being watched) has nowhere left for its cat.
 *
 * With `option` (an index into m.options) it plays one of the other boxes
 * a person might have tested instead, ending however that test ends: a
 * dead end, the whole board filled, or stuck with nothing forced. Those
 * end back on the real board, with nothing crossed out.
 *
 * `before` is the board state before the move. Returns
 *   { watch, title, beats: [{ say }], frames: [...] }
 * where `watch` is the unit to keep an eye on (null when there is none)
 * and every frame is a picture to show for `delay` ms:
 *   base     the real board (0 open, 1 cat, 2 crossed)
 *   hypCats  pretend cats, hypOut pretend crosses (newest: the latest one)
 *   tested   the box being tested, lit: boxes to keep lit
 *   left     open boxes the watched unit still has, dead: it has none
 *   fresh    real crosses that just appeared, beat: index into beats
 */
export function whatIfFrames(p, before, m, { option = -1, slow = 1800, step = 170, dead = 2600 } = {}) {
  const alt = option >= 0 ? m.options[option] : null;
  const tests = alt ? [alt]
    : m.rule === 'contradiction' ? [{ cell: m.cell, chain: m.chain, dead: m.dead, outcome: 'dead' }]
    : m.cells.map((c) => ({ cell: c, chain: [], dead: m.victim, outcome: 'dead' }));
  const watch = alt ? (alt.outcome === 'dead' ? alt.dead : null) : m.rule === 'contradiction' ? m.dead : m.victim;
  const watchCells = watch ? p.units[watch.kind][watch.index] : [];
  const who = watch ? unitTokens(watch) : [];
  const Who = watch && watch.kind !== 'region' ? [cap(who[0])] : who;
  const ORDER = { row: 0, col: 1, touch: 2, region: 3 };
  const base = before.slice();
  const beats = [];
  const frames = [];

  for (const t of tests) {
    const x = t.cell;
    const hyp = base.slice();
    const hypCats = [], hypOut = [];
    const left = () => (watch ? watchCells.filter((j) => hyp[j] === OPEN).length : -1);
    const litFor = (c) => [...new Set([...watchCells, ...hypCats, ...p.zone[c], c])];
    const frame = (o) => frames.push({
      base: base.slice(), hypCats: hypCats.slice(), hypOut: hypOut.slice(), newest: -1, tested: x,
      left: left(), dead: false, fresh: [], lit: [], beat: beats.length - 1, delay: slow, ...o,
    });
    const crossOut = (c) => {
      const cells = p.zone[c].filter((j) => j !== c && hyp[j] === OPEN)
        .sort((a, b) => ORDER[relation(p, c, a)] - ORDER[relation(p, c, b)] || a - b);
      const lost = cells.filter((j) => watchCells.includes(j)).length;
      const say = [hypCats.length === 1 ? 'A cat there rules out the open boxes in its row, column and color, and the boxes touching it.' : 'Cross out around it.'];
      const all = lost === left();
      if (lost) say.push(` That takes out ${all ? (lost === 1 ? 'the last' : `the last ${word(lost)}`) : word(lost)} of `, ...who, '’s boxes.');
      beats.push({ say });
      cells.forEach((j, i) => {
        hyp[j] = OUT;
        hypOut.push(j);
        frame({ newest: j, lit: litFor(c), delay: i === cells.length - 1 ? slow : step });
      });
      if (!cells.length) frame({ lit: litFor(c) });
    };
    const suppose = (c) => {
      hyp[c] = CAT;
      hypCats.push(c);
      frame({ lit: litFor(c) });
      crossOut(c);
    };
    const backToBoard = (say) => {
      beats.push({ say });
      hypCats.length = 0;
      hypOut.length = 0;
      hyp.set(base);
      frame({ lit: [x] });
    };

    beats.push({ say: ['Suppose a cat went on ', cell(x), '.'] });
    suppose(x);
    for (const c of t.chain) {
      beats.push({ say: ['Now ', ...unitTokens(c.unit), ' has only one box left, ', cell(c.cell), ', so its cat would have to go there.'] });
      suppose(c.cell);
    }
    if (t.outcome === 'dead') {
      beats.push({ say: [...Who, ' has no box left for its cat. That can’t happen!'] });
      frame({ dead: true, lit: [...watchCells, ...hypCats], delay: dead });
    }
    if (!alt) {
      beats.push({ say: ['So ', cell(x), ' can’t hold a cat: cross it out.'] });
      base[x] = OUT;
      hypCats.length = 0;
      hypOut.length = 0;
      hyp.set(base);
      frame({ fresh: [x], lit: [x, ...watchCells] });
      continue;
    }
    const k = t.chain.length, j = m.chain.length;
    if (t.outcome === 'stuck') {
      beats.push({ say: ['Now no color, row or column is down to one box, and none has run out. Nothing else is forced.'] });
      frame({ lit: [...base.keys()], delay: dead }); // the whole board: nothing is down to one box
      backToBoard(['So this test proves nothing: ', cell(x), ' could still go either way. Back to the real board, with nothing crossed out.']);
    } else if (t.outcome === 'solved') {
      beats.push({ say: ['Every row, column and color has its cat now, and none of them touch!'] });
      frame({ lit: [...base.keys()], delay: dead });
      backToBoard(['So ', cell(x), ' really is a cat. ', ...(k > j ? [`That works too, but it took ${forced(k)}, and A needs only ${word(j)}.`] : ['That works just as well.']), ' Back to the real board.']);
    } else {
      backToBoard(['So ', cell(x), ' can’t hold a cat either. ', ...(k > j ? [`That works too, but it took ${forced(k)}, and A needs only ${word(j)}.`] : ['That works just as well.']), ' Back to the real board.']);
    }
  }
  return { watch, title: ['What if ', cell(tests[0].cell), ' had a cat?'], beats, frames };
}

export { OPEN, CAT, OUT };
