/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Data correctness: the reader and the takeoff against figures counted independently – the synthetic model's own
// bookkeeping and a regular-expression count of the STEP text – and the invariants every model must hold (every
// element once, groups and exports that add up to the total, a column for every property). Public data only: the
// synthetic model written by fixtures/synthetic.ts and the hand-written test-models/omv-sample.ifc.
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex, type ModelIndexData, SPATIAL } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { beforeAll, describe, expect, it } from "vitest";
import {
  aggOf,
  catalogOf,
  delimited,
  EMPTY,
  elementsDataset,
  fillProp,
  filterDataset,
  groupTree,
  LABELS,
  propCol,
  roomsDataset,
  sums,
  tableLines,
  viewOf,
  workbook,
} from "../src/index.ts";
import { type Synthetic, synthetic } from "./fixtures/synthetic.ts";
import { isPlaced } from "./golden/classes.ts";
import { inputFromIndex } from "./golden/from-index.ts";
import { checkInvariants, sampleFilters } from "./golden/invariants.ts";
import { diff, elementRecords, stepCounts, summarize } from "./golden/summary.ts";

const enc = new TextEncoder();
const L = LABELS.fi;
const read = async (text: string) => new ModelIndex(await readIndex(enc.encode(text)));
const close = (a: number | null | undefined, b: number) => expect(a ?? Number.NaN).toBeCloseTo(b, 6);

let s: Synthetic;
let m: ModelIndex;
const building = () =>
  m
    .elements()
    .filter((e) => !SPATIAL.has(e.cls))
    .map((e) => e.id);

beforeAll(async () => {
  s = synthetic();
  m = await read(s.text);
});

describe("STEP text count", () => {
  it("counts instances without a parser", () => {
    expect(stepCounts("#1=IFCWALL('a',$);\n#2= IFCWALL ('b');#3=IFCDOOR($);\n#4=IFCWALL(\n'c');")).toEqual({
      IFCWALL: 3,
      IFCDOOR: 1,
    });
  });
});

describe("reader against the synthetic model's own figures", () => {
  it("has every element of the file once, as many per class as the STEP text has", () => {
    const byClass: Record<string, number> = {};
    for (const e of m.elements()) byClass[e.cls] = (byClass[e.cls] ?? 0) + 1;
    expect(byClass).toEqual(s.classes);
    const step = stepCounts(s.text);
    for (const [cls, n] of Object.entries(s.classes)) expect(step[cls.toUpperCase()], cls).toBe(n);
    expect(new Set(m.elements().map((e) => e.id)).size).toBe(m.elements().length);
    expect(building()).toHaveLength(s.elements);
  });

  it("has every GlobalId", () => {
    const gids = m.elements().map((e) => e.attrs.find((a) => a.name === "GlobalId")?.value);
    expect(gids.sort()).toEqual([...s.globalIds].sort());
  });

  it("puts the assembly's plates under it and on its storey", () => {
    const asm = m.ofClass("IfcElementAssembly")[0];
    const plates = m.ofClass("IfcPlate").filter((p) => m.parent(p) === asm);
    expect(plates).toHaveLength(2);
    for (const p of plates) expect(m.storeyOf(p)).toBe(m.storeyOf(asm));
  });

  it("gives every pipe in a system its FI_Järjestelmä and system type", () => {
    const withSet = building().filter((id) => m.allSets(id).some((x) => x.fromGroup && x.name === "FI_Järjestelmä"));
    expect(withSet).toHaveLength(s.inSystem);
    const types = new Set(building().flatMap((id) => m.get(id)?.systemTypes ?? []));
    const written = new Set(Object.keys(s.bySystemType).flatMap((k) => k.split(" / ")));
    expect([...types].sort()).toEqual([...written].filter(Boolean).sort());
  });

  it("gives an element in two systems the sets of both, one set per name", () => {
    for (const id of s.inTwoSystems) {
      expect(m.get(id)?.systems).toEqual(["KV1 (01)", "KV2 (02)"]);
      const fi = m.allSets(id).filter((x) => x.fromGroup && x.name === "FI_Järjestelmä");
      expect(fi).toHaveLength(1);
      // a value both systems give stays as it is; different values are joined in the systems' order
      expect(fi[0].props.map((p) => [p.name, p.value])).toEqual([
        ["01 Järjestelmälaji", "LVI-JÄRJESTELMÄT"],
        ["04 Järjestelmätyyppi", "Käyttövesi - kylmävesi / Käyttövesi - lämminvesi"],
        ["06 Järjestelmän nimi", "KV1 (01) / KV2 (02)"],
      ]);
    }
  });

  it("inherits the type's set and material, and keeps the own set of the same name", () => {
    const wall = m.ofClass("IfcWall")[0];
    const named = m.allSets(wall).filter((x) => x.name === "Pset_WallCommon");
    expect(named.map((x) => x.fromType)).toEqual([false, true]);
    expect(named[1].props.find((p) => p.name === "IsExternal")?.value).toBe(true);
    const mat = m.allSets(wall).find((x) => x.kind === "material");
    expect(mat?.props.find((p) => p.name === "Material")?.value).toBe("Betoni / Eriste");
    close(mat?.props.find((p) => p.name === "Thickness")?.value as number, 0.2);
    expect(m.allSets(wall).find((x) => x.kind === "class")?.props[0]).toEqual({
      name: "Talo 2000",
      value: "1231 Ulkoseinät",
    });
  });
});

describe("attributes", () => {
  const props = (id: number, kind: string) => m.allSets(id).find((x) => x.kind === kind)?.props ?? [];
  const value = (id: number, kind: string, name: string) => props(id, kind).find((p) => p.name === name);

  it("has every direct attribute of an element with a value, measures in metres", () => {
    const door = m.ofClass("IfcDoor")[0];
    expect(props(door, "attr").map((p) => p.name)).toEqual([
      "GlobalId",
      "Name",
      "OverallHeight",
      "OverallWidth",
      "PredefinedType",
      "OperationType",
    ]);
    expect(value(door, "attr", "OperationType")?.value).toBe("DOUBLE_DOOR_SINGLE_SWING");
    expect(value(m.ofClass("IfcSpace")[0], "attr", "ElevationWithFlooring")).toEqual({
      name: "ElevationWithFlooring",
      value: 0.05,
      unit: "m",
    });
    expect(value(m.ofClass("IfcSite")[0], "attr", "RefLatitude")?.value).toBe("60, 10, 0, 0");
  });

  it("has every direct attribute of the type in the Type set", () => {
    const door = m.ofClass("IfcDoor")[0];
    expect(props(door, "type")).toEqual([
      { name: "Name", value: "O-10" },
      { name: "IFC class", value: "IfcDoorType" },
      { name: "Tag", value: "DT1" },
      { name: "PredefinedType", value: "DOOR" },
      { name: "OperationType", value: "SINGLE_SWING_LEFT" },
      { name: "ParameterTakesPrecedence", value: true },
    ]);
  });
});

describe("a relationship the model repeats", () => {
  it("shows and counts a set related to an element twice once", () => {
    for (const door of m.ofClass("IfcDoor")) {
      const q = m.allSets(door).filter((x) => x.name === "Qto_DoorBaseQuantities");
      expect(q).toHaveLength(1);
    }
    const cat = catalogOf(m, m.ofClass("IfcDoor"));
    expect(cat.find((x) => x.name === "Qto_DoorBaseQuantities")?.count).toBe(m.ofClass("IfcDoor").length);
    const ds = elementsDataset(m, m.ofClass("IfcDoor"), L);
    close(sums(ds.rows, ds.cols).area, 1.89 * m.ofClass("IfcDoor").length);
  });

  it("shows the type's set once, as the element's own, when the element has it as its own too", () => {
    const walls = m.ofClass("IfcWall");
    const last = walls[walls.length - 1];
    const named = m.allSets(last).filter((x) => x.name === "Pset_WallCommon");
    // the wall's own set and the type's set related to the wall: two sets of one name, neither from the type
    expect(named.map((x) => x.fromType)).toEqual([false, false]);
    expect(new Set(m.get(last)?.sets).size).toBe(m.get(last)?.sets.length);
  });

  it("puts an element assigned to its system twice in it once", () => {
    for (const id of building()) {
      const sys = m.get(id)?.systems ?? [];
      expect(new Set(sys).size, `#${id}`).toBe(sys.length);
      expect(m.allSets(id).filter((x) => x.fromGroup && x.name === "FI_Järjestelmä").length).toBeLessThanOrEqual(1);
    }
  });
});

describe("takeoff sums against the synthetic model's own figures", () => {
  it("adds up length, area, volume and count per storey, per system type and in total", () => {
    const ds = elementsDataset(m, building(), L);
    const t = sums(ds.rows, ds.cols);
    expect(t.count).toBe(s.total.count);
    close(t.length, s.total.length);
    close(t.area, s.total.area);
    close(t.volume, s.total.volume);
    for (const [key, want] of [
      ["storey", s.byStorey],
      ["systemType", s.bySystemType],
    ] as const)
      for (const [value, w] of Object.entries(want)) {
        const rows = ds.rows.filter((r) => (r[key] ?? "") === value);
        const g = sums(rows, ds.cols);
        expect(g.count, `${key}=${value}`).toBe(w.count);
        for (const q of ["length", "area", "volume"] as const) if (w[q]) close(g[q], w[q]);
      }
  });

  it("adds up the rooms", () => {
    const ds = roomsDataset(m, L);
    const t = sums(ds.rows, ds.cols);
    expect(t.count).toBe(s.rooms.count);
    close(t.floor, s.rooms.floor);
    close(t.perimeter, s.rooms.perimeter);
    close(t.walls, s.rooms.walls);
  });
});

describe("column filters against the synthetic model's own figures", () => {
  const NO_SORT = { key: null, dir: 1 } as const;
  it("give a storey's and a system type's figures, and nothing of the rest", () => {
    const ds = elementsDataset(m, building(), L);
    for (const [key, want] of [
      ["storey", s.byStorey],
      ["systemType", s.bySystemType],
    ] as const)
      for (const [value, w] of Object.entries(want)) {
        // "": the elements without one, the value list's empty value
        const f = filterDataset(ds, { [key]: { values: [value || EMPTY] } });
        expect(f.rows.every((r) => (r[key] ?? "") === value)).toBe(true);
        const t = sums(f.rows, f.cols);
        expect(t.count, `${key}=${value}`).toBe(w.count);
        for (const q of ["length", "area", "volume"] as const) if (w[q]) close(t[q], w[q]);
      }
  });

  it("add up: filtered total = its rows, groups = total, CSV and workbook = the table", () => {
    const ds = elementsDataset(m, building(), L);
    const [storey] = Object.keys(s.byStorey);
    const f = filterDataset(ds, { storey: { values: [storey] }, length: { min: 0.001 } });
    expect(f.rows.length).toBeGreaterThan(0);
    expect(f.rows.length).toBeLessThan(ds.rows.length);
    const t = sums(f.rows, f.cols);
    const v = viewOf(f, [], [], ["cls"]);
    // the table's item lines (merged items) add up to the filtered total
    let len = 0;
    let count = 0;
    for (const l of tableLines(v, ["cls"], NO_SORT))
      if (l.item) {
        len += (l.item.length as number) ?? 0;
        count += l.item.count as number;
      }
    close(len, t.length as number);
    expect(count).toBe(f.rows.length);
    // the CSV's total line is the filtered one
    const csv = delimited(v, ["cls"], NO_SORT, ";", L).split("\r\n");
    expect(csv[csv.length - 1].startsWith(`${L.total} (${f.rows.length})`)).toBe(true);
    expect(workbook(v, ["cls"], NO_SORT, L).length).toBeGreaterThan(0);
  });

  it("are made for every table of the models the invariants are checked on", () => {
    const ds = elementsDataset(m, building(), L);
    const fs = sampleFilters(ds);
    expect(fs.length).toBeGreaterThanOrEqual(5);
    expect(fs.some((f) => Object.values(f).some((x) => x.values))).toBe(true);
    expect(fs.some((f) => Object.values(f).some((x) => x.min != null))).toBe(true);
    expect(fs.some((f) => Object.values(f).some((x) => x.empty))).toBe(true);
    expect(sampleFilters(roomsDataset(m, L)).length).toBeGreaterThan(0);
  });
});

describe("a property figure the user sums or keeps a value", () => {
  const pituus = () => {
    const ids = building();
    const set = catalogOf(m, ids).find((x) => x.name === "FI_Geometria");
    const p = set?.props.find((x) => x.name === "Pituus");
    if (!set || !p) throw new Error("no FI_Geometria Pituus");
    return { ids, p };
  };

  it("is a value by default (not a quantity set): groupable, no sum", () => {
    const { p } = pituus();
    const c = propCol("FI_Geometria", p);
    expect([aggOf(c), c.groupable, c.unit]).toEqual(["value", true, "m"]);
  });

  it("adds up per system type and in total when summed, as the pipes' own lengths", () => {
    const { ids, p } = pituus();
    const ds = elementsDataset(m, ids, L);
    const c = propCol("FI_Geometria", p, "sum");
    expect([aggOf(c), c.groupable]).toEqual(["sum", false]);
    fillProp(m, ds.rows, c, L);
    ds.cols.push(c);
    const pipes = ds.rows.filter((r) => r.ifc === "IfcPipeSegment");
    close(
      sums(pipes, ds.cols)[c.key],
      pipes.reduce((a, r) => a + (r.length as number), 0),
    );
    for (const [type, w] of Object.entries(s.bySystemType)) {
      if (!type) continue;
      const g = groupTree(ds.rows, ["systemType"], ds.cols).find((x) => x.value === type);
      // a type of elements without the property (a valve in both systems) adds up to nothing
      close(w.length ? g?.sums[c.key] : (g?.sums[c.key] ?? 0), w.length);
    }
  });

  it("groups the items of each value, and a group shows its value, when a value", () => {
    const { ids, p } = pituus();
    const ds = elementsDataset(m, ids, L);
    const c = propCol("FI_Geometria", p, "value");
    fillProp(m, ds.rows, c, L);
    ds.cols.push(c);
    const tree = groupTree(ds.rows, [c.key], ds.cols);
    const withValue = ds.rows.filter((r) => typeof r[c.key] === "number");
    expect(tree.filter((g) => g.value !== EMPTY).reduce((a, g) => a + (g.sums.count ?? 0), 0)).toBe(withValue.length);
    expect(tree.every((g) => !(c.key in g.sums))).toBe(true);
    for (const g of tree) if (g.value !== EMPTY) expect(g.same[c.key]).toBe(Number(g.value));
    // a group of different values shows none
    const byType = groupTree(ds.rows, ["systemType"], ds.cols).find(
      (g) => new Set(g.rows.map((r) => r[c.key])).size > 1,
    );
    expect(byType?.same[c.key]).toBeNull();
    // identical items merge by it: the merged rows' count is the table's
    const view = viewOf(ds, [], ["name"], []);
    expect(view.merge).toContain(c.key);
  });
});

describe("invariants", () => {
  it("hold for the synthetic model", () => {
    expect(checkInvariants(m, { step: s.text, placed: isPlaced })).toEqual([]);
  });

  it("hold for a larger synthetic model", async () => {
    const big = synthetic({ storeys: 7, walls: 25, pipes: 60, doors: 12, spaces: 9 });
    expect(checkInvariants(await read(big.text), { step: big.text, placed: isPlaced })).toEqual([]);
  });

  it("hold for the hand-written test model", async () => {
    const text = readFileSync(new URL("../../../test-models/omv-sample.ifc", import.meta.url), "latin1");
    expect(checkInvariants(await read(text), { step: text, placed: isPlaced })).toEqual([]);
  });

  it("hold for an element the model places nowhere, and catch one left out", async () => {
    const o = synthetic({ orphan: true });
    const om = await read(o.text);
    expect(checkInvariants(om, { step: o.text, placed: isPlaced })).toEqual([]);
    const rows = elementsDataset(
      om,
      [...om.elements()].filter((e) => !SPATIAL.has(e.cls)).map((e) => e.id),
      L,
    ).rows;
    expect(rows.length).toBe(o.elements);
    expect(rows.filter((r) => r.name === "Irrallinen").map((r) => r.storey || "")).toEqual([""]);
    // one more in the file than the reader gives
    const step = o.text.replace("ENDSEC;\nEND-ISO", "#99999=IFCPIPESEGMENT('x',$,$,$,$,$,$,$,$);\nENDSEC;\nEND-ISO");
    expect(step).not.toBe(o.text);
    const n = o.classes.IfcPipeSegment;
    expect(checkInvariants(om, { step, placed: isPlaced })).toEqual([
      `IFCPIPESEGMENT: ${n} elements, ${n + 1} instances in the STEP text`,
    ]);
  });

  it("catch an element twice, a lost row and a set that is missing", async () => {
    const data: ModelIndexData = structuredClone(m.data);
    data.elements.push(data.elements[data.elements.length - 1]);
    data.elements[5] = { ...data.elements[5], sets: [...data.elements[5].sets, 99999] };
    const v = checkInvariants(new ModelIndex(data));
    expect(v.some((x) => /in the index twice/.test(x))).toBe(true);
    expect(v.some((x) => /missing set 99999/.test(x))).toBe(true);
  });

  it("catch a set, a system or a system type an element has twice", async () => {
    const data: ModelIndexData = structuredClone(m.data);
    const i = data.elements.findIndex((e) => e.systems.length && e.psets.length);
    const e = data.elements[i];
    data.elements[i] = {
      ...e,
      sets: [...e.sets, e.psets[0]],
      psets: [...e.psets, e.psets[0]],
      systems: [...e.systems, e.systems[0]],
      systemTypes: [...e.systemTypes, e.systemTypes[0]],
    };
    const v = checkInvariants(new ModelIndex(data));
    for (const what of ["set", "property set", "system", "system type"])
      expect(
        v.some((x) => x.startsWith(`element #${e.id} has ${what} `) && x.endsWith(" twice")),
        what,
      ).toBe(true);
  });
});

describe("the desktop's native engine", () => {
  // test-models/omv-synthetic.ifc is this synthetic model as a file; crates/native-engine/tests/index.rs keeps the
  // native index of it in test-models/native-index/
  const file = (p: string) => readFileSync(new URL(`../../../test-models/${p}`, import.meta.url), "utf8");

  it("reads the synthetic model as the file in test-models (regenerate it when the generator changes)", () => {
    expect(file("omv-synthetic.ifc")).toBe(s.text);
  });

  it("holds the invariants and gives the same golden summary as the web reader", () => {
    const native = new ModelIndex(expandIndex(JSON.parse(file("native-index/omv-synthetic.json"))));
    expect(checkInvariants(native, { step: s.text, placed: isPlaced })).toEqual([]);
    expect(summarize(inputFromIndex(native), s.text, isPlaced)).toEqual(summarize(inputFromIndex(m), s.text, isPlaced));
  });
});

describe("dynamic columns", () => {
  it("cover the type's properties of elements with an own set of the same name", () => {
    const cat = catalogOf(m, m.ofClass("IfcWall"));
    const props = cat.find((x) => x.name === "Pset_WallCommon")?.props.map((p) => p.name);
    expect(props).toEqual(["FireRating", "IsExternal", "ThermalTransmittance"]);
    for (const p of cat.find((x) => x.name === "Pset_WallCommon")?.props ?? [])
      expect(p.count).toBe(m.ofClass("IfcWall").length);
  });
});

describe("golden summary", () => {
  it("is the same for the same model and changes with any value", async () => {
    const a = summarize(inputFromIndex(m), s.text, isPlaced);
    expect(summarize(inputFromIndex(await read(s.text)), s.text, isPlaced)).toEqual(a);
    expect(a.stepMismatch).toEqual({});
    expect(a.groupSets).toEqual({ FI_Järjestelmä: s.inSystem });
    expect(a.globalIds.count).toBe(s.globalIds.length);
    // one wall 1 mm longer: the element hash and the sums change, nothing else
    const changed = s.text.replace(
      "IFCQUANTITYLENGTH('Length',$,$,1000.,$)",
      "IFCQUANTITYLENGTH('Length',$,$,1001.,$)",
    );
    expect(changed).not.toBe(s.text);
    const b = summarize(inputFromIndex(await read(changed)), changed, isPlaced);
    const d = diff(a, b).map((x) => x.split(":")[0]);
    expect(d).toContain("elementsSha256");
    expect(d).toContain("takeoff.items.total.length");
    expect(d.every((x) => x === "elementsSha256" || x.startsWith("takeoff.items."))).toBe(true);
    // and the record says which element and which value
    const ra = elementRecords(inputFromIndex(m));
    const rb = elementRecords(inputFromIndex(await read(changed)));
    const differing = [...ra.keys()].filter((k) => JSON.stringify(ra.get(k)) !== JSON.stringify(rb.get(k)));
    expect(differing).toHaveLength(1);
  });

  it("counts a node the tree has twice", () => {
    const input = inputFromIndex(m);
    input.elements.push(input.elements[3]);
    expect(summarize(input).duplicates).toEqual([input.elements[3].id]);
  });
});
