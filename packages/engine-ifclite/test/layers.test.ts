/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The layers elements are on (tools/takeoff-oracle/SPEC.md §6), by hand from test-models/omv-layers.ifc.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readIndex } from "../src/reader.ts";

const bytes = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../test-models/${name}.ifc`, import.meta.url)));
const layers = async (file: Uint8Array) =>
  Object.fromEntries((await readIndex(file)).elements.map((e) => [e.name, e.layers]));

describe("layers", () => {
  it("are those of an element's representations, their items and the shared shapes they draw", async () => {
    expect(await layers(bytes("omv-layers"))).toEqual({
      "Wall 1": ["Keskilinjat", "Seinät"], // its axis, its body
      "Wall 2": ["Eristeet", "Seinät"], // an item each; the model names Seinät first
      "Wall 3": ["Eristeet", "Seinät"], // an item, the representation (a second layer of that name)
      "Wall 4": ["Seinät"],
      "Wall 5": ["seinät"],
      "Door 1": ["Ovet"], // the shared shape
      "Door 2": ["Korjattavat", "Ovet"], // and this drawing of it
      Cabinet: ["Kalusteet", "Korjattavat", "Vetimet"], // the shared shape, what it draws in turn
      "Pipe 1": ["LVI / Vesi"], // one layer
      "Pipe 2": ["LVI", "Vesi"], // two
      Slab: undefined, // layers without a name, and one of what its shape is cut with
      Frame: undefined, // its parts are on layers, it is not
      "Beam 1": ["🔩", "Ｔeräs"], // in the order of UTF-16
      "Beam 2": ["Ｔeräs"],
      "101": ["Tilat"],
    });
  });

  it("are read from IFC2X3 too", async () => {
    expect(await layers(bytes("omv-index-ifc2x3"))).toEqual({ Wall: ["Keskilinjat", "Seinät"], Duct: undefined });
  });

  it("a shape that draws itself ends", async () => {
    const text = new TextDecoder()
      .decode(bytes("omv-layers"))
      .replace("#742=IFCEXTRUDEDAREASOLID(#73,#76,#25,600.);", "#742=IFCMAPPEDITEM(#720,#27);");
    expect(text).toContain("#742=IFCMAPPEDITEM");
    expect((await layers(new TextEncoder().encode(text))).Cabinet).toEqual(["Kalusteet", "Korjattavat", "Vetimet"]);
  });
});
