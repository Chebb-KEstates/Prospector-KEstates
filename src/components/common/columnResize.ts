/**
 * Resizable columns for every table in the app — drag a header's right edge.
 *
 * Installed once (index.tsx) rather than per table, so all tables share one
 * behaviour: the units/leads tables, Requests, Audit, Users… A width is kept
 * per table and column in localStorage, and re-applied whenever a table is
 * (re)rendered. Double-click the edge to go back to the automatic width.
 *
 * Widths are applied as CSS rules (width = min = max), so a narrowed column
 * clips its text with an ellipsis like the tables already do at their cap.
 *
 * A table can name itself with `data-resize-key` (the units table uses its
 * layout key, so My units and All units keep separate widths); a header can name
 * its column with `data-col`. Otherwise the page path and header text are used.
 */

const EDGE_PX = 7;
const MIN_PX = 48;
const STORE = 'prospector.colwidths.v1';
const TABLES = 'table.vault-table, table.data-table, table[data-resizable]';

type Widths = Record<string, Record<string, number>>;

function load(): Widths {
  try { return JSON.parse(localStorage.getItem(STORE) || '{}') as Widths; } catch { return {}; }
}
function save(w: Widths): void {
  try { localStorage.setItem(STORE, JSON.stringify(w)); } catch { /* widths last this visit only */ }
}

let widths: Widths = load();
let uid = 0;
let styleEl: HTMLStyleElement | null = null;

const headersOf = (table: HTMLTableElement): HTMLTableCellElement[] => {
  const row = table.tHead?.rows[table.tHead.rows.length - 1];
  return row ? Array.from(row.cells) : [];
};
const colId = (th: HTMLTableCellElement): string =>
  th.dataset.col || (th.textContent || '').trim().toLowerCase() || `#${th.cellIndex}`;
const tableKey = (table: HTMLTableElement): string =>
  table.dataset.resizeKey ||
  `${window.location.pathname}|${headersOf(table).slice(0, 3).map(colId).join('/')}`;

/** Rebuild the width rules for every table on the page. */
function applyAll(): void {
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'prospector-col-widths';
    document.head.appendChild(styleEl);
  }
  const rules: string[] = [];
  document.querySelectorAll<HTMLTableElement>(TABLES).forEach(table => {
    const saved = widths[tableKey(table)];
    if (!saved) return;
    if (!table.dataset.rk) table.dataset.rk = `t${++uid}`;
    headersOf(table).forEach((th, i) => {
      const w = saved[colId(th)];
      if (!w) return;
      const sel = `table[data-rk="${table.dataset.rk}"]`;
      const n = i + 1;
      rules.push(
        `${sel} > thead > tr > th:nth-child(${n}), ${sel} > tbody > tr > td:nth-child(${n}):not([colspan])` +
        ` { width: ${w}px; min-width: ${w}px; max-width: ${w}px; }`,
      );
    });
  });
  const css = rules.join('\n');
  if (styleEl.textContent !== css) styleEl.textContent = css;
}

let queued = false;
function schedule(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; applyAll(); });
}

function edgeHeader(e: PointerEvent | MouseEvent): HTMLTableCellElement | null {
  const th = (e.target as Element | null)?.closest?.('th') as HTMLTableCellElement | null;
  if (!th || !th.closest(TABLES)) return null;
  if (th.classList.contains('checkcol')) return null;
  const r = th.getBoundingClientRect();
  return r.right - e.clientX <= EDGE_PX && e.clientX <= r.right + 1 ? th : null;
}

let installed = false;
export function installColumnResize(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  let drag: { th: HTMLTableCellElement; key: string; col: string; startX: number; startW: number } | null = null;
  let justDragged = false;

  document.addEventListener('pointermove', e => {
    if (drag) {
      const w = Math.max(MIN_PX, Math.round(drag.startW + e.clientX - drag.startX));
      (widths[drag.key] ??= {})[drag.col] = w;
      schedule();
      return;
    }
    const th = edgeHeader(e);
    document.querySelectorAll('th.col-resize-edge').forEach(el => { if (el !== th) el.classList.remove('col-resize-edge'); });
    if (th) th.classList.add('col-resize-edge');
  });

  document.addEventListener('pointerdown', e => {
    const th = edgeHeader(e);
    if (!th || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const table = th.closest('table') as HTMLTableElement;
    drag = { th, key: tableKey(table), col: colId(th), startX: e.clientX, startW: th.getBoundingClientRect().width };
    document.body.classList.add('col-resizing');
  }, true);

  const end = () => {
    if (!drag) return;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    drag = null;
    document.body.classList.remove('col-resizing');
    save(widths);
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);

  // The click that ends a drag must not also sort the column.
  document.addEventListener('click', e => {
    if (justDragged || edgeHeader(e)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  // Double-click the edge: back to the automatic width.
  document.addEventListener('dblclick', e => {
    const th = edgeHeader(e);
    if (!th) return;
    e.preventDefault();
    e.stopPropagation();
    const key = tableKey(th.closest('table') as HTMLTableElement);
    if (widths[key]) {
      delete widths[key][colId(th)];
      if (Object.keys(widths[key]).length === 0) delete widths[key];
      save(widths);
      schedule();
    }
  }, true);

  // Tables mount, re-render and reorder columns all the time — re-apply.
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
