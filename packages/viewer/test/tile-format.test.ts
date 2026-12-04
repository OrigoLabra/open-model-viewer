/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The tile crates/tiles writes (tests/fixture.rs: two dense planes with a LOD, a glass pane, two instances), read here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeTile, TILE_MAGIC, tileBytes } from "../src/tile-format.ts";

const bytes = readFileSync(new URL("../../../test-models/tiles/sample-v2.omvt", import.meta.url));
const buffer = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe("decodeTile", () => {
  const t = decodeTile(buffer());

  it("reads the header, the groups (opaque first) and the parts", () => {
    expect(t.bbox[3] - t.bbox[0]).toBeCloseTo(4, 5);
    expect([...t.origin]).toEqual([0, 0, 0]);
    expect(t.scale).toBeCloseTo(4 / 65535, 9);
    expect(t.groups.map((g) => g.alpha)).toEqual([1, expect.closeTo(0.4, 6)]);
    expect(t.parts.map((p) => [p.expressId, p.group, p.vn, p.in])).toEqual([
      [101, 0, 41 * 41, 40 * 40 * 6],
      [102, 0, 41 * 41, 40 * 40 * 6],
      [103, 1, 4, 6],
    ]);
    expect(t.groups[0].indices).toBeInstanceOf(Uint16Array);
    expect(t.parts[1].i0).toBe(40 * 40 * 6);
  });

  it("gives positions (with their part), normals and the parts' colours as the viewer uploads them", () => {
    const g = t.groups[0];
    const p = t.parts[1];
    // the second plane: x from 2 to 4 at height 0.25, its last vertex at (4, 0.25, 2)
    const last = (p.v0 + p.vn - 1) * 4;
    const at = (k: number) => t.origin[k] + g.positions[last + k] * t.scale;
    expect([at(0), at(1), at(2)].map((v) => Math.round(v * 1000) / 1000)).toEqual([4, 0.25, 2]);
    expect(g.positions[last + 3]).toBe(1);
    expect(g.positions[3]).toBe(0);
    expect([...g.normals.subarray(0, 4)]).toEqual([0, 127, 0, 0]);
    // linear (0.8, 0.2, 0.1) as sRGB bytes; 255 in the fourth
    expect([...t.parts[0].colour]).toEqual([231, 124, 89, 255]);
    expect(Math.max(...g.indices)).toBeLessThan(g.vertexCount);
  });

  it("has a LOD range per part, inside the part's own vertices", () => {
    const g = t.groups[0];
    expect(g.lod.length).toBeGreaterThan(0);
    expect(g.lod.length).toBeLessThan(g.indices.length * 0.75);
    for (const p of t.parts.filter((q) => q.group === 0)) {
      expect(p.lodn).toBeGreaterThan(0);
      for (const i of g.lod.subarray(p.lod0, p.lod0 + p.lodn)) {
        expect(i).toBeGreaterThanOrEqual(p.v0);
        expect(i).toBeLessThan(p.v0 + p.vn);
      }
    }
  });

  it("reads the instances", () => {
    expect(t.instances.map((i) => [i.expressId, i.template, [...i.colour]])).toEqual([
      [201, 7, [188, 188, 188, 255]],
      [202, 7, [255, 255, 0, 255]],
    ]);
    expect([...t.instances[1].transform]).toEqual([0, 0, -1, 4, 0, 1, 0, 0, 1, 0, 0, -1.5]);
  });

  it("counts 12 bytes a vertex, the indexes and 4 bytes a part", () => {
    const v = t.groups.reduce((n, g) => n + g.vertexCount, 0);
    const i = t.groups.reduce((n, g) => n + g.indices.byteLength + g.lod.byteLength, 0);
    expect(tileBytes(t)).toBe(v * 12 + i + t.parts.length * 4);
  });

  it("refuses what is not a whole tile", () => {
    expect(() => decodeTile(new ArrayBuffer(8))).toThrow(/too small/);
    const b = buffer();
    new DataView(b).setUint32(4, 9, true);
    expect(() => decodeTile(b)).toThrow(/version: 9/);
    const c = buffer();
    new DataView(c).setUint32(0, TILE_MAGIC + 1, true);
    expect(() => decodeTile(c)).toThrow(/Not a geometry tile/);
    expect(() => decodeTile(buffer().slice(0, bytes.byteLength - 64))).toThrow(/out of bounds|truncated/);
  });
});
