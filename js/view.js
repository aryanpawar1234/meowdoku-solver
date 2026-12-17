// Builds the SVG overlay drawn on top of the board photo.
// Pure string builders: the app sets them as innerHTML of <g id="overlay">.

const f = (v) => Math.round(v * 100) / 100;
const cellLabel = (n, i) => `R${((i / n) | 0) + 1} C${(i % n) + 1}`;

/** Geometry of cell i: top-left (x, y), size s, center (cx, cy). */
export function cellBox(board, i) {
  const { n, box } = board;
  const s = box.w / n;
  const r = (i / n) | 0, c = i % n;
  return { x: box.x + c * s, y: box.y + r * s, s, cx: box.x + (c + 0.5) * s, cy: box.y + (r + 0.5) * s };
}

/** The viewBox that frames the board (wider margin while editing). */
export function frameFor(board, mode) {
  const m = board.box.w * (mode === 'edit' ? 0.14 : 0.03);
  return { x: board.box.x - m, y: board.box.y - m, w: board.box.w + 2 * m, h: board.box.h + 2 * m };
}

function roundRectPath(x, y, w, h, r) {
  return `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(r)}v${f(h - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(r)}h${f(-(w - 2 * r))}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(-r)}v${f(-(h - 2 * r))}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(-r)}Z`;
}

function tile(board, i, inset = 0.05) {
  const b = cellBox(board, i);
  const k = b.s * inset;
  return { x: b.x + k, y: b.y + k, w: b.s - 2 * k, r: b.s * 0.14 };
}

function catBadge(b, size, cls, attrs, label) {
  const h = size / 2;
  return `<g class="${cls}" ${attrs} transform="translate(${f(b.cx)} ${f(b.cy)})">` +
    `<circle class="hit" r="${f(b.s * 0.5)}"/>` +
    `<circle class="ring" r="${f(size * 0.58)}"/>` +
    `<use href="#cat" x="${f(-h)}" y="${f(-h)}" width="${f(size)}" height="${f(size)}"/>` +
    (label ? `<g class="ord"><circle cx="${f(size * 0.42)}" cy="${f(size * 0.42)}" r="${f(size * 0.18)}"/><text x="${f(size * 0.42)}" y="${f(size * 0.42)}" font-size="${f(size * 0.22)}">${label}</text></g>` : '') +
    '</g>';
}

/** The boxes of a row, column or color. */
function unitCells(board, u) {
  const { n, regions } = board;
  const out = [];
  for (let i = 0; i < n * n; i++) {
    const r = (i / n) | 0, c = i % n;
    if (u.kind === 'row' ? r === u.index : u.kind === 'col' ? c === u.index : regions[i] === u.index) out.push(i);
  }
  return out;
}

/** A cat's reach: its row, its column and the boxes touching it. */
function reachCells(board, i) {
  const { n } = board;
  const r0 = (i / n) | 0, c0 = i % n;
  const out = new Set([...unitCells(board, { kind: 'row', index: r0 }), ...unitCells(board, { kind: 'col', index: c0 })]);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = r0 + dr, c = c0 + dc;
      if (r >= 0 && c >= 0 && r < n && c < n) out.add(r * n + c);
    }
  }
  return out;
}

/**
 * Solved view. `sel` is the selected cat (index in solve order, -1 for none),
 * `reason` the highlighted "why not here" entry of that cat (-1 for none).
 */
export function overlaySolve(board, cats, sel, reason, names) {
  const s = board.box.w / board.n;
  const cat = sel >= 0 ? cats[sel] : null;
  const R = cat && reason >= 0 ? cat.others[reason] : null;
  let out = '';

  if (cat) {
    // the deciding row / column / color and the cat's reach (its row, column
    // and the boxes touching it) stay lit, the rest of the photo goes dark;
    // whatever the highlighted reason points at is half lit
    const fr = frameFor(board, 'solve');
    const pad = fr.w;
    let d = `M${f(fr.x - pad)} ${f(fr.y - pad)}h${f(fr.w + 2 * pad)}v${f(fr.h + 2 * pad)}h${f(-(fr.w + 2 * pad))}Z`;
    const lit = new Set([cat.cell, ...cat.others.map((o) => o.cell), ...reachCells(board, cat.cell)]);
    const half = new Set();
    for (const u of R?.focus.units || []) for (const i of unitCells(board, u)) if (!lit.has(i)) half.add(i);
    for (const i of [...lit, ...half]) {
      const t = tile(board, i);
      d += roundRectPath(t.x, t.y, t.w, t.w, t.r);
    }
    out += `<path class="veil" fill-rule="evenodd" d="${d}"/>`;
    if (half.size) {
      let h = '';
      for (const i of half) {
        const t = tile(board, i);
        h += roundRectPath(t.x, t.y, t.w, t.w, t.r);
      }
      out += `<path class="veil-half" d="${h}"/>`;
    }
  }

  if (cat) {
    cat.others.forEach((o, k) => {
      const b = cellBox(board, o.cell);
      const a = s * 0.2;
      const on = k === reason ? ' on' : '';
      out += `<g class="why${on}" data-reason="${k}" role="button" tabindex="-1" aria-label="Why not ${names.cell(o.cell)}" transform="translate(${f(b.cx)} ${f(b.cy)})">` +
        `<rect class="hit" x="${f(-s / 2)}" y="${f(-s / 2)}" width="${f(s)}" height="${f(s)}"/>` +
        `<path class="xs" d="M${f(-a)} ${f(-a)}L${f(a)} ${f(a)}M${f(-a)} ${f(a)}L${f(a)} ${f(-a)}" stroke-width="${f(s * 0.14)}"/>` +
        `<path class="xm" d="M${f(-a)} ${f(-a)}L${f(a)} ${f(a)}M${f(-a)} ${f(a)}L${f(a)} ${f(-a)}" stroke-width="${f(s * 0.08)}"/>` +
        `<g class="num"><circle cx="${f(-s * 0.29)}" cy="${f(-s * 0.29)}" r="${f(s * 0.15)}"/><text x="${f(-s * 0.29)}" y="${f(-s * 0.29)}" font-size="${f(s * 0.17)}">${o.num}</text></g>` +
        '</g>';
    });
  }

  for (const i of R?.focus.ghosts || []) {
    out += catBadge(cellBox(board, i), s * 0.74, 'ghost', '', '');
  }

  cats.forEach((c, k) => {
    const cls = ['cat'];
    if (cat) {
      if (k === sel) cls.push('sel');
      else if (k > sel) cls.push('later');
    }
    if (R?.focus.cats?.includes(c.cell)) cls.push('cause');
    const label = `Cat ${k + 1}: ${names.cell(c.cell)}, ${names.region(c.region)}`;
    out += catBadge(cellBox(board, c.cell), s * 0.8, cls.join(' '), `data-cat="${k}" role="button" tabindex="0" aria-label="${label}"`, String(k + 1));
  });
  return out;
}

/** Edit view: grid lines, the color read for each cell, and corner handles. */
export function overlayEdit(board, palette) {
  const { box, n } = board;
  const s = box.w / n;
  let out = '';
  out += `<rect class="edit-box" x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" stroke-width="${f(s * 0.05)}"/>`;
  for (let k = 1; k < n; k++) {
    out += `<path class="grid" d="M${f(box.x + k * s)} ${f(box.y)}V${f(box.y + box.h)}M${f(box.x)} ${f(box.y + k * s)}H${f(box.x + box.w)}" stroke-width="${f(s * 0.025)}"/>`;
  }
  for (let i = 0; i < n * n; i++) {
    const b = cellBox(board, i);
    const c = palette[board.regions[i]];
    out += `<g class="paint" data-cell="${i}" role="button" aria-label="Cell ${(i / n | 0) + 1}, ${i % n + 1}">` +
      `<rect class="hit" x="${f(b.x)}" y="${f(b.y)}" width="${f(s)}" height="${f(s)}"/>` +
      (board.unsure?.[i] ? `<circle class="unsure" cx="${f(b.cx)}" cy="${f(b.cy)}" r="${f(s * 0.34)}" stroke-width="${f(s * 0.04)}"/>` : '') +
      `<rect class="dot" x="${f(b.cx - s * 0.17)}" y="${f(b.cy - s * 0.17)}" width="${f(s * 0.34)}" height="${f(s * 0.34)}" rx="${f(s * 0.08)}" fill="${c}" stroke-width="${f(s * 0.035)}"/>` +
      '</g>';
  }
  const hr = Math.max(s * 0.32, box.w * 0.035);
  for (const [name, x, y] of [['tl', box.x, box.y], ['br', box.x + box.w, box.y + box.h]]) {
    out += `<g class="handle" data-handle="${name}" role="slider" aria-label="${name === 'tl' ? 'Top-left' : 'Bottom-right'} corner of the grid">` +
      `<circle cx="${f(x)}" cy="${f(y)}" r="${f(hr)}" class="hit"/>` +
      `<circle cx="${f(x)}" cy="${f(y)}" r="${f(hr * 0.5)}" stroke-width="${f(hr * 0.16)}"/></g>`;
  }
  return out;
}

/** The game-style ✕: a bold white cross with round ends. */
function crossMark(b, cls = '') {
  const a = b.s * 0.21;
  const d = `M${f(-a)} ${f(-a)}L${f(a)} ${f(a)}M${f(-a)} ${f(a)}L${f(a)} ${f(-a)}`;
  return `<g class="xg ${cls}" transform="translate(${f(b.cx)} ${f(b.cy)})">` +
    `<path class="xsh" d="${d}" transform="translate(0 ${f(b.s * 0.018)})" stroke-width="${f(b.s * 0.13)}"/>` +
    `<path class="xw" d="${d}" stroke-width="${f(b.s * 0.13)}"/></g>`;
}

/** A pretend ✕ for the "what if" animation: pink with a white halo. */
function hypCross(b, cls = '') {
  const a = b.s * 0.19;
  const d = `M${f(-a)} ${f(-a)}L${f(a)} ${f(a)}M${f(-a)} ${f(a)}L${f(a)} ${f(-a)}`;
  return `<g class="xg hx ${cls}" transform="translate(${f(b.cx)} ${f(b.cy)})">` +
    `<path class="xh" d="${d}" stroke-width="${f(b.s * 0.2)}"/>` +
    `<path class="xp" d="${d}" stroke-width="${f(b.s * 0.11)}"/></g>`;
}

/**
 * Walkthrough view: a clean redraw of the board (so marks in the screenshot
 * don't get in the way) showing the position after move `pos` (0 = start).
 * Boxes changed by that move are highlighted; tapping a cat or a crossed box
 * jumps to the move that put it there.
 */
export function overlaySteps(board, walk, pos, palette, peek = -1, frame = null) {
  const { box, n } = board;
  const s = box.w / n;
  const N = n * n;
  const m = pos > 0 ? walk.moves[pos - 1] : null;
  const state = frame ? frame.base : m ? m.after : new Uint8Array(N);
  const fresh = new Set(frame ? frame.fresh : m && peek < 0 ? m.fresh : []);
  const catMove = new Map();
  walk.moves.forEach((mv, k) => { if (mv.kind === 'cat') catMove.set(mv.cell, k); });
  let out = `<rect class="sb-card" x="${f(box.x - s * 0.08)}" y="${f(box.y - s * 0.08)}" width="${f(box.w + s * 0.16)}" height="${f(box.h + s * 0.16)}" rx="${f(s * 0.22)}"/>`;

  // what the move is about stays lit and the rest is shaded: the rows /
  // columns / colors it talks about, the boxes it changes, and around a new
  // cat its reach. A tapped cat (peek) shows its reach instead.
  const none = { units: [], cells: [], ring: [] };
  const focus = frame ? none : peek >= 0 ? { units: [], cells: [], ring: [peek], reach: peek } : m?.focus || none;
  const hl = new Set(frame ? frame.lit : [...fresh, ...focus.ring, ...(focus.ghosts || []), ...(focus.marks || []).map((mk) => mk.cell)]);
  for (const u of focus.units) for (const i of unitCells(board, u)) hl.add(i);
  if (focus.reach !== undefined) for (const i of reachCells(board, focus.reach)) hl.add(i);

  for (let i = 0; i < N; i++) {
    const t = tile(board, i, 0.045);
    const goto = frame ? -1 : state[i] === 2 ? walk.crossedIn[i] : state[i] === 1 ? catMove.get(i) : -1;
    out += `<rect class="sb-tile${goto >= 0 ? ' linked' : ''}" ${goto >= 0 ? `data-goto="${goto + 1}"` : ''} x="${f(t.x)}" y="${f(t.y)}" width="${f(t.w)}" height="${f(t.w)}" rx="${f(t.r)}" fill="${palette[board.regions[i]]}"/>`;
  }

  for (let i = 0; i < N; i++) {
    if (state[i] !== 2) continue;
    const b = cellBox(board, i);
    if (fresh.has(i)) {
      const t = tile(board, i, 0.045);
      out += `<rect class="sb-fresh" x="${f(t.x)}" y="${f(t.y)}" width="${f(t.w)}" height="${f(t.w)}" rx="${f(t.r)}"/>`;
    }
    out += crossMark(b, fresh.has(i) ? 'fresh' : '');
  }

  // everything else is shaded
  if (frame || focus.units.length || focus.reach !== undefined) {
    let d = '';
    for (let i = 0; i < N; i++) {
      if (hl.has(i)) continue;
      const t = tile(board, i, 0.045);
      d += roundRectPath(t.x, t.y, t.w, t.w, t.r);
    }
    out += `<path class="sb-wash" d="${d}"/>`;
  }

  if (frame) {
    // the pretend play: crosses, the watched unit flashing once it's empty, cats
    for (const i of frame.hypOut) out += hypCross(cellBox(board, i), i === frame.newest ? 'fresh' : '');
    if (frame.dead) {
      for (const i of board.regions.keys()) {
        if (!frame.lit.includes(i) || frame.hypCats.includes(i)) continue;
        const t = tile(board, i, 0.045);
        out += `<rect class="sb-dead" x="${f(t.x)}" y="${f(t.y)}" width="${f(t.w)}" height="${f(t.w)}" rx="${f(t.r)}"/>`;
      }
    }
    frame.hypCats.forEach((i, k) => {
      const b = cellBox(board, i);
      const popping = frame.newest < 0 && !frame.dead && k === frame.hypCats.length - 1;
      out += `<g class="sb-cat hyp${k === 0 ? ' tested' : ''}${popping ? ' fresh' : ''}" transform="translate(${f(b.cx)} ${f(b.cy)})">` +
        `<circle class="sb-ring" r="${f(s * 0.47)}"/>` +
        `<use href="#cat" x="${f(-s * 0.4)}" y="${f(-s * 0.4)}" width="${f(s * 0.8)}" height="${f(s * 0.8)}"/>` +
        (k === 0 ? `<g class="sb-q"><circle cx="${f(s * 0.32)}" cy="${f(-s * 0.32)}" r="${f(s * 0.16)}"/><text x="${f(s * 0.32)}" y="${f(-s * 0.32)}" font-size="${f(s * 0.22)}">?</text></g>` : '') +
        '</g>';
    });
  }

  for (const i of focus.ghosts || []) {
    const b = cellBox(board, i);
    out += `<g class="sb-ghost" transform="translate(${f(b.cx)} ${f(b.cy)})"><use href="#cat" x="${f(-s * 0.37)}" y="${f(-s * 0.37)}" width="${f(s * 0.74)}" height="${f(s * 0.74)}"/></g>`;
  }

  // what-if steps: letters on the boxes worth testing (A is the one tested)
  for (const mk of focus.marks || []) {
    const b = cellBox(board, mk.cell);
    out += `<g class="sb-mark${mk.label === 'A' ? ' main' : ''}" transform="translate(${f(b.x + s * 0.24)} ${f(b.y + s * 0.24)})">` +
      `<circle r="${f(s * 0.18)}"/><text font-size="${f(s * 0.24)}">${mk.label}</text></g>`;
  }

  for (let i = 0; i < N; i++) {
    if (state[i] !== 1) continue;
    const b = cellBox(board, i);
    const k = catMove.get(i);
    const ring = focus.ring.includes(i);
    out += `<g class="sb-cat${fresh.has(i) ? ' fresh' : ''}${ring ? ' ringed' : ''}" data-cell="${i}" data-move="${k + 1}" role="button" aria-label="Cat on ${cellLabel(n, i)}: show its row, column and the boxes around it" transform="translate(${f(b.cx)} ${f(b.cy)})">` +
      `<circle class="sb-ring" r="${f(s * 0.47)}"/>` +
      `<use href="#cat" x="${f(-s * 0.4)}" y="${f(-s * 0.4)}" width="${f(s * 0.8)}" height="${f(s * 0.8)}"/></g>`;
  }
  return out;
}
