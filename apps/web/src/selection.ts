/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Picking rows in a list (the structure tree, the table) the way file managers do: a click picks one row, Ctrl/Cmd adds
// or removes one, Shift picks from the anchor (the row last picked without Shift) to the clicked one, Ctrl/Cmd+Shift
// adds that range. Pure: the list is given as its rows in the order shown, drawn or not.

/** A row of a list. */
export interface PickRow {
  /** Unique in its list. */
  key: string;
  depth: number;
  /** The rows under it are shown. */
  open: boolean;
  /** The elements the row itself stands for: an element's row its element, a merged row its items, a group none. */
  own: readonly number[];
  /** Its elements: its own and everything under it. */
  ids: () => readonly number[];
}

/** The rows a selection was picked by. */
export interface Picked {
  /** The list they are rows of. */
  list: string;
  /** The row a Shift range starts from. */
  anchor: string;
  /** The picked rows and the elements each brought. */
  rows: ReadonlyMap<string, readonly number[]>;
}

export interface Keys {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** The elements selected, and the rows that did it when they were picked in a list. */
export interface Selected {
  ids: readonly number[];
  pick?: Picked;
}

/** The rows picked in this list (none when the selection was made elsewhere). */
const pickedIn = (list: string, sel: Selected) => (sel.pick?.list === list ? sel.pick : undefined);

/**
 * Whether a row of `list` looks selected: it was picked, or an element it stands for is selected by itself. The
 * elements under a picked group are selected with the group and their rows are left unmarked. Made once per selection,
 * asked per row drawn.
 */
export function marker(list: string, sel: Selected): (row: Pick<PickRow, "key" | "own">) => boolean {
  const rows = pickedIn(list, sel)?.rows;
  const single = new Set(sel.ids);
  if (rows) for (const ids of rows.values()) if (ids.length > 1) for (const id of ids) single.delete(id);
  return (row) => !!rows?.has(row.key) || row.own.some((id) => single.has(id));
}

/** The selection after a click on row `index` of `list`. */
export function pickRow(
  list: string,
  rows: readonly PickRow[],
  index: number,
  keys: Keys,
  sel: Selected,
): { ids: number[]; pick: Picked } {
  const picked = pickedIn(list, sel);
  const add = keys.ctrlKey || keys.metaKey;
  if (add && !keys.shiftKey) return toggleRow(list, rows[index], picked, sel);

  // a range; a plain click, or Shift with no anchor shown, is a range of one
  const at = keys.shiftKey && picked ? rows.findIndex((r) => r.key === picked.anchor) : -1;
  const from = at < 0 ? index : at;
  const last = Math.max(from, index);
  const after = rows[last + 1];
  const ids = new Set(add ? sel.ids : []);
  const out = new Map(add ? picked?.rows : []);
  // inside an open row taken whole its elements are in already: deeper rows than this only add their keys
  let taken = Number.POSITIVE_INFINITY;
  for (let i = Math.min(from, index); i <= last; i++) {
    const r = rows[i];
    if (r.depth <= taken) taken = Number.POSITIVE_INFINITY;
    // an open row the range ends inside of brings only itself: what is past the end stays out
    const whole = !r.open || from === index || !after || after.depth <= r.depth;
    const its = whole ? r.ids() : r.own;
    if (!whole && !its.length) continue;
    out.set(r.key, its);
    if (r.depth > taken) continue;
    for (const id of its) ids.add(id);
    if (whole && r.open) taken = r.depth;
  }
  return { ids: [...ids], pick: { list, anchor: rows[from].key, rows: out } };
}

function toggleRow(list: string, row: PickRow, picked: Picked | undefined, sel: Selected) {
  const ids = new Set(sel.ids);
  const its = row.ids();
  let rows = new Map(picked?.rows);
  if (marker(list, sel)(row) || (its.length > 0 && its.every((id) => ids.has(id)))) {
    for (const id of its) ids.delete(id);
    // a picked row that lost some of its elements is no longer picked: the rest of them are selected by themselves
    rows = new Map([...rows].filter(([key, own]) => key !== row.key && own.every((id) => ids.has(id))));
  } else {
    for (const id of its) ids.add(id);
    rows.set(row.key, its);
  }
  return { ids: [...ids], pick: { list, anchor: row.key, rows } };
}

/** What a row's eye shows or hides: the row, and when it is marked, the rest of the selection with it. */
export function eyeIds(list: string, row: PickRow, sel: Selected): readonly number[] {
  return marker(list, sel)(row) ? [...new Set([...row.ids(), ...sel.ids])] : row.ids();
}
