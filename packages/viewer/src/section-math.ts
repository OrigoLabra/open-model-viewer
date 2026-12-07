/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The section cut's arithmetic, free of the renderer and the DOM: what of a ray, a box or a triangle the planes leave,
// where a face's plane goes, and how far a drag moves it.
import { type Box3, type Ray, Vector3 } from "three";

/** A cutting plane: what is on the side its normal points to is taken away. */
export interface CutPlane {
  /** Unit. */
  normal: Vector3;
  /** A point of the plane: where its handle is. */
  at: Vector3;
}

/** How far a point is from the plane, on the side taken away (negative: on the side kept). */
export const beyond = (p: CutPlane, point: Vector3) =>
  (point.x - p.at.x) * p.normal.x + (point.y - p.at.y) * p.normal.y + (point.z - p.at.z) * p.normal.z;

/** The part of a ray the planes leave, as distances along it; `by`: the plane it comes in through, if any. */
export interface Span {
  near: number;
  far: number;
  by: CutPlane | null;
}

/** What the planes leave of a ray farther than `near`; null: nothing. One stretch: what several planes leave is convex. */
export function keptSpan(ray: Ray, planes: readonly CutPlane[], near: number): Span | null {
  let far = Number.POSITIVE_INFINITY;
  let by: CutPlane | null = null;
  for (const p of planes) {
    const height = beyond(p, ray.origin);
    const climb = p.normal.dot(ray.direction);
    if (Math.abs(climb) < 1e-12) {
      if (height > 0) return null;
      continue;
    }
    const t = -height / climb;
    if (climb > 0) far = Math.min(far, t);
    else if (t > near) {
      near = t;
      by = p;
    }
  }
  return near < far ? { near, far, by } : null;
}

/** What the planes leave of a box, as a box (of a slanting plane's cut, the whole box); null: nothing. */
export function keptBox(box: Box3, planes: readonly CutPlane[]): Box3 | null {
  const out = box.clone();
  for (const p of planes) {
    const n = p.normal;
    const inmost = new Vector3(
      n.x > 0 ? out.min.x : out.max.x,
      n.y > 0 ? out.min.y : out.max.y,
      n.z > 0 ? out.min.z : out.max.z,
    );
    if (beyond(p, inmost) >= 0) return null;
    for (const k of ["x", "y", "z"] as const) {
      if (n[k] > 0.9999) out.max[k] = Math.min(out.max[k], p.at[k]);
      else if (n[k] < -0.9999) out.min[k] = Math.max(out.min[k], p.at[k]);
    }
  }
  return out;
}

/** Whether the plane goes through the box. */
export function crosses(p: CutPlane, box: Box3): boolean {
  const { normal: n, at } = p;
  const { min, max } = box;
  const d =
    n.x * ((min.x + max.x) / 2 - at.x) + n.y * ((min.y + max.y) / 2 - at.y) + n.z * ((min.z + max.z) / 2 - at.z);
  const r = (Math.abs(n.x) * (max.x - min.x) + Math.abs(n.y) * (max.y - min.y) + Math.abs(n.z) * (max.z - min.z)) / 2;
  return Math.abs(d) <= r;
}

/**
 * How far into the solid a picked face's plane goes, in metres. A plane exactly on the face would leave it half drawn,
 * speckled; this little takes the face away and shows the solid cut.
 *
 * The rule and its numbers are IFClite's `facePickInset` (github.com/LTplus-AG/ifc-lite, MPL-2.0,
 * apps/viewer/src/store/slices/sectionFacePick.ts): two steps of its quantized vertices, which our tiles' are near to,
 * or a 65 536th of the coordinates where they are large, and 5 cm at most.
 */
export function faceInset(point: Vector3, bounds: Box3 | null): number {
  let scale = 0;
  for (const v of bounds ? [point, bounds.min, bounds.max] : [point])
    scale = Math.max(scale, Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
  return Math.min(0.05, Math.max(2 ** -9, scale * 2 ** -16));
}

/** A face at most this far from level (a cosine, 6°: the fall of a floor or a flat roof) is cut level. */
const LEVEL = Math.cos((6 * Math.PI) / 180);
/** A plane seen this much from behind (a cosine) is turned round. */
const BEHIND = -0.34;

/**
 * The way a cut at a face goes: level at a level face, upright at any other, so a sloping roof is cut straight down,
 * across its slope. `toViewer`: what is taken away is on the viewer's side (the slope may fall away from there).
 */
export function straightCut(normal: Vector3, toViewer: Vector3): Vector3 {
  if (Math.abs(normal.y) >= LEVEL) return new Vector3(0, Math.sign(normal.y), 0);
  const n = new Vector3(normal.x, 0, normal.z).normalize();
  return n.dot(toViewer) < BEHIND * toViewer.length() ? n.negate() : n;
}

/** Two directions in a plane: with its normal (u × v = n) they make a right-handed frame; `u` is level. */
export function planeAxes(n: Vector3): [u: Vector3, v: Vector3] {
  const u = Math.hypot(n.x, n.z) < 1e-6 ? new Vector3(1, 0, 0) : new Vector3(n.z, 0, -n.x).normalize();
  return [u, new Vector3().crossVectors(n, u)];
}

/** A plane's normal seen on the screen: how many pixels one metre along it is, and one metre across the view there. */
export interface Along {
  x: number;
  y: number;
  perMetre: number;
  /** The normal points to the viewer. */
  facing: boolean;
}

/** Below this share of its length the normal is seen too much end on to be dragged along. */
const END_ON = 0.34;

/** The direction a plane is dragged in on the screen; seen end on, down brings it to the viewer. */
export function dragDirection(a: Along): { x: number; y: number } {
  const len = Math.hypot(a.x, a.y);
  if (len < END_ON * a.perMetre) return { x: 0, y: a.facing ? 1 : -1 };
  return { x: a.x / len, y: a.y / len };
}

/** How many metres along its normal a drag moves the plane. */
export function dragMetres(dx: number, dy: number, a: Along): number {
  const d = dragDirection(a);
  const len = Math.hypot(a.x, a.y);
  return (dx * d.x + dy * d.y) / (len < END_ON * a.perMetre ? a.perMetre : len);
}

/** Triangles to cut: part of a mesh, placed by a column-major matrix if it has one. */
export interface CutMesh {
  pos: ArrayLike<number>;
  /** Numbers a vertex in `pos`: the first three are its place. */
  stride: number;
  ind: ArrayLike<number>;
  i0: number;
  in: number;
  matrix: ArrayLike<number> | null;
}

/** The triangles the plane meets, placed: nine numbers each. Most of a mesh is left after three products a vertex. */
export function trianglesOn(p: CutPlane, mesh: CutMesh): Float32Array {
  const { pos, stride, ind, matrix: m } = mesh;
  // the plane in the mesh's own frame: a·x + b·y + c·z + d
  const { x: nx, y: ny, z: nz } = p.normal;
  const w = -p.normal.dot(p.at);
  const a = m ? m[0] * nx + m[1] * ny + m[2] * nz : nx;
  const b = m ? m[4] * nx + m[5] * ny + m[6] * nz : ny;
  const c = m ? m[8] * nx + m[9] * ny + m[10] * nz : nz;
  const d = m ? m[12] * nx + m[13] * ny + m[14] * nz + w : w;
  const slack = 1e-4;
  const hits: number[] = [];
  for (let k = mesh.i0, end = k + mesh.in; k < end; k += 3) {
    const i = ind[k] * stride;
    const j = ind[k + 1] * stride;
    const l = ind[k + 2] * stride;
    const s = a * pos[i] + b * pos[i + 1] + c * pos[i + 2] + d;
    const t = a * pos[j] + b * pos[j + 1] + c * pos[j + 2] + d;
    const u = a * pos[l] + b * pos[l + 1] + c * pos[l + 2] + d;
    if (s > slack && t > slack && u > slack) continue;
    if (s < -slack && t < -slack && u < -slack) continue;
    hits.push(i, j, l);
  }
  const out = new Float32Array(hits.length * 3);
  hits.forEach((v, n) => {
    const x = pos[v];
    const y = pos[v + 1];
    const z = pos[v + 2];
    out[n * 3] = m ? m[0] * x + m[4] * y + m[8] * z + m[12] : x;
    out[n * 3 + 1] = m ? m[1] * x + m[5] * y + m[9] * z + m[13] : y;
    out[n * 3 + 2] = m ? m[2] * x + m[6] * y + m[10] * z + m[14] : z;
  });
  return out;
}
