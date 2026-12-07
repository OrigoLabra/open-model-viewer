/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The elements table by layers (tools/takeoff-oracle/SPEC.md §6): an element on several layers is in one group, so no
// figure is counted twice. Figures by hand from test-models/omv-layers.ifc.
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex, mergeIndexes, offsetIndex } from "@open-model-viewer/core";
import { describe, expect, it } from "vitest";
import { EMPTY, groupTree, LABELS, mergeRows, tableView, takeoffTables, totals } from "../src/index.ts";

const read = (name: string) =>
  expandIndex(
    JSON.parse(readFileSync(new URL(`../../../test-models/native-index/${name}.json`, import.meta.url), "utf8")),
  );
const data = read("omv-layers");
const elements = (m: ModelIndex, lang: "en" | "fi" = "en") => {
  const ds = takeoffTables(m, LABELS[lang]).find((d) => d.id === "elements");
  if (!ds) throw new Error("no table");
  return ds;
};
const ds = elements(new ModelIndex(data));

describe("the elements table's layers", () => {
  it("are one value of an element, in a column hidden until shown or grouped by", () => {
    expect(ds.rows.find((r) => r.name === "Wall 1")?.layers).toBe("Keskilinjat / Seinät");
    const shown = (keys: string[]) =>
      tableView(ds, { order: [], hidden: ds.hidden ?? [] }, keys)
        .cols.map((c) => c.key)
        .includes("layers");
    expect([shown([]), shown(["layers"])]).toEqual([false, true]);
    const label = (lang: "en" | "fi") =>
      elements(new ModelIndex(data), lang).cols.find((c) => c.key === "layers")?.label;
    expect([label("en"), label("fi")]).toEqual(["Layers", "Tasot"]);
  });

  it("count every element and figure once", () => {
    const groups = groupTree(ds.rows, ["layers"], ds.cols);
    const of = Object.fromEntries(
      groups.map((g) => [g.value === EMPTY ? "" : g.value, [g.rows.length, g.sums.length]]),
    );
    expect(of).toEqual({
      "Eristeet / Seinät": [2, 9],
      "Kalusteet / Korjattavat / Vetimet": [1, null],
      "Keskilinjat / Seinät": [1, 3],
      "Korjattavat / Ovet": [1, null],
      "LVI / Vesi": [2, 4],
      Ovet: [1, null],
      Seinät: [1, 2],
      seinät: [1, 1],
      "🔩 / Ｔeräs": [1, 0.9],
      Ｔeräs: [1, 0.9],
      "": [2, 3],
    });
    const all = totals(ds.rows, ds.cols);
    expect(all).toMatchObject({ count: 14, length: 23.8 });
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(14);
    expect(groups.reduce((n, g) => n + (g.sums.length ?? 0), 0)).toBeCloseTo(23.8, 9);
  });

  it("tell identical items apart only when shown", () => {
    const walls = (hidden: string[]) => {
      const v = tableView(ds, { order: [], hidden }, []);
      return mergeRows(v.rows, v)
        .filter((r) => r.cls === "Walls")
        .map((r) => [r.count, r.length]);
    };
    expect(walls(["ifc", "name", "layers"])).toEqual([[5, 15]]);
    expect(walls(["ifc", "name"])).toEqual([
      [1, 3],
      [2, 9],
      [1, 2],
      [1, 1],
    ]);
  });

  it("of one name in several models are one, and a model without any has no such column", () => {
    const both = [data, read("omv-index-ifc2x3")].map((d, i) => ({ data: offsetIndex(d, i), label: `m${i}` }));
    const groups = groupTree(elements(new ModelIndex(mergeIndexes(both))).rows, ["layers"], ds.cols);
    expect(groups.find((g) => g.value === "Keskilinjat / Seinät")).toMatchObject({ sums: { count: 2, length: 7.5 } });
    expect(elements(new ModelIndex(read("omv-sample"))).cols.some((c) => c.key === "layers")).toBe(false);
  });
});
