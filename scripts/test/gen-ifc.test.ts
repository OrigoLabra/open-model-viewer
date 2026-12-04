/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without types
import { guid, MEP_KINDS, mepElements, mepModel, wallModel } from "../gen-ifc.mjs";

type Kind = { kind: string; ifc: string; mapped?: boolean };
const kinds = MEP_KINDS as Kind[];

/** The model's DATA section: id → the entity's line. */
function entities(lines: string[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const l of lines.join("\n").split("\n")) {
    const m = /^#(\d+)=/.exec(l);
    if (!m) continue;
    expect(out.has(+m[1]), `#${m[1]} defined twice`).toBe(false);
    out.set(+m[1], l);
  }
  return out;
}

const ofClass = (e: Map<number, string>, ifc: string) => [...e.values()].filter((l) => l.includes(`=${ifc}(`));

describe("MEP model", () => {
  const lines = [...mepModel({ elements: 500, storeys: 3 })] as string[];
  const e = entities(lines);

  it("has exactly the elements asked for", () => {
    const n = kinds.reduce((a, k) => a + ofClass(e, k.ifc).length, 0);
    expect(n).toBe(500);
    for (const count of [1, 37, 1000]) expect(mepElements(count, 2)).toHaveLength(count);
  });

  it("is a complete IFC4 file in which every reference resolves", () => {
    expect(lines[0]).toBe("ISO-10303-21;");
    expect(lines).toContain("FILE_SCHEMA(('IFC4'));");
    expect(lines.at(-1)).toBe("END-ISO-10303-21;");
    for (const [id, l] of e) {
      const body = l.slice(l.indexOf("=") + 1);
      for (const m of body.matchAll(/#(\d+)/g)) expect(e.has(+m[1]), `#${id} refers to missing #${m[1]}`).toBe(true);
    }
  });

  it("shares a few mapped representations between many fittings", () => {
    const maps = ofClass(e, "IFCREPRESENTATIONMAP");
    const mapped = kinds.filter((k) => k.mapped).reduce((a, k) => a + ofClass(e, k.ifc).length, 0);
    expect(ofClass(e, "IFCMAPPEDITEM")).toHaveLength(mapped);
    expect(maps.length).toBeLessThanOrEqual(12);
    expect(mapped).toBeGreaterThan(maps.length * 10);
  });

  it("gives pipes and ducts their own extrusion", () => {
    const pipes = ofClass(e, "IFCPIPESEGMENT").length + ofClass(e, "IFCDUCTSEGMENT").length;
    // elements' extrusions are not in the representation maps (which hold their own few)
    expect(ofClass(e, "IFCEXTRUDEDAREASOLID").length).toBeGreaterThanOrEqual(pipes);
  });

  it("puts every element in a storey", () => {
    const contained = ofClass(e, "IFCRELCONTAINEDINSPATIALSTRUCTURE")
      .flatMap((l) => [...l.slice(l.indexOf("=")).matchAll(/#(\d+)/g)].slice(0, -1).map((m) => +m[1]))
      .sort((a, b) => a - b);
    const elements = kinds
      .flatMap((k) => ofClass(e, k.ifc))
      .map((l) => Number(/^#(\d+)/.exec(l)?.[1]))
      .sort((a, b) => a - b);
    expect(contained).toEqual(elements);
    expect(ofClass(e, "IFCBUILDINGSTOREY")).toHaveLength(3);
  });

  it("writes classes together, or runs together", () => {
    const classSequence = (order: string) =>
      [...mepModel({ elements: 300, storeys: 2, order })]
        .map((l) => /^#\d+=(IFC[A-Z]+)\('/.exec(l as string)?.[1])
        .filter((c) => c && kinds.some((k) => k.ifc === c));
    const switches = (seq: (string | undefined)[]) => seq.filter((c, i) => i && c !== seq[i - 1]).length;
    expect(switches(classSequence("type"))).toBe(kinds.length - 1);
    expect(switches(classSequence("space"))).toBeGreaterThan(100);
  });

  it("is the same every time and refuses bad options", () => {
    expect([...mepModel({ elements: 50, storeys: 1 })]).toEqual([...mepModel({ elements: 50, storeys: 1 })]);
    expect(() => [...mepModel({ elements: 0 })]).toThrow();
    expect(() => [...mepModel({ elements: 5, order: "random" })]).toThrow();
  });
});

describe("wall model", () => {
  it("stops at about the size asked for", () => {
    const lines = [...wallModel(50_000)] as string[];
    const bytes = lines.reduce((a, l) => a + l.length + 1, 0);
    expect(bytes).toBeGreaterThan(50_000);
    expect(bytes).toBeLessThan(52_000);
    expect(lines.at(-1)).toBe("END-ISO-10303-21;");
  });

  it("makes unique GUIDs of 22 IFC characters", () => {
    const g = new Set([0, 1, 63, 64, 4095, 2 ** 40].map(guid));
    expect(g.size).toBe(6);
    for (const x of g) expect(x).toMatch(/^[0-9A-Za-z_$]{22}$/);
  });
});
