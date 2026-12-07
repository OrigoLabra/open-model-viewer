/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Parity of the desktop app's native model index (crates/native-engine/src/index.rs) with this reader: the native
// engine's compact output for each test model, kept current by the crate's tests (crates/native-engine/tests/index.rs),
// must expand to exactly the index readIndex builds from the same file.
import { readFileSync } from "node:fs";
import { expandIndex } from "@open-model-viewer/core";
import { describe, expect, it } from "vitest";
import { readIndex } from "../src/reader.ts";

const MODELS = [
  "omv-sample",
  "omv-index-features",
  "omv-index-ifc2x3",
  "omv-layers",
  "omv-synthetic",
  "omv-units",
  "omv-units-feet",
  "omv-unplaced",
  "omv-copies-a",
  "omv-copies-b",
];
const dir = new URL("../../../test-models/", import.meta.url);

describe("native model index parity", () => {
  for (const name of MODELS) {
    it(`${name}: the native index equals the TS reader's`, async () => {
      const ts = await readIndex(new Uint8Array(readFileSync(new URL(`${name}.ifc`, dir))));
      const native = expandIndex(JSON.parse(readFileSync(new URL(`native-index/${name}.json`, dir), "utf8")));
      expect(native).toStrictEqual(ts);
      // and byte for byte as JSON (key order included)
      expect(JSON.stringify(native)).toBe(JSON.stringify(ts));
    });
  }
});
