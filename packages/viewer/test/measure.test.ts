/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { BoxGeometry, Matrix4, PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { distances } from "../src/measure.ts";
import { Snapper } from "../src/measure-snap.ts";
import type { CutMesh, CutPlane } from "../src/section-math.ts";

/** Equal to a hundredth of a millimetre. */
const near = (x: number, y: number, z: number) => ({
  x: expect.closeTo(x, 5),
  y: expect.closeTo(y, 5),
  z: expect.closeTo(z, 5),
});
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** A wall 5 m long, 3 m high and 0.2 m thick, placed by a matrix; its front is at z = 0, its lower left at x, y = 0. */
function wall(m = new Matrix4()): CutMesh {
  const g = new BoxGeometry(5, 3, 0.2).translate(2.5, 1.5, -0.1);
  const ind = (g.index?.array ?? []) as ArrayLike<number>;
  return { pos: g.getAttribute("position").array, stride: 3, ind, i0: 0, in: ind.length, matrix: m.toArray() };
}

/** Snaps a point of the wall's front, seen from ten metres straight ahead of it. */
function pointing(part: CutMesh, planes: CutPlane[] = [], m = new Matrix4()) {
  const camera = new PerspectiveCamera(45, 1);
  const host = { clientHeight: 800 } as HTMLElement; // about a centimetre a pixel
  const snapper = new Snapper({ host, camera, parts: async () => [part], planes: () => planes });
  return (x: number, y: number, z = 0, normal = v(0, 0, 1)) => {
    const point = v(x, y, z).applyMatrix4(m);
    const turned = normal.transformDirection(m);
    camera.position.copy(point).addScaledVector(v(0, 0, 1).transformDirection(m), 10);
    return snapper.snap({ id: 7, point, normal: turned, distance: 10 });
  };
}

describe("the distance between two points", () => {
  it("is told straight, along the ground and up", () => {
    expect(distances(v(1, 10, 1), v(4, 22, 5))).toEqual({ straight: 13, horizontal: 5, vertical: 12 });
    expect(distances(v(0, 3, 0), v(0, 0, 0))).toEqual({ straight: 3, horizontal: 0, vertical: 3 });
  });
});

describe("what a point catches", () => {
  it("is the corner or the edge near it, or the surface; not the line between two triangles", async () => {
    const at = pointing(wall());
    expect(await at(0.05, 2.96)).toMatchObject({ on: "corner", point: near(0, 3, 0) });
    expect(await at(2, 2.95)).toMatchObject({ on: "edge", point: near(2, 3, 0) });
    expect(await at(2.5, 1.5)).toMatchObject({ on: "face", point: near(2.5, 1.5, 0) });
  });

  it("measures a placed, turned wall far from the view's origin to the millimetre", async () => {
    const m = new Matrix4().makeRotationY(0.4).setPosition(800, 40, -600);
    const at = pointing(wall(m), [], m);
    const [a, b] = [await at(0.05, 2.96), await at(4.96, 0.04)];
    expect([a.on, b.on]).toEqual(["corner", "corner"]);
    const d = distances(a.point, b.point);
    expect(d.straight).toBeCloseTo(Math.hypot(5, 3), 3);
    expect(d.horizontal).toBeCloseTo(5, 3);
    expect(d.vertical).toBeCloseTo(3, 3);
  });

  it("is never in what is cut away: the edge of the cut is caught", async () => {
    const at = pointing(wall(), [{ normal: v(0, 1, 0), at: v(0, 1.2, 0) }]);
    expect(await at(0.05, 1.17)).toMatchObject({ on: "corner", point: near(0, 1.2, 0) });
    expect(await at(2, 1.15)).toMatchObject({ on: "edge", point: { x: 2, y: expect.closeTo(1.2, 5) } });
    // on the cut surface itself
    expect(await at(2, 1.2, -0.02, v(0, 1, 0))).toMatchObject({ on: "edge", point: { z: expect.closeTo(0, 5) } });
  });

  it("is found in a geometry tile's quantised triangles", async () => {
    // a 32 m tile: steps of half a millimetre
    const step = 32 / 65535;
    const w = wall();
    const pos = Uint16Array.from({ length: (w.pos.length / 3) * 4 }, (_, i) =>
      i % 4 === 3 ? 0 : Math.round((w.pos[Math.floor(i / 4) * 3 + (i % 4)] + 1) / step),
    );
    const matrix = new Matrix4().makeScale(step, step, step).setPosition(-1, -1, -1).toArray();
    const at = pointing({ ...w, pos, stride: 4, matrix });
    const [a, b] = [await at(0.05, 2.96), await at(0.05, 0.04)];
    expect([a.on, b.on]).toEqual(["corner", "corner"]);
    expect(Math.abs(distances(a.point, b.point).straight - 3)).toBeLessThan(step * 2);
  });
});
