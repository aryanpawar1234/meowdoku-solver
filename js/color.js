// Color helpers: sRGB → CIELAB, distances and friendly color names.

function lin(v) {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function rgbToLab([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function unlin(v) {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return c * 255;
}

export function labToRgb([L, A, B]) {
  const fy = (L + 16) / 116, fx = fy + A / 500, fz = fy - B / 200;
  const inv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
  return [
    unlin(3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    unlin(-0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    unlin(0.0557 * X - 0.2040 * Y + 1.0570 * Z),
  ];
}

/**
 * A livelier version of a color for display: more chroma at the same
 * lightness (very light pastels come down a little so they can take it),
 * pulled back as far as needed to stay inside sRGB.
 */
export function vivid(rgb, k = 1.4) {
  const [L0, a, b] = rgbToLab(rgb);
  const L = L0 > 78 ? 78 + (L0 - 78) * 0.6 : L0;
  const ok = (c) => c.every((v) => v >= -0.5 && v <= 255.5);
  let lo = 1, hi = k;
  if (!ok(labToRgb([L, a * hi, b * hi]))) {
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (ok(labToRgb([L, a * mid, b * mid]))) lo = mid; else hi = mid;
    }
    hi = lo;
  }
  return labToRgb([L, a * hi, b * hi]).map((v) => Math.max(0, Math.min(255, Math.round(v))));
}

export const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Relative luminance check: should text on this color be dark? */
export const isLight = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b > 150;

const NAMED = [
  ['Pink', [242, 140, 170]], ['Hot pink', [228, 70, 135]], ['Light pink', [247, 182, 222]],
  ['Rose', [214, 120, 140]], ['Red', [226, 74, 74]], ['Coral', [245, 128, 100]],
  ['Orange', [248, 160, 70]], ['Peach', [250, 196, 160]], ['Yellow', [252, 202, 70]],
  ['Lemon', [245, 230, 120]], ['Olive', [158, 135, 72]], ['Brown', [168, 108, 66]],
  ['Tan', [205, 170, 125]], ['Lime', [190, 220, 90]], ['Green', [100, 185, 100]],
  ['Light green', [176, 226, 150]], ['Mint', [150, 225, 200]], ['Teal', [70, 200, 190]],
  ['Sky blue', [90, 180, 230]], ['Light blue', [150, 196, 236]], ['Blue', [80, 125, 220]],
  ['Navy', [50, 70, 130]], ['Lavender', [196, 192, 236]], ['Purple', [155, 115, 220]],
  ['Violet', [190, 120, 220]], ['Orchid', [214, 150, 214]], ['Mauve', [152, 96, 116]], ['Plum', [120, 70, 110]],
  ['Slate', [120, 126, 150]], ['Gray', [165, 165, 165]], ['Charcoal', [80, 80, 85]],
  ['Beige', [228, 214, 190]], ['Cyan', [100, 220, 240]], ['Magenta', [210, 80, 200]],
].map(([name, rgb]) => ({ name, lab: rgbToLab(rgb) }));

/**
 * Give each color a distinct, human name ("Pink", "Sky blue"...).
 * Greedy assignment by closest match, so no two regions share a name.
 */
export function nameColors(colors) {
  const labs = colors.map(rgbToLab);
  const pairs = [];
  labs.forEach((lab, i) => NAMED.forEach((c, k) => pairs.push([deltaE(lab, c.lab), i, k])));
  pairs.sort((a, b) => a[0] - b[0]);
  const names = new Array(colors.length).fill(null);
  const used = new Set();
  for (const [, i, k] of pairs) {
    if (names[i] !== null || used.has(k)) continue;
    names[i] = NAMED[k].name;
    used.add(k);
  }
  return names.map((n, i) => n ?? `Color ${i + 1}`);
}
