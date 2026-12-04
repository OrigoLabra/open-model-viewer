// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Meshes into geometry tiles: the cache's files, in the `OMVT` format of crates/tiles (12 bytes a vertex, the layout
//! the GPU takes; read by packages/viewer/src/tile-format.ts). A tile is filled with meshes in the order IFClite makes
//! them until it holds `target_bytes` of input or [`MAX_PARTS`] meshes.

use omv_tiles::format::{MAX_PARTS, MeshIn, decode, encode};

/// One mesh as it goes into a tile: positions and normals in the frame the viewer draws in (metres, Y up, relative to
/// the model's frame; see `stream::bake`).
#[derive(Debug, Clone, PartialEq)]
pub struct TileMesh {
    pub express_id: u32,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    pub color: [f32; 4],
}

impl TileMesh {
    /// Bytes this mesh holds while it waits for its tile (the measure of a tile's fill).
    pub fn input_len(&self) -> usize {
        (self.positions.len() + self.normals.len() + self.indices.len()) * 4
    }

    /// Its box: min x, y, z, max x, y, z.
    pub fn bbox(&self) -> [f32; 6] {
        let mut b = [f32::MAX, f32::MAX, f32::MAX, f32::MIN, f32::MIN, f32::MIN];
        for p in self.positions.as_chunks::<3>().0 {
            for k in 0..3 {
                b[k] = b[k].min(p[k]);
                b[k + 3] = b[k + 3].max(p[k]);
            }
        }
        b
    }

    /// Its box's diagonal (metres): how large it is on the screen at a distance.
    pub fn size(&self) -> f32 {
        let b = self.bbox();
        ((b[3] - b[0]).powi(2) + (b[4] - b[1]).powi(2) + (b[5] - b[2]).powi(2)).sqrt()
    }
}

/// Collects meshes until a tile is full. A mesh larger than the target gets a tile of its own.
pub struct TileBuilder {
    meshes: Vec<TileMesh>,
    bytes: usize,
    target_bytes: usize,
}

impl TileBuilder {
    pub fn new(target_bytes: usize) -> Self {
        Self { meshes: Vec::new(), bytes: 0, target_bytes: target_bytes.max(1) }
    }

    pub fn is_empty(&self) -> bool {
        self.meshes.is_empty()
    }

    pub fn len(&self) -> usize {
        self.meshes.len()
    }

    /// The input bytes collected so far.
    pub fn bytes(&self) -> usize {
        self.bytes
    }

    /// Adds a mesh; returns the finished tile's meshes when this one would overflow a non-empty tile.
    pub fn push(&mut self, mesh: TileMesh) -> Option<Vec<TileMesh>> {
        let add = mesh.input_len();
        let full = !self.meshes.is_empty() && (self.bytes + add > self.target_bytes || self.meshes.len() >= MAX_PARTS);
        let done = if full { Some(self.take()) } else { None };
        self.bytes += add;
        self.meshes.push(mesh);
        done
    }

    /// The meshes collected so far (the builder is empty afterwards).
    pub fn take(&mut self) -> Vec<TileMesh> {
        self.bytes = 0;
        std::mem::take(&mut self.meshes)
    }
}

/// The tile of some meshes, the largest first: the view drops a tile's elements too small to see by drawing only the
/// first of its triangles (contribution culling as one index range, nothing per element). No LOD yet.
pub fn encode_tile(meshes: &[TileMesh]) -> Vec<u8> {
    let mut order: Vec<(f32, &TileMesh)> = meshes.iter().map(|m| (m.size(), m)).collect();
    order.sort_by(|a, b| b.0.total_cmp(&a.0));
    let input: Vec<MeshIn> = order
        .into_iter()
        .map(|(_, m)| m)
        .map(|m| MeshIn {
            express_id: m.express_id,
            positions: &m.positions,
            normals: &m.normals,
            indices: &m.indices,
            color: m.color,
        })
        .collect();
    encode(&input, &[], false)
}

/// A tile's parts back as meshes (positions dequantized, normals from their bytes, indexes from the part's first
/// vertex, colours as stored: sRGB): what the statistics and tests read from a cache entry. A part is one element's
/// meshes of one colour, joined, so it is not always one of IFClite's meshes.
pub fn decode_meshes(bytes: &[u8]) -> Result<Vec<TileMesh>, String> {
    let t = decode(bytes)?;
    Ok(t.parts
        .iter()
        .map(|p| {
            let g = &t.groups[p.group as usize];
            let verts = &g.positions[p.v0 as usize..(p.v0 + p.vn) as usize];
            let positions = verts.iter().flat_map(|q| t.cube.dequantize(*q)).collect();
            let normals = g.normals[p.v0 as usize..(p.v0 + p.vn) as usize]
                .iter()
                .flat_map(|n| [n[0] as f32 / 127.0, n[1] as f32 / 127.0, n[2] as f32 / 127.0])
                .collect();
            let indices = g.indices[p.i0 as usize..(p.i0 + p.n) as usize].iter().map(|i| i - p.v0).collect();
            let [r, gr, b, _] = p.colour;
            TileMesh {
                express_id: p.express_id,
                positions,
                normals,
                indices,
                color: [r as f32 / 255.0, gr as f32 / 255.0, b as f32 / 255.0, g.alpha],
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use omv_tiles::format::decode;

    fn mesh(id: u32, tris: u32) -> TileMesh {
        let n = tris + 2;
        TileMesh {
            express_id: id,
            positions: (0..n * 3).map(|i| i as f32 * 0.01).collect(),
            normals: (0..n).flat_map(|_| [0.0, 1.0, 0.0]).collect(),
            indices: (0..tris).flat_map(|t| [0, t + 1, t + 2]).collect(),
            color: [0.5, 0.5, 0.5, 1.0],
        }
    }

    #[test]
    fn builder_splits_at_the_target_and_keeps_big_meshes_whole() {
        let mut b = TileBuilder::new(1000);
        assert!(b.push(mesh(1, 10)).is_none());
        let done = b.push(mesh(2, 100)).expect("the big mesh overflows the first tile");
        assert_eq!(done.iter().map(|m| m.express_id).collect::<Vec<_>>(), vec![1]);
        let done = b.push(mesh(3, 1)).expect("the big mesh has a tile of its own");
        assert_eq!(done.iter().map(|m| m.express_id).collect::<Vec<_>>(), vec![2]);
        assert_eq!(b.take().len(), 1);
        assert!(b.is_empty());
    }

    #[test]
    fn a_tile_never_takes_more_parts_than_a_vertex_can_name() {
        let mut b = TileBuilder::new(usize::MAX);
        let mut tiles = Vec::new();
        for i in 0..MAX_PARTS as u32 + 10 {
            tiles.extend(b.push(mesh(i, 1)));
        }
        assert_eq!(tiles.iter().map(Vec::len).collect::<Vec<_>>(), vec![MAX_PARTS]);
        assert_eq!(b.len(), 10);
    }

    #[test]
    fn meshes_go_into_the_tile_format() {
        let t = decode(&encode_tile(&[mesh(7, 3), mesh(8, 2)])).unwrap();
        assert_eq!(t.parts.iter().map(|p| (p.express_id, p.n)).collect::<Vec<_>>(), vec![(7, 9), (8, 6)]);
    }

    #[test]
    fn a_tile_has_its_largest_elements_first() {
        // mesh(id, tris) grows with its triangles: written small to large, stored large to small
        let t = decode(&encode_tile(&[mesh(1, 1), mesh(2, 5), mesh(3, 3)])).unwrap();
        assert_eq!(t.parts.iter().map(|p| p.express_id).collect::<Vec<_>>(), vec![2, 3, 1]);
        let i0: Vec<u32> = t.parts.iter().map(|p| p.i0).collect();
        assert!(i0.is_sorted(), "their triangles in the same order: {i0:?}");
        let back = decode_meshes(&encode_tile(&[mesh(1, 1), mesh(2, 5)])).unwrap();
        assert_eq!(back[0].express_id, 2);
        assert_eq!(back[0].indices.len(), 15);
    }
}
