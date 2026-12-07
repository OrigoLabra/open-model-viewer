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
import { canSum, catalogOf, fillProp, inspectorHosts, inspectorSets, LABELS, propCol, type Row } from "../src/index.ts";
import { type Synthetic, synthetic } from "./fixtures/synthetic.ts";
import { displayCoverage } from "./golden/coverage.ts";
import { checkInvariants } from "./golden/invariants.ts";

const dir = new URL("../../../test-models/", import.meta.url);
const NATIVE = [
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

describe("what others say of an element", () => {
  // omv-index-features: the door #140 is in the wall #100's opening, the flow terminal #185 is nested in #180 (in the
  // system TK01), the covering #152 covers the stair flight #171 of the stair #170; TK01 is in Ilmanvaihto (with its
  // own FI_Järjestelmä), Ilmanvaihto in Kaikki and Kaikki in TK01 again
  let f: ModelIndex;
  beforeAll(() => {
    f = new ModelIndex(
      expandIndex(JSON.parse(readFileSync(new URL("native-index/omv-index-features.json", dir), "utf8"))),
    );
  });
  const column = (id: number, set: string, prop: string, via?: "host" | "up") => {
    const s = catalogOf(f, [id]).find((x) => x.name === set && x.via === via);
    const p = s?.props.find((x) => x.name === prop);
    if (!s || !p) return undefined;
    const rows: Row[] = [{ id } as Row];
    const c = propCol(set, p, undefined, via);
    fillProp(f, rows, c, LABELS.fi);
    return { value: rows[0][c.key], c };
  };

  it("finds a door's wall through its opening, a part's host and a covering's stair through its flight", () => {
    expect(f.inherited(140).map((x) => [x.from, x.via])).toEqual([[100, ["fills"]]]);
    expect(f.inherited(185).map((x) => [x.from, x.via])).toEqual([[180, ["nests"]]]);
    expect(f.inherited(152).map((x) => [x.from, x.via])).toEqual([
      [171, ["covers"]],
      [170, ["covers", "aggregates"]],
    ]);
    expect(f.inherited(100)).toEqual([]);
  });

  it("shows a host's system through the host, apart from the element's own", () => {
    // #185 is in no system; the terminal it is nested in is in TK01
    expect(f.allSets(185).some((x) => x.name === "FI_Järjestelmä")).toBe(false);
    expect(column(185, "FI_Järjestelmä", "04 Järjestelmätyyppi", "host")?.value).toBe("Tuloilma");
    expect(column(185, "FI_Järjestelmä", "04 Järjestelmätyyppi")).toBeUndefined();
    const [h] = inspectorHosts(f, 185, (a, b) => a.localeCompare(b));
    expect(h.sets.find((x) => x.name === "FI_Järjestelmä")?.props.map((p) => p.value)).toEqual(["TK01", "Tuloilma"]);
  });

  it("keeps the sets of the systems above apart from the element's own system's", () => {
    expect(column(180, "FI_Järjestelmä", "04 Järjestelmätyyppi")?.value).toBe("Tuloilma");
    expect(column(180, "FI_Järjestelmä", "04 Järjestelmätyyppi", "up")?.value).toBe("Ilmanvaihto");
    const up = f.allSets(180).filter((x) => x.via);
    expect(up.map((x) => [x.name, x.via])).toEqual([["FI_Järjestelmä", ["group"]]]);
    // the inspector shows them after the element's own sets
    expect(inspectorSets(f, 180, (a, b) => a.localeCompare(b)).at(-1)?.via).toEqual(["group"]);
  });

  it("names the systems above, past a loop", () => {
    const sys = f.allSets(180).find((x) => x.name === "System");
    expect(sys?.props.find((p) => p.name === "Part of")?.value).toBe("Ilmanvaihto › Kaikki");
  });

  it("never sums what others say", () => {
    for (const s of catalogOf(f, [140, 152, 185]))
      if (s.via)
        for (const p of s.props) {
          expect(p.sum).toBe(false);
          expect(canSum(propCol(s.name, p, "sum", s.via))).toBe(false);
        }
    expect(column(140, "Mitat", "Pinta-ala", "host")?.c.noSum).toBe(true);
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

  it("finds an inspector without an element's hosts", () => {
    const native = new ModelIndex(
      expandIndex(JSON.parse(readFileSync(new URL("native-index/omv-index-features.json", dir), "utf8"))),
    );
    const problems = displayCoverage(native, { inspectorHosts: () => [] });
    expect(problems.some((p) => p.startsWith("inspector: #140 shows the hosts  of #100"))).toBe(true);
  });

  it("finds a Columns menu that mixes a host's set into the element's own", () => {
    const native = new ModelIndex(
      expandIndex(JSON.parse(readFileSync(new URL("native-index/omv-index-features.json", dir), "utf8"))),
    );
    const problems = displayCoverage(native, {
      catalogOf: (mi, ids) => catalogOf(mi, ids).filter((x) => x.via !== "host"),
    });
    expect(problems.some((p) => p.includes("lacks the set host:Mitat"))).toBe(true);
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
