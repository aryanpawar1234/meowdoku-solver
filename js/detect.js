// Finds a Meowdoku board in a screenshot and reads its color regions.
//
// Works on raw RGBA pixels ({ width, height, data }, like canvas ImageData),
// so it runs the same in the browser and in Node tests.
//
// Strategy
//  1. Tiles: the game draws every cell as a colored rounded square with a
//     light gap around it. Find those squares, keep the most common size,
//     and fit a regular lattice through their centers → board box and size.
//  2. Edges (fallback, for boards drawn with grid lines): take the largest
//     square-ish non-background blob and pick the grid size whose cell
//     boundaries best line up with color changes.
//  3. Read each cell's color (ignoring cats, ✕ and ? marks drawn on top) and
//     group the colors into exactly n regions.

import { rgbToLab, deltaE } from './color.js';

const WHITE = [255, 255, 255];
const d2 = (r, g, b, c) => (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;

/** Most common color along the image border. */
export function estimateBackground(img) {
  const { width: W, height: H, data } = img;
  const ring = Math.max(2, Math.round(Math.min(W, H) * 0.01));
  const bins = new Map();
  let total = 0;
  const add = (x, y) => {
    const o = (y * W + x) * 4;
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    const b = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += data[o]; b.g += data[o + 1]; b.b += data[o + 2];
    bins.set(key, b);
    total++;
  };
  const step = Math.max(1, Math.round(Math.min(W, H) / 400));
  for (let x = 0; x < W; x += step) for (let k = 0; k < ring; k++) { add(x, k); add(x, H - 1 - k); }
  for (let y = 0; y < H; y += step) for (let k = 0; k < ring; k++) { add(k, y); add(W - 1 - k, y); }
  let best = null;
  for (const b of bins.values()) if (!best || b.n > best.n) best = b;
  return { rgb: [best.r / best.n, best.g / best.n, best.b / best.n], share: best.n / total };
}

/** 1 where a pixel looks like part of a colored tile (not background, not white). */
function tileMask(img, bg) {
  const { width: W, height: H, data } = img;
  const mask = new Uint8Array(W * H);
  const T = 38 * 38;
  const useBg = bg.share > 0.35;
  for (let i = 0, o = 0; i < W * H; i++, o += 4) {
    const r = data[o], g = data[o + 1], b = data[o + 2];
    if (d2(r, g, b, WHITE) > T && (!useBg || d2(r, g, b, bg.rgb) > T)) mask[i] = 1;
  }
  return mask;
}

/** 4-connected components with bounding boxes. */
function components(mask, W, H, minArea) {
  const label = new Int32Array(W * H);
  const stack = new Int32Array(W * H);
  const out = [];
  let id = 0;
  for (let start = 0; start < W * H; start++) {
    if (!mask[start] || label[start]) continue;
    id++;
    let sp = 0, area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    stack[sp++] = start;
    label[start] = id;
    while (sp) {
      const i = stack[--sp];
      const x = i % W, y = (i / W) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[i - 1] && !label[i - 1]) { label[i - 1] = id; stack[sp++] = i - 1; }
      if (x < W - 1 && mask[i + 1] && !label[i + 1]) { label[i + 1] = id; stack[sp++] = i + 1; }
      if (y > 0 && mask[i - W] && !label[i - W]) { label[i - W] = id; stack[sp++] = i - W; }
      if (y < H - 1 && mask[i + W] && !label[i + W]) { label[i + W] = id; stack[sp++] = i + W; }
    }
    if (area >= minArea) {
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      out.push({ x: x0, y: y0, w, h, area, cx: x0 + w / 2, cy: y0 + h / 2, size: (w + h) / 2 });
    }
  }
  return out;
}

const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Group sorted 1-D values whose neighbors are within tol. */
function cluster1d(items, key, tol) {
  const sorted = [...items].sort((a, b) => key(a) - key(b));
  const groups = [];
  for (const it of sorted) {
    const g = groups[groups.length - 1];
    if (g && key(it) - g.last <= tol) { g.items.push(it); g.last = key(it); }
    else groups.push({ items: [it], last: key(it) });
  }
  for (const g of groups) g.v = g.items.reduce((s, it) => s + key(it), 0) / g.items.length;
  return groups;
}

/** Longest run of groups spaced by ~pitch (gaps of up to 2 missing allowed). */
function bestChain(groups, P) {
  const m = groups.length;
  const score = groups.map((g) => g.items.length);
  const prev = new Array(m).fill(-1);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < i; j++) {
      const d = groups[i].v - groups[j].v;
      const k = Math.round(d / P);
      if (k < 1 || k > 3 || Math.abs(d - k * P) > 0.22 * P) continue;
      const s = score[j] + groups[i].items.length - (k - 1);
      if (s > score[i]) { score[i] = s; prev[i] = j; }
    }
  }
  let end = 0;
  for (let i = 1; i < m; i++) if (score[i] > score[end]) end = i;
  const chain = [];
  for (let i = end; i >= 0; i = prev[i]) chain.unshift(groups[i]);
  const first = chain[0].v;
  chain.forEach((g) => { g.idx = Math.round((g.v - first) / P); });
  return chain;
}

/** Least-squares fit v = a + b·idx. */
function fitLine(pairs) {
  const n = pairs.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pairs) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const den = n * sxx - sx * sx;
  if (n < 2 || Math.abs(den) < 1e-9) return null;
  const b = (n * sxy - sx * sy) / den;
  return { a: (sy - b * sx) / n, b };
}

function maskDensity(mask, W, H, x, y, w, h) {
  let on = 0, all = 0;
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy += 2) for (let xx = x0; xx < x1; xx += 2) { all++; on += mask[yy * W + xx]; }
  return all ? on / all : 0;
}

/** Strategy 1: a lattice of equal colored squares. */
function findTileLattice(img, bg) {
  const { width: W, height: H } = img;
  const mask = tileMask(img, bg);
  const minSide = Math.max(6, Math.min(W, H) / 60);
  const comps = components(mask, W, H, minSide * minSide * 0.4);
  const cands = comps.filter((c) =>
    c.w >= minSide && c.h >= minSide && c.w / c.h > 0.75 && c.w / c.h < 1.33 &&
    c.area / (c.w * c.h) > 0.45 && c.size < Math.min(W, H) * 0.3);
  if (cands.length < 9) return null;

  // the most common tile size
  let S0 = 0, best = 0;
  for (const c of cands) {
    const k = cands.reduce((s, o) => s + (Math.abs(o.size - c.size) <= 0.12 * c.size ? 1 : 0), 0);
    if (k > best) { best = k; S0 = c.size; }
  }
  const tiles = cands.filter((c) => Math.abs(c.size - S0) <= 0.15 * S0);
  const S = median(tiles.map((t) => t.size));

  const gx = cluster1d(tiles, (t) => t.cx, S * 0.35);
  const gy = cluster1d(tiles, (t) => t.cy, S * 0.35);
  const diffs = [];
  for (const g of [gx, gy]) for (let i = 1; i < g.length; i++) {
    const d = g[i].v - g[i - 1].v;
    if (d > 0.9 * S && d < 2 * S) diffs.push(d);
  }
  if (!diffs.length) return null;
  const P = median(diffs);
  const cx = bestChain(gx, P), cy = bestChain(gy, P);

  const ix = new Map(), iy = new Map();
  cx.forEach((g) => g.items.forEach((t) => ix.set(t, g.idx)));
  cy.forEach((g) => g.items.forEach((t) => iy.set(t, g.idx)));
  const board = tiles.filter((t) => ix.has(t) && iy.has(t));
  const fx = fitLine(board.map((t) => [ix.get(t), t.cx]));
  const fy = fitLine(board.map((t) => [iy.get(t), t.cy]));
  if (!fx || !fy) return null;

  let nx = cx[cx.length - 1].idx + 1, ny = cy[cy.length - 1].idx + 1;
  const pitch = (fx.b + fy.b) / 2;
  let x0 = fx.a - pitch / 2, y0 = fy.a - pitch / 2;
  // boards are square: if a whole edge row/column was missed, grow toward the tiles
  while (nx < ny) {
    const left = maskDensity(mask, W, H, x0 - pitch, y0, pitch, ny * pitch);
    const right = maskDensity(mask, W, H, x0 + nx * pitch, y0, pitch, ny * pitch);
    if (left > right) x0 -= pitch;
    nx++;
  }
  while (ny < nx) {
    const up = maskDensity(mask, W, H, x0, y0 - pitch, nx * pitch, pitch);
    const down = maskDensity(mask, W, H, x0, y0 + ny * pitch, nx * pitch, pitch);
    if (up > down) y0 -= pitch;
    ny++;
  }
  const n = nx;
  if (n < 4 || n > 16) return null;
  return {
    method: 'tiles',
    n,
    box: { x: x0, y: y0, w: n * pitch, h: n * pitch },
    coverage: board.length / (n * n),
  };
}

/** Binary dilation with a square of radius r (separable running max). */
function dilate(mask, W, H, r) {
  const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let run = 0;
    const row = y * W;
    for (let x = 0; x < Math.min(W, r); x++) run += mask[row + x];
    for (let x = 0; x < W; x++) {
      if (x + r < W) run += mask[row + x + r];
      if (x - r - 1 >= 0) run -= mask[row + x - r - 1];
      tmp[row + x] = run > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < W; x++) {
    let run = 0;
    for (let y = 0; y < Math.min(H, r); y++) run += tmp[y * W + x];
    for (let y = 0; y < H; y++) {
      if (y + r < H) run += tmp[(y + r) * W + x];
      if (y - r - 1 >= 0) run -= tmp[(y - r - 1) * W + x];
      out[y * W + x] = run > 0 ? 1 : 0;
    }
  }
  return out;
}

/**
 * Pick the grid size n for a 1-D profile, given how well cell boundaries
 * line up: score(n) is the profile contrast between predicted cell centers
 * and predicted boundaries. A divisor of the true n can tie with it (its
 * boundaries are real boundaries too), so the largest near-best n wins.
 */
function bestGridSize(scoreFn) {
  const scores = [];
  for (let n = 4; n <= 16; n++) scores.push([n, scoreFn(n)]);
  const top = Math.max(...scores.map((s) => s[1]));
  if (!(top > 0)) return null;
  const near = scores.filter((s) => s[1] >= 0.9 * top);
  return { n: near[near.length - 1][0], score: top };
}

/**
 * Strategy 2: the light gaps between tiles. They run the full height and
 * width of the board, while ✕ marks and cats inside cells never do, so this
 * also works on boards that are already full of marks.
 */
function findByGaps(img, bg) {
  const { width: W, height: H } = img;
  const mask = tileMask(img, bg);
  const r = Math.max(2, Math.round(Math.min(W, H) * 0.012));
  const closed = dilate(mask, W, H, r);
  const blob = components(closed, W, H, (Math.min(W, H) * 0.15) ** 2)
    .filter((c) => c.w / c.h > 0.8 && c.w / c.h < 1.25)
    .sort((a, b) => b.area - a.area)[0];
  if (!blob) return null;
  const bx = blob.x + r, by = blob.y + r, bw = blob.w - 2 * r, bh = blob.h - 2 * r;
  if (bw < 40 || bh < 40) return null;

  // fraction of tile pixels in each column / row of the board
  const colP = new Float64Array(bw), rowP = new Float64Array(bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const v = mask[(by + y) * W + bx + x];
      colP[x] += v; rowP[y] += v;
    }
  }
  for (let x = 0; x < bw; x++) colP[x] /= bh;
  for (let y = 0; y < bh; y++) rowP[y] /= bw;

  const windowStat = (P, t, rad, fn) => {
    let v = fn === 'min' ? Infinity : 0, k = 0;
    for (let u = Math.max(0, Math.round(t - rad)); u <= Math.min(P.length - 1, Math.round(t + rad)); u++) {
      if (fn === 'min') v = Math.min(v, P[u]); else { v += P[u]; k++; }
    }
    return fn === 'min' ? v : v / Math.max(1, k);
  };
  const score = (P, n) => {
    const cell = P.length / n;
    let dips = 0, mids = 0;
    for (let k = 1; k < n; k++) dips += windowStat(P, k * cell, cell * 0.15, 'min');
    for (let k = 0; k < n; k++) mids += windowStat(P, (k + 0.5) * cell, cell * 0.2, 'mean');
    return mids / n - dips / (n - 1);
  };
  const pick = bestGridSize((n) => score(colP, n) + score(rowP, n));
  if (!pick || pick.score < 0.5) return null;
  const n = pick.n;

  // refine: locate each gap's center and fit a regular spacing through them
  const fitAxis = (P) => {
    const cell = P.length / n, pts = [];
    for (let k = 1; k < n; k++) {
      const lo = Math.max(0, Math.round(k * cell - cell * 0.2)), hi = Math.min(P.length - 1, Math.round(k * cell + cell * 0.2));
      let m = Infinity;
      for (let u = lo; u <= hi; u++) m = Math.min(m, P[u]);
      let s = 0, w = 0;
      for (let u = lo; u <= hi; u++) if (P[u] <= m + 0.08) { s += u; w++; }
      pts.push([k, s / w]);
    }
    return fitLine(pts) || { a: 0, b: cell };
  };
  const fx = fitAxis(colP), fy = fitAxis(rowP);
  const pitch = (fx.b + fy.b) / 2;
  // the gap left of column 0 would sit at index 0 of the fitted line
  return {
    method: 'gaps',
    n,
    box: { x: bx + fx.a, y: by + fy.a, w: n * pitch, h: n * pitch },
    coverage: null,
  };
}

/** Strategy 3: largest square blob + grid size from color-change periodicity. */
function findByEdges(img, bg) {
  const { width: W, height: H, data } = img;
  const mask = new Uint8Array(W * H);
  const T = 30 * 30;
  for (let i = 0, o = 0; i < W * H; i++, o += 4) if (d2(data[o], data[o + 1], data[o + 2], bg.rgb) > T) mask[i] = 1;
  const comps = components(mask, W, H, (Math.min(W, H) * 0.2) ** 2);
  const blob = comps
    .filter((c) => c.w / c.h > 0.8 && c.w / c.h < 1.25)
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!blob) return null;
  const box = { x: blob.x, y: blob.y, w: blob.w, h: blob.h };
  const prof = (axis) => {
    const L = axis === 'x' ? box.w : box.h;
    const g = new Float64Array(L);
    for (let t = 1; t < L - 1; t++) {
      let s = 0;
      for (let u = 0; u < (axis === 'x' ? box.h : box.w); u += 2) {
        const x = axis === 'x' ? box.x + t : box.x + u;
        const y = axis === 'x' ? box.y + u : box.y + t;
        const a = axis === 'x' ? (y * W + x - 1) * 4 : ((y - 1) * W + x) * 4;
        const b = axis === 'x' ? (y * W + x + 1) * 4 : ((y + 1) * W + x) * 4;
        s += Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]);
      }
      g[t] = s;
    }
    return g;
  };
  const score = (g, n) => {
    const L = g.length, cell = L / n, rad = Math.max(1, Math.round(cell * 0.08));
    const at = (t, r, fn) => {
      let v = fn === 'max' ? 0 : 0, k = 0;
      for (let u = Math.max(0, Math.round(t) - r); u <= Math.min(L - 1, Math.round(t) + r); u++) {
        if (fn === 'max') v = Math.max(v, g[u]); else { v += g[u]; k++; }
      }
      return fn === 'max' ? v : v / Math.max(1, k);
    };
    let peaks = 0, mids = 0;
    for (let k = 1; k < n; k++) peaks += at(k * cell, rad, 'max');
    for (let k = 0; k < n; k++) mids += at((k + 0.5) * cell, rad * 2, 'mean');
    return (peaks / (n - 1)) / (mids / n + 1);
  };
  const px = prof('x'), py = prof('y');
  const pick = bestGridSize((n) => score(px, n) * score(py, n));
  if (!pick || pick.score < 4) return null;
  return { method: 'edges', n: pick.n, box, coverage: null };
}

/**
 * Typical color of the pixels for which `keep(fx, fy)` is true (fx, fy are
 * 0..1 positions inside the cell box), ignoring white and black marks drawn
 * on top (✕, ?, cats). Also reports how much of the area was dark (a cat).
 */
function sampleCell(img, box, keep) {
  const { width: W, height: H, data } = img;
  const bins = new Map();
  const all = [];
  let kept = 0, dark = 0;
  const step = Math.max(1, Math.round(box.w / 48));
  for (let y = Math.max(0, Math.round(box.y)); y < Math.min(H, Math.round(box.y + box.h)); y += step) {
    for (let x = Math.max(0, Math.round(box.x)); x < Math.min(W, Math.round(box.x + box.w)); x += step) {
      if (!keep((x - box.x) / box.w, (y - box.y) / box.h)) continue;
      const o = (y * W + x) * 4;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      all.push([r, g, b]);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx < 70) { dark++; continue; } // black outlines / fur
      if (mn > 205 && mx - mn < 30) continue; // white marks
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      bin.n++; bin.r += r; bin.g += g; bin.b += b;
      bins.set(key, bin);
      kept++;
    }
  }
  if (!all.length) return { rgb: [128, 128, 128], dark: 0, kept: 0 };
  if (kept < all.length * 0.08) {
    return { rgb: [0, 1, 2].map((c) => median(all.map((p) => p[c]))), dark: dark / all.length, kept: kept / all.length };
  }
  let mode = null;
  for (const b of bins.values()) if (!mode || b.n > mode.n) mode = b;
  const m = [mode.r / mode.n, mode.g / mode.n, mode.b / mode.n];
  // average everything close to the mode for a stable estimate
  let n = 0, sr = 0, sg = 0, sb = 0;
  for (const b of bins.values()) {
    const c = [b.r / b.n, b.g / b.n, b.b / b.n];
    if (d2(c[0], c[1], c[2], m) < 24 * 24) { n += b.n; sr += b.r; sg += b.g; sb += b.b; }
  }
  return { rgb: [sr / n, sg / n, sb / n], dark: dark / all.length, kept: kept / all.length };
}

/** Merge the closest groups until exactly k remain (or none are closer than maxDist). */
function agglomerate(groups, k, maxDist = Infinity) {
  let lastMerge = 0;
  while (groups.length > k) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const d = deltaE(groups[i].lab, groups[j].lab);
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    }
    if (bd > maxDist) break;
    const a = groups[bi], b = groups[bj];
    const na = a.members.length, nb = b.members.length;
    a.lab = a.lab.map((v, c) => (v * na + b.lab[c] * nb) / (na + nb));
    a.members.push(...b.members);
    groups.splice(bj, 1);
    lastMerge = Math.max(lastMerge, bd);
  }
  return lastMerge;
}

/**
 * Group cell colors into exactly k regions. Cells flagged `unsure` (mostly
 * covered by a cat) don't shape the regions: the clean cells are grouped
 * first, then each unsure cell joins the closest group, or starts a new one
 * when nothing is close (a one-cell region hidden under a cat).
 */
export function clusterColors(colors, k, unsure = []) {
  const labs = colors.map(rgbToLab);
  const sure = colors.map((_, i) => i).filter((i) => !unsure[i]);
  let groups = null, lastMerge = 0;
  if (sure.length >= k && sure.length < colors.length) {
    const g = sure.map((i) => ({ members: [i], lab: labs[i] }));
    lastMerge = agglomerate(g, 1, 12);
    if (g.length <= k) {
      const fresh = [];
      for (let i = 0; i < colors.length; i++) {
        if (!unsure[i]) continue;
        let best = null, bd = Infinity;
        for (const grp of g) { const d = deltaE(labs[i], grp.lab); if (d < bd) { bd = d; best = grp; } }
        if (bd < 18) best.members.push(i);
        else fresh.push({ members: [i], lab: labs[i] });
      }
      agglomerate(fresh, Math.max(0, k - g.length));
      const all = [...g, ...fresh];
      if (all.length === k) groups = all;
    }
  }
  if (!groups) {
    groups = labs.map((lab, i) => ({ members: [i], lab }));
    lastMerge = agglomerate(groups, k);
  }
  let separation = Infinity;
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    separation = Math.min(separation, deltaE(groups[i].lab, groups[j].lab));
  }
  const assign = new Array(colors.length);
  groups.forEach((g, gi) => g.members.forEach((m) => { assign[m] = gi; }));
  return { assign, spread: lastMerge, separation };
}

/** Are all cells of every region 4-connected? */
function regionsConnected(regions, n) {
  for (let g = 0; g < n; g++) {
    const cells = [];
    regions.forEach((v, i) => { if (v === g) cells.push(i); });
    if (!cells.length) return false;
    const seen = new Set([cells[0]]);
    const stack = [cells[0]];
    while (stack.length) {
      const i = stack.pop(), r = (i / n) | 0, c = i % n;
      for (const [rr, cc] of [[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]]) {
        const j = rr * n + cc;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n || seen.has(j) || regions[j] !== g) continue;
        seen.add(j);
        stack.push(j);
      }
    }
    if (seen.size !== cells.length) return false;
  }
  return true;
}

/**
 * Read the colors of an n×n board inside `box` and group them into n regions.
 * Returns { n, box, colors, regions, palette, quality }.
 */
export function readBoard(img, box, n) {
  const cw = box.w / n, ch = box.h / n;
  const colors = [], unsure = [];
  const inner = (fx, fy) => fx > 0.12 && fx < 0.88 && fy > 0.12 && fy < 0.88;
  const ring = (fx, fy) => { const e = Math.min(fx, fy, 1 - fx, 1 - fy); return e > 0.07 && e < 0.17; };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cell = { x: box.x + c * cw, y: box.y + r * ch, w: cw, h: ch };
      const s = sampleCell(img, cell, inner);
      let rgb = s.rgb, isUnsure = false;
      if (s.dark > 0.06) {
        // a cat covers most of this cell: read the tile's visible edge instead
        const e = sampleCell(img, cell, ring);
        if (e.kept > 0.2) rgb = e.rgb;
        isUnsure = true;
      }
      colors.push(rgb);
      unsure.push(isUnsure);
    }
  }
  const { assign, spread, separation } = clusterColors(colors, n, unsure);
  // number regions in reading order so labels are stable
  const remap = new Map();
  const regions = assign.map((g) => {
    if (!remap.has(g)) remap.set(g, remap.size);
    return remap.get(g);
  });
  // swatch colors: average of the clean cells of each region (all cells if none)
  const palette = Array.from({ length: n }, (_, g) => {
    const idx = regions.map((v, i) => (v === g ? i : -1)).filter((i) => i >= 0);
    const clean = idx.filter((i) => !unsure[i]);
    const use = clean.length ? clean : idx;
    return [0, 1, 2].map((k) => use.reduce((s, i) => s + colors[i][k], 0) / Math.max(1, use.length));
  });
  return {
    n,
    box,
    colors,
    unsure,
    regions,
    palette,
    quality: {
      spread, // largest color difference merged inside a region (small = clean)
      separation, // smallest difference between two regions (large = clean)
      confident: separation >= 8 && separation > 2.5 * spread,
      connected: regionsConnected(regions, n),
    },
  };
}

/** Every plausible board geometry, best guess first. */
export function boardCandidates(img) {
  const bg = estimateBackground(img);
  const out = [];
  const tiles = findTileLattice(img, bg);
  if (tiles && tiles.coverage >= 0.6) out.push(tiles);
  const gaps = findByGaps(img, bg);
  if (gaps) out.push(gaps);
  if (tiles && tiles.coverage < 0.6) out.push(tiles);
  const edges = findByEdges(img, bg);
  if (edges) out.push(edges);
  return out;
}

/**
 * Full pipeline: find the board, then read it.
 * `accept(board)` lets the caller veto a reading (the app checks that the
 * regions make a solvable puzzle); the first accepted candidate wins, else
 * the first one is returned with ok=false so it can be corrected by hand.
 */
export function detectBoard(img, { accept = (b) => b.quality.confident && b.quality.connected } = {}) {
  const cands = boardCandidates(img);
  if (!cands.length) return { ok: false, message: 'No board found in this picture.' };
  const readings = cands.map((g) => ({ method: g.method, coverage: g.coverage, ...readBoard(img, g.box, g.n) }));
  const good = readings.find((b) => accept(b));
  if (good) return { ok: true, ...good };
  return { ok: false, message: 'The board was found, but its colors could not be read with confidence.', ...readings[0] };
}
