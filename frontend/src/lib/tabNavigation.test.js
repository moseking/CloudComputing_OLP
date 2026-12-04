import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTabIndex } from './tabNavigation.js';

test('FU-03: arrow keys move focus and wrap at either edge', () => {
  assert.equal(nextTabIndex('ArrowRight', 0, 4), 1);
  assert.equal(nextTabIndex('ArrowLeft', 2, 4), 1);
  assert.equal(nextTabIndex('ArrowLeft', 0, 4), 3);
  assert.equal(nextTabIndex('ArrowRight', 3, 4), 0);
});
test('FU-03: Home/End select the boundaries; other keys keep native behavior', () => {
  assert.equal(nextTabIndex('Home', 2, 4), 0);
  assert.equal(nextTabIndex('End', 0, 4), 3);
  for (const key of ['Tab', 'Enter', ' ', 'ArrowUp', 'Escape']) {
    assert.equal(nextTabIndex(key, 1, 4), null);
  }
});
test('FU-03: empty and single-tab lists stay in bounds', () => {
  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
    assert.equal(nextTabIndex(key, 0, 0), null);
    assert.equal(nextTabIndex(key, 0, 1), 0);
  }
});
