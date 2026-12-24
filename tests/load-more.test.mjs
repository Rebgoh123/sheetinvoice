import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoadMore, LOAD_SIZE } from '../src/lib/load-more.mjs';

function setup(options = {}) {
  let click, built = 0, focused = null;
  const button = { hidden: false, addEventListener: (_, handler) => { click = handler; } }, status = { textContent: '' };
  const list = { rows: [], append(...rows) { this.rows.push(...rows); }, replaceChildren(...rows) { this.rows = rows; } };
  const controls = { hidden: true, querySelector: selector => selector === 'button' ? button : status };
  const show = createLoadMore({ list, controls, renderRow: value => { built++; return { value, focus() { focused = value; } }; }, ...options });
  return { show, list, controls, button, status, click: () => click(), built: () => built, focused: () => focused };
}
const numbers = count => Array.from({ length: count }, (_, i) => i);

test('only the first rows are built, and each click appends the next ones', () => {
  const ui = setup(), total = LOAD_SIZE * 2 + 5;
  ui.show(numbers(total));
  assert.equal(ui.list.rows.length, LOAD_SIZE); assert.equal(ui.built(), LOAD_SIZE);
  assert.equal(ui.status.textContent, `Showing ${LOAD_SIZE} of ${total}`);
  ui.click();
  assert.equal(ui.built(), LOAD_SIZE * 2, 'earlier rows are not rebuilt'); assert.equal(ui.focused(), LOAD_SIZE);
  ui.click();
  assert.deepEqual(ui.list.rows.map(row => row.value), numbers(total)); assert.equal(ui.button.hidden, true);
});

test('a refresh keeps loaded rows, and a new filter starts again', () => {
  const ui = setup();
  ui.show(numbers(100), 'all'); ui.click();
  ui.show(numbers(99), 'all'); assert.equal(ui.list.rows.length, LOAD_SIZE * 2);
  ui.show(numbers(50), 'paid'); assert.equal(ui.list.rows.length, LOAD_SIZE);
});

test('short lists show no controls', () => {
  const ui = setup();
  ui.show(numbers(LOAD_SIZE)); assert.equal(ui.controls.hidden, true); assert.equal(ui.status.textContent, '');
  ui.show(numbers(LOAD_SIZE + 1)); assert.equal(ui.controls.hidden, false);
});

test('loading more uses items that changed since the last render', () => {
  let latest = numbers(50);
  const ui = setup({ beforeMore: () => ui.show(latest, 'all') });
  ui.show(latest, 'all');
  latest = latest.filter(value => value !== 5 && value !== 30).map(value => value === 25 ? 'paid' : value);
  ui.click();
  assert.deepEqual(ui.list.rows.map(row => row.value), latest.slice(0, LOAD_SIZE * 2));
});
