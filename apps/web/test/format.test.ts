/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { LABELS } from "@open-model-viewer/takeoff";
import { describe, expect, it } from "vitest";
import { figure, fixed } from "../src/format.ts";

describe("figures in the table and the properties", () => {
  it("does not lose a small one in rounding", () => {
    const small = [0.0155, 0.00001, 0.5, 0, 12.345];
    expect(small.map((v) => fixed(v, 2, LABELS.en))).toEqual(["0.0155", "0.00001", "0.50", "0.00", "12.35"]);
    expect(small.map((v) => figure(v, LABELS.en))).toEqual(["0.0155", "0.00001", "0.5", "0", "12.35"]);
  });
});
