// Turns the solver's deduction log into explanations, one per cat.
//
// Text is returned as "tokens" so the UI can render cells and colors as
// interactive chips, while tests and the JSON export can flatten to text:
//   'plain text' | { t:'cell', i } | { t:'region', g } | { t:'unit', kind, index }

import { rowOf, colOf } from './solver.js';

const cell = (i) => ({ t: 'cell', i });
const reg = (g) => ({ t: 'region', g });
const unit = (kind, index) => (kind === 'region' ? reg(index) : { t: 'unit', kind, index });

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const word = (k) => WORDS[k] ?? String(k);

/** "a", "a and b", "a, b and c" built from token lists. */
function joinList(items) {
  const out = [];
  items.forEach((it, k) => {
    if (k > 0) out.push(k === items.length - 1 ? ' and ' : ', ');
    out.push(...(Array.isArray(it) ? it : [it]));
  });
  return out;
}

/** "row 3", "rows 3 and 4", "columns 1, 2 and 5", or a list of colors. */
function unitsPhrase(kind, list) {
  if (kind === 'region') return joinList(list.map((g) => reg(g)));
  const noun = kind === 'row' ? 'row' : 'column';
  const nums = list.map((u) => u + 1).sort((a, b) => a - b);
  return [(nums.length > 1 ? noun + 's ' : noun + ' ') + joinList(nums.map(String)).join('')];
}

const kindNoun = (kind, k) => (kind === 'region' ? (k > 1 ? 'colors' : 'color') : kind === 'row' ? (k > 1 ? 'rows' : 'row') : (k > 1 ? 'columns' : 'column'));

function capitalize(tokens) {
  if (typeof tokens[0] === 'string' && tokens[0]) tokens[0] = tokens[0][0].toUpperCase() + tokens[0].slice(1);
  return tokens;
}

/** Subject phrase for a unit inside a sentence: "Blue", "row 3". */
const subject = (u) => (u.kind === 'region' ? [reg(u.index)] : [`${u.kind === 'row' ? 'row' : 'column'} ${u.index + 1}`]);

/** Why was `j` ruled out by step `s`? Returns { reason: tokens, focus }. */
function whyOut(p, res, s, j) {
  if (s.type === 'place') {
    const rel = s.rels[s.removed.indexOf(j)];
    const c = s.cell;
    const focus = { cats: [c], units: [], cells: [] };
    if (rel === 'row') {
      focus.units.push({ kind: 'row', index: rowOf(p, c) });
      return { rule: 'row', reason: ['Same row as the cat at ', cell(c), '.'], focus };
    }
    if (rel === 'col') {
      focus.units.push({ kind: 'col', index: colOf(p, c) });
      return { rule: 'col', reason: ['Same column as the cat at ', cell(c), '.'], focus };
    }
    if (rel === 'touch') return { rule: 'touch', reason: ['Touches the cat at ', cell(c), '.'], focus };
    focus.units.push({ kind: 'region', index: p.region[c] });
    return { rule: 'region', reason: [reg(p.region[c]), ' already has its cat at ', cell(c), '.'], focus };
  }

  if (s.rule === 'confine') {
    const { src, dst, k } = s;
    const focus = { cats: [], cells: s.open, units: [...src.units.map((index) => ({ kind: src.kind, index })), ...dst.units.map((index) => ({ kind: dst.kind, index }))] };
    const S = unitsPhrase(src.kind, src.units);
    const D = unitsPhrase(dst.kind, dst.units);
    let reason;
    if (src.kind === 'region') {
      reason = k === 1
        ? ['All of ', reg(src.units[0]), '’s open boxes are in ', ...D, ', so its cat takes that ', kindNoun(dst.kind, 1), '. No other color fits there.']
        : [...S, ' only have open boxes in ', ...D, '. ', capitalize([`${word(k)} colors need ${word(k)} ${kindNoun(dst.kind, k)}`])[0], ', so those ', kindNoun(dst.kind, k), ' are taken.'];
    } else if (dst.kind === 'region') {
      reason = k === 1
        ? capitalize([...S, ' can only get its cat from ', ...D, ', so ', ...D, '’s cat sits in ', ...S, ', not here.'])
        : capitalize([...S, ' can only get their cats from ', ...D, ', so those colors’ cats are in ', ...S, ', not here.']);
    } else {
      reason = capitalize([...S, ' only have open boxes in ', ...D, ', so the cats of ', ...D, ' are in ', ...S, ', not here.']);
    }
    return { rule: k === 1 ? 'confine' : 'confine-k', reason, focus };
  }

  if (s.rule === 'attack') {
    const v = s.victim;
    const where = v.kind === 'region' ? [reg(v.index)] : subject(v);
    return {
      rule: 'attack',
      reason: ['A cat here would rule out every open box ', v.kind === 'region' ? 'of ' : 'in ', ...where, ' (', ...joinList(s.open.map(cell)), '), leaving it none.'],
      focus: { cats: [], cells: s.open, units: [v] },
    };
  }

  if (s.rule === 'contradiction') {
    const reason = ['If a cat were here, '];
    s.chain.forEach((step) => {
      reason.push(...subject(step.unit), '’s cat would be forced to ', cell(step.cell), ', then ');
    });
    reason.push(...subject(s.dead), ' would have no box left. Dead end.');
    return {
      rule: 'contradiction',
      reason,
      focus: { cats: [], ghosts: s.chain.map((x) => x.cell), cells: [], units: [s.dead] },
    };
  }
  return { rule: 'unknown', reason: ['Ruled out.'], focus: { cats: [], cells: [], units: [] } };
}

/**
 * Build one explanation per cat, in the order the solver found them.
 * Each: { cell, row, col, region, order, method, unit, headline, lead, others[] }
 * others: [{ cell, num, rule, reason, focus, stepId }] for every other cell of the deciding unit.
 */
export function explain(p, res) {
  const cats = [];
  res.order.forEach((c, k) => {
    const s = res.steps[res.placedBy[c]];
    const u = s.unit;
    const members = p.units[u.kind][u.index];
    const others = members.filter((j) => j !== c).map((j, idx) => {
      if (s.method === 'guess' && res.outBy[j] === s.id) {
        const t = s.tried?.find((x) => x.cell === j);
        return {
          cell: j, num: idx + 1, stepId: s.id, rule: 'tried',
          reason: t?.works
            ? ['Also leads to a solution. This board has more than one, and this is one of them.']
            : ['Tried by search: a cat here leads to a dead end.'],
          focus: { cats: [], cells: [], units: [] },
        };
      }
      const why = whyOut(p, res, res.steps[res.outBy[j]], j);
      return { cell: j, num: idx + 1, stepId: res.outBy[j], ...why };
    });

    let headline, lead;
    const where = subject(u);
    if (s.method === 'guess') {
      headline = ['No simple rule applied here, so every box ', u.kind === 'region' ? 'of ' : 'in ', ...where, ' was tested.'];
      lead = ['Only this one leads to a full solution:'];
    } else if (members.length === 1) {
      headline = [reg(u.index), ' has only one box, so its cat goes here.'];
      lead = [];
    } else if (u.kind === 'region') {
      headline = ['The only box left for ', reg(u.index), '.'];
      lead = ['Every other ', reg(u.index), ' box was already crossed out:'];
    } else {
      headline = capitalize(['The only open box left in ', ...where, '.']);
      lead = capitalize(['Every other box in ', ...where, ' was already crossed out:']);
    }

    cats.push({
      cell: c, row: rowOf(p, c), col: colOf(p, c), region: p.region[c],
      order: k + 1, stepId: s.id, method: s.method, unit: u, headline, lead, others,
    });
  });
  return cats;
}

/** "R3 C5" (1-based row and column). */
export const cellName = (n, i) => `R${((i / n) | 0) + 1} C${(i % n) + 1}`;

/** Flatten tokens to plain text (for tests and the JSON export). */
export function toText(tokens, n, names = null) {
  return tokens.map((t) => {
    if (typeof t === 'string') return t;
    if (t.t === 'cell') return cellName(n, t.i);
    if (t.t === 'region') return names ? names[t.g] : `region ${String.fromCharCode(65 + t.g)}`;
    if (t.t === 'unit') return `${t.kind === 'row' ? 'row' : 'column'} ${t.index + 1}`;
    if (t.t === 'move') return `step ${t.m + 1}`;
    return '';
  }).join('');
}
