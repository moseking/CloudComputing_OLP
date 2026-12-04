import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const colors = Object.fromEntries([...css.matchAll(/--color-([\w-]+):\s*(#[a-f\d]{6});/gi)].map((m) => [m[1], m[2]]));
function luminance(hex) {
  return hex.slice(1).match(/../g).map((part) => {
    const value = parseInt(part, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
test('FU-02: actual theme text and CTA pairs meet 4.5:1 for normal text', () => {
  for (const color of ['primary', 'primary-hover', 'orange']) {
    assert.ok(contrast(colors[color], '#ffffff') >= 4.5, color);
  }
  for (const surface of ['surface', 'background', 'orange-light', 'light-blue']) {
    assert.ok(contrast(colors.muted, colors[surface]) >= 4.5, surface);
  }
});
test('FU-02: field boundaries, focus outlines and progress indicator meet applicable 3:1 pairs', () => {
  for (const surface of ['surface', 'background']) {
    assert.ok(contrast(colors['control-border'], colors[surface]) >= 3, 'field border on ' + surface);
  }
  for (const surface of ['surface', 'background', 'navy', 'dark-navy']) {
    assert.ok(contrast(colors.focus, colors[surface]) >= 3, 'focus on ' + surface);
  }
  assert.ok(contrast(colors.orange, '#e9eaf0') >= 3, 'progress track');
});
