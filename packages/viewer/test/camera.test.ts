/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Box3, Matrix4, Quaternion, Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { pivotShift, type RayElement, raycastElements, wheelPixels, wheelScale, zoomStep } from "../src/camera.ts";

/** A merged mesh of 1 × 1 squares facing +Z, one per element, at the given z (and x offset). */
function squares(list: { id: number; z: number; x?: number }[]): Map<number, RayElement> {
  const pos: number[] = [];
  const ind: number[] = [];
  const chunk = { pos: [] as number[], ind: [] as number[] };
  const out = new Map<number, RayElement>();
  for (const { id, z, x = 0 } of list) {
    const v = pos.length / 3;
    const i0 = ind.length;
    pos.push(x - 0.5, -0.5, z, x + 0.5, -0.5, z, x + 0.5, 0.5, z, x - 0.5, 0.5, z);
    ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
    const box = new Box3(new Vector3(x - 0.5, -0.5, z), new Vector3(x + 0.5, 0.5, z));
    out.set(id, { box, parts: [{ chunk, i0, in: 6 }] });
  }
  chunk.pos = pos;
  chunk.ind = ind;
  return out;
}

const down = (x = 0, y = 0) => new Ray(new Vector3(x, y, 10), new Vector3(0, 0, -1));
const none = () => false;

describe("raycastElements", () => {
  const els = squares([
    { id: 1, z: 0 },
    { id: 2, z: -5 },
    { id: 3, z: 2, x: 3 },
  ]);

  it("finds the nearest element and where the ray meets it", () => {
    const hit = raycastElements(down(), els, none);
    expect(hit?.id).toBe(1);
    expect(hit?.distance).toBeCloseTo(10);
    expect(hit?.point.toArray()).toEqual([0, 0, 0]);
  });

  it("skips hidden elements: the one behind is hit", () => {
    expect(raycastElements(down(), els, (id) => id === 1)?.id).toBe(2);
  });

  it("ignores hits in front of the near plane", () => {
    expect(raycastElements(down(), els, none, 12)?.id).toBe(2);
    expect(raycastElements(down(), els, none, 16)).toBeNull();
  });

  it("ignores hits beyond the far end: what a section took away behind", () => {
    expect(raycastElements(down(), els, none, 0, 9)).toBeNull();
    expect(raycastElements(down(), els, none, 12, 16)?.id).toBe(2);
  });

  it("tells which way the face looks: to the viewer, from either side", () => {
    expect(raycastElements(down(), els, none)?.normal.toArray()).toEqual([0, 0, 1]);
    const up = new Ray(new Vector3(0, 0, -10), new Vector3(0, 0, 1));
    expect(raycastElements(up, els, none)?.normal.z).toBe(-1);
  });

  it("misses in empty space, and where the ray meets a box but not its triangles", () => {
    expect(raycastElements(down(10, 10), els, none)).toBeNull();
    // a triangle filling half of its box: the ray through the other half
    const half = squares([{ id: 7, z: 0 }]);
    const e = half.get(7) as RayElement;
    (e.parts as unknown as { in: number }[])[0].in = 3; // the first triangle only: (−.5,−.5) (.5,−.5) (.5,.5)
    expect(raycastElements(down(-0.3, 0.3), half, none)).toBeNull();
    expect(raycastElements(down(0.3, -0.3), half, none)?.id).toBe(7);
  });

  it("hits from behind too (double-sided)", () => {
    const up = new Ray(new Vector3(0, 0, -10), new Vector3(0, 0, 1));
    expect(raycastElements(up, els, none)?.id).toBe(2);
  });

  it("hits occurrences of repeated geometry where their matrix places them", () => {
    // one unit square at the origin, placed twice: moved to z = 1 and x = 3, and turned to face +X at x = 6
    const template = { pos: [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], ind: [0, 1, 2, 0, 2, 3] };
    const moved = new Matrix4().makeTranslation(3, 0, 1);
    const turned = new Matrix4().makeRotationY(Math.PI / 2).setPosition(6, 0, 0);
    const placed = new Map<number, RayElement>([
      [
        1,
        {
          box: new Box3(new Vector3(2.5, -0.5, 1), new Vector3(3.5, 0.5, 1)),
          parts: [],
          placed: [{ template, matrix: moved.elements }],
        },
      ],
      [
        2,
        {
          box: new Box3(new Vector3(6, -0.5, -0.5), new Vector3(6, 0.5, 0.5)),
          parts: [],
          placed: [{ template, matrix: turned.elements }],
        },
      ],
    ]);
    const hit = raycastElements(down(3.2, 0.2), placed, none);
    expect(hit?.id).toBe(1);
    expect(hit?.distance).toBeCloseTo(9);
    // the untransformed square would be hit at x = 0; the placed ones are not there
    expect(raycastElements(down(0, 0), placed, none)).toBeNull();
    const side = new Ray(new Vector3(10, 0.2, 0.1), new Vector3(-1, 0, 0));
    expect(raycastElements(side, placed, none)?.point.x).toBeCloseTo(6);
  });
});

describe("zoomStep", () => {
  const limits = { standoff: 0.03, floor: 0.5 };
  const pose = () => ({ position: new Vector3(0, 0, 10), target: new Vector3(0, 0, 0) });
  const forward = (p: { position: Vector3; target: Vector3 }) =>
    new Vector3().subVectors(p.target, p.position).normalize();

  it("toward a surface: closer by the step's share, the point stays on the cursor's ray, the view keeps its direction", () => {
    const p = pose();
    const point = new Vector3(2, 1, 0);
    const dir = new Vector3().subVectors(point, p.position).normalize();
    const h = point.distanceTo(p.position);
    const next = zoomStep(p, dir, h, 0.8, limits);
    expect(next.position.distanceTo(point)).toBeCloseTo(h * 0.8);
    expect(new Vector3().subVectors(point, next.position).normalize().dot(dir)).toBeCloseTo(1);
    expect(forward(next).dot(forward(p))).toBeCloseTo(1);
    // the target at the point's depth
    expect(next.target.z).toBeCloseTo(0);
  });

  it("never through a surface: however many steps, it stops at the standoff", () => {
    let p = pose();
    const point = new Vector3(0.5, 0, 0);
    for (let i = 0; i < 200; i++) {
      const dir = new Vector3().subVectors(point, p.position);
      const h = dir.length();
      p = zoomStep(p, dir.normalize(), h, wheelScale(-150), limits);
      expect(p.position.z).toBeGreaterThan(0); // still in front of the surface
    }
    expect(p.position.distanceTo(point)).toBeCloseTo(limits.standoff, 6);
  });

  it("in empty space it never stalls: the camera keeps moving forward past the target", () => {
    let p = pose();
    const dir = new Vector3(0, 0, -1);
    let last = p.position.z;
    for (let i = 0; i < 300; i++) {
      p = zoomStep(p, dir, null, wheelScale(-100), limits);
      expect(last - p.position.z).toBeGreaterThan(limits.floor * 0.1);
      last = p.position.z;
    }
    expect(p.position.z).toBeLessThan(-10);
    expect(forward(p).z).toBeCloseTo(-1);
  });

  it("a step out undoes a step in (empty space, above the floor)", () => {
    const p = pose();
    const dir = new Vector3(1, 1, -8).normalize();
    const back = zoomStep(zoomStep(p, dir, null, wheelScale(-100), limits), dir, null, wheelScale(100), limits);
    expect(back.position.distanceTo(p.position)).toBeLessThan(1e-9);
    expect(back.target.distanceTo(p.target)).toBeLessThan(1e-9);
  });

  it("the step scales with the distance", () => {
    const near = zoomStep(pose(), new Vector3(0, 0, -1), 1, 0.8, limits);
    const far = zoomStep(pose(), new Vector3(0, 0, -1), 9, 0.8, limits);
    expect(10 - near.position.z).toBeCloseTo(0.2);
    expect(10 - far.position.z).toBeCloseTo(1.8);
  });
});

describe("wheel", () => {
  it("counts lines and pages as pixels, a pinch faster, and caps a step", () => {
    expect(wheelPixels({ deltaY: 100, deltaMode: 0, ctrlKey: false }, 800)).toBe(100);
    expect(wheelPixels({ deltaY: 3, deltaMode: 1, ctrlKey: false }, 800)).toBe(48);
    expect(wheelPixels({ deltaY: 1, deltaMode: 2, ctrlKey: false }, 800)).toBe(150);
    expect(wheelPixels({ deltaY: -10, deltaMode: 0, ctrlKey: true }, 800)).toBe(-40);
    expect(wheelPixels({ deltaY: -1000, deltaMode: 0, ctrlKey: false }, 800)).toBe(-150);
  });

  it("scrolling up zooms in, and a notch both ways cancels", () => {
    expect(wheelScale(-100)).toBeLessThan(1);
    expect(wheelScale(100)).toBeGreaterThan(1);
    expect(wheelScale(-100) * wheelScale(100)).toBeCloseTo(1);
  });
});

describe("pivotShift", () => {
  /** OrbitControls' turn: the camera rotated about the target. */
  function orbit(pos: Vector3, target: Vector3, q: Quaternion, turn: Quaternion) {
    return {
      pos: pos.clone().sub(target).applyQuaternion(turn).add(target),
      q: q.clone().premultiply(turn),
    };
  }

  it("moves the turn onto the pivot: the pivot stays where the camera sees it", () => {
    const pos = new Vector3(4, 6, 8);
    const target = new Vector3(0, 0, 0);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.3);
    const pivot = new Vector3(2, 1, -1);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7);
    const after = orbit(pos, target, q, turn);
    const shift = pivotShift(pivot, target, q, after.q);
    const pos2 = after.pos.clone().add(shift);
    // the same as turning about the pivot
    const expected = pos.clone().sub(pivot).applyQuaternion(turn).add(pivot);
    expect(pos2.distanceTo(expected)).toBeLessThan(1e-9);
    // in the camera's own frame the pivot has not moved
    const seen = (p: Vector3, c: Vector3, cq: Quaternion) => p.clone().sub(c).applyQuaternion(cq.clone().invert());
    expect(seen(pivot, pos2, after.q).distanceTo(seen(pivot, pos, q))).toBeLessThan(1e-9);
  });

  it("no turn (a pan or a zoom), no shift", () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.4);
    expect(pivotShift(new Vector3(5, 5, 5), new Vector3(), q, q).length()).toBeLessThan(1e-12);
  });
});
