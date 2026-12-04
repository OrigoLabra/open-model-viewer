/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The docs' quick start must keep working: it is run against the public sample model.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wallsCsv } from "../examples/quickstart.ts";

describe("docs quick start", () => {
  it("turns the sample model's walls into CSV", async () => {
    const bytes = new Uint8Array(readFileSync(new URL("../../../test-models/omv-sample.ifc", import.meta.url)));
    const lines = (await wallsCsv(bytes)).split("\r\n");
    expect(lines[0]).toMatch(/^Class,/);
    expect(lines.some((l) => l.startsWith("Walls,"))).toBe(true);
  });
});
