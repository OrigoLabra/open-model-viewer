/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Nothing left out, nothing counted twice: every building element of the file is a row exactly once, also one the model
// places nowhere, and every grouping holds exactly the rows. The elements are counted in the STEP text by IfcOpenShell's
// list of classes, so neither the reader nor its class tables are asked what there is to find.
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex, mergeIndexes, offsetIndex, SPATIAL } from "@open-model-viewer/core";
import { isPlacedProductType, readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { describe, expect, it } from "vitest";
import {
  catalogOf,
  EMPTY,
  elementsDataset,
  fillProp,
  type Group,
  groupTree,
  LABELS,
  propCol,
  roomsDataset,
} from "../src/index.ts";
import { synthetic } from "./fixtures/synthetic.ts";
import { CLASSES, isBuilding, isPlaced, stepRecords } from "./golden/classes.ts";
import { checkGroupings } from "./golden/groupings.ts";
import { checkInvariants } from "./golden/invariants.ts";

const L = LABELS.fi;
const dir = new URL("../../../test-models/", import.meta.url);
const MODELS = [
  "omv-sample",
  "omv-index-features",
  "omv-index-ifc2x3",
  "omv-synthetic",
  "omv-units",
  "omv-units-feet",
  "omv-unplaced",
  "omv-copies-a",
  "omv-copies-b",
];
const stepOf = (name: string) => readFileSync(new URL(`${name}.ifc`, dir), "latin1");
const web = async (step: string) => new ModelIndex(await readIndex(new Uint8Array(Buffer.from(step, "latin1"))));
const desktop = (name: string) =>
  new ModelIndex(expandIndex(JSON.parse(readFileSync(new URL(`native-index/${name}.json`, dir), "utf8"))));

const items = (m: ModelIndex) =>
  elementsDataset(
    m,
    m
      .elements()
      .filter((e) => !SPATIAL.has(e.cls))
      .map((e) => e.id),
    L,
  );
const sorted = (xs: Iterable<number>) => [...xs].sort((a, b) => a - b);
const ofStep = (step: string, is: (cls: string) => boolean) =>
  sorted([...stepRecords(step)].filter(([, cls]) => is(cls)).map(([id]) => id));

describe("the building elements", () => {
  it("are the same classes in the reader as in IfcOpenShell's schemas", () => {
    for (const c of CLASSES.building) expect(isPlacedProductType(c.toUpperCase()), c).toBe(true);
    for (const c of CLASSES.place) expect(isPlacedProductType(c.toUpperCase()), c).toBe(true);
    for (const c of CLASSES.other) expect(isPlacedProductType(c.toUpperCase()), c).toBe(false);
    for (const c of CLASSES.place) expect(SPATIAL.has(c), c).toBe(true);
    for (const c of CLASSES.building) expect(SPATIAL.has(c), c).toBe(false);
  });

  for (const name of MODELS)
    for (const reader of ["web", "desktop"] as const)
      it(`of ${name} are the rows, each once (${reader})`, async () => {
        const step = stepOf(name);
        const m = reader === "web" ? await web(step) : desktop(name);
        expect(sorted(items(m).rows.map((r) => r.id))).toEqual(ofStep(step, isBuilding));
        expect(sorted(roomsDataset(m, L).rows.map((r) => r.id))).toEqual(ofStep(step, (c) => c === "IFCSPACE"));
        // and in the tree, as what the index tells the properties of
        const inTree: number[] = [];
        const walk = (n: typeof m.tree) => {
          inTree.push(n.id);
          n.children.forEach(walk);
        };
        walk(m.tree);
        expect(new Set(inTree).size).toBe(inTree.length);
        for (const id of ofStep(step, isPlaced)) {
          expect(inTree).toContain(id);
          expect(m.get(id)?.id).toBe(id);
        }
      });

  it("with and without a place are the rows of a generated model", async () => {
    for (const orphan of [false, true]) {
      const s = synthetic({ orphan });
      const ids = items(await web(s.text)).rows.map((r) => r.id);
      expect(ids.length).toBe(s.elements);
      expect(sorted(ids)).toEqual(ofStep(s.text, isBuilding));
    }
  });
});

describe("elements the model places nowhere (omv-unplaced)", () => {
  // worked out by hand from the file: see its comments
  const storeys = {
    "Kerros 1": [100, 113, 190],
    "Kerros 2": [101, 110, 111, 142],
    Ullakko: [151],
    [EMPTY]: [120, 121, 130, 131, 133, 134, 140, 141, 160, 161, 171],
  };

  it("are in the storey of what they are nested in or part of, else in none", async () => {
    const m = await web(stepOf("omv-unplaced"));
    const ds = items(m);
    const groups = groupTree(ds.rows, ["storey"], ds.cols);
    expect(Object.fromEntries(groups.map((g) => [g.value, sorted(g.rows.map((r) => r.id))]))).toEqual(storeys);
    // every one is a metre long, but a door's length is not summed
    expect(Object.fromEntries(groups.map((g) => [g.value, [g.sums.count, g.sums.length]]))).toEqual({
      "Kerros 1": [3, 3],
      "Kerros 2": [4, 4],
      Ullakko: [1, 1],
      [EMPTY]: [11, 10],
    });
    expect(Object.fromEntries(roomsDataset(m, L).rows.map((r) => [r.name, r.storey || ""]))).toEqual({
      "Huone 1": "Kerros 1",
      "Huone 2": "Ullakko",
      "Huone 3": "",
    });
  });

  it("are in the tree under what they are nested in or part of, else under the project", async () => {
    const m = await web(stepOf("omv-unplaced"));
    const up = new Map<number, number>();
    const walk = (n: typeof m.tree) => {
      for (const c of n.children) {
        up.set(c.id, n.id);
        walk(c);
      }
    };
    walk(m.tree);
    const under = (id: number) => sorted([...up].filter(([, p]) => p === id).map(([c]) => c));
    expect(under(1)).toEqual([30, 120, 130, 131, 133, 134, 140, 150, 153, 161, 171]);
    expect([under(101), under(110), under(120)]).toEqual([[110], [111], [121]]);
    expect([under(140), under(150), under(161)]).toEqual([[141], [151, 152], [160]]);
    // the openings, the virtual element, the port, the annotation and the zone are nowhere
    for (const id of [112, 132, 170, 180, 181, 182]) expect(up.has(id), `#${id}`).toBe(false);
  });

  it("hold the invariants", async () => {
    const step = stepOf("omv-unplaced");
    expect(checkInvariants(await web(step), { step, placed: isPlaced })).toEqual([]);
  });
});

describe("every grouping", () => {
  const check = (m: ModelIndex) => {
    const bad: string[] = [];
    const ds = items(m);
    checkGroupings(ds, (s) => bad.push(s));
    checkGroupings(roomsDataset(m, L), (s) => bad.push(s));
    // by any property of the model too, whoever has it
    for (const set of catalogOf(
      m,
      ds.rows.map((r) => r.id),
    ))
      for (const p of set.props) {
        const c = propCol(set.name, p, "value", set.via);
        fillProp(m, ds.rows, c, L);
        checkGroupings({ ...ds, cols: [{ ...c, groupable: true }] }, (s) => bad.push(s));
      }
    return bad;
  };

  for (const name of MODELS)
    it(`of ${name} holds exactly its rows`, async () => {
      expect(check(await web(stepOf(name)))).toEqual([]);
    });

  it("of several models together holds every model's rows", async () => {
    const parts = await Promise.all(MODELS.map(async (n) => web(stepOf(n))));
    const m = new ModelIndex(
      mergeIndexes(parts.map((p, slot) => ({ label: MODELS[slot], data: offsetIndex(p.data, slot) }))),
    );
    expect(items(m).rows.length).toBe(parts.reduce((n, p) => n + items(p).rows.length, 0));
    expect(check(m)).toEqual([]);
  });

  it("is caught when it loses a row, doubles one or hides an empty one", async () => {
    const ds = items(await web(stepOf("omv-unplaced")));
    const caught = (change: (gs: Group[]) => Group[]) => {
      const bad: string[] = [];
      checkGroupings(
        ds,
        (s) => bad.push(s),
        (rows, keys, cols) => change(groupTree(rows, keys, cols)),
      );
      return bad.length > 0;
    };
    const lists = (gs: Group[], f: (g: Group) => Group): Group[] =>
      gs.map((g) => (g.children.length ? { ...g, children: lists(g.children, f) } : f(g)));
    expect(caught((gs) => gs)).toBe(false);
    expect(caught((gs) => gs.filter((g) => g.value !== EMPTY))).toBe(true);
    expect(caught((gs) => gs.slice(1))).toBe(true);
    expect(caught((gs) => lists(gs, (g) => ({ ...g, rows: [...g.rows, g.rows[0]] })))).toBe(true);
    expect(caught((gs) => gs.map((g) => (g.value === EMPTY ? { ...g, keys: { [g.key]: "?" } } : g)))).toBe(true);
  });
});
