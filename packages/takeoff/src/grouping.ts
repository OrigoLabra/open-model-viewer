/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Grouping by chosen columns with sums, identical items merged into one row, sorting: the table, the CSV and the
// workbook all walk the same lines.
import { clean, valueKey } from "./figures.ts";
import type { Col, Dataset, Row } from "./tables.ts";

export interface Group {
  /** Unique id of the group: its keys and values. */
  path: string;
  key: string;
  value: string;
  depth: number;
  rows: Row[];
  children: Group[];
  sums: Record<string, number | null>;
  /** A text or value column's value where every row of the group has the same one (else null). */
  same: Record<string, string | number | null>;
  /** This group's and its parents' key values. */
  keys: Record<string, string>;
}

export interface Sort {
  key: string | null;
  dir: 1 | -1;
}

/** The empty group's value, shown in the language's words by the UI. */
export const EMPTY = "\u0000empty";
/** The tree column: each group by its own value. */
export const GROUP_SORT = "__group";

const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const NUM = /\d+(?:[.,]\d+)?/g;

/** Text order that reads decimals as numbers ("0,94 × 2,1" before "1,18 × 1,2" before "1,2 × 1,2"). */
export function compareText(a: string, b: string): number {
  const na = a.match(NUM) ?? [];
  const nb = b.match(NUM) ?? [];
  if (na.length && a.replace(NUM, "#") === b.replace(NUM, "#")) {
    for (let i = 0; i < na.length; i++) {
      const d = Number.parseFloat(na[i].replace(",", ".")) - Number.parseFloat(nb[i].replace(",", "."));
      if (d) return d;
    }
  }
  return coll.compare(a, b);
}

/** A column's sum over the rows, without float noise; null when no row has a figure. */
function sumOf(rows: readonly Row[], key: string): number | null {
  let s: number | null = null;
  for (const r of rows) {
    const v = r[key];
    if (typeof v === "number") s = (s ?? 0) + v;
  }
  return s == null ? null : clean(s);
}

/** Do all the rows have the same value in the column? */
function allSame(rows: readonly Row[], key: string): boolean {
  if (!rows.length) return true;
  const k = valueKey(rows[0][key]);
  return rows.every((r) => valueKey(r[key]) === k);
}

export function sums(rows: readonly Row[], cols: readonly Col[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of cols) if (c.num && !c.noSum) out[c.key] = sumOf(rows, c.key);
  return out;
}

const members = new WeakMap<Row, number[]>();
/** The elements a (merged) row stands for. */
export const membersOf = (r: Row): number[] => members.get(r) ?? [r.id];

/** Identical items (the same values in the dataset's merge columns) as one row: figures summed, text kept where every
 *  item has the same (a differing name is left empty). The row's id is its first item's. */
export function mergeRows(rows: readonly Row[], ds: Dataset): Row[] {
  if (!ds.merge) return [...rows];
  const merge = ds.merge;
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const k = merge.map((c) => valueKey(r[c])).join("\u0001");
    let a = by.get(k);
    if (!a) by.set(k, (a = []));
    a.push(r);
  }
  return [...by.values()].map((rs) => {
    if (rs.length === 1) return rs[0];
    const out: Row = { id: rs[0].id };
    for (const c of ds.cols) {
      const v = rs[0][c.key];
      if (c.num && !c.noSum) out[c.key] = sumOf(rs, c.key);
      else out[c.key] = allSame(rs, c.key) ? v : null;
    }
    members.set(
      out,
      rs.map((r) => r.id),
    );
    return out;
  });
}

/** A text or value column's value where every row has the same one (shown like a merged cell; a value column's
 *  group and total cell). Summed columns have their sums instead. */
export function same(rows: readonly Row[], cols: readonly Col[]): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const c of cols) {
    if (c.num && !c.noSum) continue;
    const v = rows[0]?.[c.key];
    const all = v != null && v !== "" && allSame(rows, c.key);
    out[c.key] = !all ? null : c.num ? (typeof v === "number" ? v : null) : String(v);
  }
  return out;
}

/** The total line's cells: a summed column's sum, a value column's value where every row has the same one. */
export function totals(rows: readonly Row[], cols: readonly Col[]): Record<string, number | null> {
  const s = same(rows, cols);
  const out: Record<string, number | null> = {};
  for (const c of cols) if (c.num && c.noSum) out[c.key] = typeof s[c.key] === "number" ? (s[c.key] as number) : null;
  return { ...out, ...sums(rows, cols) };
}

export function groupTree(
  rows: readonly Row[],
  keys: readonly string[],
  cols: readonly Col[],
  depth = 0,
  prefix = "",
  parent: Record<string, string> = {},
): Group[] {
  if (depth >= keys.length) return [];
  const key = keys[depth];
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const v = valueKey(r[key]) || EMPTY;
    let a = by.get(v);
    if (!a) by.set(v, (a = []));
    a.push(r);
  }
  return [...by]
    .sort((a, b) => (a[0] === EMPTY ? 1 : b[0] === EMPTY ? -1 : compareText(a[0], b[0])))
    .map(([value, rs]) => {
      const path = `${prefix}/${key}=${value}`;
      const own = { ...parent, [key]: value };
      return {
        path,
        key,
        value,
        depth,
        rows: rs,
        children: groupTree(rs, keys, cols, depth + 1, path, own),
        sums: sums(rs, cols),
        same: same(rs, cols),
        keys: own,
      };
    });
}

const cmp = (x: string | number | null | undefined, y: string | number | null | undefined, dir: number) => {
  if (x == null || x === "") return y == null || y === "" ? 0 : 1; // empty last, either way
  if (y == null || y === "") return -1;
  return (typeof x === "number" && typeof y === "number" ? x - y : compareText(String(x), String(y))) * dir;
};

/** Groups in the order of `sort`: a figure column by the group's sum, a text column by its value. */
export function sortGroups(gs: Group[], cols: readonly Col[], sort: Sort): Group[] {
  const c = sort.key === GROUP_SORT ? null : cols.find((x) => x.key === sort.key);
  if (!c && sort.key !== GROUP_SORT) return gs;
  const v = (g: Group) =>
    !c
      ? g.value === EMPTY
        ? null
        : g.value
      : c.num
        ? c.noSum
          ? (g.same[c.key] ?? null)
          : (g.sums[c.key] ?? null)
        : g.key === c.key
          ? g.value
          : g.same[c.key];
  return [...gs].sort((a, b) => cmp(v(a), v(b), sort.dir));
}

/** Rows by the sort key (then the dataset's default order), or by the default order alone. */
export function sortRows(rows: Row[], sort: Sort, order: readonly string[]): Row[] {
  const key = sort.key === GROUP_SORT ? null : sort.key;
  return rows.sort((a, b) => {
    if (key) {
      const r = cmp(a[key], b[key], sort.dir);
      if (r) return r;
    }
    for (const k of order) {
      const r = cmp(a[k], b[k], 1);
      if (r) return r;
    }
    return 0;
  });
}

/** The table's lines in order: a group heading, or an item with its depth (per group of the last key its merged
 *  items, or all items ungrouped). */
export type Line = { group: Group; item?: undefined } | { item: Row; depth: number; group?: undefined };

export function tableLines(
  ds: Dataset,
  keys: readonly string[],
  sort: Sort,
  open: (g: Group) => boolean = () => true,
): Line[] {
  const out: Line[] = [];
  const items = (rows: readonly Row[], depth: number) => {
    for (const item of sortRows(mergeRows(rows, ds), sort, ds.order)) out.push({ item, depth });
  };
  const walk = (gs: Group[]) => {
    for (const g of sortGroups(gs, ds.cols, sort)) {
      out.push({ group: g });
      if (!open(g)) continue;
      if (g.children.length) walk(g.children);
      else items(g.rows, g.depth + 1);
    }
  };
  if (keys.length) walk(groupTree(ds.rows, keys, ds.cols));
  else items(ds.rows, 0);
  return out;
}
