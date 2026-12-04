/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What an element's hosts say of it: looked up along the host references when asked, nearest first, each host once.
import { describe, expect, it } from "vitest";
import {
  type ElementData,
  ID_STRIDE,
  ModelIndex,
  type ModelIndexData,
  mergeIndexes,
  offsetIndex,
} from "../src/index.ts";

const el = (id: number, sets: number[]): ElementData => ({
  id,
  cls: "IfcWall",
  name: `E${id}`,
  longName: "",
  objectType: "",
  typeName: "",
  storey: null,
  attrs: [{ name: "Name", value: `E${id}` }],
  sets,
  psets: sets,
  systems: [],
  systemTypes: [],
});

// 10 covers 20, 20 is a part of 30, 30 is nested in 20 (a loop a model can have), 40 has no host
const data = (): ModelIndexData => ({
  version: 1,
  schema: "IFC4",
  tree: { id: 1, type: "IfcProject", name: "", children: [] },
  sets: [
    { name: "Own", kind: "pset", fromType: false, props: [{ name: "P", value: "10" }] },
    { name: "Host", kind: "pset", fromType: false, props: [{ name: "P", value: "20" }] },
    { name: "Far", kind: "pset", fromType: false, props: [{ name: "P", value: "30" }] },
    { name: "Relations", kind: "rel", fromType: false, props: [{ name: "Covers", value: "E20" }] },
  ],
  elements: [el(10, [0, 3]), el(20, [1]), el(30, [2]), el(40, [0])],
  elevations: {},
  hosts: [
    [10, "covers", 20],
    [20, "aggregates", 30],
    [30, "nests", 20],
  ],
});

describe("ModelIndex.inherited", () => {
  it("walks the hosts to any depth, nearest first, each once, past a loop", () => {
    const m = new ModelIndex(data());
    expect(m.inherited(10).map((x) => [x.from, x.via, x.sets.map((s) => s.name)])).toEqual([
      [20, ["covers"], ["Host"]],
      [30, ["covers", "aggregates"], ["Far"]],
    ]);
    expect(m.inherited(30).map((x) => x.from)).toEqual([20]);
  });

  it("leaves a host's attributes and relations out and never touches the element's own sets", () => {
    const m = new ModelIndex(data());
    // 10's relations set is its own; 20's attributes are not a set of 10
    expect(m.inherited(10).flatMap((x) => x.sets.map((s) => s.kind))).toEqual(["pset", "pset"]);
    expect(m.allSets(10).map((s) => s.name)).toEqual(["Attributes", "Own", "Relations"]);
  });

  it("gives nothing for an element without a host, and the same answer when asked again", () => {
    const m = new ModelIndex(data());
    expect(m.inherited(40)).toEqual([]);
    expect(m.inherited(10)).toBe(m.inherited(10));
  });

  it("reads an index without hosts (an older one)", () => {
    const { hosts: _, ...old } = data();
    expect(new ModelIndex(old).inherited(10)).toEqual([]);
  });

  it("moves the hosts with their model's ids when models are opened together", () => {
    const merged = new ModelIndex(
      mergeIndexes([
        { data: data(), label: "A" },
        { data: offsetIndex(data(), 1), label: "B" },
      ]),
    );
    expect(merged.inherited(ID_STRIDE + 10).map((x) => x.from)).toEqual([ID_STRIDE + 20, ID_STRIDE + 30]);
    expect(merged.inherited(10).map((x) => x.from)).toEqual([20, 30]);
  });
});
