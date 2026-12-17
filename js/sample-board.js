// Draws a puzzle as a phone-screenshot-like image, in plain JS (no canvas),
// so the same pictures feed the "Try a sample" button and the Node tests.

import { rng } from './generate.js';

export const SAMPLE_COLORS = [
  [241, 143, 178], [252, 200, 76], [136, 196, 236], [190, 180, 236],
  [132, 214, 182], [250, 166, 112], [84, 192, 196], [212, 148, 214],
  [190, 220, 104], [236, 112, 112], [128, 138, 170], [214, 182, 136],
];

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const smooth = (d) => (d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d); // coverage from signed distance (px)

/** Signed distance to a rounded rectangle centered at (cx, cy). */
function sdRoundRect(x, y, cx, cy, hw, hh, rad) {
  const qx = Math.abs(x - cx) - hw + rad, qy = Math.abs(y - cy) - hh + rad;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
}

/** Distance from (x,y) to segment a→b. */
function sdSegment(x, y, ax, ay, bx, by) {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const h = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * h, py - dy * h);
}

function sdTriangle(x, y, [ax, ay], [bx, by], [cx, cy]) {
  const e = (x0, y0, x1, y1) => (x - x0) * (y1 - y0) - (y - y0) * (x1 - x0);
  const s1 = e(ax, ay, bx, by), s2 = e(bx, by, cx, cy), s3 = e(cx, cy, ax, ay);
  const inside = (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  const d = Math.min(sdSegment(x, y, ax, ay, bx, by), sdSegment(x, y, bx, by, cx, cy), sdSegment(x, y, cx, cy, ax, ay));
  return inside ? -d : d;
}

/**
 * Render a board.
 *  grid:   array of n strings/arrays of region labels
 *  opts.style: 'tiles' (light gaps, like the app) or 'lines' (dark grid lines)
 *  opts.marks: { [cellIndex]: 'x' | 'cat' }
 *  opts.noise: amplitude of random per-pixel noise (JPEG-ish grain)
 * Returns { width, height, data: Uint8ClampedArray (RGBA), board: {x,y,w,h} }.
 */
export function renderBoard(grid, { width = 600, height = 1000, style = 'tiles', marks = {}, noise = 0, seed = 1, colors = SAMPLE_COLORS } = {}) {
  const n = grid.length;
  const rows = grid.map((r) => (typeof r === 'string' ? [...r] : r));
  const labels = [...new Set(rows.flat())].sort();
  const regionOf = (r, c) => labels.indexOf(rows[r][c]);
  const data = new Uint8ClampedArray(width * height * 4);
  const rand = rng(seed);

  const bg = [247, 241, 236];
  const card = [255, 255, 255];
  const boardW = Math.round(width * 0.86);
  const bx = Math.round((width - boardW) / 2), by = Math.round(height * 0.32);
  const pad = Math.round(boardW * 0.03);
  const pitch = (boardW - 2 * pad) / n;
  const gap = style === 'tiles' ? Math.max(2, pitch * 0.09) : 0;
  const tileR = style === 'tiles' ? pitch * 0.12 : 0;
  const line = style === 'lines' ? Math.max(1.5, pitch * 0.035) : 0;
  const ink = [44, 36, 52];

  // header chips (fake UI so the board isn't alone in the picture)
  const chips = [0.2, 0.5, 0.8].map((f) => ({ cx: width * f, cy: height * 0.2, hw: width * 0.13, hh: height * 0.025 }));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let col = bg.slice();
      const mix = (c, a) => { if (a > 0) for (let k = 0; k < 3; k++) col[k] = col[k] * (1 - a) + c[k] * a; };
      if (Math.abs(y - height * 0.2) < height * 0.03) {
        for (const ch of chips) mix([234, 226, 218], smooth(sdRoundRect(x, y, ch.cx, ch.cy, ch.hw, ch.hh, ch.hh)));
      }
      if (Math.abs(y - height * 0.12) < width * 0.03) mix([226, 80, 92], smooth(Math.hypot(x - width * 0.5, y - height * 0.12) - width * 0.025));
      // board card
      const cardD = x < bx - 2 || x > bx + boardW + 2 || y < by - 2 || y > by + boardW + 2
        ? 9 : sdRoundRect(x, y, bx + boardW / 2, by + boardW / 2, boardW / 2, boardW / 2, boardW * 0.04);
      mix(card, smooth(cardD));
      if (cardD < 1) {
        const lx = x - bx - pad, ly = y - by - pad;
        const c = Math.floor(lx / pitch), r = Math.floor(ly / pitch);
        if (r >= 0 && c >= 0 && r < n && c < n) {
          const cx = bx + pad + (c + 0.5) * pitch, cy = by + pad + (r + 0.5) * pitch;
          const g = regionOf(r, c);
          const tileD = sdRoundRect(x, y, cx, cy, pitch / 2 - gap / 2, pitch / 2 - gap / 2, tileR);
          mix(colors[g % colors.length], smooth(tileD));
          const mark = marks[r * n + c];
          const s = pitch / 2 - gap / 2;
          if (mark === 'x') {
            const k = s * 0.5, w = s * 0.13;
            const d = Math.min(sdSegment(x, y, cx - k, cy - k, cx + k, cy + k), sdSegment(x, y, cx - k, cy + k, cx + k, cy - k)) - w;
            mix([255, 255, 255], smooth(d));
          } else if (mark === 'cat') {
            const head = Math.hypot(x - cx, (y - cy - s * 0.08) * 1.08) - s * 0.62;
            const earL = sdTriangle(x, y, [cx - s * 0.62, cy - s * 0.02], [cx - s * 0.5, cy - s * 0.78], [cx - s * 0.1, cy - s * 0.42]);
            const earR = sdTriangle(x, y, [cx + s * 0.62, cy - s * 0.02], [cx + s * 0.5, cy - s * 0.78], [cx + s * 0.1, cy - s * 0.42]);
            mix([38, 34, 42], smooth(Math.min(head, earL, earR)));
            mix([255, 255, 255], smooth(Math.hypot(x - cx, (y - cy - s * 0.3) * 1.3) - s * 0.34));
            for (const ex of [-0.26, 0.26]) mix([255, 255, 255], smooth(Math.hypot(x - cx - ex * s, y - cy + s * 0.02) - s * 0.15));
            for (const ex of [-0.26, 0.26]) mix([30, 26, 34], smooth(Math.hypot(x - cx - ex * s, y - cy + s * 0.02) - s * 0.08));
          }
          if (style === 'lines') {
            const fx = lx - c * pitch, fy = ly - r * pitch;
            const edge = Math.min(fx, fy, pitch - fx, pitch - fy);
            mix(ink, smooth(edge - line / 2));
          }
        }
        if (style === 'lines') {
          const outer = Math.abs(sdRoundRect(x, y, bx + boardW / 2, by + boardW / 2, boardW / 2 - pad, boardW / 2 - pad, 0)) - line;
          mix(ink, smooth(outer));
        }
      }
      const o = (y * width + x) * 4;
      const z = noise ? (rand() - 0.5) * 2 * noise : 0;
      data[o] = clamp(col[0] + z); data[o + 1] = clamp(col[1] + z); data[o + 2] = clamp(col[2] + z); data[o + 3] = 255;
    }
  }
  return { width, height, data, board: { x: bx + pad, y: by + pad, w: boardW - 2 * pad, h: boardW - 2 * pad } };
}
