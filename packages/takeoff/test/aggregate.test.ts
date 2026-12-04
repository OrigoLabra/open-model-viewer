/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The user's value/sum choices: how they are kept on the device, and the columns made by them on the synthetic model
// (summed: the model's own lengths per system type, and it leaves the grouping; a value: groupable, and a changed
// choice makes the column again in its place).
import { ModelIndex, SPATIAL } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AGGREGATE_VERSION,
  type Agg,
  aggOf,
  catalogOf,
  type Dataset,
  delimited,
  elementsDataset,
  groupingAfter,
  groupTree,
  LABELS,
  loadAggregate,
  propKey,
  setPropCols,
  storeAggregate,
  tableLines,
  totals,
  viewOf,
  workbook,
} from "../src/index.ts";
import { type Synthetic, synthetic } from "./fixtures/synthetic.ts";

const PITUUS = propKey("FI_Geometria", "Pituus");

describe("the choices as kept on the device", () => {
  it("are a versioned list by set and property name, and read back the same", () => {
    const choices: Record<string, Agg> = { [PITUUS]: "sum", [propKey("Qto_X|Y", "A/B")]: "value" };
    const kept = storeAggregate(choices);
    expect(kept).toEqual({
      version: AGGREGATE_VERSION,
      columns: [
        { set: "FI_Geometria", property: "Pituus", as: "sum" },
        { set: "Qto_X|Y", property: "A/B", as: "value" },
      ],
    });
    expect(loadAggregate(JSON.parse(JSON.stringify(kept)))).toEqual(choices);
  });

  it("give no choice for what they cannot read: nothing kept, a later version, a broken entry", () => {
    expect(loadAggregate(null)).toEqual({});
    expect(loadAggregate("x")).toEqual({});
    expect(
      loadAggregate({ version: AGGREGATE_VERSION + 1, columns: [{ set: "S", property: "P", as: "sum" }] }),
    ).toEqual({});
    expect(
      loadAggregate({
        version: AGGREGATE_VERSION,
        columns: [
          { set: "S", property: "P", as: "avg" },
          { set: "", property: "P", as: "sum" },
          null,
          { set: "S", property: "Q", as: "sum" },
        ],
      }),
    ).toEqual({ [propKey("S", "Q")]: "sum" });
  });
});

describe("the columns by the choices, on the synthetic model", () => {
  let s: Synthetic;
  let m: ModelIndex;
  let ds: Dataset;
  const L = LABELS.en;
  beforeAll(async () => {
    s = synthetic();
    m = new ModelIndex(await readIndex(new TextEncoder().encode(s.text)));
    const ids = m
      .elements()
      .filter((e) => !SPATIAL.has(e.cls))
      .map((e) => e.id);
    ds = elementsDataset(m, ids, L);
  });
  const cols = (aggregate: Record<string, Agg>) =>
    setPropCols(
      m,
      ds,
      [PITUUS],
      aggregate,
      () =>
        catalogOf(
          m,
          ds.rows.map((r) => r.id),
        ),
      L,
    );

  it("sum the pipes' lengths per system type, counted and merged per class", () => {
    cols({ [PITUUS]: "sum" });
    const keys = ["systemType", "cls"];
    const view = viewOf(
      ds,
      ["cls", "systemType", "value", PITUUS],
      ["storey", "type", "system", "name", "ifc", "length", "area", "volume"],
      keys,
    );
    const tree = groupTree(view.rows, keys, view.cols);
    for (const [type, w] of Object.entries(s.bySystemType)) {
      if (!type) continue;
      const g = tree.find((x) => x.value === type);
      expect(g?.sums[PITUUS]).toBeCloseTo(w.length, 9);
      expect(g?.sums.count).toBe(w.count);
    }
    const items = tableLines(view, keys, { key: null, dir: 1 }).filter((l) => l.item);
    expect(items.length).toBe(tree.reduce((a, g) => a + g.children.length, 0));
  });

  it("make the column again in its place when its value/sum changes; counted, it can be grouped by", () => {
    cols({ [PITUUS]: "sum" });
    const at = ds.cols.findIndex((c) => c.key === PITUUS);
    cols({ [PITUUS]: "value" });
    const c = ds.cols[at];
    expect([c.key, aggOf(c), c.groupable]).toEqual([PITUUS, "value", true]);
    cols({});
    expect(aggOf(ds.cols[at])).toBe("value"); // not a quantity set: a value by default
  });

  it("summed, leave the grouping at once: the table groups again, its groups add up to the total, and so do the exports", () => {
    cols({});
    const grouping = { elements: ["systemType", PITUUS], rooms: ["storey"] };
    // grouped by its value first
    const before = grouping.elements.filter((k) => ds.cols.some((c) => c.key === k && c.groupable));
    expect(before).toEqual(["systemType", PITUUS]);
    const after = groupingAfter(grouping, PITUUS, "sum");
    expect(after).toEqual({ elements: ["systemType"], rooms: ["storey"] });
    expect(groupingAfter(after, PITUUS, "value")).toEqual(after); // a value again: the user groups by it again
    cols({ [PITUUS]: "sum" });
    const keys = after.elements;
    const view = viewOf(ds, [], ["ifc", "name"], keys);
    expect(view.cols.find((c) => c.key === PITUUS)?.groupable).toBe(false);
    const total = totals(view.rows, view.cols)[PITUUS] ?? 0;
    const rowsSum = view.rows.reduce((a, r) => a + ((r[PITUUS] as number) ?? 0), 0);
    expect(total).toBeCloseTo(rowsSum, 9);
    const tree = groupTree(view.rows, keys, view.cols);
    expect(tree.reduce((a, g) => a + (g.sums[PITUUS] ?? 0), 0)).toBeCloseTo(total, 9);
    // CSV: the total line, and the item lines add up to it
    const at = view.cols.findIndex((c) => c.key === PITUUS);
    const digits = view.cols[at].digits ?? 2;
    const csv = delimited(view, keys, { key: null, dir: 1 }, ";", L)
      .split("\r\n")
      .map((l) => l.split(";"));
    expect(Number(csv.at(-1)?.[at])).toBe(Number(total.toFixed(digits)));
    const lines = csv.slice(1, -1);
    const tol = lines.length * 0.5 * 10 ** -digits;
    expect(Math.abs(lines.reduce((a, r) => a + Number(r[at] || 0), 0) - total)).toBeLessThanOrEqual(tol);
    // workbook: the total row, and the top groups' rows add up to it
    const xml = strFromU8(unzipSync(workbook(view, keys, { key: null, dir: 1 }, L))["xl/worksheets/sheet1.xml"]);
    const colAt = String.fromCharCode(65 + at);
    const cell = (row: string) => {
      const v = new RegExp(`<c r="${colAt}\\d+"[^>]*><v>([^<]*)</v>`).exec(row)?.[1];
      return v == null ? 0 : Number(v);
    };
    const rows = [...xml.matchAll(/<row r="\d+"( outlineLevel="\d+")?>(.*?)<\/row>/g)];
    expect(cell(rows.at(-1)?.[2] ?? "")).toBeCloseTo(total, 6);
    const top = rows.slice(1, -1).filter((r) => !r[1] && / s="[13]"/.test(r[2]));
    expect(top.length).toBe(tree.length);
    expect(top.reduce((a, r) => a + cell(r[2]), 0)).toBeCloseTo(total, 6);
  });
});
