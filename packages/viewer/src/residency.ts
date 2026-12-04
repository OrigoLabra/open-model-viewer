/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Which geometry tiles a large model keeps in memory: the decision only, no three.js and no I/O, so it is tested on
// its own. The view asks after the camera stops (not every frame) and loads and drops tiles as told.
//
// - The tree of tiles (crates/tiles split.rs) is walked from the root: a node outside the view, or smaller on the
//   screen than `minPx`, is skipped with everything under it.
// - The tiles left are ranked by their size on the screen; the largest are wanted until the budget is spent. Tiles
//   with a selected element are pinned: always wanted, counted first.
// - What is wanted and not in memory is loaded, largest first. Only when that would go over the budget are tiles
//   dropped: the ones not wanted, least recently drawn first, down to `lowWater` of the budget, so a small turn of the
//   camera does not drop and load the same tiles again and again.
//
// The rules follow IFClite's renderer (its residency and contribution culling; github.com/LTplus-AG/ifc-lite,
// MPL-2.0); the numbers are options, never fixed limits.

export interface TileNode {
  /** min x, y, z, max x, y, z (the view's frame). */
  bbox: ArrayLike<number>;
  /** The bytes of the node's tiles together. */
  bytes: number;
  children: readonly number[];
  /** The tile of a leaf, null for an inner node. */
  tile: number | null;
}

export interface CameraView {
  /** projection × view, column-major (three's Matrix4.elements). */
  viewProj: ArrayLike<number>;
  position: readonly [number, number, number];
  /** Vertical angle of view, radians. */
  fovY: number;
  /** The view's height in CSS pixels. */
  height: number;
}

export interface Resident {
  bytes: number;
  /** When it was last drawn (any increasing count: frames, milliseconds). */
  lastUsed: number;
}

export interface ResidencyOptions {
  /** Bytes the tiles may take together. */
  budget: number;
  /** A node smaller than this on the screen (pixels) is not drawn: 2 while the camera moves, 0.5 at rest. */
  minPx?: number;
  /** A tile smaller than this on the screen draws its LOD triangles. */
  lodPx?: number;
  /** Dropping stops at this share of the budget. */
  lowWater?: number;
}

export interface WantedTile {
  tile: number;
  /** Its size on the screen (pixels; Infinity with the camera inside it). */
  px: number;
  lod: boolean;
}

export interface ResidencyPlan {
  /** Wanted tiles, largest on the screen first. */
  wanted: WantedTile[];
  /** Tiles to load, in that order. */
  load: number[];
  /** Tiles to drop. */
  evict: number[];
}

/** The planes of the view's frustum (a, b, c, d: inside when a·x + b·y + c·z + d ≥ 0). */
export function frustumPlanes(m: ArrayLike<number>): number[][] {
  const row = (i: number) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const [r0, r1, r2, r3] = [row(0), row(1), row(2), row(3)];
  const add = (a: number[], b: number[], s: number) => a.map((v, k) => v + s * b[k]);
  // near as r3 + r2 also holds WebGPU's 0–1 depth (a little more than needed there, never less)
  return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), add(r3, r2, 1), add(r3, r2, -1)];
}

/** Whether a box is at least partly inside the frustum (conservative: a box near a corner may count as inside). */
export function boxInFrustum(planes: number[][], b: ArrayLike<number>): boolean {
  for (const [a, bb, c, d] of planes) {
    // the box's corner farthest along the plane's normal
    const x = a >= 0 ? b[3] : b[0];
    const y = bb >= 0 ? b[4] : b[1];
    const z = c >= 0 ? b[5] : b[2];
    if (a * x + bb * y + c * z + d < 0) return false;
  }
  return true;
}

/** A box's size on the screen in pixels: its bounding sphere's projected diameter (Infinity from inside it). */
export function projectedPx(b: ArrayLike<number>, cam: CameraView): number {
  const r = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2;
  const d = Math.hypot(
    (b[0] + b[3]) / 2 - cam.position[0],
    (b[1] + b[4]) / 2 - cam.position[1],
    (b[2] + b[5]) / 2 - cam.position[2],
  );
  if (d <= r) return Number.POSITIVE_INFINITY;
  return (r / (d * Math.tan(cam.fovY / 2))) * cam.height;
}

/** What to load and what to drop for the camera's view (see the top of this file). */
export function planResidency(
  nodes: readonly TileNode[],
  cam: CameraView,
  resident: ReadonlyMap<number, Resident>,
  pinned: ReadonlySet<number>,
  opts: ResidencyOptions,
): ResidencyPlan {
  const minPx = opts.minPx ?? 0.5;
  const lodPx = opts.lodPx ?? 48;
  const lowWater = opts.lowWater ?? 0.9;
  const planes = frustumPlanes(cam.viewProj);
  const seen: WantedTile[] = [];
  const tileBytes = new Map<number, number>();
  const stack = nodes.length ? [0] : [];
  while (stack.length) {
    const n = nodes[stack.pop() as number];
    if (!boxInFrustum(planes, n.bbox)) continue;
    const px = projectedPx(n.bbox, cam);
    if (px < minPx) continue;
    if (n.tile !== null) {
      seen.push({ tile: n.tile, px, lod: px < lodPx });
      tileBytes.set(n.tile, n.bytes);
    } else stack.push(...n.children);
  }
  // a pinned tile anywhere (even out of view) is wanted, before all others
  for (const n of nodes)
    if (n.tile !== null && pinned.has(n.tile) && !tileBytes.has(n.tile)) {
      seen.push({ tile: n.tile, px: 0, lod: false });
      tileBytes.set(n.tile, n.bytes);
    }
  seen.sort((a, b) => Number(pinned.has(b.tile)) - Number(pinned.has(a.tile)) || b.px - a.px || a.tile - b.tile);
  const wanted: WantedTile[] = [];
  let spent = 0;
  for (const w of seen) {
    const bytes = tileBytes.get(w.tile) ?? 0;
    if (spent + bytes > opts.budget && !pinned.has(w.tile)) continue;
    spent += bytes;
    wanted.push(w);
  }
  const want = new Set(wanted.map((w) => w.tile));
  const load = wanted.filter((w) => !resident.has(w.tile)).map((w) => w.tile);
  let total = 0;
  for (const r of resident.values()) total += r.bytes;
  for (const t of load) total += tileBytes.get(t) ?? 0;
  const evict: number[] = [];
  if (total > opts.budget) {
    const drop = [...resident]
      .filter(([t]) => !want.has(t) && !pinned.has(t))
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed || a[0] - b[0]);
    for (const [t, r] of drop) {
      if (total <= opts.budget * lowWater) break;
      evict.push(t);
      total -= r.bytes;
    }
  }
  return { wanted, load, evict };
}
