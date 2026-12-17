import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToLab, labToRgb, vivid } from '../js/color.js';
import { SAMPLE_COLORS } from '../js/sample-board.js';

const chroma = (rgb) => { const [, a, b] = rgbToLab(rgb); return Math.hypot(a, b); };

test('labToRgb undoes rgbToLab', () => {
  for (const c of [[0, 0, 0], [255, 255, 255], [226, 64, 111], [84, 192, 196], [252, 200, 76]]) {
    labToRgb(rgbToLab(c)).forEach((v, k) => assert.ok(Math.abs(v - c[k]) < 0.6, `${c} -> ${v}`));
  }
});

test('vivid colors are livelier, valid, and keep their hue', () => {
  const tiles = [...SAMPLE_COLORS, [241, 211, 111], [95, 108, 152], [247, 182, 205]];
  for (const c of tiles) {
    const v = vivid(c);
    v.forEach((x) => assert.ok(Number.isInteger(x) && x >= 0 && x <= 255));
    assert.ok(chroma(v) > chroma(c) * 1.1, `${c} -> ${v}`);
    const [, a0, b0] = rgbToLab(c), [, a1, b1] = rgbToLab(v);
    const dh = Math.abs(Math.atan2(b1, a1) - Math.atan2(b0, a0));
    assert.ok(Math.min(dh, 2 * Math.PI - dh) < 0.12, `hue drift on ${c}`);
  }
  assert.deepEqual(vivid([128, 128, 128]).map((x) => Math.round(x / 4)), [32, 32, 32]); // grays stay gray
});
