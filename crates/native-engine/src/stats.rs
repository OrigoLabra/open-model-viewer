// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Facts about a model's geometry as the tile cache holds it (its "shards" are the cache's tiles, its meshes their
//! parts: one element's meshes of one colour), for deciding how the 3D view should draw it (see
//! docs/benchmark/): how much of it repeats, how small its elements are on screen, what a vertex and an index cost
//! today, and how spread out a shard is. Fed one shard at a time; holds a box per element and a hash per mesh shape,
//! never the meshes. `examples/geometry_stats.rs` prints it for a cache entry or an IFC file.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::Serialize;

use crate::tiles::TileMesh;

/// Defaults of the measurements, in one place.
pub mod defaults {
    /// The view the size classes are measured in: the viewer's fit-all (packages/viewer `framing()`), 1280 × 720,
    /// vertical field of view 45°, seen from the south-east and above.
    pub const VIEW_WIDTH: f64 = 1280.0;
    pub const VIEW_HEIGHT: f64 = 720.0;
    pub const FOV_DEG: f64 = 45.0;
    pub const VIEW_DIR: [f64; 3] = [0.6, 0.7, 0.9];
    /// Upper bounds (pixels, projected box diagonal) of the size classes; the last class is everything larger.
    pub const PIXEL_CLASSES: [f64; 5] = [1.0, 2.0, 4.0, 8.0, 16.0];
    /// Grid a mesh's local-space vertices are snapped to before hashing (metres): copies written at different places
    /// differ in the last float bits once their origin is baked in.
    pub const SHAPE_GRID_M: f64 = 0.0005;
    /// Cell size of the spatial grid compared with the shards (IFClite's `DEFAULT_CHUNK_CELL_SIZE`, metres).
    pub const CELL_M: f64 = 32.0;
    /// Vertices an index of 16 bits can address.
    pub const U16_VERTICES: usize = 65_536;
    /// Bytes of one instance's transform (a 4 × 4 float matrix) when a repeated mesh is drawn as an instance.
    pub const INSTANCE_BYTES: u64 = 64;
    /// Groups of repeated shapes listed in the report.
    pub const TOP_GROUPS: usize = 10;
}

/// An axis-aligned box (metres, the viewer's frame: Y up).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Bounds {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

impl Bounds {
    pub const EMPTY: Self = Self { min: [f64::INFINITY; 3], max: [f64::NEG_INFINITY; 3] };

    pub fn is_empty(&self) -> bool {
        (0..3).any(|a| self.min[a] > self.max[a])
    }

    pub fn add(&mut self, p: [f64; 3]) {
        for ((lo, hi), x) in self.min.iter_mut().zip(self.max.iter_mut()).zip(p) {
            *lo = lo.min(x);
            *hi = hi.max(x);
        }
    }

    pub fn union(&mut self, b: &Bounds) {
        if !b.is_empty() {
            self.add(b.min);
            self.add(b.max);
        }
    }

    pub fn size(&self) -> [f64; 3] {
        if self.is_empty() { [0.0; 3] } else { [0, 1, 2].map(|a| self.max[a] - self.min[a]) }
    }

    pub fn center(&self) -> [f64; 3] {
        [0, 1, 2].map(|a| (self.min[a] + self.max[a]) / 2.0)
    }

    pub fn diagonal(&self) -> f64 {
        let s = self.size();
        (s[0] * s[0] + s[1] * s[1] + s[2] * s[2]).sqrt()
    }

    pub fn volume(&self) -> f64 {
        let s = self.size();
        s[0] * s[1] * s[2]
    }
}

fn mesh_bounds(m: &TileMesh) -> Bounds {
    let mut b = Bounds::EMPTY;
    for p in m.positions.as_chunks::<3>().0 {
        b.add([p[0] as f64, p[1] as f64, p[2] as f64]);
    }
    b
}

/// A shape's hash where only its position is ignored: vertices relative to the mesh's box corner, snapped to `grid`,
/// and the index list as it is. Two meshes with the same key are the same geometry moved.
pub fn moved_shape_key(m: &TileMesh, grid: f64) -> u64 {
    let b = mesh_bounds(m);
    let mut h = DefaultHasher::new();
    (m.positions.len(), m.indices.len()).hash(&mut h);
    for p in m.positions.as_chunks::<3>().0 {
        for (x, lo) in p.iter().zip(b.min) {
            (((*x as f64 - lo) / grid).round() as i64).hash(&mut h);
        }
    }
    m.indices.hash(&mut h);
    h.finish()
}

/// A shape's hash that also ignores turning (and mirroring): the sorted distances of its vertices from their centre
/// and the sorted lengths of its triangles' edges, snapped to `grid`. Lengths, unlike areas, keep float32 noise at
/// building coordinates well under the grid. Equal keys are the same geometry moved and turned, with a small chance
/// of two different shapes sharing a key, so the reuse it finds is an upper bound.
pub fn turned_shape_key(m: &TileMesh, grid: f64) -> u64 {
    let v: Vec<[f64; 3]> = m.positions.as_chunks::<3>().0.iter().map(|p| p.map(f64::from)).collect();
    let n = v.len().max(1) as f64;
    let c = [0, 1, 2].map(|a| v.iter().map(|p| p[a]).sum::<f64>() / n);
    let len = |a: [f64; 3], b: [f64; 3]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt();
    let snap = |x: f64| (x / grid).round() as i64;
    let mut dist: Vec<i64> = v.iter().map(|p| snap(len(*p, c))).collect();
    dist.sort_unstable();
    let at = |i: u32| v.get(i as usize).copied().unwrap_or([0.0; 3]);
    let mut edges: Vec<i64> = m
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .flat_map(|t| {
            let [a, b, c] = [at(t[0]), at(t[1]), at(t[2])];
            [snap(len(a, b)), snap(len(b, c)), snap(len(c, a))]
        })
        .collect();
    edges.sort_unstable();
    let mut h = DefaultHasher::new();
    (v.len(), m.indices.len()).hash(&mut h);
    dist.hash(&mut h);
    edges.hash(&mut h);
    h.finish()
}

/// The camera of the viewer's fit-all view of `model`, and what it takes to project a box's size to pixels.
#[derive(Debug, Clone, Copy)]
pub struct FitView {
    pub eye: [f64; 3],
    /// Unit vector the camera looks along.
    pub forward: [f64; 3],
    /// Pixels per metre at depth 1 (vertical).
    pub focal_px: f64,
    pub near: f64,
}

impl FitView {
    /// As `Viewer.framing()` places the camera: the model's bounding sphere fits the narrower angle of view.
    pub fn fit(model: &Bounds, width: f64, height: f64, fov_deg: f64, dir: [f64; 3]) -> Self {
        let len = (dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]).sqrt();
        let d = dir.map(|x| x / len);
        let half = fov_deg.to_radians() / 2.0;
        let aspect = width / height;
        let r = (model.diagonal() / 2.0).max(0.5);
        let dist = r / half.min((half.tan() * aspect).atan()).sin();
        let c = model.center();
        Self {
            eye: [0, 1, 2].map(|a| c[a] + d[a] * dist),
            forward: d.map(|x| -x),
            focal_px: height / 2.0 / half.tan(),
            near: (dist / 1000.0).max(0.01),
        }
    }

    /// The box's diagonal on screen, in pixels (at the depth of its centre); infinite when it reaches the camera.
    pub fn pixels(&self, b: &Bounds) -> f64 {
        let c = b.center();
        let depth = (0..3).map(|a| (c[a] - self.eye[a]) * self.forward[a]).sum::<f64>();
        let reach = b.diagonal() / 2.0;
        if depth - reach <= self.near { f64::INFINITY } else { b.diagonal() * self.focal_px / depth }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Distribution {
    pub min: f64,
    pub p10: f64,
    pub p50: f64,
    pub p90: f64,
    pub max: f64,
    pub mean: f64,
}

impl Distribution {
    pub fn of(mut xs: Vec<f64>) -> Option<Self> {
        if xs.is_empty() {
            return None;
        }
        xs.sort_by(|a, b| a.total_cmp(b));
        let at = |p: f64| xs[((p * xs.len() as f64) as usize).min(xs.len() - 1)];
        Some(Self {
            min: xs[0],
            p10: at(0.1),
            p50: at(0.5),
            p90: at(0.9),
            max: xs[xs.len() - 1],
            mean: xs.iter().sum::<f64>() / xs.len() as f64,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub shards: u32,
    pub meshes: u64,
    pub elements: u64,
    pub vertices: u64,
    pub triangles: u64,
    /// Bytes of the shards (as on disk and through IPC).
    pub shard_bytes: u64,
    pub model_bounds: Bounds,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Encoding {
    /// Cache tile (crates/tiles): u16 × 4 position + i8 × 4 normal, u16 indexes.
    pub shard_bytes_per_vertex: u64,
    pub shard_bytes_per_index: u64,
    /// The viewer today: f32 position, normal and colour, each kept in JS and uploaded to the GPU.
    pub viewer_bytes_per_vertex: u64,
    pub viewer_bytes_per_index: u64,
    /// What the viewer's arrays add up to (one copy; the GPU holds another).
    pub viewer_bytes: u64,
    pub vertices_per_triangle: f64,
    /// Meshes, and their share of the triangles, that 16-bit indices could address on their own.
    pub meshes_u16_share: f64,
    pub triangles_in_u16_meshes_share: f64,
    /// The largest merged mesh the viewer would make from one shard (all of it in one transparency).
    pub max_shard_vertices: u64,
    /// The largest shard's box edge (metres): 16-bit positions over it step by edge / 65 535.
    pub shard_edge_m: Distribution,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeGroup {
    pub copies: u64,
    pub triangles_each: u64,
    pub vertices_each: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reuse {
    /// Distinct shapes by content (moved only / moved or turned).
    pub unique_moved: u64,
    pub unique_turned: u64,
    /// Triangles that would not be stored if every repeated shape were stored once (moved only / moved or turned).
    pub triangles_saved_moved: u64,
    pub triangles_saved_turned: u64,
    /// Bytes of geometry kept as the viewer keeps it, if each moved-only shape were stored once plus a transform per
    /// copy; compare with `Encoding::viewer_bytes`.
    pub viewer_bytes_instanced_moved: u64,
    /// Meshes in shapes that repeat (moved only).
    pub meshes_in_repeated_moved: u64,
    pub top_moved: Vec<ShapeGroup>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SizeClass {
    /// The class holds elements up to this many pixels (projected box diagonal); `None` for the largest class.
    pub below_px: Option<f64>,
    pub elements: u64,
    pub triangles: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sizes {
    pub view: [f64; 2],
    pub classes: Vec<SizeClass>,
    pub triangles_per_element: Distribution,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spread {
    /// A shard's box volume and diagonal as a share of the model's.
    pub volume_share: Distribution,
    pub diagonal_share: Distribution,
    /// Shards whose box holds more than a quarter of the model's volume.
    pub shards_over_quarter_volume: u32,
    /// The same meshes bucketed into a grid of `cell_m` cells by their box centre: how many cells, triangles in each.
    pub cell_m: f64,
    pub cells: u64,
    pub triangles_per_cell: Distribution,
    pub triangles_per_shard: Distribution,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryStats {
    pub totals: Totals,
    pub encoding: Encoding,
    pub reuse: Reuse,
    pub sizes: Sizes,
    pub spread: Spread,
}

#[derive(Default)]
struct Group {
    copies: u64,
    triangles: u64,
    vertices: u64,
}

/// Collects the statistics shard by shard.
#[derive(Default)]
pub struct StatsBuilder {
    shards: u32,
    meshes: u64,
    vertices: u64,
    triangles: u64,
    shard_bytes: u64,
    model: Option<Bounds>,
    /// Express id → (box, triangles).
    elements: HashMap<u32, (Bounds, u64)>,
    moved: HashMap<u64, Group>,
    turned: HashMap<u64, Group>,
    u16_meshes: u64,
    u16_triangles: u64,
    max_shard_vertices: u64,
    /// Per shard: box, triangles.
    shard_boxes: Vec<(Bounds, u64)>,
    /// Per mesh: box centre and triangles (for the cell grid, which needs the model's box first).
    mesh_centres: Vec<([f32; 3], u32)>,
}

impl StatsBuilder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds one shard: its meshes and its encoded size in bytes.
    pub fn add_shard(&mut self, meshes: &[TileMesh], bytes: u64) {
        self.shards += 1;
        self.shard_bytes += bytes;
        let mut shard = Bounds::EMPTY;
        let (mut sv, mut st) = (0u64, 0u64);
        for m in meshes {
            let verts = (m.positions.len() / 3) as u64;
            let tris = (m.indices.len() / 3) as u64;
            let b = mesh_bounds(m);
            shard.union(&b);
            sv += verts;
            st += tris;
            self.meshes += 1;
            if (verts as usize) <= defaults::U16_VERTICES {
                self.u16_meshes += 1;
                self.u16_triangles += tris;
            }
            let e = self.elements.entry(m.express_id).or_insert((Bounds::EMPTY, 0));
            e.0.union(&b);
            e.1 += tris;
            for (map, key) in [
                (&mut self.moved, moved_shape_key(m, defaults::SHAPE_GRID_M)),
                (&mut self.turned, turned_shape_key(m, defaults::SHAPE_GRID_M)),
            ] {
                let g = map.entry(key).or_default();
                g.copies += 1;
                g.triangles = tris;
                g.vertices = verts;
            }
            let c = b.center();
            self.mesh_centres.push(([c[0] as f32, c[1] as f32, c[2] as f32], tris as u32));
        }
        self.vertices += sv;
        self.triangles += st;
        self.max_shard_vertices = self.max_shard_vertices.max(sv);
        self.model.get_or_insert(Bounds::EMPTY).union(&shard);
        self.shard_boxes.push((shard, st));
    }

    pub fn finish(self) -> GeometryStats {
        let model = self.model.unwrap_or(Bounds::EMPTY);
        let saved = |map: &HashMap<u64, Group>| map.values().map(|g| (g.copies - 1) * g.triangles).sum::<u64>();
        let mut top: Vec<ShapeGroup> = self
            .moved
            .values()
            .filter(|g| g.copies > 1)
            .map(|g| ShapeGroup { copies: g.copies, triangles_each: g.triangles, vertices_each: g.vertices })
            .collect();
        top.sort_by_key(|g| std::cmp::Reverse(g.copies * g.triangles_each));
        top.truncate(defaults::TOP_GROUPS);
        let per_vertex = 36u64;
        let per_index = 4u64;
        let instanced: u64 = self
            .moved
            .values()
            .map(|g| g.vertices * per_vertex + g.triangles * 3 * per_index + g.copies * defaults::INSTANCE_BYTES)
            .sum();

        let view =
            FitView::fit(&model, defaults::VIEW_WIDTH, defaults::VIEW_HEIGHT, defaults::FOV_DEG, defaults::VIEW_DIR);
        let mut classes: Vec<SizeClass> = defaults::PIXEL_CLASSES
            .iter()
            .map(|&px| SizeClass { below_px: Some(px), elements: 0, triangles: 0 })
            .chain(std::iter::once(SizeClass { below_px: None, elements: 0, triangles: 0 }))
            .collect();
        for (b, tris) in self.elements.values() {
            let px = view.pixels(b);
            let k = defaults::PIXEL_CLASSES.iter().position(|&lim| px < lim).unwrap_or(defaults::PIXEL_CLASSES.len());
            classes[k].elements += 1;
            classes[k].triangles += tris;
        }

        let (mv, md) = (model.volume().max(f64::MIN_POSITIVE), model.diagonal().max(f64::MIN_POSITIVE));
        let mut cells: HashMap<[i64; 3], u64> = HashMap::new();
        for (c, tris) in &self.mesh_centres {
            let k = [0, 1, 2].map(|a| ((c[a] as f64 - model.min[a]) / defaults::CELL_M).floor() as i64);
            *cells.entry(k).or_default() += *tris as u64;
        }
        let edges: Vec<f64> = self.shard_boxes.iter().map(|(b, _)| b.size().into_iter().fold(0.0, f64::max)).collect();
        let empty = || Distribution::of(vec![0.0]).unwrap();
        GeometryStats {
            totals: Totals {
                shards: self.shards,
                meshes: self.meshes,
                elements: self.elements.len() as u64,
                vertices: self.vertices,
                triangles: self.triangles,
                shard_bytes: self.shard_bytes,
                model_bounds: model,
            },
            encoding: Encoding {
                shard_bytes_per_vertex: 12,
                shard_bytes_per_index: 2,
                viewer_bytes_per_vertex: per_vertex,
                viewer_bytes_per_index: per_index,
                viewer_bytes: self.vertices * per_vertex + self.triangles * 3 * per_index,
                vertices_per_triangle: self.vertices as f64 / self.triangles.max(1) as f64,
                meshes_u16_share: self.u16_meshes as f64 / self.meshes.max(1) as f64,
                triangles_in_u16_meshes_share: self.u16_triangles as f64 / self.triangles.max(1) as f64,
                max_shard_vertices: self.max_shard_vertices,
                shard_edge_m: Distribution::of(edges).unwrap_or_else(empty),
            },
            reuse: Reuse {
                unique_moved: self.moved.len() as u64,
                unique_turned: self.turned.len() as u64,
                triangles_saved_moved: saved(&self.moved),
                triangles_saved_turned: saved(&self.turned),
                viewer_bytes_instanced_moved: instanced,
                meshes_in_repeated_moved: self.moved.values().filter(|g| g.copies > 1).map(|g| g.copies).sum(),
                top_moved: top,
            },
            sizes: Sizes {
                view: [defaults::VIEW_WIDTH, defaults::VIEW_HEIGHT],
                classes,
                triangles_per_element: Distribution::of(self.elements.values().map(|(_, t)| *t as f64).collect())
                    .unwrap_or_else(empty),
            },
            spread: Spread {
                volume_share: Distribution::of(self.shard_boxes.iter().map(|(b, _)| b.volume() / mv).collect())
                    .unwrap_or_else(empty),
                diagonal_share: Distribution::of(self.shard_boxes.iter().map(|(b, _)| b.diagonal() / md).collect())
                    .unwrap_or_else(empty),
                shards_over_quarter_volume: self.shard_boxes.iter().filter(|(b, _)| b.volume() / mv > 0.25).count()
                    as u32,
                cell_m: defaults::CELL_M,
                cells: cells.len() as u64,
                triangles_per_cell: Distribution::of(cells.values().map(|&t| t as f64).collect()).unwrap_or_else(empty),
                triangles_per_shard: Distribution::of(self.shard_boxes.iter().map(|(_, t)| *t as f64).collect())
                    .unwrap_or_else(empty),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A unit cube's 8 corners and 12 triangles, scaled and moved; `turn` swaps x and z (a quarter turn about y).
    fn cube(id: u32, at: [f32; 3], size: f32, turn: bool) -> TileMesh {
        let mut positions = Vec::new();
        for k in 0..8 {
            let p = [(k & 1) as f32, ((k >> 1) & 1) as f32, ((k >> 2) & 1) as f32];
            // a box, not a cube: 1 × 2 × 3, so a turn changes its local-space coordinates
            let mut q = [p[0] * size, p[1] * size * 2.0, p[2] * size * 3.0];
            if turn {
                q = [q[2], q[1], -q[0]];
            }
            positions.extend_from_slice(&[q[0] + at[0], q[1] + at[1], q[2] + at[2]]);
        }
        let indices = vec![
            0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3,
        ];
        TileMesh { express_id: id, positions, normals: vec![0.0; 24], indices, color: [1.0; 4] }
    }

    #[test]
    fn moved_copies_share_a_key_turned_ones_only_the_turned_key() {
        let a = cube(1, [0.0; 3], 1.0, false);
        let b = cube(2, [120.5, 3.25, -40.0], 1.0, false);
        let c = cube(3, [7.0, 0.0, 0.0], 1.0, true);
        let d = cube(4, [0.0; 3], 1.1, false);
        let g = defaults::SHAPE_GRID_M;
        assert_eq!(moved_shape_key(&a, g), moved_shape_key(&b, g));
        assert_ne!(moved_shape_key(&a, g), moved_shape_key(&c, g));
        assert_eq!(turned_shape_key(&a, g), turned_shape_key(&c, g));
        assert_ne!(moved_shape_key(&a, g), moved_shape_key(&d, g));
        assert_ne!(turned_shape_key(&a, g), turned_shape_key(&d, g));
    }

    #[test]
    fn counts_reuse_and_the_triangles_it_saves() {
        let mut s = StatsBuilder::new();
        s.add_shard(&[cube(1, [0.0; 3], 1.0, false), cube(2, [10.0, 0.0, 0.0], 1.0, false)], 100);
        s.add_shard(&[cube(3, [20.0, 0.0, 0.0], 1.0, true), cube(4, [30.0, 0.0, 0.0], 2.0, false)], 50);
        let r = s.finish();
        assert_eq!((r.totals.shards, r.totals.meshes, r.totals.elements), (2, 4, 4));
        assert_eq!((r.totals.vertices, r.totals.triangles, r.totals.shard_bytes), (32, 48, 150));
        assert_eq!((r.reuse.unique_moved, r.reuse.unique_turned), (3, 2));
        assert_eq!((r.reuse.triangles_saved_moved, r.reuse.triangles_saved_turned), (12, 24));
        assert_eq!(r.reuse.meshes_in_repeated_moved, 2);
        assert_eq!(r.reuse.top_moved.len(), 1);
        assert_eq!(r.reuse.top_moved[0].copies, 2);
        assert_eq!(r.encoding.viewer_bytes, 32 * 36 + 48 * 3 * 4);
        assert_eq!(r.encoding.meshes_u16_share, 1.0);
        assert_eq!(r.encoding.max_shard_vertices, 16);
    }

    #[test]
    fn an_element_of_several_meshes_is_one_element_with_their_box() {
        let mut s = StatsBuilder::new();
        s.add_shard(&[cube(7, [0.0; 3], 1.0, false)], 1);
        s.add_shard(&[cube(7, [5.0, 0.0, 0.0], 1.0, false)], 1);
        let r = s.finish();
        assert_eq!(r.totals.elements, 1);
        assert_eq!(r.totals.model_bounds.min, [0.0, 0.0, 0.0]);
        assert_eq!(r.totals.model_bounds.max, [6.0, 2.0, 3.0]);
        let all: u64 = r.sizes.classes.iter().map(|c| c.elements).sum();
        assert_eq!(all, 1);
        assert_eq!(r.sizes.classes.iter().map(|c| c.triangles).sum::<u64>(), 24);
    }

    #[test]
    fn the_fit_view_shows_the_whole_model_and_small_things_small() {
        let mut model = Bounds::EMPTY;
        model.add([0.0, 0.0, 0.0]);
        model.add([100.0, 20.0, 60.0]);
        let v = FitView::fit(&model, 1280.0, 720.0, 45.0, defaults::VIEW_DIR);
        // the bounding sphere just fits the view's height: seen from its distance its diameter is H × cos(fov / 2)
        let px = v.pixels(&model);
        assert!((px - 720.0 * 22.5f64.to_radians().cos()).abs() < 1e-6, "{px}");
        let mut tiny = Bounds::EMPTY;
        tiny.add([50.0, 10.0, 30.0]);
        tiny.add([50.01, 10.01, 30.01]);
        assert!(v.pixels(&tiny) < 1.0, "1 cm in a 120 m model is under a pixel");
        let mut near = Bounds::EMPTY;
        near.add(v.eye);
        near.add([v.eye[0] + 1.0, v.eye[1], v.eye[2]]);
        assert!(v.pixels(&near).is_infinite(), "a box at the camera never counts as small");
    }

    #[test]
    fn size_classes_split_at_their_limits() {
        let mut s = StatsBuilder::new();
        // a big element sets the model's size; a tiny one far below a pixel
        s.add_shard(&[cube(1, [0.0; 3], 30.0, false), cube(2, [10.0, 10.0, 10.0], 0.001, false)], 1);
        let r = s.finish();
        assert_eq!(r.sizes.classes[0].elements, 1, "the tiny element is under 1 px");
        assert_eq!(r.sizes.classes.last().unwrap().elements, 1, "the big one is over 16 px");
    }

    #[test]
    fn spread_compares_shard_boxes_with_the_model() {
        let mut s = StatsBuilder::new();
        // shard 0 spans the model; shard 1 is one corner of it
        s.add_shard(&[cube(1, [0.0; 3], 1.0, false), cube(2, [99.0, 98.0, 97.0], 1.0, false)], 1);
        s.add_shard(&[cube(3, [0.0; 3], 1.0, false)], 1);
        let r = s.finish();
        assert_eq!(r.spread.shards_over_quarter_volume, 1);
        assert!((r.spread.volume_share.max - 1.0).abs() < 1e-9);
        assert!(r.spread.volume_share.min < 1e-4);
        assert_eq!(r.spread.cells, 2, "two 32 m cells hold the three meshes");
    }
}
