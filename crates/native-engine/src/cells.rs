// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Meshes into tiles by where they are, as they are made: the view culls a tile whole, so a tile must be a compact
//! piece of the model, not a run of the file (IFClite meshes in file order, and a file's order is rarely space's).
//!
//! Space is cut into cubes of `cell` metres (32 m by default, as IFClite's renderer groups its chunks) and a mesh goes
//! to the cube of its box's centre: a mesh is never cut, so a tile's box may reach past its cube. Each cube fills a
//! tile of its own and hands it over when it is full. The cubes still filling are held in memory up to `cap` bytes;
//! past that the fullest is handed over early (a smaller tile, never more memory). What is left at the end is packed
//! in Morton order, neighbouring cubes together while their box stays within two cubes, so a sparse model does not end
//! as a crowd of tiny tiles.

use std::collections::HashMap;

use omv_tiles::format::MAX_PARTS;

use crate::tiles::{TileBuilder, TileMesh};

struct Cell {
    builder: TileBuilder,
    bbox: [f32; 6],
}

pub struct CellTiler {
    cell: f32,
    target_bytes: usize,
    cap_bytes: usize,
    cells: HashMap<[i32; 3], Cell>,
    /// Bytes and meshes held in the cubes still filling.
    held_bytes: usize,
    held_meshes: usize,
}

fn union(a: &mut [f32; 6], b: &[f32; 6]) {
    for k in 0..3 {
        a[k] = a[k].min(b[k]);
        a[k + 3] = a[k + 3].max(b[k + 3]);
    }
}

fn longest_edge(b: &[f32; 6]) -> f32 {
    (0..3).map(|k| b[k + 3] - b[k]).fold(0.0, f32::max)
}

/// Interleaves the bits of a cube's coordinates (21 bits each): cubes near in space are near in this order.
fn morton(key: [i32; 3]) -> u64 {
    let spread = |v: i32| {
        let mut x = (v as i64 + (1 << 20)).clamp(0, (1 << 21) - 1) as u64;
        x = (x | (x << 32)) & 0x1f00000000ffff;
        x = (x | (x << 16)) & 0x1f0000ff0000ff;
        x = (x | (x << 8)) & 0x100f00f00f00f00f;
        x = (x | (x << 4)) & 0x10c30c30c30c30c3;
        (x | (x << 2)) & 0x1249249249249249
    };
    spread(key[0]) | (spread(key[1]) << 1) | (spread(key[2]) << 2)
}

impl CellTiler {
    /// Cubes of `cell` metres, tiles of about `target_bytes` of input, at most `cap_bytes` held while filling.
    pub fn new(cell: f32, target_bytes: usize, cap_bytes: usize) -> Self {
        Self {
            cell: if cell.is_finite() && cell > 0.0 { cell } else { 32.0 },
            target_bytes: target_bytes.max(1),
            cap_bytes: cap_bytes.max(target_bytes),
            cells: HashMap::new(),
            held_bytes: 0,
            held_meshes: 0,
        }
    }

    /// Meshes held in cubes that are still filling (not in any tile yet).
    pub fn held_meshes(&self) -> usize {
        self.held_meshes
    }

    /// Adds a mesh; returns the tiles (their meshes) that are done.
    pub fn push(&mut self, mesh: TileMesh) -> Vec<Vec<TileMesh>> {
        let b = mesh.bbox();
        let key = [0, 1, 2].map(|k| ((b[k] + b[k + 3]) * 0.5 / self.cell).floor() as i32);
        let add = mesh.input_len();
        let target = self.target_bytes;
        let cell = self.cells.entry(key).or_insert_with(|| Cell {
            builder: TileBuilder::new(target),
            bbox: [f32::MAX, f32::MAX, f32::MAX, f32::MIN, f32::MIN, f32::MIN],
        });
        let mut out = Vec::new();
        if let Some(full) = cell.builder.push(mesh) {
            self.held_bytes -= full.iter().map(TileMesh::input_len).sum::<usize>();
            self.held_meshes -= full.len();
            cell.bbox = b;
            out.push(full);
        } else {
            union(&mut cell.bbox, &b);
        }
        self.held_bytes += add;
        self.held_meshes += 1;
        // over the cap: the fullest cubes go early
        while self.held_bytes > self.cap_bytes {
            let Some((&k, _)) = self.cells.iter().max_by_key(|(_, c)| c.builder.bytes()) else { break };
            let mut c = self.cells.remove(&k).unwrap();
            let meshes = c.builder.take();
            self.held_bytes -= meshes.iter().map(TileMesh::input_len).sum::<usize>();
            self.held_meshes -= meshes.len();
            out.push(meshes);
        }
        out
    }

    /// The tiles of what is left: neighbouring cubes (Morton order) packed together up to the target, their box
    /// within two cubes.
    pub fn finish(mut self) -> Vec<Vec<TileMesh>> {
        let mut cells: Vec<([i32; 3], Cell)> = self.cells.drain().filter(|(_, c)| !c.builder.is_empty()).collect();
        cells.sort_by_key(|(k, _)| morton(*k));
        let mut out = Vec::new();
        let mut run: Vec<TileMesh> = Vec::new();
        let mut run_bytes = 0;
        let mut run_box = [0.0; 6];
        for (_, mut c) in cells {
            let bytes = c.builder.bytes();
            let n = c.builder.len();
            let mut joined = run_box;
            union(&mut joined, &c.bbox);
            let fits = run_bytes + bytes <= self.target_bytes
                && run.len() + n <= MAX_PARTS
                && longest_edge(&joined) <= 2.0 * self.cell;
            if !run.is_empty() && !fits {
                out.push(std::mem::take(&mut run));
                run_bytes = 0;
            }
            run_box = if run.is_empty() { c.bbox } else { joined };
            run_bytes += bytes;
            run.extend(c.builder.take());
        }
        if !run.is_empty() {
            out.push(run);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A triangle mesh of element `id` with its corner at `at`, `size` metres across.
    fn mesh(id: u32, at: [f32; 3], size: f32) -> TileMesh {
        let [x, y, z] = at;
        TileMesh {
            express_id: id,
            positions: vec![x, y, z, x + size, y, z, x, y + size, z],
            normals: vec![0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0],
            indices: vec![0, 1, 2],
            color: [1.0; 4],
        }
    }

    fn box_of(tile: &[TileMesh]) -> [f32; 6] {
        let mut b = [f32::MAX, f32::MAX, f32::MAX, f32::MIN, f32::MIN, f32::MIN];
        for m in tile {
            union(&mut b, &m.bbox());
        }
        b
    }

    #[test]
    fn far_apart_elements_never_share_a_tile_and_near_ones_do() {
        let mut t = CellTiler::new(32.0, 1 << 20, 64 << 20);
        let mut tiles = Vec::new();
        // two clusters, a kilometre apart, written interleaved as a file might
        for i in 0..200 {
            let at = if i % 2 == 0 { [i as f32 * 0.1, 0.0, 0.0] } else { [1000.0 + i as f32 * 0.1, 0.0, 0.0] };
            tiles.extend(t.push(mesh(i, at, 0.5)));
        }
        tiles.extend(t.finish());
        assert_eq!(tiles.len(), 2);
        for tile in &tiles {
            assert!(longest_edge(&box_of(tile)) < 32.0, "{:?}", box_of(tile));
            assert_eq!(tile.len(), 100);
        }
    }

    #[test]
    fn a_full_cube_is_handed_over_at_once_and_memory_stays_under_the_cap() {
        let one = mesh(0, [0.0; 3], 1.0).input_len();
        let mut t = CellTiler::new(32.0, one * 10, one * 25);
        let mut done = 0;
        for i in 0..400u32 {
            // forty cubes along x, ten meshes each, written cube after cube twice over
            let cube = (i / 5) % 40;
            let out = t.push(mesh(i, [cube as f32 * 32.0 + 1.0, 0.0, 0.0], 1.0));
            done += out.iter().map(Vec::len).sum::<usize>();
            assert!(t.held_bytes <= one * 25);
            assert_eq!(done + t.held_meshes(), i as usize + 1);
        }
        let rest: usize = t.finish().iter().map(Vec::len).sum();
        assert_eq!(done + rest, 400);
    }

    #[test]
    fn small_leftover_cubes_are_packed_with_their_neighbours_only() {
        let mut t = CellTiler::new(32.0, 1 << 20, 64 << 20);
        // a row of ten neighbouring cubes with one mesh each, and one cube far away
        for i in 0..10u32 {
            assert!(t.push(mesh(i, [i as f32 * 32.0 + 1.0, 1.0, 1.0], 1.0)).is_empty());
        }
        assert!(t.push(mesh(99, [5000.0, 1.0, 1.0], 1.0)).is_empty());
        let tiles = t.finish();
        let total: usize = tiles.iter().map(Vec::len).sum();
        assert_eq!(total, 11);
        assert!(tiles.len() < 11, "neighbours are packed together");
        for tile in &tiles {
            assert!(longest_edge(&box_of(tile)) <= 64.0, "{:?}", box_of(tile));
        }
        assert!(tiles.iter().any(|t| t.len() == 1 && t[0].express_id == 99));
    }

    #[test]
    fn morton_keeps_neighbours_near() {
        assert!(morton([0, 0, 0]) < morton([1, 1, 1]));
        assert!(morton([-1, 0, 0]) < morton([0, 0, 0]));
        assert_eq!(morton([0, 0, 0]) ^ morton([1, 0, 0]), 1);
    }
}
