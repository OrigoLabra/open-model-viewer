/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The vertex data in bytes loses nothing the screen shows: a colour lands on the same 8-bit output value (within half a
// step), a normal points within about half a degree of the given one.
import { describe, expect, it } from "vitest";
import { linearOf, packNormal, srgb8, vertexNormals } from "../src/attributes.ts";

/** A linear value as the 8-bit sRGB output shows it, unrounded. */
const shown = (linear: number) => 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);

describe("colours as sRGB bytes", () => {
  it("land within half an output step of the float colour, dark tones too", () => {
    let worst = 0;
    for (let i = 0; i <= 10000; i++) {
      const x = i / 10000;
      worst = Math.max(worst, Math.abs(shown(linearOf(srgb8(x))) - shown(x)));
    }
    expect(worst).toBeLessThanOrEqual(0.5 + 1e-9);
  });

  it("clamps what is outside 0–1", () => {
    expect(srgb8(-0.2)).toBe(0);
    expect(srgb8(1.5)).toBe(255);
    expect(srgb8(1)).toBe(255);
  });
});

describe("normals as signed bytes", () => {
  it("point within about half a degree of the given direction", () => {
    const out = new Int8Array(4);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      // directions spread over the sphere (a Fibonacci lattice)
      const z = 1 - (2 * (i + 0.5)) / 20000;
      const r = Math.sqrt(1 - z * z);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      const n = [r * Math.cos(a), r * Math.sin(a), z];
      packNormal(n, 0, out, 0);
      const l = Math.hypot(out[0], out[1], out[2]);
      const cos = (out[0] * n[0] + out[1] * n[1] + out[2] * n[2]) / l;
      worst = Math.max(worst, (Math.acos(Math.min(cos, 1)) * 180) / Math.PI);
    }
    expect(worst).toBeLessThan(0.6);
  });

  it("are made unit length first, and a zero normal stays zero", () => {
    const out = new Int8Array(8);
    packNormal([0, 0, 2.5, 0, 0, 0], 0, out, 0);
    packNormal([0, 0, 2.5, 0, 0, 0], 3, out, 4);
    expect([...out]).toEqual([0, 0, 127, 0, 0, 0, 0, 0]);
  });
});

describe("normals made again from the triangles", () => {
  it("are the faces' normals where faces do not share vertices, and the area-weighted mean where they do", () => {
    // two triangles of the plane z = 0 (normal +z) and one of the plane x = 0 (normal +x) sharing vertex 0
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1]);
    const n = vertexNormals(pos, [0, 1, 2, 1, 3, 2, 0, 2, 4], 5);
    expect([...n.subarray(4, 8)]).toEqual([0, 0, 127, 0]); // vertex 1: the plane's only
    expect([...n.subarray(12, 16)]).toEqual([0, 0, 127, 0]); // vertex 3
    expect([...n.subarray(16, 20)]).toEqual([127, 0, 0, 0]); // vertex 4: the other plane's only
    // vertex 0 is in one triangle of each plane, of the same area: halfway between
    expect([...n.subarray(0, 3)]).toEqual([90, 0, 90]);
  });
});
