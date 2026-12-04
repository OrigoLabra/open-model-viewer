// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The geometry of a large model as tiles the 3D view can load and drop one at a time, inside a memory budget.
//!
//! The desktop's native engine meshes a model once; this crate turns its meshes into what is kept on disk:
//!
//! - [`split`]: the elements grouped into tiles by where they are (a k-d split of their boxes' centres), each tile
//!   small enough to load at once, and the tiles into a tree the view culls by.
//! - [`quantize`]: vertices in 16 bytes instead of 36: positions as 16-bit fractions of the tile's cube, normals and
//!   colours a byte per component (the same bytes the view's merged meshes use).
//! - [`lod`]: a second, coarser index list over the same vertices for tiles far away.
//! - [`format`]: one tile as bytes (the `OMVT` format), read without copying by packages/viewer/src/tile-format.ts.
//!   A shared geometry drawn many times (an instance template) is a tile of its own; a tile lists the instances that
//!   fall in it.
//!
//! No IFC here and nothing of IFClite's: the input is plain meshes, so the format can be tested on its own.

pub mod format;
pub mod lod;
pub mod quantize;
pub mod split;

/// An axis-aligned box: min x, y, z, then max x, y, z.
pub type Bbox = [f32; 6];

/// The box of nothing: grows from any first point.
pub const EMPTY_BBOX: Bbox = [f32::MAX, f32::MAX, f32::MAX, f32::MIN, f32::MIN, f32::MIN];

/// Grows `b` to hold `p`.
pub fn grow(b: &mut Bbox, p: [f32; 3]) {
    for k in 0..3 {
        b[k] = b[k].min(p[k]);
        b[k + 3] = b[k + 3].max(p[k]);
    }
}

/// Grows `b` to hold `other`.
pub fn union(b: &mut Bbox, other: &Bbox) {
    for k in 0..3 {
        b[k] = b[k].min(other[k]);
        b[k + 3] = b[k + 3].max(other[k + 3]);
    }
}

/// The box of the points in `positions` (x, y, z triplets).
pub fn bbox_of(positions: &[f32]) -> Bbox {
    let mut b = EMPTY_BBOX;
    for p in positions.as_chunks::<3>().0 {
        grow(&mut b, [p[0], p[1], p[2]]);
    }
    b
}
