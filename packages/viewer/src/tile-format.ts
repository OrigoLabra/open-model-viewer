/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Reads one geometry tile of the desktop cache: the `OMVT` format of crates/tiles (src/format.rs documents the bytes).
// Everything is a typed-array view into the tile's buffer – nothing is copied – so a tile goes to the GPU as it came
// from disk:
//
// - positions: four u16 a vertex: x, y, z as fractions of the tile's cube (position = origin + q × scale; one scale for
//   all axes, so the mesh's matrix carries it and its normal matrix stays a rotation) and the vertex's part;
// - normals: four signed bytes, as the merged meshes of attributes.ts;
// - colours: one a part (sRGB bytes), not a vertex: the view keeps them in a small table the GPU looks the part up in.
// 12 bytes a vertex, indexes u16.

export const TILE_MAGIC = 0x54564d4f; // "OMVT"
export const TILE_VERSION = 2;
const HEADER = 64;
const GROUP = 32;
const PART = 60;
const INSTANCE = 64;
const VERTEX = 12;

/** The meshes of one transparency in a tile, merged: one draw. */
export interface TileGroup {
  alpha: number;
  vertexCount: number;
  /** u16 × 4 a vertex: x, y, z and the vertex's part (its index in `Tile.parts`). */
  positions: Uint16Array;
  /** i8 × 4 a vertex (the fourth is 0). */
  normals: Int8Array;
  /** Counted from the group's first vertex. */
  indices: Uint16Array;
  /** The coarser triangles for a distant tile (same vertices); empty when the group has none. */
  lod: Uint16Array;
}

/** One colour of an element in a group: its vertices, its triangles' index range and its LOD index range. */
export interface TilePart {
  expressId: number;
  group: number;
  v0: number;
  vn: number;
  i0: number;
  in: number;
  lod0: number;
  lodn: number;
  /** sRGB red, green, blue, 255. */
  colour: Uint8Array;
  /** min x, y, z, max x, y, z (model frame, metres, Y up). */
  bbox: Float32Array;
}

/** A placed occurrence of an instance template (a tile of its own). */
export interface TileInstance {
  expressId: number;
  template: number;
  /** sRGB red, green, blue and alpha × 255. */
  colour: Uint8Array;
  /** Row-major 3 × 4: the template's positions (model frame) to this occurrence's. */
  transform: Float32Array;
}

export interface Tile {
  /** position = origin + q × scale. */
  origin: [number, number, number];
  scale: number;
  bbox: Float32Array;
  groups: TileGroup[];
  parts: TilePart[];
  instances: TileInstance[];
}

/** Reads a tile. Throws on a buffer that is not a whole tile of this version (every range is checked). */
export function decodeTile(buffer: ArrayBuffer): Tile {
  if (buffer.byteLength < HEADER) throw new Error("Geometry tile too small for its header");
  const view = new DataView(buffer);
  const u = (at: number) => view.getUint32(at, true);
  const f = (at: number) => view.getFloat32(at, true);
  if (u(0) !== TILE_MAGIC) throw new Error("Not a geometry tile");
  if (u(4) !== TILE_VERSION) throw new Error(`Unsupported geometry tile version: ${u(4)}`);
  const [gc, pc, ic] = [u(8), u(12), u(16)];
  const partsAt = HEADER + gc * GROUP;
  const instAt = partsAt + pc * PART;
  if (buffer.byteLength < instAt + ic * INSTANCE) throw new Error("Geometry tile truncated");
  const groups: TileGroup[] = [];
  for (let g = 0; g < gc; g++) {
    const a = HEADER + g * GROUP;
    const [vc, inc, lc, width, , , off] = [u(a + 4), u(a + 8), u(a + 12), u(a + 16), u(a + 20), u(a + 24), u(a + 28)];
    if (width !== 2) throw new Error(`Geometry tile group ${g}: index width ${width}`);
    const pad = (n: number) => Math.ceil(n / 4) * 4;
    const idxAt = off + vc * VERTEX;
    const lodAt = idxAt + pad(inc * 2);
    if (off % 4 || lodAt + pad(lc * 2) > buffer.byteLength) throw new Error(`Geometry tile group ${g} out of bounds`);
    groups.push({
      alpha: f(a),
      vertexCount: vc,
      positions: new Uint16Array(buffer, off, vc * 4),
      normals: new Int8Array(buffer, off + vc * 8, vc * 4),
      indices: new Uint16Array(buffer, idxAt, inc),
      lod: new Uint16Array(buffer, lodAt, lc),
    });
  }
  const parts: TilePart[] = [];
  for (let p = 0; p < pc; p++) {
    const a = partsAt + p * PART;
    const part: TilePart = {
      expressId: u(a),
      group: u(a + 4),
      v0: u(a + 8),
      vn: u(a + 12),
      i0: u(a + 16),
      in: u(a + 20),
      lod0: u(a + 24),
      lodn: u(a + 28),
      colour: new Uint8Array(buffer, a + 32, 4),
      bbox: new Float32Array(buffer, a + 36, 6),
    };
    const g = groups[part.group];
    if (
      !g ||
      part.v0 + part.vn > g.vertexCount ||
      part.i0 + part.in > g.indices.length ||
      part.lod0 + part.lodn > g.lod.length
    )
      throw new Error(`Geometry tile part ${p} out of its group`);
    parts.push(part);
  }
  const instances: TileInstance[] = [];
  for (let i = 0; i < ic; i++) {
    const a = instAt + i * INSTANCE;
    instances.push({
      expressId: u(a),
      template: u(a + 4),
      colour: new Uint8Array(buffer, a + 8, 4),
      transform: new Float32Array(buffer, a + 12, 12),
    });
  }
  return {
    origin: [f(24), f(28), f(32)],
    scale: f(36),
    bbox: new Float32Array(buffer, 40, 6),
    groups,
    parts,
    instances,
  };
}

/** The bytes a tile takes in the view once uploaded (vertices, indexes, part colours; what the memory budget counts). */
export function tileBytes(t: Tile): number {
  let n = t.parts.length * 4;
  for (const g of t.groups)
    n += g.positions.byteLength + g.normals.byteLength + g.indices.byteLength + g.lod.byteLength;
  return n;
}
