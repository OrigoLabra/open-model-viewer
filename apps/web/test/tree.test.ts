/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The structure tree: by model (the open models by file, their classes, their elements), by storey (their order and
// elevations), by class and type, by material, by layer, what it can be grouped by, and the search.
import { readFileSync } from "node:fs";
import { expandIndex, globalId, ModelIndex, mergeIndexes, offsetIndex } from "@open-model-viewer/core";
import { LABELS } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type { TreeMode } from "../src/store.ts";
import { buildTree, byStorey, flatten, noMode, type TNode, TOP, type TreeModel, treeElements } from "../src/tree.ts";

const read = (name: string) =>
  expandIndex(
    JSON.parse(readFileSync(new URL(`../../../test-models/native-index/${name}.json`, import.meta.url), "utf8")),
  );
const sample = read("omv-sample");
const t = ((k: string) => k) as unknown as TFunction;
/** The groups under the top row. */
const under = ([top]: TNode[]) => top?.kids?.() ?? [];

/** The tree by model of models of these names, every one the sample (one named "empty…" has no index). */
function tree(...names: string[]) {
  const parts = names.map((label, slot) => ({
    label,
    data: offsetIndex(label.startsWith("empty") ? { ...sample, elements: [] } : sample, slot),
  }));
  const models: TreeModel[] = names.map((name, slot) => ({ slot, name, ids: () => [globalId(slot, 999)] }));
  return buildTree(new ModelIndex(mergeIndexes(parts)), "model", t, LABELS.en, models).roots;
}

describe("the tree by model", () => {
  it("is model › class › elements, the models by their file in the order opened, also one alone", () => {
    const rows = (roots: ReturnType<typeof tree>) => flatten(roots, new Set()).map((r) => [r.depth, r.node.label]);
    const classes = [
      [2, "Pipes"],
      [2, "Spaces"],
      [2, "Walls"],
    ];
    const both = [[1, "b.ifc"], ...classes, [1, "a.ifc"], ...classes];
    expect(rows(tree("b.ifc", "a.ifc"))).toEqual([[0, "tree.allModels"], ...both]);
    expect(rows(tree("only.ifc"))).toEqual([[0, "Test project"], [1, "only.ifc"], ...classes]);
    const walls = under(tree("b.ifc", "a.ifc"))[1].kids?.()[2];
    expect(walls?.count).toBe(2);
    expect(walls?.kids?.().map((n) => n.label)).toEqual(["Wall 1", "Wall 2"]);
    expect(walls?.ids().every((id) => Math.floor(id / globalId(1, 0)) === 1)).toBe(true);
  });

  it("keeps two files of the same name apart", () => {
    const [a, b] = under(tree("same.ifc", "same.ifc"));
    expect([a.label, b.label]).toEqual(["same.ifc", "same.ifc"]);
    expect(a.key).not.toBe(b.key);
  });

  it("a model's row stands for everything the model has, also without its properties", () => {
    const roots = tree("empty.ifc", "a.ifc");
    const [empty, full] = under(roots);
    expect(roots[0].ids()).toEqual([globalId(0, 999), globalId(1, 999)]);
    expect([empty.label, empty.count, empty.kids]).toEqual(["empty.ifc", 0, null]);
    expect(empty.ids()).toEqual([globalId(0, 999)]);
    expect(full.ids()).toEqual([globalId(1, 999)]);
  });
});

describe("storeys", () => {
  const up = 52; // "2. krs", above "1. krs"
  const [wall, pipe] = ["IfcWall", "IfcPipeSegment"].map((c) => sample.elements.find((e) => e.cls === c)?.id);
  const elements = sample.elements.map((e) => ({
    ...e,
    storey: e.id === wall ? up : e.id === pipe ? null : e.storey,
  }));
  const index = new ModelIndex(
    mergeIndexes([0, 1].map((slot) => ({ label: `${slot}`, data: offsetIndex({ ...sample, elements }, slot) }))),
  );

  it("run from the top down, those of a name are one, and the elements without one come last", () => {
    const ids = [pipe, wall, wall].map((id, i) => globalId(i === 2 ? 1 : 0, id as number));
    expect(byStorey(index, [...ids, 12345])).toEqual([
      { key: "2. krs", ids: ids.slice(1), elevation: 3 },
      { key: "", ids: [ids[0], 12345], elevation: null },
    ]);
  });

  it("are the same in the tree", () => {
    const { roots } = buildTree(index, "storey", t, LABELS.en, []);
    expect(under(roots).map((n) => [n.label, n.count])).toEqual([
      ["2. krs", 2],
      ["1. krs", 4],
      ["tree.noStorey", 2],
    ]);
  });

  it("tell their elevation in the trees by location and by storey, as the language writes it", () => {
    const at = { ...sample, elevations: { 50: -2.5, 52: 16.4349 } };
    const one = new ModelIndex({ ...at, elements });
    const shown = (mode: TreeMode, lang: "en" | "fi") =>
      flatten(buildTree(one, mode, t, LABELS[lang], []).roots, new Set()).flatMap(({ node }) => node.elevation ?? []);
    expect(shown("spatial", "fi")).toEqual(["−2,50\u00a0m", "+16,43\u00a0m"]);
    expect(shown("storey", "en")).toEqual(["+16.43\u00a0m", "−2.50\u00a0m"]);
    expect(shown("type", "en")).toEqual([]);
    const none = new ModelIndex({ ...sample, elevations: { 52: -0.004 } });
    expect(
      flatten(buildTree(none, "spatial", t, LABELS.fi, []).roots, new Set()).flatMap((r) => r.node.elevation ?? []),
    ).toEqual(["±0,00\u00a0m"]);
  });

  it("of a name in several models tell it only when they agree", () => {
    const elevationOf2 = (...at: (number | undefined)[]) => {
      const parts = at.map((e, slot) => ({
        label: `${slot}`,
        data: offsetIndex({ ...sample, elements, elevations: e == null ? { 50: 0 } : { 50: 0, 52: e } }, slot),
      }));
      const m = new ModelIndex(mergeIndexes(parts));
      const [spatial, storey] = (["spatial", "storey"] as const).map((mode) =>
        flatten(buildTree(m, mode, t, LABELS.en, []).roots, new Set())
          .filter((r) => r.node.label === "2. krs")
          .map((r) => r.node.elevation?.trim().slice(0, 5)),
      );
      return { spatial, storey };
    };
    expect(elevationOf2(3, 3.001)).toEqual({ spatial: ["+3.00", "+3.00"], storey: ["+3.00"] });
    expect(elevationOf2(3, 3.2)).toEqual({ spatial: ["+3.00", "+3.20"], storey: [undefined] });
    expect(elevationOf2(3, 3.2, 3)).toMatchObject({ storey: [undefined] });
    expect(elevationOf2(3, undefined)).toMatchObject({ storey: [undefined] });
  });
});

/** The sample with these materials, by element. */
const withMaterials = (of: Record<number, string>) => {
  const sets = [...sample.sets];
  const elements = sample.elements.map((e) => {
    const rest = e.sets.filter((i) => sample.sets[i].kind !== "material");
    if (!of[e.id]) return { ...e, sets: rest };
    sets.push({ name: "Material", kind: "material", fromType: false, props: [{ name: "Material", value: of[e.id] }] });
    return { ...e, sets: [...rest, sets.length - 1] };
  });
  return new ModelIndex({ ...sample, sets, elements });
};
const [WALL1, WALL2, PIPE, SPACE] = [100, 400, 300, 200];

describe("the tree by material", () => {
  it("has a row in each of an element's materials, and those without one last", () => {
    const m = withMaterials({ [WALL1]: "Wool / Concrete / Wool", [WALL2]: "Concrete" });
    const roots = under(buildTree(m, "material", t, LABELS.en, []).roots);
    expect(roots.map((n) => [n.label, n.count, n.ids()])).toEqual([
      ["Concrete", 2, [WALL1, WALL2]],
      ["Wool", 1, [WALL1]],
      ["tree.noMaterial", 1, [PIPE]], // and no spaces
    ]);
    const keys = flatten(roots, new Set(roots.flatMap((n) => n.kids?.().map((k) => k.key) ?? []))).map(
      (r) => r.node.key,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("the tree by layer", () => {
  const { roots: all, find } = buildTree(new ModelIndex(read("omv-layers")), "layer", t, LABELS.en, []);
  const roots = under(all);
  const names = (n: TNode | undefined) => n?.kids?.().flatMap((c) => c.kids?.().map((e) => e.label) ?? []);

  it("has a row in each of an element's layers, and those on none last", () => {
    expect(Object.fromEntries(roots.map((n) => [n.label, names(n)]))).toEqual({
      Eristeet: ["Wall 2", "Wall 3"],
      Kalusteet: ["Cabinet"],
      Keskilinjat: ["Wall 1"],
      Korjattavat: ["Door 2", "Cabinet"],
      LVI: ["Pipe 2"],
      "LVI / Vesi": ["Pipe 1"], // a name with a slash is one layer
      Ovet: ["Door 1", "Door 2"],
      Seinät: ["Wall 1", "Wall 2", "Wall 3", "Wall 4"],
      seinät: ["Wall 5"],
      Vesi: ["Pipe 2"],
      Vetimet: ["Cabinet"],
      "🔩": ["Beam 1"],
      Ｔeräs: ["Beam 1", "Beam 2"],
      "tree.noLayer": ["Frame", "Slab"], // and no spaces
    });
    expect(roots.at(-1)?.label).toBe("tree.noLayer");
    const open = new Set(roots.flatMap((n) => n.kids?.().map((k) => k.key) ?? []));
    const keys = flatten(roots, open).map((r) => r.node.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is searched by layer", () => {
    expect(under(find("vetim")).map((n) => [n.label, n.count])).toEqual([["Vetimet", 1]]);
  });
});

describe("the tree by class and type", () => {
  it("lists the spaces as a class, as the class list did", () => {
    const roots = under(buildTree(new ModelIndex(sample), "type", t, LABELS.fi, []).roots);
    expect(roots.map((n) => [n.label, n.count])).toEqual([
      ["Putket", 1],
      ["Seinät", 2],
      ["Tilat", 1],
    ]);
    expect(roots[2].ids()).toEqual([SPACE]);
  });
});

describe("the top row", () => {
  it("is one in every grouping, open, for each element once", () => {
    const m = withMaterials({ [WALL1]: "Wool / Concrete", [WALL2]: "Concrete" });
    for (const mode of ["storey", "type", "material", "system"] as const) {
      const spaces = mode === "storey" || mode === "type";
      const { roots, find } = buildTree(m, mode, t, LABELS.en, []);
      expect(
        roots.map((n) => [n.key, n.label, n.count, n.open0]),
        mode,
      ).toEqual([[TOP, "Test project", spaces ? 4 : 3, true]]);
      expect(new Set(roots[0].ids()), mode).toEqual(new Set([WALL1, WALL2, PIPE, ...(spaces ? [SPACE] : [])]));
      // in a search what is left; nothing without a hit
      expect(
        find("wall 1").map((n) => [n.key, n.count, n.ids()]),
        mode,
      ).toEqual([[TOP, 1, [WALL1]]]);
      expect(find("no such"), mode).toEqual([]);
    }
  });

  it("by location is the model's own, and with several models one above them", () => {
    const of = (n: number) => {
      const parts = Array.from({ length: n }, (_, slot) => ({ label: `${slot}.ifc`, data: offsetIndex(sample, slot) }));
      return buildTree(new ModelIndex(mergeIndexes(parts)), "spatial", t, LABELS.en, []);
    };
    const { roots, find } = of(2);
    expect(of(1).roots.map((n) => n.label)).toEqual(["Test project"]);
    expect(roots.map((n) => [n.key, n.label, n.count])).toEqual([[TOP, "tree.allModels", undefined]]);
    expect(under(roots).map((n) => n.label)).toEqual(["0.ifc", "1.ifc"]);
    expect(roots[0].ids()).toEqual(under(roots).flatMap((n) => n.ids()));
    expect(
      find("wall 1")[0]
        .ids()
        .filter((id) => id === WALL1 || id === globalId(1, WALL1)),
    ).toHaveLength(2);
    expect(find("no such")).toEqual([]);
  });
});

describe("a grouping the models have nothing for", () => {
  const reasons = (m: ModelIndex, models = 1) =>
    (["spatial", "storey", "type", "material", "system", "layer", "model"] as const).map((mode) =>
      noMode(m, mode, models),
    );

  it("has its reason", () => {
    expect(reasons(new ModelIndex(sample))).toEqual([null, null, null, null, null, "tree.off.layer", "tree.off.model"]);
    expect(reasons(new ModelIndex(sample), 2)[6]).toBeNull();
    expect(reasons(new ModelIndex(read("omv-layers")))[5]).toBeNull();
    const elements = sample.elements.map((e) => ({ ...e, storey: null, sets: [], systemTypes: [] }));
    expect(reasons(new ModelIndex({ ...sample, elements }))).toEqual([
      null,
      "tree.off.storey",
      null,
      "tree.off.material",
      "tree.off.system",
      "tree.off.layer",
      "tree.off.model",
    ]);
    expect(reasons(new ModelIndex({ ...sample, elements: [] }))[2]).toBe("tree.off.type");
  });
});

describe("the search", () => {
  const index = new ModelIndex(sample);
  /** The rows a search shows: their names by depth, folded groups with "+". */
  const rows = (roots: TNode[]) =>
    flatten(roots, new Set()).map((r) => `${"  ".repeat(r.depth)}${r.node.label}${r.node.kids && !r.open ? " +" : ""}`);
  const find = (mode: TreeMode, text: string, m = index) => buildTree(m, mode, t, LABELS.en, []).find(text);
  const model = "Test project";
  const top = [model, "  Site", "    Building", "      1. krs"];

  it("shows the elements whose name matches, under their parents, in every grouping", () => {
    expect(rows(find("spatial", "pipe 1"))).toEqual([...top, "        Pipes", "          Pipe 1"]);
    expect(rows(find("storey", "PIPE 1"))).toEqual([model, "  1. krs", "    Pipes", "      Pipe 1"]);
    expect(rows(find("type", "ipe 1"))).toEqual([model, "  Pipes", "    tree.noType", "      Pipe 1"]);
    expect(rows(find("material", "pipe 1"))).toEqual([model, "  tree.noMaterial", "    Pipes", "      Pipe 1"]);
    expect(rows(find("system", "pipe 1"))).toEqual([model, "  Käyttövesi", "    Pipes", "      Pipe 1"]);
    expect(find("spatial", "no such")).toEqual([]);
    expect(find("storey", "no such")).toEqual([]);
  });

  it("finds an element by its GlobalId, letter case as it is", () => {
    expect(rows(find("spatial", "0YvctVUKr0kugbFTf53OB1"))).toEqual([...top, "        Walls", "          Wall 2"]);
    const [storey] = under(find("storey", "0YvctVUKr0kugbFTf53OB1"));
    expect(storey.kids?.()[0].kids?.()[0].sub).toBe("0YvctVUKr0kugbFTf53OB1");
    expect(find("spatial", "0yvctvukr0kugbftf53ob1")).toEqual([]);
  });

  it("takes the text as it is, also the marks of a regular expression", () => {
    expect(rows(find("storey", "1. k"))).toEqual([model, "  1. krs +"]);
    expect(find("storey", "1.k")).toEqual([]);
    for (const odd of ["(", "[a", "\\", "a|b", "*", "/", "{", "^$"]) expect(find("spatial", odd)).toEqual([]);
  });

  it("shows a class or a type that matches whole and folded, and an element found by its type with the type", () => {
    expect(rows(find("spatial", "walls"))).toEqual([...top, "        Walls +"]);
    expect(rows(find("spatial", "ifcwall"))).toEqual([...top, "        Walls +"]);
    expect(rows(find("type", "us-200"))).toEqual([model, "  Walls", "    US-200 Säiliö +"]);
    const [storey] = under(find("storey", "SÄILIÖ"));
    expect(rows([storey])).toEqual(["1. krs", "  Walls", "    Wall 1", "    Wall 2"]);
    expect(
      storey
        .kids?.()[0]
        .kids?.()
        .map((n) => n.sub),
    ).toEqual(["US-200 Säiliö", "US-200 Säiliö"]);
    expect(under(find("storey", "wall 1"))[0].kids?.()[0].kids?.()[0].sub).toBeUndefined();
  });

  it("shows a place that matches whole, unless something in it matches too", () => {
    expect(rows(find("spatial", "2. krs"))).toEqual(["Test project", "  Site", "    Building", "      2. krs"]);
    const [project] = find("spatial", "test proj");
    expect([project.open0, project.ids().length]).toEqual([
      false,
      buildTree(index, "spatial", t, LABELS.en, []).roots[0].ids().length,
    ]);
    // the model's name has the word too: its walls are what is looked for
    const named = new ModelIndex({ ...sample, tree: { ...sample.tree, name: "walls.ifc" } });
    expect(rows(find("spatial", "wall 2", named))).toEqual([
      "walls.ifc",
      ...top.slice(1),
      "        Walls",
      "          Wall 2",
    ]);
    expect(rows(find("spatial", "walls", named))).toEqual(["walls.ifc", ...top.slice(1), "        Walls +"]);
  });

  it("a row stands for what is shown under it", () => {
    const [walls] = under(find("type", "wall 2"));
    expect([walls.count, walls.ids()]).toEqual([1, [WALL2]]);
    const [project] = find("spatial", "wall 2");
    expect(project.ids().filter((id) => [WALL1, WALL2, PIPE, SPACE].includes(id))).toEqual([WALL2]);
    const models = [{ slot: 0, name: "a.ifc", ids: () => [WALL1, WALL2, PIPE, SPACE] }];
    expect(under(buildTree(index, "model", t, LABELS.en, models).find("wall 2"))[0].ids()).toEqual([WALL2]);
  });

  it("of thousands leaves their groups folded, and is quick", () => {
    const wall = sample.elements.find((e) => e.id === WALL1);
    if (!wall) throw new Error("no wall");
    const many = Array.from({ length: 50_000 }, (_, i) => ({ ...wall, id: 1000 + i, name: `Element ${i}` }));
    const storey = { id: 50, type: "IfcBuildingStorey", name: "1. krs" };
    const tree = {
      ...sample.tree,
      children: [{ ...storey, children: many.map((e) => ({ id: e.id, type: e.cls, name: e.name, children: [] })) }],
    };
    const big = new ModelIndex({ ...sample, tree, elements: [...sample.elements, ...many] });
    for (const mode of ["spatial", "storey", "type", "material"] as const) {
      const built = buildTree(big, mode, t, LABELS.en, []);
      const start = performance.now();
      expect(rows(built.find("element")).length, mode).toBeLessThan(10);
      expect(
        rows(built.find("element 4999")).filter((r) => r.includes("Element 4999")),
        mode,
      ).toHaveLength(11);
      // about 30 ms here: far from what building and sorting every row takes
      expect(performance.now() - start, mode).toBeLessThan(1000);
    }
  });
});

describe("every grouping of the tree", () => {
  const models = [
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
  const index = (name: string) =>
    expandIndex(
      JSON.parse(readFileSync(new URL(`../../../test-models/native-index/${name}.json`, import.meta.url), "utf8")),
    );
  const leaves = (ns: TNode[]): number[] =>
    ns.flatMap((n) => {
      const kids = n.kids?.() ?? [];
      return [...(n.id != null ? [n.id] : []), ...leaves(kids)];
    });
  const sorted = (xs: Iterable<number>) => [...xs].sort((a, b) => a - b);

  for (const name of models)
    it(`of ${name} lists each of its elements, also one without a storey, a material or a system`, () => {
      const m = new ModelIndex(index(name));
      const all: TreeModel[] = [{ slot: 0, name, ids: () => m.elements().map((e) => e.id) }];
      for (const mode of ["spatial", "storey", "type", "material", "system", "model"] as TreeMode[]) {
        const rows = leaves(buildTree(m, mode, t, LABELS.en, all).roots);
        const listed = new Set(rows);
        for (const id of treeElements(m, false)) expect(listed.has(id), `${mode} #${id}`).toBe(true);
        for (const id of rows) expect(id === m.tree.id || m.get(id) != null, `${mode} #${id}`).toBe(true);
        // an element of several materials or systems has a row in each
        if (mode !== "material" && mode !== "system") expect(sorted(rows)).toEqual(sorted(listed));
      }
    });
});
