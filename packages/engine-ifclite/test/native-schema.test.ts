/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The native index's table of measured attributes (MEASURE_ATTRS in crates/native-engine/src/index.rs) against IFClite's
// schema tables, which this reader asks: every direct attribute of an object or a type (IfcObjectDefinition and below)
// declared as a measure the reader converts is in the table with that measure, and no other attribute is. The Rust
// crate's schema tables give an attribute's value kind but not its declared type, so the native index needs the table.
import { readFileSync } from "node:fs";
import {
  getAttributeNamesForSchema,
  getAttributeTypeForSchema,
  getInheritanceChainAcrossSchemas,
} from "@ifc-lite/parser";
import { describe, expect, it } from "vitest";
import { MEASURE } from "../src/reader.ts";

const FAMILIES = ["IFC2X3", "IFC4", "IFC4X3"] as const;

/** Every class of a schema: the parser does not export the list, so it is read from its generated registry. */
async function classes(family: string): Promise<string[]> {
  const url = new URL("../node_modules/@ifc-lite/parser/dist/generated/schema-registry-by-version.js", import.meta.url);
  const { getSchemaRegistryForVersion } = await import(url.href);
  return Object.keys(getSchemaRegistryForVersion(family).entities);
}

function rustTable(): Map<string, string> {
  const src = readFileSync(new URL("../../../crates/native-engine/src/index.rs", import.meta.url), "utf8");
  const start = src.indexOf("const MEASURE_ATTRS");
  const block = src.slice(start, src.indexOf("];", start));
  return new Map([...block.matchAll(/\("(\w+)", "(\w+)"\)/g)].map((m) => [m[1], m[2]]));
}

describe("the native index's measured attributes", () => {
  it("are exactly the schema's measures of objects and types", async () => {
    const table = rustTable();
    expect(table.size).toBeGreaterThan(0);
    const wrong: string[] = [];
    let checked = 0;
    for (const family of FAMILIES) {
      for (const cls of await classes(family)) {
        const upper = cls.toUpperCase();
        if (!getInheritanceChainAcrossSchemas(upper).includes("IfcObjectDefinition")) continue;
        for (const name of getAttributeNamesForSchema(upper, family)) {
          const t = (getAttributeTypeForSchema(upper, name, family) ?? "").toUpperCase();
          const want = t in MEASURE ? t : undefined;
          checked++;
          if (table.get(name) !== want)
            wrong.push(`${family} ${cls}.${name}: schema ${want}, table ${table.get(name)}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(wrong).toEqual([]);
  });
});
