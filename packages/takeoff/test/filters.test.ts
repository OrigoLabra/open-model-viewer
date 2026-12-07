/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Column filters: values, ranges, empty / with a value, several columns together, the value lists – and their speed on
// a table of a large model's size.
import { describe, expect, it } from "vitest";
import {
  activeFilters,
  type Col,
  type ColFilter,
  type Dataset,
  decimals,
  EMPTY,
  filterDataset,
  filterRows,
  filterValue,
  isActive,
  numberRange,
  type Row,
  round,
  sums,
  tableLines,
  valueCounts,
  withFilter,
} from "../src/index.ts";

const cols: Col[] = [
  { key: "system", label: "System", groupable: true },
  { key: "size", label: "Size", groupable: true },
  { key: "count", label: "Count", num: true, digits: 0 },
  { key: "length", label: "Length", num: true, unit: "m", digits: 1 },
];
const rows: Row[] = [
  { id: 1, system: "L01", size: "DN50", count: 1, length: 2.5 },
  { id: 2, system: "L01", size: "DN32", count: 1, length: 1.2 },
  { id: 3, system: "L02", size: "DN50", count: 1, length: 3 },
  { id: 4, system: "", size: "DN50", count: 1, length: null },
  { id: 5, system: null, size: "DN100", count: 1, length: 1.96 },
  { id: 6, system: "L02", size: "DN15", count: 1, length: 0.4 },
];
const ds: Dataset = { id: "t", label: "T", cols, rows, order: ["system"], merge: ["system", "size"] };
const ids = (rs: readonly Row[]) => rs.map((r) => r.id);

describe("column filters", () => {
  it("keep every row, in the same array, when no filter is on", () => {
    expect(filterRows(rows, cols, undefined)).toBe(rows);
    expect(filterRows(rows, cols, {})).toBe(rows);
    expect(filterRows(rows, cols, { size: { values: [] }, length: { min: null, max: null } })).toBe(rows);
    expect(filterDataset(ds, {})).toBe(ds);
  });

  it("keep the chosen values only (any of them)", () => {
    expect(ids(filterRows(rows, cols, { size: { values: ["DN50"] } }))).toEqual([1, 3, 4]);
    expect(ids(filterRows(rows, cols, { size: { values: ["DN50", "DN15"] } }))).toEqual([1, 3, 4, 6]);
    expect(ids(filterRows(rows, cols, { system: { values: [EMPTY] } }))).toEqual([4, 5]);
  });

  it("keep a range, ends included, compared as the column shows it", () => {
    expect(ids(filterRows(rows, cols, { length: { min: 2 } }))).toEqual([1, 3, 5]); // 1.96 is shown as 2.0
    expect(ids(filterRows(rows, cols, { length: { max: 1.2 } }))).toEqual([2, 6]);
    expect(ids(filterRows(rows, cols, { length: { min: 1, max: 2.5 } }))).toEqual([1, 2, 5]);
    expect(ids(filterRows(rows, cols, { length: { min: 5 } }))).toEqual([]);
  });

  it("keep the empty cells or the cells with a value", () => {
    expect(ids(filterRows(rows, cols, { system: { empty: "empty" } }))).toEqual([4, 5]);
    expect(ids(filterRows(rows, cols, { system: { empty: "filled" } }))).toEqual([1, 2, 3, 6]);
    expect(ids(filterRows(rows, cols, { length: { empty: "empty" } }))).toEqual([4]);
    // only empty: the values and the range are not used
    expect(ids(filterRows(rows, cols, { length: { empty: "empty", min: 2 } }))).toEqual([4]);
    expect(ids(filterRows(rows, cols, { size: { empty: "filled", values: ["DN32"] } }))).toEqual([2]);
  });

  it("keep the rows every column's filter keeps", () => {
    const f = { system: { values: ["L01", "L02"] }, size: { values: ["DN50"] }, length: { min: 1 } };
    expect(ids(filterRows(rows, cols, f))).toEqual([1, 3]);
    // a column's value list leaves its own filter out
    expect(ids(filterRows(rows, cols, f, "size"))).toEqual([1, 2, 3]);
  });

  it("leave out a filter of a column the table does not have", () => {
    expect(filterRows(rows, cols, { gone: { values: ["x"] } })).toBe(rows);
    expect(activeFilters(cols, { gone: { values: ["x"] }, size: { values: ["DN50"] } }).map(([c]) => c.key)).toEqual([
      "size",
    ]);
  });

  it("filter the items before they are grouped and merged", () => {
    const f = filterDataset(ds, { size: { values: ["DN50"] } });
    expect(f.rows).not.toBe(rows);
    expect(f.rows[0]).toBe(rows[0]); // the same row objects
    expect(sums(f.rows, cols)).toEqual({ count: 3, length: 5.5 });
    const items = tableLines(f, ["system"], { key: null, dir: 1 }).filter((l) => l.item);
    expect(items.reduce((a, l) => a + ((l.item?.count as number) ?? 0), 0)).toBe(3);
  });

  it("list a column's values with their row counts, empty cells apart", () => {
    expect(valueCounts(rows, "size")).toEqual({
      values: [
        { value: "DN15", count: 1 },
        { value: "DN32", count: 1 },
        { value: "DN50", count: 3 },
        { value: "DN100", count: 1 },
      ],
      empty: 0,
    });
    expect(valueCounts(rows, "system").empty).toBe(2);
    expect(numberRange(rows, "length")).toEqual({ min: 0.4, max: 3, empty: 1 });
    expect(filterValue(null)).toBe(EMPTY);
    expect(filterValue(2)).toBe("2");
  });

  it("are set and removed column by column", () => {
    let f = withFilter(undefined, "size", { values: ["DN50"] });
    f = withFilter(f, "length", { min: 2 });
    expect(Object.keys(f)).toEqual(["size", "length"]);
    f = withFilter(f, "size", { values: [] });
    expect(Object.keys(f)).toEqual(["length"]);
    expect(isActive(f.length)).toBe(true);
    expect(withFilter(f, "length", null)).toEqual({});
  });

  it("keep a figure by what is shown of it, near the ends of the range and far from them", () => {
    const figures = [
      0, 1e-13, 1e-12, 0.0155, 0.1999, 0.2, 0.9994, 0.9995, 0.9996, 1, 1.04, 1.05, 1.449, 1.45, 1.5, 2.05,
    ];
    const large = [12.34, 1234.55, 999_999_999.95, 1e9, 1e14 + 0.05, 1e15, 1e300];
    const all = [...figures, ...large].flatMap((v) => [v, -v, v + 1e-9, v - 1e-9, v * (1 + 1e-15)]);
    const rs: Row[] = all.map((v, id) => ({ id, v }));
    for (const digits of [0, 1, 2, 3]) {
      const as = (v: number) => round(v, decimals(v, digits)); // as shown
      const col: Col[] = [{ key: "v", label: "V", num: true, digits }];
      const ends = [...new Set(all.flatMap((v) => [v, as(v)]))];
      for (const end of ends) {
        const kept = (f: ColFilter) => ids(filterRows(rs, col, { v: f }));
        const want = (test: (shown: number) => boolean) => ids(rs.filter((r) => test(as(r.v as number))));
        expect(kept({ min: end })).toEqual(want((s) => s >= end));
        expect(kept({ max: end })).toEqual(want((s) => s <= end));
        expect(kept({ min: end, max: end + 0.1 })).toEqual(want((s) => s >= end && s <= end + 0.1));
      }
    }
  });

  it("filter 120 000 rows by three columns well under 100 ms", () => {
    const n = 120_000;
    const big: Row[] = Array.from({ length: n }, (_, i) => ({
      id: i,
      system: `L${String(i % 47).padStart(2, "0")}`,
      size: `DN${[15, 20, 32, 50, 100][i % 5]}`,
      count: 1,
      length: (i % 400) / 100,
    }));
    const f = { system: { values: ["L01", "L02", "L03"] }, size: { values: ["DN50"] }, length: { min: 2 } };
    filterRows(big, cols, f); // warm up
    const t0 = performance.now();
    const out = filterRows(big, cols, f);
    const ms = performance.now() - t0;
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((r) => ["L01", "L02", "L03"].includes(r.system as string) && r.size === "DN50")).toBe(true);
    expect(ms).toBeLessThan(100);
    const t1 = performance.now();
    valueCounts(filterRows(big, cols, f, "system"), "system");
    expect(performance.now() - t1).toBeLessThan(100);
  });
});
