/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { CULLING_DEFAULTS, cullingFrom, indexesFor, planCull, sizeOrder } from "../src/cull.ts";

// four elements, largest first, 30 indexes each
const parts = [10, 4, 1, 0.1].map((size, k) => ({ i0: k * 30, in: 30, size }));
const order = sizeOrder(parts);

describe("contribution culling", () => {
  it("draws the elements of at least a size as a run of the first indexes", () => {
    expect(indexesFor(order, 0)).toBe(120);
    expect(indexesFor(order, 0.1)).toBe(120);
    expect(indexesFor(order, 0.5)).toBe(90);
    expect(indexesFor(order, 5)).toBe(30);
    expect(indexesFor(order, 11)).toBe(0);
  });

  it("never leaves out an element larger than the size, also out of order", () => {
    // a joined element (3) after a smaller one (1): the run reaches it
    const o = sizeOrder([10, 1, 3, 0.2].map((size, k) => ({ i0: k * 3, in: 3, size })));
    expect(indexesFor(o, 2)).toBe(9);
    expect(indexesFor(o, 0.5)).toBe(9);
    expect(indexesFor(o, 0.1)).toBe(12);
  });

  it("leaves out by pixels on the screen: farther tiles lose more", () => {
    // 1000 px a metre at one metre: at 100 m an element of 0.1 m is 1 px, of 1 m 10 px
    const near = { orders: [order], distance: 0, inView: true };
    const far = { orders: [order], distance: 100, inView: true };
    const p = planCull([near, far], 1000, 2);
    expect(p.counts).toEqual([[120], [90]]);
    expect(p.triangles).toBe(70);
  });

  it("while moving, grows the pixel size until the tiles in view fit the triangle budget", () => {
    const tiles = [
      { orders: [order], distance: 100, inView: true },
      { orders: [order], distance: 100, inView: false },
    ];
    const p = planCull(tiles, 1000, 2, 25);
    expect(p.triangles).toBeLessThanOrEqual(25);
    expect(p.px).toBeGreaterThan(2);
    expect(p.counts[0]).toEqual([60]); // the two largest: 20 triangles
    // a tile out of view does not count, and a budget already met changes nothing
    expect(planCull(tiles, 1000, 2, 1000).px).toBe(2);
  });

  it("takes the user's settings, the defaults where one is missing or wrong", () => {
    expect(cullingFrom(undefined)).toEqual(CULLING_DEFAULTS);
    expect(cullingFrom({ stillPx: 1, movingPx: -3, movingTriangles: Number.NaN })).toEqual({
      ...CULLING_DEFAULTS,
      stillPx: 1,
    });
  });
});
