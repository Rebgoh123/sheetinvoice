export const LOAD_SIZE = 20;

// Rows are built only when shown, so long lists stay quick to open and refresh.
export function createLoadMore({ list, controls, renderRow, beforeMore = () => {}, onMore = () => {} }) {
  const button = controls.querySelector('button'), status = controls.querySelector('[role="status"]');
  let items = [], shown = LOAD_SIZE, key;
  const update = () => {
    controls.hidden = items.length <= LOAD_SIZE;
    button.hidden = shown >= items.length;
    const text = controls.hidden ? '' : `Showing ${Math.min(shown, items.length)} of ${items.length}`;
    if (status.textContent !== text) status.textContent = text;
  };
  button.addEventListener('click', () => {
    // Lets the caller show its latest items first, in case they changed since the last render.
    beforeMore();
    const rows = items.slice(shown, shown + LOAD_SIZE).map(renderRow);
    shown += LOAD_SIZE; list.append(...rows); update(); onMore();
    // Continue from the first new row, since the button moves or disappears.
    if (rows.length) { rows[0].tabIndex = -1; rows[0].focus({ preventScroll: true }); }
  });
  // A refresh keeps the rows already loaded. A new filter (key) starts from the top again.
  return (nextItems, nextKey = '') => {
    if (nextKey !== key) shown = LOAD_SIZE;
    items = nextItems; key = nextKey;
    list.replaceChildren(...items.slice(0, shown).map(renderRow));
    update();
  };
}
