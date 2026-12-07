/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Figures worked out by hand from test-models/omv-units.ifc and omv-units-feet.ifc: units, whose quantity an element's
// is, and when two figures are the same value. (The same models are compared with IfcOpenShell: pnpm test:oracle.)
import { readFileSync } from "node:fs";
import { ModelIndex, type ModelIndexData, mergeIndexes, offsetIndex } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import {
  canSum,
  catalogOf,
  clean,
  type Dataset,
  decimals,
  delimited,
  filterRows,
  groupTree,
  LABELS,
  propKey,
  round,
  setPropCols,
  shown,
  takeoffTables,
  totals,
  valueKey,
  workbook,
} from "../src/index.ts";

const L = LABELS.en;
const dir = new URL("../../../test-models/", import.meta.url);
const NO_SORT = { key: null, dir: 1 } as const;
let mm: ModelIndexData;
let feet: ModelIndexData;
beforeAll(async () => {
  mm = await readIndex(new Uint8Array(readFileSync(new URL("omv-units.ifc", dir))));
  feet = await readIndex(new Uint8Array(readFileSync(new URL("omv-units-feet.ifc", dir))));
});

const federation = (...models: ModelIndexData[]) =>
  new ModelIndex(mergeIndexes(models.map((data, i) => ({ data: offsetIndex(data, i), label: `m${i}` }))));
const tables = (m: ModelIndex) => {
  const [rooms, elements] = takeoffTables(m, L);
  return { rooms, elements };
};
/** A column of the table's, per row (the row's IFC step number, the cell). */
const cells = (ds: Dataset, key: string) => Object.fromEntries(ds.rows.map((r) => [r.id, r[key] ?? null]));
/** The elements table with property columns. */
function withProps(m: ModelIndex, props: [set: string, prop: string, agg?: "value" | "sum"][]) {
  const ds = tables(m).elements;
  const keys = props.map(([s, p]) => propKey(s, p));
  const aggs = Object.fromEntries(props.flatMap(([s, p, a]) => (a ? [[propKey(s, p), a]] : [])));
  const cat = () =>
    catalogOf(
      m,
      ds.rows.map((r) => r.id),
    );
  setPropCols(m, ds, keys, aggs, cat, L);
  return { ds, keys, col: (i: number) => ds.cols.find((c) => c.key === keys[i]) };
}

describe("quantities by hand: omv-units.ifc", () => {
  it("has a row for every element, none for a spatial zone", () => {
    const { elements, rooms } = tables(new ModelIndex(mm));
    expect(elements.rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([
      100, 101, 102, 103, 110, 111, 112, 113, 114, 120, 121, 122, 130, 131, 132, 133,
    ]);
    expect(rooms.rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([180, 181, 182]);
  });

  it("takes lengths in their own unit, the element's own before the type's, never a bare number's or a system's", () => {
    const ds = tables(new ModelIndex(mm)).elements;
    expect(cells(ds, "length")).toMatchObject({
      100: 1.45, // mm
      101: 2.5, // 250 cm, not the type's 9 m
      102: 9, // the type's
      103: 3.35, // the base quantity "length", not the other sets'
      110: 2.5, // a property that is a length
      111: null, // a property that is a bare number
      112: 2.5, // a bare number in cm
      113: 3.048, // 10 feet
      114: null, // only its system has a length
    });
    expect(totals(ds.rows, ds.cols).length).toBe(24.348);
  });

  it("takes one area and one volume of each", () => {
    const ds = tables(new ModelIndex(mm)).elements;
    expect(cells(ds, "area")).toMatchObject({
      100: 4.35,
      101: 8, // 800 dm² gross, though the type has a net area
      102: 12,
      103: 77, // a net area is asked for first
      133: 1.5, // 150 dm²
    });
    expect(totals(ds.rows, ds.cols)).toMatchObject({ count: 16, area: 102.85, volume: 4.835 });
  });

  it("counts a whole and its parts as rows of their own", () => {
    const ds = tables(new ModelIndex(mm)).elements;
    expect(cells(ds, "volume")).toMatchObject({ 120: 2, 121: 1, 122: 1 });
  });

  it("calculates a room's walls from its perimeter and height only when it has no wall area", () => {
    const ds = tables(new ModelIndex(mm)).rooms;
    const col = (label: string) => ds.cols.find((c) => c.label.startsWith(label))?.key as string;
    expect(cells(ds, col("Floor"))).toEqual({ 180: 12.05, 181: null, 182: 9.95 });
    expect(cells(ds, col("Walls"))).toEqual({ 180: 36.86075, 181: null, 182: 30.25 });
  });

  it("converts a mass to kg and calls a time seconds only when it is", () => {
    const m = new ModelIndex(mm);
    const set = "Qto_ColumnBaseQuantities";
    const { ds, keys, col } = withProps(m, [
      [set, "NetWeight"],
      [set, "Work"],
      [set, "Curing"],
      [set, "Bolts"],
    ]);
    expect(col(0)?.unit).toBe("kg");
    expect(cells(ds, keys[0])).toMatchObject({ 130: 125.5, 131: 500, 132: 1500 });
    expect(totals(ds.rows, ds.cols)[keys[0]]).toBe(2125.5);
    expect(col(1)).toMatchObject({ num: true, unit: undefined }); // hours
    expect(cells(ds, keys[1])).toMatchObject({ 130: 1.5 });
    expect(col(2)?.num).toBe(false); // seconds and hours: not added up
    expect(cells(ds, keys[2])).toMatchObject({ 131: "90 s", 132: "2" });
    expect(col(3)?.unit).toBe("pcs");
  });

  it("converts any other figure to SI units by the property's own unit", () => {
    const props = {
      Flow: ["m³/s", { 110: 0.0155, 111: 0.0155 }], // 15.5 l/s and 55.8 m³/h
      Leak: ["m³/s", { 110: 0.00001 }], // 36 l/h
      Velocity: ["m/s", { 110: 10 }], // 36 km/h
      Power: ["W", { 110: 1500 }],
      Pressure: ["Pa", { 110: 2500, 111: 2500 }], // 2.5 kPa and 0.025 bar
      Force: ["N", { 110: 12000 }],
      Current: ["A", { 110: 0.016 }],
      Voltage: ["V", { 110: 400 }],
      "U-value": ["W/(m²·K)", { 110: 0.17 }],
      Torque: ["N·m", { 110: 3 }], // kN mm
      Bend: ["°", { 110: 45, 111: 45 }], // degrees and radians
      Temperature: ["°C", { 110: 20, 111: 20 }], // 293.15 K and 20 °C
      Difference: ["K", { 110: 6 }], // not said to be a temperature: may be a difference
      Capacitance: ["F", { 110: 1.5e-9 }],
      Pressures: [undefined, { 111: "1000 – 3000 Pa" }],
    } as const;
    const { ds, keys, col } = withProps(
      new ModelIndex(mm),
      Object.keys(props).map((p) => ["Performance", p]),
    );
    Object.entries(props).forEach(([p, [unit, want]], i) => {
      expect([p, col(i)?.unit]).toEqual([p, unit]);
      for (const [id, v] of Object.entries(want)) {
        const got = cells(ds, keys[i])[id];
        if (typeof v === "number") expect(got, `${p} of ${id}`).toBeCloseTo(v, 12);
        else expect(got).toBe(v);
      }
    });
    // 15.5 l/s and 55.8 m³/h are one group
    expect(groupTree(ds.rows, [keys[0]], ds.cols).map((g) => [g.value, g.rows.length])).toContainEqual(["0.0155", 2]);
  });

  it("leaves a figure as it is when only the project states its unit, or the unit is no SI unit", () => {
    const props = {
      "Project flow": 0.0155, // the project's l/s
      "Project pressure": 300, // the project's kPa
      Dozens: 2,
      "Dozen flow": 3,
      Fahrenheit: 68,
      Head: 4, // a unit of pressure that is so many metres
      Slope: 5, // mm/m
      "Length in kPa": 7,
      "Flow as text": "15.5",
    };
    const { ds, keys, col } = withProps(
      new ModelIndex(mm),
      Object.keys(props).map((p) => ["Performance", p]),
    );
    Object.entries(props).forEach(([p, v], i) => {
      expect([p, col(i)?.unit, cells(ds, keys[i])[113]]).toEqual([p, undefined, v]);
    });
  });

  it("shows a small figure in the CSV file and the workbook", () => {
    const { ds, keys } = withProps(new ModelIndex(mm), [
      ["Performance", "Flow", "sum"],
      ["Performance", "Capacitance"],
    ]);
    const pipe = { ...ds, rows: ds.rows.filter((r) => r.id === 110), cols: ds.cols.filter((c) => c.set) };
    expect(delimited(pipe, [], NO_SORT, ";", L).split("\r\n")).toEqual([
      "Performance: Flow m³/s;Performance: Capacitance F",
      "0.0155;0.0000000015",
      "Total (1);0.0000000015",
    ]);
    const files = unzipSync(workbook(pipe, [], NO_SORT, L));
    expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain('s="6"><v>0.0155</v>'); // four decimals
    expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain("<v>1.5e-9</v>");
    expect(strFromU8(files["xl/styles.xml"])).toContain('formatCode="#,##0.0000"');
    const flow = ds.cols.filter((c) => c.key === keys[0]);
    expect(filterRows(ds.rows, flow, { [keys[0]]: { min: 0.0155, max: 0.0155 } })).toHaveLength(2);
    expect(filterRows(ds.rows, flow, { [keys[0]]: { min: 0.016 } })).toHaveLength(0);
  });

  it("does not add up a property that has several units", () => {
    const { ds, keys, col } = withProps(new ModelIndex(mm), [["Dimensions", "Size", "sum"]]);
    expect(col(0)).toMatchObject({ num: false, groupable: true });
    expect(cells(ds, keys[0])).toMatchObject({ 110: "0.0213 m", 111: "21.3", 112: "0.0213 m²", 113: null });
  });

  it("never sums what only a system says, and shows an element's own value before its system's", () => {
    const { ds, keys, col } = withProps(new ModelIndex(mm), [
      ["System quantities", "Length", "sum"],
      ["Dimensions", "Colour"],
    ]);
    expect(col(0)).toMatchObject({ ofGroup: true, noSum: true });
    expect(canSum(col(0) as NonNullable<ReturnType<typeof col>>)).toBe(false);
    expect(totals(ds.rows, ds.cols)[keys[0]]).not.toBe(450);
    expect(cells(ds, keys[1])).toMatchObject({ 110: ".A.", 111: "Blue" });
  });

  it("sums a quantity set by default, not a property set of the same name", () => {
    const m = new ModelIndex(mm);
    const props = catalogOf(m, [100, 103, 120, 133]).find((s) => s.name === "Calculated")?.props ?? [];
    expect(Object.fromEntries(props.map((p) => [p.name, p.sum]))).toEqual({
      Area: false,
      Length: true,
      Mass: false,
      NetSideArea: true,
      NetVolume: true,
    });
  });

  it("puts equal figures in one group whatever unit or noise they came with", () => {
    const { ds, keys } = withProps(new ModelIndex(mm), [
      ["Qto_WallBaseQuantities", "Width", "value"],
      ["Dimensions", "Ratio"],
    ]);
    const groups = (k: string) => groupTree(ds.rows, [k], ds.cols).map((g) => [g.value, g.rows.length]);
    expect(groups(keys[0])).toContainEqual(["0.026", 3]);
    expect(groups(keys[1])).toContainEqual(["0.3", 2]);
    expect(groups(keys[1])).toContainEqual(["0.0003", 1]);
  });

  it("shows 1.45 as 1.5 in the CSV file, as in the table, and 1.45 with one decimal in the workbook", () => {
    const ds = tables(new ModelIndex(mm)).elements;
    const wall = { ...ds, rows: ds.rows.filter((r) => r.id === 100) };
    expect(delimited(wall, [], NO_SORT, ";", L).split("\r\n")[1]).toBe(
      "Walls;Level 1;Type W;;;Wall 1;IfcWall;1;1.5;4.4;0.835",
    );
    const xml = strFromU8(unzipSync(workbook(wall, [], NO_SORT, L))["xl/worksheets/sheet1.xml"]);
    expect(xml).toContain('s="3"><v>1.45</v>');
    const len = ds.cols.filter((c) => c.key === "length");
    expect(filterRows(wall.rows, len, { length: { min: 1.5, max: 1.5 } })).toHaveLength(1);
    expect(filterRows(wall.rows, len, { length: { max: 1.4 } })).toHaveLength(0);
  });
});

describe("a model in feet, and with the one in millimetres", () => {
  it("converts feet, square feet, cubic feet and pounds; a bridge's part is no element", () => {
    const m = new ModelIndex(feet);
    const ds = tables(m).elements;
    expect(ds.rows).toHaveLength(4);
    expect(totals(ds.rows, ds.cols)).toMatchObject({
      length: 7.9248, // 10 + 8 + 8 feet
      area: 9.290304,
      volume: 0.99108963072,
    });
    const set = "Qto_BeamBaseQuantities";
    const p = withProps(m, [
      [set, "NetWeight"],
      [set, "Work"],
      [set, "Factor"],
      ["Dimensions", "Size"],
      [set, "Power"],
    ]);
    expect([p.col(4)?.unit, cells(p.ds, p.keys[4])[120]]).toEqual(["W", 1200]); // a plain number in kW
    expect(cells(p.ds, p.keys[0])[120]).toBe(453.59237);
    expect(p.col(0)?.unit).toBe("kg");
    expect(p.col(1)?.unit).toBeUndefined(); // the model states no unit of time
    expect(cells(p.ds, p.keys[2])[120]).toBe(1.25);
    expect(cells(p.ds, p.keys[3])[110]).toBe(0.0127); // half an inch
  });

  it("adds up both models, an object with the same GlobalId twice, storeys by their exact names", () => {
    const ds = tables(federation(mm, feet)).elements;
    expect(totals(ds.rows, ds.cols)).toMatchObject({ count: 20, length: 32.2728, area: 112.140304 });
    const groups = groupTree(ds.rows, ["storey"], ds.cols).map((g) => [g.value, g.rows.length]);
    expect(Object.fromEntries(groups)).toMatchObject({ "Level 1": 7, "LEVEL 1": 2, "Level 2": 10 });
  });
});

describe("figures", () => {
  it("rounds the decimal number, halves away from zero", () => {
    expect([1.45, 2.675, 1.005, -1.45, 0.05, 1.44].map((v) => round(v, v === 2.675 || v === 1.005 ? 2 : 1))).toEqual([
      1.5, 2.68, 1.01, -1.5, 0.1, 1.4,
    ]);
    expect(shown(1.5, 0)).toBe("2");
    expect(shown(-1.005, 2)).toBe("-1.01");
    expect(round(1e-7, 2)).toBe(0);
    expect(round(1.5e20, 2)).toBe(1.5e20);
  });
  it("shows three digits of a figure below 1, its column's decimals of any other", () => {
    const flows = [15.5, 0.0155, 0.015549, 0.00001, 1.5e-9, 0.2, 0.1999, 0.9996, -0.0155, 0, 1e-13];
    expect(flows.map((v) => shown(v, 2))).toEqual([
      ...["15.50", "0.0155", "0.0155", "0.00001", "0.0000000015", "0.20", "0.20", "1.00", "-0.0155", "0.00", "0.00"],
    ]);
    expect([decimals(0.0155, 0), decimals(1e-12, 2), decimals(1.23e-12, 2), decimals(4, 0)]).toEqual([4, 12, 14, 0]);
  });
  it("drops float noise", () => {
    expect(clean(0.1 + 0.2)).toBe(0.3);
    expect(clean(26 * 0.001)).toBe(0.026);
  });
  it("tells values apart to six decimals, small ones to six digits", () => {
    expect(valueKey(0.8999999999999999)).toBe(valueKey(0.9));
    expect(valueKey(12.5)).not.toBe(valueKey(13));
    expect(valueKey(1.5e-7)).not.toBe(valueKey(1.6e-7));
    expect(valueKey(1234.5678912)).toBe(valueKey(1234.5678913));
    expect([valueKey(0), valueKey(null), valueKey("a")]).toEqual(["0", "", "a"]);
  });
});
