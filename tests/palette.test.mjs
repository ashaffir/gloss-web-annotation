import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../extension/palette.js';

const { COLORS, colorFor } = globalThis.GlossPalette;

function hue(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

test('a user always gets the same palette color', () => {
  assert.equal(colorFor('dana@acme.com'), colorFor('dana@acme.com'));
  assert.ok(COLORS.includes(colorFor('dana@acme.com')));
  assert.ok(COLORS.includes(colorFor('')));
  assert.ok(COLORS.includes(colorFor(undefined)));
});

test('no palette color looks like the blue/purple text-selection color', () => {
  for (const { name, swatch } of COLORS) {
    const h = hue(swatch);
    assert.ok(h < 190 || h > 300, `${name} hue ${Math.round(h)} is in the blue/purple range`);
  }
});

test('many users spread across all palette colors', () => {
  const used = new Set(Array.from({ length: 200 }, (_, i) => colorFor(`user${i}@example.com`).name));
  assert.equal(used.size, COLORS.length);
});
