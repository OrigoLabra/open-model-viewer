/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The camera's arithmetic, free of the renderer and the DOM so it can be tested on its own: the ray to the model under
// the cursor, one wheel step of zoom toward it, and the shift that turns an orbit about the target into one about the
// point under the cursor.
import { type Box3, Quaternion, type Ray, Vector3 } from "three";

/** Triangles as index and position arrays. */
export interface RayMesh {
  ind: ArrayLike<number>;
  pos: ArrayLike<number>;
}

/**
 * An element as the ray sees it: its box, its triangles in merged meshes, and its occurrences of repeated geometry
 * (a template's triangles placed by a matrix: three's column-major Matrix4 elements).
 */
export interface RayElement {
  box: Box3;
  parts: readonly { chunk: RayMesh; i0: number; in: number }[];
  placed?: readonly { template: RayMesh; matrix: ArrayLike<number> }[];
}

export interface RayHit {
  id: number;
  /** Along the ray, from its origin. */
  distance: number;
  point: Vector3;
  /** The face's normal there (unit), on the side the ray comes from. */
  normal: Vector3;
}

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _p = new Vector3();
const _v = new Vector3();

/**
 * The nearest triangle the ray meets, and its element. Elements whose box the ray misses cost one box test; the others
 * are tried nearest box first, and the search stops once a hit is nearer than the next box. No acceleration structure
 * is built, so this costs no memory; the boxes the view keeps anyway do the culling. `skip` leaves elements out (the
 * hidden ones), and hits nearer than `near` (in front of the near plane, so not drawn) or farther than `far` do not count.
 */
export function raycastElements(
  ray: Ray,
  elements: Iterable<[number, RayElement]>,
  skip: (id: number) => boolean,
  near = 0,
  far = Number.POSITIVE_INFINITY,
): RayHit | null {
  const boxes: { d: number; id: number; e: RayElement }[] = [];
  for (const [id, e] of elements) {
    if (skip(id) || !ray.intersectBox(e.box, _p)) continue;
    boxes.push({ d: _p.distanceTo(ray.origin), id, e });
  }
  boxes.sort((x, y) => x.d - y.d);
  let best: RayHit | null = null;
  for (const { d, id, e } of boxes) {
    if (best && d > best.distance) break;
    for (const part of e.parts) best = nearest(ray, id, part.chunk, part.i0, part.in, undefined, near, far, best);
    for (const p of e.placed ?? [])
      best = nearest(ray, id, p.template, 0, p.template.ind.length, p.matrix, near, far, best);
  }
  return best;
}

/** The nearer of `best` and the nearest of triangles `i0`… (`n` indexes) of a mesh, placed by `m` if given. */
function nearest(
  ray: Ray,
  id: number,
  mesh: RayMesh,
  i0: number,
  n: number,
  m: ArrayLike<number> | undefined,
  near: number,
  far: number,
  best: RayHit | null,
): RayHit | null {
  const { ind, pos } = mesh;
  for (let k = i0, end = i0 + n; k < end; k += 3) {
    vertex(_a, pos, ind[k] * 3, m);
    vertex(_b, pos, ind[k + 1] * 3, m);
    vertex(_c, pos, ind[k + 2] * 3, m);
    // double-sided, as drawn
    if (!ray.intersectTriangle(_a, _b, _c, false, _p)) continue;
    const t = _p.distanceTo(ray.origin);
    if (t < near || t > far || (best && t >= best.distance)) continue;
    const normal = new Vector3().subVectors(_b, _a).cross(_v.subVectors(_c, _a)).normalize();
    if (normal.dot(ray.direction) > 0) normal.negate();
    best = { id, distance: t, point: _p.clone(), normal };
  }
  return best;
}

/** Vertex `i` (its first component's index) of a position array, placed by column-major matrix `m` if given. */
function vertex(out: Vector3, pos: ArrayLike<number>, i: number, m?: ArrayLike<number>): void {
  const x = pos[i];
  const y = pos[i + 1];
  const z = pos[i + 2];
  if (!m) out.set(x, y, z);
  else
    out.set(
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    );
}

/** A camera pose: where it is and the point it looks at (OrbitControls' target). */
export interface Pose {
  position: Vector3;
  target: Vector3;
}

export interface ZoomLimits {
  /** Closest the camera comes to a surface under the cursor. */
  standoff: number;
  /** Least distance to the target in empty space: below it the camera keeps moving forward at this pace. */
  floor: number;
}

/**
 * One wheel step, toward (scale < 1) or away from (scale > 1) the cursor, as a new pose. The camera moves along the
 * cursor's ray `dir` (unit, from the camera), so the point under the cursor stays under it, and the view's direction
 * does not change. The step is a share of the distance:
 *
 * - With a surface under the cursor (`hit`, its distance along the ray), to that surface. Zooming in comes ever closer
 *   but stops at `standoff`, never through it.
 * - In empty space, to the target's plane. Below `floor` the target is pushed ahead, so the camera never stalls.
 *
 * The target is put back on the view's axis at the depth the camera zoomed to: orbit, pan and the next step then scale
 * with what the user is looking at, not with a point far behind.
 */
export function zoomStep(pose: Pose, dir: Vector3, hit: number | null, scale: number, limits: ZoomLimits): Pose {
  const forward = new Vector3().subVectors(pose.target, pose.position);
  const d = forward.length();
  forward.divideScalar(d || 1);
  const cos = Math.max(dir.dot(forward), 0.05); // the cursor's ray is never far off the axis
  let move: number;
  let depth: number;
  if (hit != null) {
    let next = hit * scale;
    if (scale < 1) next = Math.min(hit, Math.max(next, limits.standoff));
    move = hit - next;
    depth = next * cos;
  } else {
    move = (d / cos) * (1 - scale);
    depth = Math.max(d * scale, limits.floor);
  }
  const position = pose.position.clone().addScaledVector(dir, move);
  const target = position.clone().addScaledVector(forward, Math.max(depth, limits.standoff));
  return { position, target };
}

/** A wheel event's travel in pixels: lines and pages counted as pixels, a pinch (Ctrl) faster, one step capped. */
export function wheelPixels(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }, pagePx: number): number {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pagePx : 1;
  const px = e.deltaY * unit * (e.ctrlKey ? 4 : 1);
  return Math.max(-150, Math.min(150, px));
}

/** The scale of a wheel step: a notch (100 px) brings the camera about 18 % closer; the opposite notch undoes it. */
export function wheelScale(px: number): number {
  return Math.exp(px * 0.002);
}

const _q = new Quaternion();

/**
 * OrbitControls turns the camera about its target; this is the shift (added to both the camera and the target) that
 * makes the same turn one about `pivot` instead. `before` and `after` are the camera's orientation around the turn and
 * `target` the target before it. The view turns the same; only its centre of rotation moves.
 */
export function pivotShift(
  pivot: Vector3,
  target: Vector3,
  before: Quaternion,
  after: Quaternion,
  out = new Vector3(),
): Vector3 {
  _q.copy(before).invert().premultiply(after);
  out.subVectors(pivot, target);
  _v.copy(out).applyQuaternion(_q);
  return out.sub(_v);
}
