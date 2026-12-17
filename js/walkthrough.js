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

import { OPEN, CAT, OUT, rowOf, colOf } from './solver.js';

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

  moves.forEach((m, k) => Object.assign(m, describe(p, m, k)));
  return { moves, stepMove, crossedIn };
}

/** Title, body and highlights for one move. */
function describe(p, m, k) {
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
      focus: { units: [m.dead], cells: [], ring: [], ghosts: m.chain.map((c) => c.cell) },
    };
  }
  return { tag: '', title: ['Cross out'], body: [], depsText: [], focus: { units: [], cells: [], ring: [] } };
}

export { OPEN, CAT, OUT };
