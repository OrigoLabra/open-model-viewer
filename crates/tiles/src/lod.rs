// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! A coarser index list over the same vertices, for tiles that are small on the screen.
//!
//! Vertex clustering in the style of meshoptimizer's "sloppy" simplifier, ported from IFClite's
//! `packages/renderer/src/lod-simplify.ts` (github.com/LTplus-AG/ifc-lite, MPL-2.0, commit 391fa4ca), its thresholds
//! unchanged:
//!
//! - every vertex is snapped to a grid (cells anchored at the frame's origin, so the result does not depend on the
//!   order the meshes came in); each occupied cell elects one vertex: the smallest position, then normal, then index;
//! - a triangle is kept only when its three corners are in three different cells, and then drawn between the cells'
//!   elected vertices;
//! - cells are per element: vertices of two elements never merge, so a kept triangle still belongs to one element
//!   (the view's per-element colours, hiding and selection keep working at a distance).
//!
//! Only an index list comes out: a LOD costs index bytes, never vertices. It is made only when it pays.

use std::collections::HashMap;

/// Below this many triangles a group keeps its full detail only.
pub const MIN_TRIANGLES: usize = 500;
/// A LOD that keeps this share of the triangles or more does not pay for its bytes.
pub const MAX_KEPT_FRACTION: f64 = 0.75;
/// The grid's cell edge as a share of the box's diagonal.
pub const CELL_FRACTION: f32 = 0.02;

/// The cell edge for a box (its diagonal × [`CELL_FRACTION`]).
pub fn cell_size(b: &crate::Bbox) -> f32 {
    let (dx, dy, dz) = (b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    (dx * dx + dy * dy + dz * dz).sqrt() * CELL_FRACTION
}

/// The clustered index list of `indices`, or None when it would not pay (too few triangles, too little dropped, or
/// nothing left).
///
/// - `positions`: x, y, z per vertex; `normals`: x, y, z per vertex (ties between coincident vertices);
/// - `element`: the element of each vertex (cells never span two).
pub fn simplify(positions: &[f32], normals: &[f32], element: &[u32], indices: &[u32], cell: f32) -> Option<Vec<u32>> {
    let triangles = indices.len() / 3;
    if triangles < MIN_TRIANGLES || cell <= 0.0 || !cell.is_finite() {
        return None;
    }
    let vertices = positions.len() / 3;
    let mut cell_of = vec![u32::MAX; vertices];
    let mut cells: HashMap<(i64, i64, i64, u32), u32> = HashMap::new();
    let mut elected: Vec<u32> = Vec::new();
    // ranks vertex a before b: position, then normal, then index (NaN last)
    let key = |v: usize| -> [f32; 6] {
        let n = |k| normals.get(v * 3 + k).copied().unwrap_or(0.0);
        [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], n(0), n(1), n(2)]
    };
    let precedes = |a: usize, b: usize| -> bool {
        let (ka, kb) = (key(a), key(b));
        for k in 0..6 {
            let (x, y) = (ka[k], kb[k]);
            if x == y || (x.is_nan() && y.is_nan()) {
                continue;
            }
            if x.is_nan() || y.is_nan() {
                return y.is_nan();
            }
            return x < y;
        }
        a < b
    };
    for &i in &indices[..triangles * 3] {
        let v = i as usize;
        if v >= vertices || cell_of[v] != u32::MAX {
            continue;
        }
        let c = |k: usize| (positions[v * 3 + k] / cell).floor() as i64;
        let id = element.get(v).copied().unwrap_or(0);
        let next = elected.len() as u32;
        let n = *cells.entry((c(0), c(1), c(2), id)).or_insert(next);
        if n == next {
            elected.push(i);
        } else if precedes(v, elected[n as usize] as usize) {
            elected[n as usize] = i;
        }
        cell_of[v] = n;
    }
    let mut out = Vec::with_capacity(indices.len() / 2);
    for t in indices[..triangles * 3].as_chunks::<3>().0 {
        if t.iter().any(|&i| i as usize >= vertices) {
            continue;
        }
        let (a, b, c) = (cell_of[t[0] as usize], cell_of[t[1] as usize], cell_of[t[2] as usize]);
        if a == b || b == c || a == c {
            continue;
        }
        out.extend_from_slice(&[elected[a as usize], elected[b as usize], elected[c as usize]]);
    }
    if out.is_empty() || out.len() as f64 >= indices.len() as f64 * MAX_KEPT_FRACTION {
        return None;
    }
    Some(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A finely tessellated square (n × n quads) in the xz plane, unwelded (each triangle its own vertices).
    pub(crate) fn grid(n: usize, size: f32, x0: f32) -> (Vec<f32>, Vec<f32>, Vec<u32>) {
        let (mut p, mut nrm, mut ind) = (Vec::new(), Vec::new(), Vec::new());
        let s = size / n as f32;
        for i in 0..n {
            for j in 0..n {
                let (x, z) = (x0 + i as f32 * s, j as f32 * s);
                for q in [[x, z], [x + s, z], [x + s, z + s], [x, z], [x + s, z + s], [x, z + s]] {
                    ind.push((p.len() / 3) as u32);
                    p.extend_from_slice(&[q[0], 0.0, q[1]]);
                    nrm.extend_from_slice(&[0.0, 1.0, 0.0]);
                }
            }
        }
        (p, nrm, ind)
    }

    #[test]
    fn a_dense_mesh_shrinks_and_keeps_its_vertices() {
        let (p, n, ind) = grid(40, 10.0, 0.0); // 3200 triangles, cells 1 m on a 10 m square
        let el = vec![7; p.len() / 3];
        let lod = simplify(&p, &n, &el, &ind, 1.0).expect("pays");
        assert!(lod.len() < ind.len() / 4, "{} of {}", lod.len(), ind.len());
        assert!(lod.iter().all(|&i| (i as usize) < p.len() / 3), "only existing vertices");
        assert_eq!(lod.len() % 3, 0);
    }

    #[test]
    fn small_or_unchanged_meshes_get_none() {
        let (p, n, ind) = grid(10, 10.0, 0.0); // 200 triangles
        assert!(simplify(&p, &n, &vec![0; p.len() / 3], &ind, 1.0).is_none(), "below the minimum");
        let (p, n, ind) = grid(40, 10.0, 0.0);
        assert!(simplify(&p, &n, &vec![0; p.len() / 3], &ind, 0.01).is_none(), "cells smaller than the triangles");
        assert!(simplify(&p, &n, &vec![0; p.len() / 3], &ind, 0.0).is_none());
    }

    #[test]
    fn two_elements_never_share_a_cell() {
        // two squares side by side sharing an edge: every kept triangle has its corners in one element
        let (mut p, mut n, mut ind) = grid(30, 5.0, 0.0);
        let first = p.len() / 3;
        let (p2, n2, i2) = grid(30, 5.0, 5.0);
        p.extend(p2);
        n.extend(n2);
        ind.extend(i2.iter().map(|i| i + first as u32));
        let el: Vec<u32> = (0..p.len() / 3).map(|v| if v < first { 1 } else { 2 }).collect();
        let lod = simplify(&p, &n, &el, &ind, 1.0).expect("pays");
        for t in lod.as_chunks::<3>().0 {
            assert!(t.iter().all(|&i| el[i as usize] == el[t[0] as usize]));
        }
    }

    #[test]
    fn the_order_the_triangles_come_in_does_not_matter() {
        let (p, n, ind) = grid(40, 10.0, 0.0);
        let el = vec![0; p.len() / 3];
        let a = simplify(&p, &n, &el, &ind, 1.0).unwrap();
        let rev: Vec<u32> = ind.as_chunks::<3>().0.iter().rev().flatten().copied().collect();
        let mut b = simplify(&p, &n, &el, &rev, 1.0).unwrap();
        let mut a: Vec<[u32; 3]> = a.as_chunks::<3>().0.to_vec();
        let mut bt: Vec<[u32; 3]> = b.as_chunks::<3>().0.to_vec();
        a.sort();
        bt.sort();
        assert_eq!(a, bt);
        b.clear();
    }
}
