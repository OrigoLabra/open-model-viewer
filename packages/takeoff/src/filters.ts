/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Column filters: only the rows whose cells pass every column's filter. Applied to the rows before grouping and
// merging, so the groups, their sums, the total and the exports are those of the filtered rows. No row is copied: the
// filtered rows are the same row objects, in a new array only when a filter is on.
import { decimals, round, valueKey } from "./figures.ts";
import { compareText, EMPTY } from "./grouping.ts";
import { aggOf, type Cell, type Col, type Dataset, type Row } from "./tables.ts";

/** A column's filter. Text: the values kept (any of them; none chosen: no value filter). Figures: the range kept,
 *  ends included, compared as shown (rounded to the column's decimals). `empty`: only empty cells (the values and the
 *  range are then not used) or only cells with a value. */
export interface ColFilter {
  values?: readonly string[];
  min?: number | null;
  max?: number | null;
  empty?: "empty" | "filled";
}

/** How a column is filtered: a summed figure by its range, a value (text, or a figure kept as a value) by its values. */
export const filterKind = (c: Col): "range" | "values" => (aggOf(c) === "sum" ? "range" : "values");

/** A table's filters by column key. */
export type Filters = Readonly<Record<string, ColFilter>>;

const isEmpty = (v: Cell | undefined) => v == null || v === "";

/** A cell as a value of the value list (an empty cell: EMPTY). */
export const filterValue = (v: Cell | undefined): string => valueKey(v) || EMPTY;

const hasNum = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

/** Does the filter keep anything out? */
export function isActive(f: ColFilter | undefined): boolean {
  return !!f && (!!f.empty || !!f.values?.length || hasNum(f.min) || hasNum(f.max));
}

/** The filters that are on, of the columns the table has (a filter of a column no longer in it is not used). */
export function activeFilters(cols: readonly Col[], filters: Filters | undefined): [Col, ColFilter][] {
  if (!filters) return [];
  const out: [Col, ColFilter][] = [];
  for (const c of cols) {
    const f = filters[c.key];
    if (isActive(f)) out.push([c, f as ColFilter]);
  }
  return out;
}

type Test = (r: Row) => boolean;

function testOf(c: Col, f: ColFilter): Test {
  const k = c.key;
  if (f.empty === "empty") return (r) => isEmpty(r[k]);
  const tests: Test[] = [];
  if (f.empty === "filled") tests.push((r) => !isEmpty(r[k]));
  if (f.values?.length) {
    const keep = new Set(f.values);
    tests.push((r) => keep.has(filterValue(r[k])));
  }
  if (hasNum(f.min) || hasNum(f.max)) {
    const digits = c.digits ?? 2;
    const lo = hasNum(f.min) ? f.min : Number.NEGATIVE_INFINITY;
    const hi = hasNum(f.max) ? f.max : Number.POSITIVE_INFINITY;
    // Rounding is slow and moves a figure by half of the column's last decimal at most: farther than that from both ends
    // the figure itself tells (but for one so large that a float has no such decimals).
    const near = 10 ** -digits;
    tests.push((r) => {
      const v = r[k];
      if (typeof v !== "number") return false;
      if (v < 1e9 && v > -1e9) {
        if (v < lo - near || v > hi + near) return false;
        if (v > lo + near && v < hi - near) return true;
      }
      const s = round(v, decimals(v, digits));
      return s >= lo && s <= hi;
    });
  }
  return tests.length === 1 ? tests[0] : (r) => tests.every((t) => t(r));
}

/** The rows every filter keeps, in their order. `except`: leave that column's filter out (its value list shows the
 *  values the other filters leave). The same array when no filter is on. */
export function filterRows(
  rows: readonly Row[],
  cols: readonly Col[],
  filters: Filters | undefined,
  except?: string,
): readonly Row[] {
  const tests = activeFilters(cols, filters)
    .filter(([c]) => c.key !== except)
    .map(([c, f]) => testOf(c, f));
  if (!tests.length) return rows;
  const out: Row[] = [];
  if (tests.length === 1) {
    const t = tests[0];
    for (const r of rows) if (t(r)) out.push(r);
    return out;
  }
  outer: for (const r of rows) {
    for (const t of tests) if (!t(r)) continue outer;
    out.push(r);
  }
  return out;
}

/** The dataset with the filtered rows (the same dataset when no filter is on). */
export function filterDataset(ds: Dataset, filters: Filters | undefined): Dataset {
  const rows = filterRows(ds.rows, ds.cols, filters);
  return rows === ds.rows ? ds : { ...ds, rows: rows as Row[] };
}

export interface ValueCount {
  value: string;
  count: number;
}

/** A column's values with how many rows have each, in the table's text order; the empty cells' count apart. */
export function valueCounts(rows: readonly Row[], key: string): { values: ValueCount[]; empty: number } {
  const by = new Map<string, number>();
  let empty = 0;
  for (const r of rows) {
    const v = r[key];
    if (isEmpty(v)) empty++;
    else {
      const s = valueKey(v);
      by.set(s, (by.get(s) ?? 0) + 1);
    }
  }
  const values = [...by].map(([value, count]) => ({ value, count })).sort((a, b) => compareText(a.value, b.value));
  return { values, empty };
}

/** A figure column's smallest and largest value and how many rows have none. */
export function numberRange(
  rows: readonly Row[],
  key: string,
): { min: number | null; max: number | null; empty: number } {
  let min: number | null = null;
  let max: number | null = null;
  let empty = 0;
  for (const r of rows) {
    const v = r[key];
    if (typeof v !== "number") {
      if (isEmpty(v)) empty++;
      continue;
    }
    if (min == null || v < min) min = v;
    if (max == null || v > max) max = v;
  }
  return { min, max, empty };
}

/** The filters with column `key`'s set (removed when it keeps everything). */
export function withFilter(filters: Filters | undefined, key: string, f: ColFilter | null): Filters {
  const next: Record<string, ColFilter> = { ...filters };
  if (f && isActive(f)) next[key] = f;
  else delete next[key];
  return next;
}
