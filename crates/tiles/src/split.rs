// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Elements into tiles by where they are, and the tiles into a tree the view culls by.
//!
//! A k-d split of the elements' box centres: a set too big for one tile is cut in two at the median of its longest
//! axis, again and again. An element is never cut: it goes whole into the tile of its centre, and a tile's box is its
//! elements' boxes together, so tiles' boxes may overlap (a loose tree) but every element is in exactly one tile.
//!
//! A tile stops growing at `max_bytes` (what the view loads in one go) and at `max_edge` (the edge of the cube its
//! positions are quantised in, so a tile keeps its precision). An element larger than either is a tile of its own.

use crate::{Bbox, EMPTY_BBOX, union};

/// One element to place: its box and the bytes its geometry takes in a tile.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Item {
    pub bbox: Bbox,
    pub bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_edge: f32,
}

impl Default for Limits {
    /// 2 MB tiles, 64 m cubes (a millimetre per quantisation step).
    fn default() -> Self {
        Self { max_bytes: 2 << 20, max_edge: 64.0 }
    }
}

/// A node of the tree: an inner node has two children, a leaf a tile.
#[derive(Debug, Clone, PartialEq)]
pub struct Node {
    pub bbox: Bbox,
    pub bytes: u64,
    pub children: Vec<u32>,
    pub tile: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Tree {
    /// Node 0 is the root (when there is any element).
    pub nodes: Vec<Node>,
    /// The items of each tile (indexes into the input), in input order.
    pub tiles: Vec<Vec<u32>>,
}

fn centre(b: &Bbox, k: usize) -> f32 {
    (b[k] + b[k + 3]) * 0.5
}

/// Splits `items` into tiles within `limits`.
pub fn split(items: &[Item], limits: Limits) -> Tree {
    let mut tree = Tree::default();
    if items.is_empty() {
        return tree;
    }
    let all: Vec<u32> = (0..items.len() as u32).collect();
    node(items, all, limits, &mut tree);
    tree
}

fn node(items: &[Item], mut set: Vec<u32>, limits: Limits, tree: &mut Tree) -> u32 {
    let mut bbox = EMPTY_BBOX;
    let mut bytes = 0;
    for &i in &set {
        union(&mut bbox, &items[i as usize].bbox);
        bytes += items[i as usize].bytes;
    }
    let edge = (bbox[3] - bbox[0]).max(bbox[4] - bbox[1]).max(bbox[5] - bbox[2]);
    let id = tree.nodes.len() as u32;
    tree.nodes.push(Node { bbox, bytes, children: Vec::new(), tile: None });
    if set.len() == 1 || (bytes <= limits.max_bytes && edge <= limits.max_edge) {
        set.sort_unstable();
        tree.nodes[id as usize].tile = Some(tree.tiles.len() as u32);
        tree.tiles.push(set);
        return id;
    }
    // the longest axis of the centres (not of the boxes: a long element must not decide the cut)
    let mut c = EMPTY_BBOX;
    for &i in &set {
        let b = &items[i as usize].bbox;
        crate::grow(&mut c, [centre(b, 0), centre(b, 1), centre(b, 2)]);
    }
    let axis = (0..3).max_by(|&a, &b| (c[a + 3] - c[a]).total_cmp(&(c[b + 3] - c[b]))).unwrap_or(0);
    set.sort_unstable_by(|&a, &b| {
        centre(&items[a as usize].bbox, axis).total_cmp(&centre(&items[b as usize].bbox, axis)).then(a.cmp(&b))
    });
    let right = set.split_off(set.len() / 2);
    let l = node(items, set, limits, tree);
    let r = node(items, right, limits, tree);
    tree.nodes[id as usize].children = vec![l, r];
    id
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cube(x: f32, y: f32, z: f32, s: f32, bytes: u64) -> Item {
        Item { bbox: [x, y, z, x + s, y + s, z + s], bytes }
    }

    fn row(n: usize, step: f32, bytes: u64) -> Vec<Item> {
        (0..n).map(|i| cube((i % 50) as f32 * step, 0.0, (i / 50) as f32 * step, 0.5, bytes)).collect()
    }

    #[test]
    fn every_element_is_in_exactly_one_tile_and_tiles_keep_the_limits() {
        let items = row(5000, 1.0, 1000); // 5 MB over a 50 m × 100 m field
        let limits = Limits { max_bytes: 256 << 10, max_edge: 64.0 };
        let tree = split(&items, limits);
        let mut seen = vec![0; items.len()];
        for t in &tree.tiles {
            for &i in t {
                seen[i as usize] += 1;
            }
            let bytes: u64 = t.iter().map(|&i| items[i as usize].bytes).sum();
            assert!(bytes <= limits.max_bytes || t.len() == 1);
        }
        assert!(seen.iter().all(|&n| n == 1));
        for n in &tree.nodes {
            if let Some(t) = n.tile {
                let e = (n.bbox[3] - n.bbox[0]).max(n.bbox[4] - n.bbox[1]).max(n.bbox[5] - n.bbox[2]);
                assert!(e <= limits.max_edge || tree.tiles[t as usize].len() == 1);
            }
            assert!(n.tile.is_some() != !n.children.is_empty(), "a node is a leaf or has two children");
        }
    }

    #[test]
    fn parents_hold_their_children_and_the_root_holds_everything() {
        let items = row(800, 3.0, 4000);
        let tree = split(&items, Limits { max_bytes: 64 << 10, max_edge: 30.0 });
        let inside = |o: &Bbox, i: &Bbox| (0..3).all(|k| o[k] <= i[k] && o[k + 3] >= i[k + 3]);
        for n in &tree.nodes {
            for &c in &n.children {
                assert!(inside(&n.bbox, &tree.nodes[c as usize].bbox));
            }
        }
        let bytes: u64 = items.iter().map(|i| i.bytes).sum();
        assert_eq!(tree.nodes[0].bytes, bytes);
        assert!(tree.tiles.len() >= 50, "{} tiles", tree.tiles.len());
    }

    #[test]
    fn big_elements_and_stacked_elements_are_still_placed() {
        let mut items = vec![cube(0.0, 0.0, 0.0, 500.0, 10), cube(1.0, 1.0, 1.0, 0.1, 10)];
        // 100 elements on the same spot: no axis to cut along, cut by count
        items.extend((0..100).map(|_| cube(5.0, 5.0, 5.0, 1.0, 1000)));
        let tree = split(&items, Limits { max_bytes: 10_000, max_edge: 64.0 });
        assert_eq!(tree.tiles.iter().map(|t| t.len()).sum::<usize>(), items.len());
        assert!(tree.tiles.iter().any(|t| t == &vec![0]), "the 500 m element alone");
    }

    #[test]
    fn a_small_model_is_one_tile_and_the_split_is_deterministic() {
        let items = row(40, 1.0, 100);
        let tree = split(&items, Limits::default());
        assert_eq!(tree.tiles.len(), 1);
        assert_eq!(tree.nodes.len(), 1);
        let big = row(3000, 2.0, 2000);
        assert_eq!(split(&big, Limits::default()), split(&big, Limits::default()));
        assert_eq!(split(&[], Limits::default()), Tree::default());
    }
}
