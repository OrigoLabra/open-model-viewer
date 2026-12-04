/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Tables, grouping and exports against the hand-written test model (test-models/omv-sample.ifc), twice: as the web
// reader (IFClite in the browser) indexes it, and as the desktop app's native engine does (its committed output,
// test-models/native-index/omv-sample.json, kept current by crates/native-engine/tests/index.rs).
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex, type ModelIndexData } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import {
  catalogOf,
  compareText,
  type Dataset,
  delimited,
  EMPTY,
  elementsDataset,
  fillProp,
  groupTree,
  LABELS,
  membersOf,
  mergeRows,
  propCol,
  roomsDataset,
  tableLines,
  viewOf,
  workbook,
} from "../src/index.ts";

const fi = LABELS.fi;
const en = LABELS.en;
const NO_SORT = { key: null, dir: 1 } as const;
const models = new URL("../../../test-models/", import.meta.url);
const SOURCES: [string, () => Promise<ModelIndexData>][] = [
  ["web reader", async () => readIndex(new Uint8Array(readFileSync(new URL("omv-sample.ifc", models))))],
  [
    "native engine",
    async () => expandIndex(JSON.parse(readFileSync(new URL("native-index/omv-sample.json", models), "utf8"))),
  ],
];

describe.each(SOURCES)("takeoff from the %s's index", (_source, load) => {
  let m: ModelIndex;
  let elements: Dataset;

  beforeAll(async () => {
    m = new ModelIndex(await load());
    elements = elementsDataset(m, [100, 400, 300], fi);
  });

  describe("rooms", () => {
    it("reads areas and computes the walls from perimeter × height", () => {
      const ds = roomsDataset(m, en);
      expect(ds.rows).toHaveLength(1);
      const r = ds.rows[0];
      expect(r).toMatchObject({
        storey: "1. krs",
        name: "101",
        longName: "Olohuone",
        floor: 20,
        note: en.wallsComputed,
      });
      expect(r.walls).toBeCloseTo(48.6);
      // a column no room has a value in is left out
      expect(ds.cols.some((c) => c.key === "finish")).toBe(false);
    });
  });

  describe("elements", () => {
    it("has class, type, system and quantities per element", () => {
      const pipe = elements.rows.find((r) => r.id === 300);
      expect(pipe).toMatchObject({ cls: "Putket", system: "KV1 (01)", systemType: "Käyttövesi" });
      expect(pipe?.length).toBeCloseTo(2);
      const wall = elements.rows.find((r) => r.id === 100);
      expect(wall).toMatchObject({ cls: "Seinät", type: "US-200 Säiliö", area: 15 });
    });

    it("merges identical items into one row with count and sums", () => {
      const rows = mergeRows(elements.rows, viewOf(elements, [], elements.hidden ?? [], []));
      const walls = rows.find((r) => r.cls === "Seinät");
      expect(walls?.count).toBe(2);
      expect(walls?.length).toBeCloseTo(10);
      expect(walls && membersOf(walls)).toEqual([100, 400]);
    });
  });

  describe("grouping", () => {
    it("groups by columns with sums, the empty group last", () => {
      const gs = groupTree(elements.rows, ["systemType"], elements.cols);
      expect(gs.map((g) => g.value)).toEqual(["Käyttövesi", EMPTY]);
      expect(gs[1].sums.area).toBeCloseTo(30);
      expect(gs[1].same.type).toBe("US-200 Säiliö");
    });

    it("walks the lines: groups, then their merged items", () => {
      const v = viewOf(elements, [], elements.hidden ?? [], ["cls"]);
      const lines = tableLines(v, ["cls"], NO_SORT);
      expect(lines.map((l) => (l.group ? `g:${l.group.value}` : `i:${l.item.count}`))).toEqual([
        "g:Putket",
        "i:1",
        "g:Seinät",
        "i:2",
      ]);
      const folded = tableLines(v, ["cls"], NO_SORT, (g) => g.value !== "Seinät");
      expect(folded).toHaveLength(3);
    });

    it("orders text with decimals as numbers", () => {
      const xs = ["1,2 × 1,2", "0,94 × 2,1", "1,18 × 1,2", "10 m", "9 m"];
      expect([...xs].sort(compareText)).toEqual(["0,94 × 2,1", "1,18 × 1,2", "1,2 × 1,2", "9 m", "10 m"]);
    });
  });

  describe("columns from the model", () => {
    it("lists the sets with counts and fills a chosen property", () => {
      const cat = catalogOf(m, [100, 400]);
      const pset = cat.find((s) => s.name === "Pset_WallCommon");
      expect(pset?.count).toBe(1);
      const fire = pset?.props.find((p) => p.name === "FireRating");
      expect(fire).toBeDefined();
      const ext = pset?.props.find((p) => p.name === "IsExternal");
      const ds = elementsDataset(m, [100, 400], fi);
      if (!fire || !ext || !pset) throw new Error("missing");
      for (const p of [fire, ext]) {
        const c = propCol(pset.name, p);
        fillProp(m, ds.rows, c, fi);
        ds.cols.push(c);
      }
      expect(ds.rows.map((r) => r[fire.key])).toEqual(["EI60", null]);
      expect(ds.rows.map((r) => r[ext.key])).toEqual(["Kyllä", null]);
      // a shown property that does not add up tells items apart: the two walls are no longer one row
      const v = viewOf(ds, [], ds.hidden ?? [], []);
      expect(mergeRows(ds.rows, v)).toHaveLength(2);
    });

    it("puts the attributes, type and material before the property sets", () => {
      const names = catalogOf(m, [100]).map((s) => s.name);
      expect(names.indexOf("Type")).toBeLessThan(names.indexOf("Qto_WallBaseQuantities"));
      expect(names.indexOf("Qto_WallBaseQuantities")).toBeLessThan(names.indexOf("Pset_WallCommon"));
    });
  });

  describe("exports", () => {
    it("writes CSV with the language's separator and decimals", () => {
      const v = viewOf(elements, [], elements.hidden ?? [], []);
      const csvFi = delimited(v, [], NO_SORT, fi.csvSep, fi).split("\r\n");
      expect(csvFi[0]).toBe(
        "Luokka;Kerros;Tyyppi;Järjestelmätyyppi;Järjestelmä;Määrä kpl;Pituus m;Pinta-ala m²;Tilavuus m³",
      );
      expect(csvFi).toContain("Seinät;1. krs;US-200 Säiliö;;;2;10,0;30,0;6,00");
      expect(csvFi.at(-1)).toMatch(/^Yhteensä \(3\);;;;;3;12,0;30,0;6,00$/);
      const csvEn = delimited(elementsDataset(m, [100], en), [], NO_SORT, en.csvSep, en);
      expect(csvEn).toContain("Walls,1. krs,US-200 Säiliö,Wall 1,IfcWall,1,5.0,15.0,3.00");
    });

    it("writes a workbook with group rows in Excel's outline", () => {
      const v = viewOf(elements, [], elements.hidden ?? [], ["cls"]);
      const files = unzipSync(workbook(v, ["cls"], NO_SORT, fi));
      expect(Object.keys(files)).toContain("xl/worksheets/sheet1.xml");
      const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
      expect(sheet).toContain('outlineLevel="1"');
      expect(sheet).toContain("Seinät (2)");
      expect(strFromU8(files["xl/workbook.xml"])).toContain('name="Rakennusosat"');
    });
  });
});
