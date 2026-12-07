/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Finds the corner or the edge near a point of an element. IFClite does it (`SnapDetector` of @ifc-lite/renderer: the
// model's edges from the triangles, and the outline of a section cut); here it gets the element's triangles from the
// view. Loaded with the first point measured.
import { SnapDetector } from "@ifc-lite/renderer/core";
import { Vector3 } from "three";
import type { RayHit } from "./camera.ts";
import type { MeasureView, Spot } from "./measure.ts";
import type { CutMesh } from "./section-math.ts";

/** An edge catches a point a triple of this away (IFClite's own multiple), in pixels. */
const SNAP_PX = 4;
/** A corner catches a point on its edge this many pixels away. */
const CORNER_PX = 12;
/** Elements whose edges are kept. */
const KEEP = 64;
/** A frame's share for finding a large element's edges. */
const BUDGET_MS = 8;

type Mesh = Parameters<SnapDetector["getGeometryCache"]>[0];

export class Snapper {
  private detector = new SnapDetector();
  private meshes = new Map<number, Promise<Mesh>>();

  constructor(private view: MeasureView) {}

  /** The elements' triangles changed. */
  forget(): void {
    this.meshes.clear();
    this.detector.clearCache();
  }

  async snap({ id, point, normal, distance }: RayHit): Promise<Spot> {
    const face: Spot = { id, point, on: "face" };
    const mesh = await this.mesh(id);
    const { camera, host } = this.view;
    const eye = camera.position;
    const clip = this.view.planes().map((p) => ({
      normal: [p.normal.x, p.normal.y, p.normal.z] as [number, number, number],
      distance: p.normal.dot(p.at),
      flipped: false,
    }));
    const { snapTarget: found } = this.detector.detectMagneticSnap(
      { origin: eye, direction: point.clone().sub(eye).normalize() },
      [mesh],
      {
        point,
        normal,
        distance,
        meshIndex: 0,
        triangleIndex: 0,
        expressId: id,
        barycentricCoord: { u: 0, v: 0, w: 0 },
      },
      { position: eye, fov: (camera.fov * Math.PI) / 180 },
      host.clientHeight,
      { edge: null, meshExpressId: null, lockStrength: 0 },
      { snapToFaces: false, snapToVertices: false, screenSnapRadius: SNAP_PX },
      { extraPlanes: clip },
    );
    if (!found) return face;
    const at = (p: { x: number; y: number; z: number }) => new Vector3(p.x, p.y, p.z);
    if (found.type === "vertex") return { id, point: at(found.position), on: "corner" };
    // IFClite's corners end at a share of their edge, which is little of a short one
    const perPixel = (2 * point.distanceTo(eye) * Math.tan((camera.fov * Math.PI) / 360)) / host.clientHeight;
    const [end] = (found.metadata?.vertices ?? []).map(at).sort((a, b) => a.distanceTo(point) - b.distanceTo(point));
    if (end?.distanceTo(point) < CORNER_PX * perPixel) return { id, point: end, on: "corner" };
    return { id, point: at(found.position), on: "edge" };
  }

  /** An element's triangles, its edges found. */
  private mesh(id: number): Promise<Mesh> {
    let mesh = this.meshes.get(id);
    if (!mesh) {
      if (this.meshes.size >= KEEP) this.forget();
      this.meshes.set(id, (mesh = this.make(id)));
      mesh.catch(() => this.meshes.delete(id));
    }
    return mesh;
  }

  private async make(id: number): Promise<Mesh> {
    const mesh = {
      ...together(await this.view.parts(id)),
      expressId: id,
      occurrenceKey: String(id),
    } as unknown as Mesh;
    const build = this.detector.startGeometryCache(mesh);
    for (let until = performance.now() + BUDGET_MS; !build.step(); )
      if (performance.now() > until) {
        await new Promise((next) => setTimeout(next));
        until = performance.now() + BUDGET_MS;
      }
    build.result(); // kept by the detector
    return mesh;
  }
}

/** An element's parts placed and put together. */
export function together(parts: readonly CutMesh[]): { positions: Float32Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const { pos, stride, ind, i0, in: n, matrix: m } of parts) {
    const known = new Map<number, number>();
    for (let k = i0; k < i0 + n; k++) {
      let v = known.get(ind[k]);
      if (v == null) {
        known.set(ind[k], (v = positions.length / 3));
        const i = ind[k] * stride;
        const p = new Vector3(pos[i], pos[i + 1], pos[i + 2]);
        if (m)
          p.set(
            m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
            m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
            m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
          );
        positions.push(p.x, p.y, p.z);
      }
      indices.push(v);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
