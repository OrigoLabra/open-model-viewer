/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import {
  boxInFrustum,
  type CameraView,
  frustumPlanes,
  planResidency,
  projectedPx,
  type Resident,
  type TileNode,
} from "../src/residency.ts";

/** The view of a camera at `pos` looking at `at` (45°, 800 × 600). */
function view(pos: [number, number, number], at: [number, number, number]): CameraView {
  const cam = new PerspectiveCamera(45, 800 / 600, 0.1, 5000);
  cam.position.set(...pos);
  cam.lookAt(...at);
  cam.updateMatrixWorld();
  const vp = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
  return { viewProj: vp.elements, position: pos, fovY: (45 * Math.PI) / 180, height: 600 };
}

/** A row of `n` 10 m tiles along +x (each `bytes`), under one root that splits in halves. */
function row(n: number, bytes = 100): TileNode[] {
  const nodes: TileNode[] = [];
  const build = (from: number, to: number): number => {
    const id = nodes.length;
    nodes.push({ bbox: [from * 10, 0, 0, to * 10, 10, 10], bytes: (to - from) * bytes, children: [], tile: null });
    if (to - from === 1) nodes[id].tile = from;
    else {
      const mid = (from + to) >> 1;
      nodes[id].children = [build(from, mid), build(mid, to)];
    }
    return id;
  };
  if (n) build(0, n);
  return nodes;
}

const none = new Map<number, Resident>();

describe("frustum and size", () => {
  it("keeps what is in front and drops what is behind", () => {
    const planes = frustumPlanes(view([0, 5, 50], [0, 5, 0]).viewProj);
    expect(boxInFrustum(planes, [-5, 0, -5, 5, 10, 5])).toBe(true);
    expect(boxInFrustum(planes, [-5, 0, 60, 5, 10, 70])).toBe(false); // behind the camera
    expect(boxInFrustum(planes, [500, 0, 0, 510, 10, 10])).toBe(false); // far to the side
  });

  it("measures a box in pixels, halving with twice the distance", () => {
    const b = [0, 0, 0, 2, 2, 2];
    const near = projectedPx(b, view([1, 1, 21], [1, 1, 1]));
    const far = projectedPx(b, view([1, 1, 41], [1, 1, 1]));
    expect(near / far).toBeCloseTo(2, 1);
    expect(projectedPx(b, view([1, 1, 1.5], [1, 1, 0]))).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("planResidency", () => {
  const cam = view([50, 5, 120], [50, 5, 5]); // the whole 100 m row in view
  const nodes = row(10);

  it("wants everything in view while it fits, largest first", () => {
    const p = planResidency(nodes, cam, none, new Set(), { budget: 10_000 });
    expect(p.wanted.map((w) => w.tile).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(p.load).toEqual(p.wanted.map((w) => w.tile));
    for (let k = 1; k < p.wanted.length; k++) expect(p.wanted[k - 1].px).toBeGreaterThanOrEqual(p.wanted[k].px);
    expect(p.evict).toEqual([]);
  });

  it("stops at the budget and skips tiles too small on the screen", () => {
    expect(planResidency(nodes, cam, none, new Set(), { budget: 450 }).wanted).toHaveLength(4);
    const far = view([50, 5, 100_000], [50, 5, 5]);
    expect(planResidency(nodes, far, none, new Set(), { budget: 10_000, minPx: 2 }).wanted).toEqual([]);
    const mid = planResidency(nodes, view([50, 5, 2000], [50, 5, 5]), none, new Set(), { budget: 10_000 });
    expect(mid.wanted.every((w) => w.lod)).toBe(true);
  });

  it("drops tiles out of view, least recently drawn first, only over the budget and down to the low water", () => {
    // tiles 0–4 resident; the camera now looks at tiles 5–9 only
    const right = view([75, 5, 40], [75, 5, 5]);
    const resident = new Map<number, Resident>([0, 1, 2, 3, 4].map((t) => [t, { bytes: 100, lastUsed: 10 - t }]));
    const p = planResidency(nodes, right, resident, new Set(), { budget: 700, lowWater: 0.9 });
    expect(p.load.length).toBeGreaterThan(0);
    // oldest first (tile 4 was drawn least recently), until 630 bytes remain
    const after = 500 + p.load.length * 100 - p.evict.length * 100;
    expect(after).toBeLessThanOrEqual(630);
    expect(p.evict[0]).toBe(4);
    expect(p.evict.every((t) => !p.wanted.some((w) => w.tile === t))).toBe(true);
    // under the budget nothing is dropped
    expect(planResidency(nodes, right, resident, new Set(), { budget: 5000 }).evict).toEqual([]);
  });

  it("keeps pinned tiles (a selected element) even out of view, before all others", () => {
    const right = view([75, 5, 40], [75, 5, 5]);
    const resident = new Map<number, Resident>([[0, { bytes: 100, lastUsed: 0 }]]);
    const p = planResidency(nodes, right, resident, new Set([0]), { budget: 300 });
    expect(p.wanted[0].tile).toBe(0);
    expect(p.evict).not.toContain(0);
    expect(planResidency([], right, none, new Set(), { budget: 1 })).toEqual({ wanted: [], load: [], evict: [] });
  });
});
