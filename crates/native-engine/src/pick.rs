// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The element a ray meets, read from the tiles on disk: the page keeps no copy of the triangles (they are on the GPU
//! and in the cache). The page culls with the element boxes it keeps and sends the elements whose box the ray meets,
//! nearest box first, each with its parts (tile and part number); this tries their triangles in that order and stops
//! once a hit is nearer than the next box. Double-sided, as drawn.

use std::collections::HashMap;

use omv_tiles::format::{TileOut, decode};
use serde::Deserialize;

use crate::cache::GeometryCache;

/// An element to try: where its box meets the ray, and its parts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    /// Along the ray, to the element's box.
    pub box_distance: f64,
    /// (tile, part number in that tile).
    pub parts: Vec<(u32, u32)>,
}

/// The ray in the model's frame (the tiles' positions: metres, Y up).
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Ray {
    pub origin: [f64; 3],
    pub dir: [f64; 3],
}

/// The nearest hit: which candidate, how far along the ray, and the triangle's normal (unit, as it is wound).
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct Hit {
    pub candidate: usize,
    pub distance: f64,
    pub normal: [f64; 3],
}

/// The nearest triangle of the candidates the ray meets, no nearer than `near`. Candidates must come nearest box
/// first. A tile that cannot be read counts as missed.
pub fn pick(cache: &GeometryCache, key: &str, ray: Ray, candidates: &[Candidate], near: f64) -> Option<Hit> {
    let mut tiles: HashMap<u32, Option<TileOut>> = HashMap::new();
    let mut best: Option<Hit> = None;
    for (c, cand) in candidates.iter().enumerate() {
        if best.is_some_and(|b| cand.box_distance > b.distance) {
            break;
        }
        for &(tile, part) in &cand.parts {
            let t = tiles.entry(tile).or_insert_with(|| cache.read_tile(key, tile).ok().and_then(|b| decode(&b).ok()));
            let Some(t) = t else { continue };
            let Some(p) = t.parts.get(part as usize) else { continue };
            let g = &t.groups[p.group as usize];
            let at = |i: u32| {
                let q = g.positions[i as usize];
                let v = t.cube.dequantize(q);
                [v[0] as f64, v[1] as f64, v[2] as f64]
            };
            for tri in g.indices[p.i0 as usize..(p.i0 + p.n) as usize].as_chunks::<3>().0 {
                let [v0, v1, v2] = tri.map(&at);
                let Some(d) = intersect(&ray, v0, v1, v2) else { continue };
                if d >= near && best.is_none_or(|b| d < b.distance) {
                    let n = cross(sub(v1, v0), sub(v2, v0));
                    let normal = n.map(|x| x / dot(n, n).sqrt());
                    best = Some(Hit { candidate: c, distance: d, normal });
                }
            }
        }
    }
    best
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Möller–Trumbore, both sides: the distance along the ray (in units of `dir`'s length) to triangle a, b, c.
fn intersect(ray: &Ray, a: [f64; 3], b: [f64; 3], c: [f64; 3]) -> Option<f64> {
    let e1 = sub(b, a);
    let e2 = sub(c, a);
    let p = cross(ray.dir, e2);
    let det = dot(e1, p);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let s = sub(ray.origin, a);
    let u = dot(s, p) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = cross(s, e1);
    let v = dot(ray.dir, q) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = dot(e2, q) * inv;
    (t >= 0.0).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::{TileMesh, encode_tile};

    /// A 1 × 1 square facing +Z at height z, x from x0.
    fn square(id: u32, x0: f32, z: f32) -> TileMesh {
        TileMesh {
            express_id: id,
            positions: vec![x0, 0.0, z, x0 + 1.0, 0.0, z, x0 + 1.0, 1.0, z, x0, 1.0, z],
            normals: [0.0, 0.0, 1.0].repeat(4),
            indices: vec![0, 1, 2, 0, 2, 3],
            color: [1.0; 4],
        }
    }

    fn cache_with(tiles: &[Vec<TileMesh>]) -> (tempfile::TempDir, GeometryCache, String) {
        let dir = tempfile::tempdir().unwrap();
        let cache = GeometryCache::new(dir.path(), u64::MAX);
        let key = "0123456789abcdef0123456789abcdef".to_string();
        cache.begin(&key).unwrap();
        for (i, t) in tiles.iter().enumerate() {
            cache.write_tile(&key, i as u32, &encode_tile(t)).unwrap();
        }
        (dir, cache, key)
    }

    const DOWN: Ray = Ray { origin: [0.5, 0.5, 10.0], dir: [0.0, 0.0, -1.0] };

    #[test]
    fn the_nearest_candidate_is_hit_across_tiles() {
        // element 1 at z = 0 in tile 0, element 2 at z = 2 in tile 1 (part 1, after another square)
        let (_d, cache, key) = cache_with(&[vec![square(1, 0.0, 0.0)], vec![square(9, 5.0, 0.0), square(2, 0.0, 2.0)]]);
        let cands = [
            Candidate { box_distance: 8.0, parts: vec![(1, 1)] },
            Candidate { box_distance: 10.0, parts: vec![(0, 0)] },
        ];
        let hit = pick(&cache, &key, DOWN, &cands, 0.0).unwrap();
        assert_eq!(hit.candidate, 0);
        // within the tile cube's quantization step
        assert!((hit.distance - 8.0).abs() < 1e-3, "{hit:?}");
        // the square's own side, whichever the ray comes from
        assert!((hit.normal[2] - 1.0).abs() < 1e-9, "{hit:?}");
        // the near plane leaves the first out, a ray beside both meets nothing
        assert_eq!(pick(&cache, &key, DOWN, &cands, 9.0).unwrap().candidate, 1);
        let beside = Ray { origin: [3.0, 0.5, 10.0], ..DOWN };
        assert!(pick(&cache, &key, beside, &cands, 0.0).is_none());
    }

    #[test]
    fn from_behind_too_and_missing_tiles_are_misses() {
        let (_d, cache, key) = cache_with(&[vec![square(1, 0.0, 0.0)]]);
        let up = Ray { origin: [0.5, 0.5, -3.0], dir: [0.0, 0.0, 1.0] };
        let cands = [
            Candidate { box_distance: 1.0, parts: vec![(7, 0)] },
            Candidate { box_distance: 3.0, parts: vec![(0, 0), (0, 5)] },
        ];
        let hit = pick(&cache, &key, up, &cands, 0.0).unwrap();
        assert_eq!(hit.candidate, 1);
        assert!((hit.distance - 3.0).abs() < 1e-3);
    }
}
