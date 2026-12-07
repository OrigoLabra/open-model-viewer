/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import {
  expressIdOf,
  FEDERATION_ROOT,
  globalId,
  ID_STRIDE,
  ModelIndex,
  type ModelIndexData,
  mergeIndexes,
  offsetIndex,
  slotOf,
} from "../src/index.ts";

const model = (name: string): ModelIndexData => ({
  version: 1,
  schema: "IFC4",
  tree: {
    id: 1,
    type: "IfcProject",
    name,
    children: [
      { id: 5, type: "IfcBuildingStorey", name: "1", children: [{ id: 9, type: "IfcWall", name: "W", children: [] }] },
    ],
  },
  sets: [{ name: "Pset", kind: "pset", fromType: false, props: [{ name: "P", value: name }] }],
  elements: [
    {
      id: 5,
      cls: "IfcBuildingStorey",
      name: "1",
      longName: "",
      objectType: "",
      typeName: "",
      storey: 5,
      attrs: [],
      sets: [],
      psets: [],
      systems: [],
      systemTypes: [],
    },
    {
      id: 9,
      cls: "IfcWall",
      name: "W",
      longName: "",
      objectType: "",
      typeName: "",
      storey: 5,
      attrs: [],
      sets: [0],
      psets: [0],
      systems: [],
      systemTypes: [],
    },
  ],
  elevations: { 5: 3 },
});

describe("federation", () => {
  it("maps ids to slots and back", () => {
    const id = globalId(3, 123);
    expect(slotOf(id)).toBe(3);
    expect(expressIdOf(id)).toBe(123);
    expect(globalId(0, 42)).toBe(42);
  });

  it("keeps one model as it is", () => {
    const a = model("A");
    expect(mergeIndexes([{ data: offsetIndex(a, 0), label: "a.ifc" }])).toBe(a);
  });

  it("keeps each model's systems and groups its own", () => {
    const grouped = (name: string): ModelIndexData => ({
      ...model(name),
      sets: [{ name: "Group", kind: "group", fromType: false, props: [], groups: [0] }],
      groups: [
        { name: `${name} pipes`, code: "", type: "", in: [1] },
        { name: `${name} codes`, code: "", type: "", in: [] },
      ],
    });
    const parts = [grouped("A"), model("B"), grouped("C")];
    const m = new ModelIndex(mergeIndexes(parts.map((x, i) => ({ data: offsetIndex(x, i), label: "" }))));
    const of = (slot: number) => {
      const [i] = m.allSets(globalId(slot, 9))[0].groups ?? [];
      const g = m.group(i);
      return g && [g.name, ...g.in.map((up) => m.group(up)?.name)];
    };
    expect([of(0), of(1), of(2)]).toEqual([["A pipes", "A codes"], undefined, ["C pipes", "C codes"]]);
  });

  it("merges two models under one root with their own sets", () => {
    const m = new ModelIndex(
      mergeIndexes([
        { data: offsetIndex(model("A"), 0), label: "a" },
        { data: offsetIndex(model("B"), 1), label: "b" },
      ]),
    );
    expect(m.tree.id).toBe(FEDERATION_ROOT);
    expect(m.tree.children.map((c) => c.name)).toEqual(["a", "b"]);
    const w2 = ID_STRIDE + 9;
    expect(m.cls(w2)).toBe("IfcWall");
    expect(m.storeyOf(w2)).toBe(ID_STRIDE + 5);
    expect(m.elevation(ID_STRIDE + 5)).toBe(3);
    expect(m.propertySets(9)[0].props[0].value).toBe("A");
    expect(m.propertySets(w2)[0].props[0].value).toBe("B");
    expect(m.parent(w2)).toBe(ID_STRIDE + 5);
    expect(m.ofClass("IfcWall")).toEqual([9, w2]);
  });
});
