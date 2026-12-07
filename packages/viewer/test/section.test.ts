/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Box3, BoxGeometry, Matrix4, Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { type CapPart, cutter } from "../src/section-caps.ts";
import {
  type CutPlane,
  crosses,
  dragDirection,
  dragMetres,
  faceInset,
  keptBox,
  keptSpan,
  planeAxes,
  straightCut,
  trianglesOn,
} from "../src/section-math.ts";

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const plane = (normal: Vector3, at: Vector3): CutPlane => ({ normal: normal.normalize(), at });
/** Takes away what is above a height. */
const above = (y: number) => plane(v(0, 1, 0), v(0, y, 0));
const box = (a: number, b: number) => new Box3(v(a, a, a), v(b, b, b));

describe("what the planes leave of a ray", () => {
  const down = new Ray(v(0, 10, 0), v(0, -1, 0));
  const up = new Ray(v(0, 0, 0), v(0, 1, 0));

  it("is all of it without planes", () => {
    expect(keptSpan(down, [], 0.1)).toEqual({ near: 0.1, far: Number.POSITIVE_INFINITY, by: null });
  });

  it("starts at the plane it comes in through, and ends at the one it goes out through", () => {
    const p = above(4);
    expect(keptSpan(down, [p], 0.1)).toEqual({ near: 6, far: Number.POSITIVE_INFINITY, by: p });
    expect(keptSpan(up, [p], 0.1)).toEqual({ near: 0.1, far: 4, by: null });
    const floor = plane(v(0, -1, 0), v(0, 1, 0)); // what is below 1 m
    expect(keptSpan(down, [floor, p], 0.1)).toEqual({ near: 6, far: 9, by: p });
  });

  it("is nothing where the planes leave nothing", () => {
    const level = new Ray(v(0, 10, 0), v(1, 0, 0));
    expect(keptSpan(level, [above(4)], 0.1)).toBeNull();
    expect(keptSpan(level, [above(14)], 0.1)?.by).toBeNull();
    expect(keptSpan(down, [above(4), plane(v(0, -1, 0), v(0, 6, 0))], 0.1)).toBeNull();
  });
});

describe("what the planes leave of a box", () => {
  it("is cut by a plane along the axes, and gone when it is all beyond one", () => {
    expect(keptBox(box(0, 10), [above(4)])).toEqual(new Box3(v(0, 0, 0), v(10, 4, 10)));
    expect(keptBox(box(0, 10), [plane(v(-1, 0, 0), v(3, 0, 0))])).toEqual(new Box3(v(3, 0, 0), v(10, 10, 10)));
    expect(keptBox(box(0, 10), [above(-1)])).toBeNull();
    expect(keptBox(box(0, 10), [])).toEqual(box(0, 10));
  });

  it("is the whole box when a slanting plane goes through it", () => {
    const slanting = (d: number) => plane(v(1, 1, 0), v(d, d, 0));
    expect(keptBox(box(0, 10), [slanting(5)])).toEqual(box(0, 10));
    expect(keptBox(box(0, 10), [slanting(-1)])).toBeNull();
  });

  it("knows whether a plane goes through it", () => {
    expect(crosses(above(4), box(0, 10))).toBe(true);
    expect(crosses(above(11), box(0, 10))).toBe(false);
    expect(crosses(plane(v(1, 1, 1), v(9, 9, 9)), box(0, 10))).toBe(true);
    expect(crosses(plane(v(1, 1, 1), v(11, 11, 11)), box(0, 10))).toBe(false);
  });
});

describe("a picked face's plane", () => {
  it("goes a hair into the solid, more where coordinates are large, never far", () => {
    expect(faceInset(v(1, 2, 3), box(0, 10))).toBe(2 ** -9);
    expect(faceInset(v(1, 2, 3), box(0, 1000))).toBeCloseTo(0.0153, 4);
    expect(faceInset(v(1, 2, 3), box(0, 1e7))).toBe(0.05);
  });

  it("is level at a level face and upright at any other, a sloping roof's too", () => {
    const front = v(0, 5, 20); // where the viewer is from the face
    const slope = (degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      return v(0, Math.cos(a), Math.sin(a));
    };
    expect(straightCut(v(0, -1, 0), front)).toEqual(v(0, -1, 0));
    expect(straightCut(slope(3), front)).toEqual(v(0, 1, 0)); // a flat roof's fall
    for (const roof of [slope(8), slope(30), slope(89.9)])
      expect(straightCut(roof, front).distanceTo(v(0, 0, 1))).toBeCloseTo(0);
    const wall = v(0.6, 0, 0.8);
    expect(straightCut(wall, front).distanceTo(wall)).toBeCloseTo(0);
  });

  it("takes away the viewer's side where a roof slopes away from the viewer", () => {
    const roof = v(0, 0.8, 0.6);
    expect(straightCut(roof, v(0, 20, -20)).z).toBeCloseTo(-1);
    expect(straightCut(roof, v(0, 20, -2)).z).toBeCloseTo(1); // seen from above: the slope's lower side
  });

  it("has two directions that make a right-handed frame with its normal", () => {
    for (const n of [v(0, 1, 0), v(0, -1, 0), v(1, 0, 0), v(0.3, -0.5, 0.8).normalize()]) {
      const [a, b] = planeAxes(n);
      expect(a.y).toBeCloseTo(0);
      expect(a.length()).toBeCloseTo(1);
      expect(a.clone().cross(b).distanceTo(n)).toBeCloseTo(0);
    }
  });
});

describe("dragging a plane", () => {
  it("follows the pointer along the normal, as it is seen", () => {
    const seen = { x: 60, y: -80, perMetre: 120, facing: true }; // 100 pixels a metre, up and to the right
    expect(dragMetres(60, -80, seen)).toBeCloseTo(1);
    expect(dragMetres(-30, 40, seen)).toBeCloseTo(-0.5);
    expect(dragMetres(80, 60, seen)).toBeCloseTo(0); // across it
  });

  it("seen end on, down brings the plane to the viewer whichever side it takes away", () => {
    const facing = { x: 1, y: 2, perMetre: 100, facing: true };
    expect(dragDirection(facing)).toEqual({ x: 0, y: 1 });
    expect(dragMetres(0, 50, facing)).toBeCloseTo(0.5); // the normal points to the viewer
    expect(dragMetres(0, 50, { ...facing, facing: false })).toBeCloseTo(-0.5);
  });
});

/** A box's triangles, `size` wide, its middle at `at`. */
function solid(size: number, at: Vector3, rgb: [number, number, number] = [1, 0.5, 0]): CapPart {
  const g = new BoxGeometry(size, size, size).translate(at.x, at.y, at.z);
  const ind = g.getIndex()?.array ?? [];
  return { pos: g.getAttribute("position").array, stride: 3, ind, i0: 0, in: ind.length, matrix: null, rgb };
}

describe("the cut surfaces", () => {
  const area = (pieces: { area: number }[]) => pieces.reduce((s, p) => s + p.area, 0);

  it("are found from the triangles the plane meets only", () => {
    expect(trianglesOn(above(0.2), solid(1, v(0, 0, 0))).length).toBe(8 * 9); // a box's four sides
    expect(trianglesOn(above(2), solid(1, v(0, 0, 0))).length).toBe(0);
  });

  it("are where a placed mesh is", () => {
    const part = { ...solid(1, v(0, 0, 0)), matrix: new Matrix4().makeTranslation(5, 7, 0).elements };
    const found = trianglesOn(above(7.2), part);
    expect(found.length).toBe(8 * 9);
    expect(Math.min(...found.filter((_, i) => i % 3 === 0))).toBeCloseTo(4.5);
  });

  it("fill a solid where it is cut, in its own colour, facing the side taken away", () => {
    for (const normal of [v(0, 1, 0), v(0, -1, 0), v(1, 0, 0), v(0, 0, -1)]) {
      const p = plane(normal, normal.clone().multiplyScalar(0.2));
      const [piece, ...rest] = cutter(p)([solid(1, v(0, 0, 0))]);
      expect(rest.length).toBe(0);
      expect(piece.area).toBeCloseTo(1);
      expect(piece.rgb[0]).toBeCloseTo(1);
      expect(piece.rgb[1]).toBeCloseTo(0.5);
      const [a, b, c] = [0, 3, 6].map((i) => v(piece.triangles[i], piece.triangles[i + 1], piece.triangles[i + 2]));
      expect(b.clone().sub(a).cross(c.clone().sub(a)).normalize().distanceTo(p.normal)).toBeCloseTo(0);
      expect(a.dot(p.normal)).toBeCloseTo(0.2);
    }
  });

  it("leave a hole open", () => {
    const inner = solid(0.5, v(0, 0, 0));
    const ind = Array.from(inner.ind).reverse(); // its faces look inward
    const [piece, ...rest] = cutter(above(0.1))([merged(solid(1, v(0, 0, 0)), { ...inner, ind })]);
    expect(rest.length).toBe(0);
    expect(piece.area).toBeCloseTo(1 - 0.25);
  });

  it("are none where the plane does not go", () => {
    expect(area(cutter(above(3))([solid(1, v(0, 0, 0))]))).toBe(0);
  });
});

/** Two meshes as one. */
function merged(a: CapPart, b: CapPart): CapPart {
  const list = (x: ArrayLike<number>) => Array.from(x);
  const ind = [...list(a.ind), ...list(b.ind).map((i) => i + a.pos.length / 3)];
  return { ...a, pos: [...list(a.pos), ...list(b.pos)], ind, in: ind.length };
}
