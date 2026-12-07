/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { drawn, type How } from "../src/drawn.ts";

// three elements of one, two and one triangles
const ind = Uint16Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
const parts = [
  { id: 1, i0: 0, in: 3 },
  { id: 2, i0: 3, in: 6 },
  { id: 3, i0: 9, in: 3 },
];
const how = (o: Record<number, How>) => (id: number) => (id in o ? o[id] : "solid");

describe("drawn", () => {
  it("draws the mesh's own indexes while all of it is solid, or all see-through", () => {
    expect(drawn(ind, parts, () => "solid")).toEqual({ index: ind, solid: 12, faint: 0 });
    expect(drawn(ind, parts, () => "solid").index).toBe(ind);
    const d = drawn(ind, parts, () => "faint", ind.slice());
    expect([d.index === ind, d.solid, d.faint]).toEqual([true, 0, 12]);
  });

  it("leaves hidden elements out and keeps the mesh's own indexes as they are", () => {
    const d = drawn(ind, parts, how({ 1: null }));
    expect([d.solid, d.faint]).toEqual([9, 0]);
    expect([...d.index.subarray(0, 9)]).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(d.index.length).toBe(ind.length); // the GPU's buffer keeps its size
    expect([...ind]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("puts the solid elements first, then the see-through ones; hidden beats see-through", () => {
    const d = drawn(ind, parts, how({ 1: "faint", 3: null }));
    expect([d.solid, d.faint]).toEqual([6, 3]);
    expect([...d.index.subarray(0, 9)]).toEqual([3, 4, 5, 6, 7, 8, 0, 1, 2]);
  });

  it("writes into the copy from before", () => {
    const copy = new Uint16Array(ind.length);
    expect(drawn(ind, parts, how({ 2: null }), copy).index).toBe(copy);
    expect([...copy.subarray(0, 6)]).toEqual([0, 1, 2, 9, 10, 11]);
  });

  it("with nothing to draw copies nothing", () => {
    expect(drawn(ind, parts, () => null)).toEqual({ index: ind, solid: 0, faint: 0 });
  });
});
