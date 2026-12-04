/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What of a geometry tile is drawn: its elements too small on the screen to matter are left out (contribution
// culling), at rest those under half a pixel, while the camera moves those under two and more until the frame's
// triangles are within a budget – a moving picture needs to be quick, not complete; the full one follows when the
// camera stops. The rules and numbers follow IFClite's renderer (its contribution culling; github.com/LTplus-AG/
// ifc-lite, MPL-2.0); the numbers are settings, never fixed limits.
//
// A tile keeps its elements largest first (crates/native-engine tiles.rs), so leaving out the small ones is drawing
// only the first of its indexes: one binary search a tile and transparency, nothing per element and no index rewrite.
// Pure arithmetic, no three.js: tested on its own.

/** How much of the model is drawn (the defaults of the user's settings; sizes in CSS pixels). */
export interface Culling {
  /** At rest, elements whose box spans fewer pixels than this are left out. */
  stillPx: number;
  /** While the camera moves: the same, larger. */
  movingPx: number;
  /** While the camera moves, at most this many triangles a frame: smaller elements go first (0: no budget). */
  movingTriangles: number;
  /** The camera counts as moving until it has been still this many milliseconds. */
  settleMs: number;
}

export const CULLING_DEFAULTS: Culling = {
  stillPx: 0.5,
  movingPx: 2,
  movingTriangles: 4_000_000,
  settleMs: 150,
};

/** A culling from loose input (the user's stored settings): what is missing or invalid keeps the default. */
export function cullingFrom(input: Partial<Culling> | null | undefined, base: Culling = CULLING_DEFAULTS): Culling {
  const out = { ...base };
  for (const k of Object.keys(base) as (keyof Culling)[]) {
    const v = Number(input?.[k]);
    if (input?.[k] != null && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  return out;
}

/**
 * One mesh's elements in their index order (largest first): where each one's indexes end, and the largest element
 * from it on (so the order need not be strictly by size: an element joined from several meshes may be larger than
 * the one before it).
 */
export interface SizeOrder {
  ends: Uint32Array;
  reach: Float32Array;
}

/** The size order of a mesh's elements: their index ranges (in index order) and sizes (box diagonals, metres). */
export function sizeOrder(parts: readonly { i0: number; in: number; size: number }[]): SizeOrder {
  const n = parts.length;
  const ends = new Uint32Array(n);
  const reach = new Float32Array(n);
  let max = 0;
  for (let k = n - 1; k >= 0; k--) {
    ends[k] = parts[k].i0 + parts[k].in;
    max = Math.max(max, parts[k].size);
    reach[k] = max;
  }
  return { ends, reach };
}

/** How many of the mesh's indexes to draw so that every element of at least `minSize` metres is in. */
export function indexesFor(o: SizeOrder, minSize: number): number {
  // the first element from which on nothing reaches minSize
  let lo = 0;
  let hi = o.reach.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (o.reach[mid] >= minSize) lo = mid + 1;
    else hi = mid;
  }
  return lo ? o.ends[lo - 1] : 0;
}

/** A tile as the culling sees it: its meshes' size orders, and how far its box is from the camera (0: inside). */
export interface CullTile {
  orders: readonly SizeOrder[];
  distance: number;
  /** In the view's frustum: only those count against the budget. */
  inView: boolean;
}

export interface CullPlan {
  /** Indexes to draw, per tile and mesh. */
  counts: number[][];
  /** The pixel size the plan left out below. */
  px: number;
  /** Triangles drawn (tiles in view). */
  triangles: number;
}

/**
 * What to draw of every tile: elements under `px` pixels are left out (`focal`: pixels per metre at a distance of
 * one metre). With a `budget` (triangles), the pixel size grows by half again until the tiles in view fit it.
 */
export function planCull(tiles: readonly CullTile[], focal: number, px: number, budget = 0): CullPlan {
  let size = px;
  for (let round = 0; ; round++) {
    let triangles = 0;
    const counts = tiles.map((t) => {
      const minSize = (size * t.distance) / focal;
      return t.orders.map((o) => {
        const n = indexesFor(o, minSize);
        if (t.inView) triangles += n / 3;
        return n;
      });
    });
    if (!budget || triangles <= budget || round >= 40) return { counts, px: size, triangles };
    size *= 1.5;
  }
}
