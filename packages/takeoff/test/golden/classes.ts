/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What a model's elements are counted by, apart from the app's own class tables and reader: IfcOpenShell's list of the
// classes (tools/takeoff-oracle/classes.py) and the records of the STEP text.
import { readFileSync } from "node:fs";

export const CLASSES: Record<"building" | "place" | "other", string[]> = JSON.parse(
  readFileSync(new URL("../../../../test-models/product-classes.json", import.meta.url), "utf8"),
);
const upper = (xs: string[]) => new Set(xs.map((x) => x.toUpperCase()));
const BUILDING = upper(CLASSES.building);
const PLACED = upper([...CLASSES.building, ...CLASSES.place]);

/** A class (upper case) whose every instance is in the model's structure. */
export const isPlaced = (type: string): boolean => PLACED.has(type);
/** A class (upper case) of building elements: every instance is a row. */
export const isBuilding = (type: string): boolean => BUILDING.has(type);

/** The records of a STEP text: [id, class in upper case]. A record may follow a comment. */
export function* stepRecords(text: string): Generator<[number, string]> {
  const re = /(?:^|;)(?:\s|\/\*[\s\S]*?\*\/)*#(\d+)\s*=\s*([A-Za-z][A-Za-z0-9_]*)\s*\(/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    yield [Number(m[1]), m[2].toUpperCase()];
  }
}
