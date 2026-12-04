/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Object3D, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { CUBE_FACES, cubeMatrix, type Dir, FACES, facesOf, viewDirection, zonesOf } from "../src/viewcube.ts";

const all = CUBE_FACES.flatMap((f) => zonesOf(f).map((z) => ({ ...z, face: f })));

describe("view cube zones", () => {
  it("26 directions: 6 faces, 12 edges on two faces each, 8 corners on three", () => {
    const byKey = new Map<string, number>();
    for (const z of all) byKey.set(z.key, (byKey.get(z.key) ?? 0) + 1);
    expect(byKey.size).toBe(26);
    const kinds = { face: 0, edge: 0, corner: 0 };
    for (const z of all) kinds[z.kind]++;
    expect(kinds).toEqual({ face: 6, edge: 24, corner: 24 });
    for (const z of all) expect(byKey.get(z.key)).toBe(z.kind === "face" ? 1 : z.kind === "edge" ? 2 : 3);
  });

  it("each face's middle looks from its normal; its sides and corners from its neighbours too", () => {
    for (const f of CUBE_FACES) {
      const mid = zonesOf(f).find((z) => z.col === 0 && z.row === 0);
      expect(mid?.dir).toEqual(FACES[f].n);
      expect(mid?.kind).toBe("face");
    }
    const front = zonesOf("front");
    const at = (col: number, row: number) => front.find((z) => z.col === col && z.row === row)?.key;
    expect(at(-1, -1)).toBe("-1,1,1"); // top left: left, top, front
    expect(at(1, 1)).toBe("1,-1,1"); // bottom right
    expect(at(0, -1)).toBe("0,1,1"); // top edge
    // the top face seen from above has north (−Z) at its top
    expect(zonesOf("top").find((z) => z.col === 0 && z.row === -1)?.key).toBe("0,1,-1");
  });

  it("every face's right × up is its outward normal (no face is mirrored)", () => {
    for (const f of CUBE_FACES) {
      const { n, right, up } = FACES[f];
      const c = new Vector3(...right).cross(new Vector3(...up));
      expect(c.toArray().map((x) => x + 0)).toEqual([...n].map((x) => x + 0));
    }
  });

  it("names a direction by the faces it touches", () => {
    expect(facesOf([0, 1, 0])).toEqual(["top"]);
    expect(facesOf([1, 0, 1])).toEqual(["front", "right"]);
    expect(facesOf([-1, -1, -1])).toEqual(["back", "left", "bottom"]);
  });
});

describe("view directions", () => {
  it("unit vectors toward the zone; front is +Z, right +X", () => {
    expect(viewDirection([0, 0, 1]).toArray()).toEqual([0, 0, 1]);
    expect(viewDirection([1, 0, 0]).toArray()).toEqual([1, 0, 0]);
    const corner = viewDirection([1, 1, 1]);
    expect(corner.length()).toBeCloseTo(1);
    expect(corner.x).toBeCloseTo(1 / Math.sqrt(3));
  });

  it("straight down is tipped a hair to the south, so north is up in a plan", () => {
    const top = viewDirection([0, 1, 0]);
    expect(top.length()).toBeCloseTo(1);
    expect(top.y).toBeGreaterThan(0.999);
    expect(top.z).toBeGreaterThan(0);
    expect(top.x).toBe(0);
    expect(viewDirection([0, -1, 0]).z).toBeGreaterThan(0);
  });
});

/** The camera's orientation looking from a direction at the origin, as the view's controls set it. */
function looking(d: Dir): Object3D {
  const cam = new Object3D();
  cam.position.copy(viewDirection(d).multiplyScalar(10));
  // a camera looks down its −Z: Object3D.lookAt aims +Z, so aim it away
  cam.lookAt(cam.position.clone().multiplyScalar(2));
  return cam;
}

/** A CSS point (Y down) through a matrix3d string. */
function apply(m: string, p: [number, number, number]): number[] {
  const e = m.slice(9, -1).split(",").map(Number);
  return [0, 1, 2].map((r) => e[r] * p[0] + e[4 + r] * p[1] + e[8 + r] * p[2]);
}

describe("cube orientation", () => {
  it("the face the camera looks from faces the screen, its top up", () => {
    for (const f of CUBE_FACES) {
      const m = cubeMatrix(looking(FACES[f].n).quaternion);
      // the face's normal in CSS (Y flipped) turns toward the viewer (+Z in CSS)
      const n = FACES[f].n;
      const toward = apply(m, [n[0], -n[1], n[2]]);
      expect(toward[2], f).toBeCloseTo(1, 2);
      if (f === "top" || f === "bottom") continue;
      // its up (world +Y) is the screen's up (CSS −Y)
      expect(apply(m, [0, -1, 0])[1], f).toBeCloseTo(-1, 2);
    }
  });

  it("from above, north (−Z) is at the top of the screen", () => {
    const m = cubeMatrix(looking([0, 1, 0]).quaternion);
    expect(apply(m, [0, 0, -1])[1]).toBeCloseTo(-1, 2);
  });

  it("a front view is the identity", () => {
    expect(cubeMatrix(looking([0, 0, 1]).quaternion)).toBe("matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)");
  });
});
