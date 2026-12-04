/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A natively opened model gets the full model index: the tables have its quantities and the Columns menu its
// property sets, as for a model the web reader opened. The native engine's output for the test model is committed
// (test-models/native-index/, kept current by crates/native-engine/tests/index.rs).
import { readFileSync } from "node:fs";
import { expandIndex, ID_STRIDE, ModelIndex, offsetIndex } from "@open-model-viewer/core";
import { catalogOf, elementsDataset, fillProp, LABELS, propCol, roomsDataset } from "@open-model-viewer/takeoff";
import { describe, expect, it } from "vitest";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../test-models/native-index/${name}.json`, import.meta.url), "utf8"));
const compact = fixture("omv-sample");

describe("native model index", () => {
  it("fills the tables and the Columns menu, ids in the model's slot", () => {
    const m = new ModelIndex(offsetIndex(expandIndex(compact), 1));
    const wall = m.get(ID_STRIDE + 100);
    expect(wall?.cls).toBe("IfcWall");
    expect(wall?.typeName).toBe("US-200 Säiliö");
    expect(wall?.storey).toBe(ID_STRIDE + 50);
    expect(m.elevation(ID_STRIDE + 52)).toBe(3);
    expect(m.propertySets(ID_STRIDE + 100).map((s) => s.name)).toEqual([
      "Qto_WallBaseQuantities",
      "Pset_WallCommon",
      "Pset_WallTypeData",
    ]);
    const ids = [100, 400, 300].map((id) => ID_STRIDE + id);
    expect(elementsDataset(m, ids, LABELS.fi).rows.length).toBeGreaterThan(0);
    expect(roomsDataset(m, LABELS.fi).rows.length).toBe(1);
    const sets = catalogOf(m, ids).map((s) => s.name);
    expect(sets).toContain("Pset_WallCommon");
    expect(sets).toContain("FI_Järjestelmä");
  });

  it("gives elements their systems, the systems' types and the whole FI_Järjestelmä set, also as columns", () => {
    // omv-sample: a pipe in KV1 (01), whose FI_Järjestelmä says Järjestelmätyyppi = Käyttövesi
    const sample = new ModelIndex(expandIndex(compact));
    const pipe = sample.get(300);
    expect(pipe?.systems).toEqual(["KV1 (01)"]);
    expect(pipe?.systemTypes).toEqual(["Käyttövesi"]);
    const fiSet = sample.allSets(300).find((s) => s.name === "FI_Järjestelmä");
    expect(fiSet).toMatchObject({
      kind: "pset",
      fromGroup: true,
      props: [{ name: "Järjestelmätyyppi", value: "Käyttövesi" }],
    });

    // omv-index-features: a duct in two systems, a terminal in one, a proxy in a system without FI_Järjestelmä
    const m = new ModelIndex(expandIndex(fixture("omv-index-features")));
    expect(m.get(160)?.systems).toEqual(["TK01 (Tulo)", "Poisto (PK01)"]);
    expect(m.get(160)?.systemTypes).toEqual(["Tuloilma", "Poisto"]);
    expect(m.get(180)?.systemTypes).toEqual(["Tuloilma"]);
    expect(m.get(190)?.systems).toEqual(["LV1"]);
    const props = (id: number) =>
      m
        .allSets(id)
        .find((s) => s.name === "FI_Järjestelmä")
        ?.props.map((p) => [p.name, p.value]);
    expect(props(180)).toEqual([
      ["01 Järjestelmätunnus", "TK01"],
      ["04 Järjestelmätyyppi", "Tuloilma"],
    ]);
    expect(props(190)).toBeUndefined();

    // the Columns menu offers the set; its "04 Järjestelmätyyppi" column fills per element
    const ids = [160, 180, 190];
    const set = catalogOf(m, ids).find((s) => s.name === "FI_Järjestelmä");
    expect(set?.count).toBe(2);
    const prop = set?.props.find((p) => p.name === "04 Järjestelmätyyppi");
    if (!set || !prop) throw new Error("no FI_Järjestelmä column");
    const col = propCol(set.name, prop);
    const rows = ids.map((id) => ({ id }));
    fillProp(m, rows, col, LABELS.fi);
    expect(rows.map((r) => (r as Record<string, unknown>)[col.key])).toEqual(["Tuloilma", "Tuloilma", null]);
  });
});
