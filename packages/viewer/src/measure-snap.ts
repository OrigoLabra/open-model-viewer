/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Finds the corner or the edge near a point of an element. IFClite does it (`SnapDetector` of @ifc-lite/renderer: the
// model's edges from the triangles, and the outline of a section cut); here it gets the element's triangles from the
// view. Loaded with the first point measured.
import { SnapDetector } from "@ifc-lite/renderer/core";
import { Matrix4, Vector3 } from "three";
import type { RayHit } from "./camera.ts";
import { CORNER_PX, type MeasureView, type Spot } from "./measure.ts";
import { beyond, type CutMesh } from "./section-math.ts";

/** An edge catches a point a triple of this away (IFClite's own multiple), in pixels. */
const SNAP_PX = 4;
/** Whose corners are looked at: what is seen this many pixels from the pointer. */
const AROUND_PX = 16;
const AROUND = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
/** Elements whose edges are kept. */
const KEEP = 64;
/** A frame's share for finding a large element's edges. */
const BUDGET_MS = 8;

/** Corners tried for being in sight. */
const TRIES = 4;

const _p = new Vector3();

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

  /** What is caught at a point; `beside`: also a corner of the elements beside the one it is on, which takes more picks. */
  async snap(hit: RayHit, beside = true): Promise<Spot> {
    const own = await this.under(hit);
    return own.on === "corner" || !beside ? own : ((await this.beside(hit)) ?? own);
  }

  /** What is caught of the element under the pointer. */
  private async under({ id, point, normal, distance }: RayHit): Promise<Spot> {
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

  /** The corner nearest the pointer on the screen, also of another element: the pointer is just past its edge. */
  private async beside({ id, point, normal, distance }: RayHit): Promise<Spot | null> {
    const { camera, host } = this.view;
    const { left, top, width, height } = host.getBoundingClientRect();
    const toScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const page = (p: { x: number; y: number; z: number }) => {
      const { x, y, z } = _p.set(p.x, p.y, p.z).applyMatrix4(toScreen);
      return { x: left + ((1 + x) / 2) * width, y: top + ((1 - y) / 2) * height, z };
    };
    const at = page(point);
    const seen = await Promise.all(AROUND.map(([x, y]) => this.view.hit(at.x + x * AROUND_PX, at.y + y * AROUND_PX)));
    const slack = 0.005 + 0.001 * distance;
    const planes = this.view.planes();
    const corners: { spot: Spot; px: number; x: number; y: number; far: number }[] = [];
    for (const other of new Set([id, ...seen.flatMap((s) => s?.id ?? [])]))
      for (const e of this.detector.getGeometryCache(await this.mesh(other)).edges)
        for (const { point: c, valence } of [
          { point: e.v0, valence: e.v0Valence },
          { point: e.v1, valence: e.v1Valence },
          ...e.junctions,
        ]) {
          if (valence < 2) continue; // a place along a straight edge
          const { x, y, z } = page(c);
          const px = Math.hypot(x - at.x, y - at.y);
          if (!(px <= CORNER_PX) || z > 1) continue;
          const corner = new Vector3(c.x, c.y, c.z);
          // behind what the pointer is on, or cut away
          if (normal.dot(_p.subVectors(corner, point)) < -slack || planes.some((p) => beyond(p, corner) > slack))
            continue;
          const far = corner.distanceTo(camera.position);
          corners.push({ spot: { id: other, point: corner, on: "corner" }, px, x, y, far });
        }
    // of those in one place on the screen, the one in front
    corners.sort((a, b) => Math.round(a.px) - Math.round(b.px) || a.far - b.far);
    for (const { spot, x, y, far } of corners.slice(0, TRIES)) {
      const hit = await this.view.hit(x, y);
      if (!hit || hit.distance > far - slack) return spot;
    }
    return null;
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
