/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What the reader reads reaches the screen: every set and property of the index is in the Columns menu, the inspector
// shows every set of every element (the systems' sets included) and a chosen column holds the index's values. On the
// synthetic model as the web reader reads it and on the test models as the desktop's native engine reads them
// (test-models/native-index/). The same check runs on your own models in the golden runs.
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { beforeAll, describe, expect, it } from "vitest";
import { catalogOf, fillProp, inspectorSets } from "../src/index.ts";
import { type Synthetic, synthetic } from "./fixtures/synthetic.ts";
import { displayCoverage } from "./golden/coverage.ts";
import { checkInvariants } from "./golden/invariants.ts";

const dir = new URL("../../../test-models/", import.meta.url);
const NATIVE = ["omv-sample", "omv-index-features", "omv-index-ifc2x3", "omv-synthetic"];

let s: Synthetic;
let m: ModelIndex;
beforeAll(async () => {
  s = synthetic();
  m = new ModelIndex(await readIndex(new TextEncoder().encode(s.text)));
});

describe("display coverage", () => {
  it("shows the synthetic model's whole index (web reader)", () => {
    expect(displayCoverage(m)).toEqual([]);
  });

  for (const name of NATIVE)
    it(`shows ${name}'s whole index (desktop native engine)`, () => {
      const native = new ModelIndex(
        expandIndex(JSON.parse(readFileSync(new URL(`native-index/${name}.json`, dir), "utf8"))),
      );
      expect(displayCoverage(native)).toEqual([]);
      expect(checkInvariants(native)).toEqual([]);
    });

  it("gives a set that a system and a group of the element both have once", () => {
    // omv-index-features: the duct #160 is in the systems #600 and #601 and the group #602; #601 and #602 share a set
    const native = new ModelIndex(
      expandIndex(JSON.parse(readFileSync(new URL("native-index/omv-index-features.json", dir), "utf8"))),
    );
    expect(native.allSets(160).filter((x) => x.name === "Ryhmätiedot")).toHaveLength(1);
  });

  it("shows an element in two systems the sets of both", () => {
    const [valve] = s.inTwoSystems;
    const fi = inspectorSets(m, valve, (a, b) => a.localeCompare(b)).find((x) => x.name === "FI_Järjestelmä");
    expect(fi?.props.find((p) => p.name === "06 Järjestelmän nimi")?.value).toBe("KV1 (01) / KV2 (02)");
  });
});

describe("display coverage check", () => {
  // the check itself finds what a broken display path drops
  it("finds a Columns menu without the systems' sets", () => {
    const problems = displayCoverage(m, {
      catalogOf: (mi, ids) => catalogOf(mi, ids).filter((x) => !x.fromGroup),
    });
    expect(problems.some((p) => p.includes("lacks the set FI_Järjestelmä"))).toBe(true);
  });

  it("finds a Columns menu that drops a property", () => {
    const problems = displayCoverage(m, {
      catalogOf: (mi, ids) =>
        catalogOf(mi, ids).map((x) => ({ ...x, props: x.props.filter((p) => p.name !== "06 Järjestelmän nimi") })),
    });
    expect(problems.some((p) => p.includes("lacks FI_Järjestelmä / 06 Järjestelmän nimi"))).toBe(true);
  });

  it("finds an inspector that shows a system's set only once per name", () => {
    const problems = displayCoverage(m, {
      inspectorSets: (mi, id, cmp) => inspectorSets(mi, id, cmp).filter((x) => !x.fromGroup),
    });
    expect(problems.some((p) => p.startsWith("inspector:") && p.includes("FI_Järjestelmä (system) 0× of 1"))).toBe(
      true,
    );
  });

  it("finds a column whose values are not the index's", () => {
    const problems = displayCoverage(m, {
      fillProp: (mi, rows, c, L) => {
        fillProp(mi, rows, c, L);
        if (c.set === "FI_Järjestelmä") for (const r of rows) if (r[c.key] != null) r[c.key] = "?";
      },
    });
    expect(problems.some((p) => p.includes("column FI_Järjestelmä"))).toBe(true);
  });
});
