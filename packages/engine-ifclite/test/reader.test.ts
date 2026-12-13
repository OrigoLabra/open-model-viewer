/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The IFClite reader against the hand-written test model: every value here is in test-models/omv-sample.ifc.
import { readFileSync } from "node:fs";
import { ModelIndex, type ModelIndexData } from "@open-model-viewer/core";
import { beforeAll, describe, expect, it } from "vitest";
import { readIndex } from "../src/reader.ts";

const SAMPLE = new URL("../../../test-models/omv-sample.ifc", import.meta.url);
let data: ModelIndexData;
let m: ModelIndex;

beforeAll(async () => {
  data = await readIndex(new Uint8Array(readFileSync(SAMPLE)));
  m = new ModelIndex(data);
});

const set = (id: number, name: string) => m.allSets(id).find((s) => s.name === name);
const prop = (id: number, setName: string, p: string) => set(id, setName)?.props.find((x) => x.name === p)?.value;

describe("readIndex", () => {
  it("reads the schema and the spatial tree", () => {
    expect(m.schema).toBe("IFC4");
    expect(m.tree.type).toBe("IfcProject");
    const building = m.tree.children[0].children[0];
    expect(building.type).toBe("IfcBuilding");
    expect(building.children.map((c) => c.name)).toEqual(["1. krs", "2. krs"]);
    const storey = building.children[0];
    expect(storey.children.map((c) => c.id).sort((a, b) => a - b)).toEqual([100, 200, 300, 400]);
  });

  it("reads the file's header, its escapes decoded, in every IFC version", async () => {
    const header = async (ifc: string) => (await readIndex(new TextEncoder().encode(ifc))).header;
    const file = readFileSync(new URL("../../../test-models/omv-index-features.ifc", import.meta.url), "utf8");
    for (const schema of ["IFC2X3", "IFC4", "IFC4X3_ADD2"])
      expect(await header(file.replace("FILE_SCHEMA(('IFC4'))", `FILE_SCHEMA(('${schema}'))`))).toEqual({
        author: "Äijä O'Brien, Toinen; Tekijä",
        organization: "OY Kömi (Testi, Oy)",
        application: "Mallintaja 1.0",
        time: "2026-12-04T00:00:00",
      });
    const none = { author: "", organization: "", application: "", time: "" };
    expect(await header(file.replace(/FILE_NAME.*/, "FILE_NAME($,$,$,$,$,$,$);"))).toEqual(none);
    expect(await header(file.replace(/FILE_NAME.*\n/, ""))).toEqual(none);
  });

  it("indexes elements by class with their storey", () => {
    expect(m.ofClass("IfcWall")).toEqual([100, 400]);
    expect(m.cls(300)).toBe("IfcPipeSegment");
    expect(m.storeyOf(100)).toBe(50);
    expect(m.storeyOf(50)).toBe(50);
    expect(m.elevation(52)).toBeCloseTo(3);
  });

  it("decodes IFC escapes in names", () => {
    expect(m.get(100)?.typeName).toBe("US-200 Säiliö");
    expect(prop(100, "Classification", "Talo 2000")).toBe("1231 Ulkoseinät");
  });

  it("converts quantities and measures from millimetres", () => {
    expect(prop(100, "Qto_WallBaseQuantities", "Length")).toBeCloseTo(5);
    expect(prop(100, "Qto_WallBaseQuantities", "NetSideArea")).toBeCloseTo(15); // area unit is m² already
    expect(prop(100, "Qto_WallBaseQuantities", "NetVolume")).toBeCloseTo(3);
    expect(prop(100, "Pset_WallCommon", "Width")).toBeCloseTo(0.2);
    expect(prop(200, "Qto_SpaceBaseQuantities", "GrossPerimeter")).toBeCloseTo(18);
  });

  it("reads booleans, the type's sets and the material layers", () => {
    expect(prop(100, "Pset_WallCommon", "IsExternal")).toBe(true);
    expect(set(100, "Pset_WallTypeData")?.fromType).toBe(true);
    expect(prop(100, "Type", "IFC class")).toBe("IfcWallType");
    expect(prop(100, "Material", "Material")).toBe("Betoni");
    expect(prop(100, "Material", "Layers")).toBe("Betoni 200 mm");
    expect(prop(100, "Material", "Thickness")).toBeCloseTo(0.2);
  });

  it("reads systems with the system's own sets", () => {
    const pipe = m.get(300);
    expect(pipe?.systems).toEqual(["KV1 (01)"]);
    expect(pipe?.systemTypes).toEqual(["Käyttövesi"]);
    expect(set(300, "FI_Järjestelmä")?.fromGroup).toBe(true);
    // the type FI_Järjestelmä gives, not the PredefinedType
    expect(prop(300, "System", "Type")).toBe("Käyttövesi");
  });

  it("gives a system without a type its FI_Järjestelmä name, not its code", async () => {
    // as a MagiCAD export: the IFC name is the code, FI_Järjestelmä has only the name and the code
    const file = readFileSync(SAMPLE, "latin1")
      .replace("'KV1 (01)',$,$,$,.DOMESTICCOLDWATER.", "'LSI001','LSI001',$,$,.NOTDEFINED.")
      .replace(
        /'J\\X2\\00E4\\X0\\rjestelm\\X2\\00E4\\X0\\tyyppi'/,
        "'06 J\\X2\\00E4\\X0\\rjestelm\\X2\\00E4\\X0\\n nimi'",
      )
      .replace(
        "IFCLABEL('K\\X2\\00E4\\X0\\ytt\\X2\\00F6\\X0\\vesi')",
        "IFCTEXT('21.1 - L\\X2\\00E4\\X0\\mmitys - paluu')",
      );
    const x = new ModelIndex(await readIndex(new TextEncoder().encode(file)));
    expect(x.get(300)?.systems).toEqual(["LSI001"]);
    expect(x.get(300)?.systemTypes).toEqual(["21.1 - Lämmitys - paluu"]);
    // the System set says no type the model does not give: neither NOTDEFINED nor the name
    expect(
      x
        .allSets(300)
        .find((s) => s.name === "System")
        ?.props.map((p) => p.name),
    ).toEqual(["Name", "Code", "IFC class"]);
  });

  it("stores a set shared by elements once", () => {
    const qto = (id: number) => m.get(id)?.psets.find((i) => data.sets[i].name === "Qto_WallBaseQuantities");
    expect(qto(100)).toBeDefined();
    expect(qto(100)).toBe(qto(400));
    // only wall 1 has Pset_WallCommon
    expect(set(400, "Pset_WallCommon")).toBeUndefined();
  });

  it("survives a round trip through JSON (the cache)", () => {
    const again = new ModelIndex(JSON.parse(JSON.stringify(data)));
    expect(again.allSets(100)).toEqual(m.allSets(100));
  });
});
