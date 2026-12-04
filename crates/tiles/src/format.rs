// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! One tile as bytes: the `OMVT` format, version 2. Little-endian; every section starts on a 4-byte boundary, so the
//! page reads it as typed-array views into the one buffer (packages/viewer/src/tile-format.ts), nothing copied, and
//! the vertex data goes to the GPU as it is on disk.
//!
//! ```text
//! header, 64 B     magic "OMVT", version 2, groupCount, partCount, instanceCount, flags (bit 0: LOD indexes),
//!                  cube origin f32 × 3, cube scale f32, bbox f32 × 6 (model frame, metres, Y up)
//! groups, 32 B ea. alpha f32, vertexCount, indexCount, lodIndexCount, indexBytes (2), firstPart, partCount,
//!                  dataOffset (bytes from the start of the tile)
//! parts, 60 B ea.  expressId, group, v0, vn, i0, in, lodI0, lodIn, colour u8 × 4 (sRGB r, g, b, 255),
//!                  bbox f32 × 6: one colour of an element in a group
//! instances, 64 B  expressId, template, colour u8 × 4 (sRGB r, g, b, alpha × 255), transform f32 × 12 (row-major
//!                  3 × 4: the template's model-frame positions to this occurrence's), 0
//! group data       vertices: position u16 × 3 (quantize::Cube) and the vertex's part (its index in the tile's part
//!                  table) u16, normal i8 × 4; then indexes, LOD indexes (u16), each list padded to 4 bytes
//! ```
//!
//! 12 bytes a vertex: a vertex names its part, so its colour (and whether it is hidden or selected) is the part's,
//! looked up in a small table on the GPU – recolouring or hiding an element writes a few bytes, never the vertices.
//! A group is meshes of one transparency (opaque first), merged: one draw, of at most 65 536 vertices so its indexes
//! are 2 bytes (a transparency with more vertices has several groups). A part's triangles are contiguous in the
//! group's index list and in its LOD list. At most 65 535 parts a tile (the part number is a u16).
//!
//! An instance template (geometry drawn at many places) is a tile of its own: one part, express id 0, no instances.

use crate::lod;
use crate::quantize::{Cube, pack_colour, pack_normal};
use crate::{Bbox, EMPTY_BBOX, bbox_of, grow};

pub const MAGIC: u32 = u32::from_le_bytes(*b"OMVT");
pub const VERSION: u32 = 2;
pub const HEADER_BYTES: usize = 64;
pub const GROUP_BYTES: usize = 32;
pub const PART_BYTES: usize = 60;
pub const INSTANCE_BYTES: usize = 64;
/// Bytes a vertex takes: position and part 8, normal 4.
pub const VERTEX_BYTES: usize = 12;
pub const FLAG_LOD: u32 = 1;
/// Vertices a group takes at most (its indexes are u16).
pub const GROUP_VERTICES: usize = 65_536;
/// Parts a tile takes at most (a vertex names its part in a u16).
pub const MAX_PARTS: usize = 65_535;

/// One mesh of an element going into a tile; positions and normals in the model frame (metres, Y up).
#[derive(Debug, Clone, Copy)]
pub struct MeshIn<'a> {
    pub express_id: u32,
    pub positions: &'a [f32],
    pub normals: &'a [f32],
    pub indices: &'a [u32],
    /// RGBA, 0–1, linear.
    pub color: [f32; 4],
}

/// One placed occurrence of a template.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InstanceIn {
    pub express_id: u32,
    pub template: u32,
    pub color: [f32; 4],
    /// Row-major 3 × 4: template positions (model frame) → this occurrence's positions.
    pub transform: [f32; 12],
}

/// The transparency a mesh is drawn with: 1, or its alpha to two decimals (the view groups by the same rule).
pub fn alpha_of(color: [f32; 4]) -> f32 {
    if color[3] >= 1.0 { 1.0 } else { (color[3] * 100.0).round() / 100.0 }
}

/// What a mesh will take in a tile (without LOD), for [`crate::split`] and the tile builders.
pub fn estimate_bytes(vertices: usize, indices: usize) -> u64 {
    (PART_BYTES + vertices * VERTEX_BYTES + indices * 2) as u64
}

/// A group's vertices (positions and parts, then normals), indexes and LOD indexes.
type Block = (Vec<u8>, Vec<u8>, Vec<u32>, Vec<u32>);

struct Group<'a> {
    alpha: f32,
    meshes: Vec<&'a MeshIn<'a>>,
}

fn pad4(out: &mut Vec<u8>) {
    while !out.len().is_multiple_of(4) {
        out.push(0);
    }
}

fn put_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn put_f32(out: &mut Vec<u8>, v: f32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn set_u32(out: &mut [u8], at: usize, v: u32) {
    out[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

/// Encodes a tile. Meshes without triangles are left out, and a mesh of more than [`GROUP_VERTICES`] vertices (none
/// that IFClite makes) is cut short there. `with_lod`: a LOD index list for every group where it pays (see [`lod`]).
/// Panics with more than [`MAX_PARTS`] parts: a caller fills tiles below that (one mesh is at most one part).
pub fn encode(meshes: &[MeshIn], instances: &[InstanceIn], with_lod: bool) -> Vec<u8> {
    let meshes: Vec<&MeshIn> = meshes.iter().filter(|m| m.indices.len() >= 3 && m.positions.len() >= 9).collect();
    let mut bbox = EMPTY_BBOX;
    for m in &meshes {
        crate::union(&mut bbox, &bbox_of(m.positions));
    }
    if meshes.is_empty() {
        bbox = [0.0; 6];
    }
    let cube = Cube::of(&bbox);
    // groups: opaque first, then by falling alpha; meshes in input order, a new group of the same alpha where the
    // last one is full
    let mut groups: Vec<Group> = Vec::new();
    let mut by_alpha: Vec<(f32, Vec<&MeshIn>)> = Vec::new();
    for m in &meshes {
        let a = alpha_of(m.color);
        match by_alpha.iter_mut().find(|g| g.0 == a) {
            Some(g) => g.1.push(m),
            None => by_alpha.push((a, vec![m])),
        }
    }
    by_alpha.sort_by(|a, b| b.0.total_cmp(&a.0));
    for (alpha, list) in by_alpha {
        let mut verts = 0;
        for m in list {
            let n = (m.positions.len() / 3).min(GROUP_VERTICES);
            if groups.last().is_none_or(|g| g.alpha != alpha || verts + n > GROUP_VERTICES) {
                groups.push(Group { alpha, meshes: Vec::new() });
                verts = 0;
            }
            groups.last_mut().unwrap().meshes.push(m);
            verts += n;
        }
    }

    struct Part {
        id: u32,
        colour: [u8; 4],
        group: u32,
        v0: u32,
        vn: u32,
        i0: u32,
        n: u32,
        lod0: u32,
        lodn: u32,
        bbox: Bbox,
    }
    let mut parts: Vec<Part> = Vec::new();
    // per group: vertex data, indexes, LOD indexes, index width
    let mut blocks: Vec<Block> = Vec::new();
    for (gi, g) in groups.iter().enumerate() {
        let first = parts.len();
        let vc: usize = g.meshes.iter().map(|m| (m.positions.len() / 3).min(GROUP_VERTICES)).sum();
        let (mut pos, mut nor) = (Vec::with_capacity(vc * 8), Vec::with_capacity(vc * 4));
        let (mut fpos, mut fnor, mut part_of) = (Vec::new(), Vec::new(), Vec::new());
        let mut ind: Vec<u32> = Vec::new();
        let mut v = 0u32;
        for m in &g.meshes {
            let n = (m.positions.len() / 3).min(GROUP_VERTICES) as u32;
            let mut b = EMPTY_BBOX;
            let c = pack_colour(m.color);
            // consecutive meshes of one element and one colour are one part
            let in_group = parts.len() > first;
            let joins =
                in_group && parts.last().is_some_and(|l| l.id == m.express_id && l.colour == c && l.v0 + l.vn == v);
            let slot = if joins { parts.len() - 1 } else { parts.len() };
            assert!(slot < MAX_PARTS, "a tile takes at most {MAX_PARTS} parts");
            for (k, p) in m.positions.as_chunks::<3>().0.iter().take(n as usize).enumerate() {
                let p = [p[0], p[1], p[2]];
                grow(&mut b, p);
                let mut q = cube.quantize(p);
                q[3] = slot as u16;
                for x in q {
                    pos.extend_from_slice(&x.to_le_bytes());
                }
                let nn = m.normals.get(k * 3..k * 3 + 3).map_or([0.0; 3], |s| [s[0], s[1], s[2]]);
                nor.extend(pack_normal(nn).map(|x| x as u8));
                if with_lod {
                    fpos.extend_from_slice(&p);
                    fnor.extend_from_slice(&nn);
                }
            }
            let i0 = ind.len() as u32;
            ind.extend(m.indices.iter().map(|&i| i.min(n - 1) + v));
            match parts.last_mut() {
                Some(last) if joins => {
                    last.vn += n;
                    last.n += m.indices.len() as u32;
                    crate::union(&mut last.bbox, &b);
                }
                _ => parts.push(Part {
                    id: m.express_id,
                    colour: c,
                    group: gi as u32,
                    v0: v,
                    vn: n,
                    i0,
                    n: m.indices.len() as u32,
                    lod0: 0,
                    lodn: 0,
                    bbox: b,
                }),
            }
            if with_lod {
                part_of.extend(std::iter::repeat_n((parts.len() - 1 - first) as u32, n as usize));
            }
            v += n;
        }
        let mut lod_ind = Vec::new();
        if with_lod && let Some(l) = lod::simplify(&fpos, &fnor, &part_of, &ind, lod::cell_size(&bbox)) {
            // kept triangles stay in part order: each part's LOD triangles are one range
            for t in l.as_chunks::<3>().0 {
                let p = &mut parts[first + part_of[t[0] as usize] as usize];
                if p.lodn == 0 {
                    p.lod0 = (lod_ind.len()) as u32;
                }
                p.lodn += 3;
                lod_ind.extend_from_slice(t);
            }
        }
        blocks.push((pos, nor, ind, lod_ind));
    }

    let has_lod = blocks.iter().any(|b| !b.3.is_empty());
    let mut out = Vec::new();
    for v in [MAGIC, VERSION, groups.len() as u32, parts.len() as u32, instances.len() as u32] {
        put_u32(&mut out, v);
    }
    put_u32(&mut out, if has_lod { FLAG_LOD } else { 0 });
    for v in cube.origin {
        put_f32(&mut out, v);
    }
    put_f32(&mut out, cube.scale);
    for v in bbox {
        put_f32(&mut out, v);
    }
    debug_assert_eq!(out.len(), HEADER_BYTES);
    let group_table = out.len();
    out.resize(out.len() + groups.len() * GROUP_BYTES, 0);
    for p in &parts {
        for v in [p.id, p.group, p.v0, p.vn, p.i0, p.n, p.lod0, p.lodn] {
            put_u32(&mut out, v);
        }
        out.extend_from_slice(&p.colour);
        for v in p.bbox {
            put_f32(&mut out, v);
        }
    }
    for i in instances {
        put_u32(&mut out, i.express_id);
        put_u32(&mut out, i.template);
        let c = pack_colour(i.color);
        out.extend_from_slice(&[c[0], c[1], c[2], (i.color[3].clamp(0.0, 1.0) * 255.0).round() as u8]);
        for v in i.transform {
            put_f32(&mut out, v);
        }
        put_u32(&mut out, 0);
    }
    let mut first_part = 0u32;
    for (gi, (g, (pos, nor, ind, lod_ind))) in groups.iter().zip(&blocks).enumerate() {
        let offset = out.len() as u32;
        out.extend_from_slice(pos);
        out.extend_from_slice(nor);
        for list in [ind, lod_ind] {
            for &i in list {
                out.extend_from_slice(&(i as u16).to_le_bytes());
            }
            pad4(&mut out);
        }
        let count = parts.iter().filter(|p| p.group == gi as u32).count() as u32;
        let at = group_table + gi * GROUP_BYTES;
        out[at..at + 4].copy_from_slice(&g.alpha.to_le_bytes());
        let vc = (pos.len() / 8) as u32;
        for (k, v) in [vc, ind.len() as u32, lod_ind.len() as u32, 2, first_part, count, offset].iter().enumerate() {
            set_u32(&mut out, at + 4 + k * 4, *v);
        }
        first_part += count;
    }
    out
}

/// A decoded group (tests and tools; the page reads the bytes in place).
#[derive(Debug, Clone, PartialEq)]
pub struct GroupOut {
    pub alpha: f32,
    /// x, y, z (quantized) and the vertex's part.
    pub positions: Vec<[u16; 4]>,
    pub normals: Vec<[i8; 4]>,
    pub indices: Vec<u32>,
    pub lod: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PartOut {
    pub express_id: u32,
    pub group: u32,
    pub v0: u32,
    pub vn: u32,
    pub i0: u32,
    pub n: u32,
    pub lod0: u32,
    pub lodn: u32,
    /// sRGB r, g, b, 255.
    pub colour: [u8; 4],
    pub bbox: Bbox,
}

#[derive(Debug, Clone, PartialEq)]
pub struct InstanceOut {
    pub express_id: u32,
    pub template: u32,
    pub colour: [u8; 4],
    pub transform: [f32; 12],
}

#[derive(Debug, Clone, PartialEq)]
pub struct TileOut {
    pub cube: Cube,
    pub bbox: Bbox,
    pub groups: Vec<GroupOut>,
    pub parts: Vec<PartOut>,
    pub instances: Vec<InstanceOut>,
}

/// Decodes a tile, checking every offset against the buffer.
pub fn decode(b: &[u8]) -> Result<TileOut, String> {
    let u = |at: usize| -> Result<u32, String> {
        b.get(at..at + 4).map(|s| u32::from_le_bytes(s.try_into().unwrap())).ok_or_else(|| "tile truncated".into())
    };
    let f = |at: usize| -> Result<f32, String> { u(at).map(f32::from_bits) };
    if u(0)? != MAGIC {
        return Err("not a tile (magic)".into());
    }
    if u(4)? != VERSION {
        return Err(format!("unsupported tile version {}", u(4)?));
    }
    let (gc, pc, ic) = (u(8)? as usize, u(12)? as usize, u(16)? as usize);
    let cube = Cube { origin: [f(24)?, f(28)?, f(32)?], scale: f(36)? };
    let mut bbox = [0.0; 6];
    for (k, v) in bbox.iter_mut().enumerate() {
        *v = f(40 + k * 4)?;
    }
    let parts_at = HEADER_BYTES + gc * GROUP_BYTES;
    let inst_at = parts_at + pc * PART_BYTES;
    let mut parts = Vec::with_capacity(pc);
    for p in 0..pc {
        let a = parts_at + p * PART_BYTES;
        let w: Vec<u32> = (0..8).map(|k| u(a + k * 4)).collect::<Result<_, _>>()?;
        let c = b.get(a + 32..a + 36).ok_or("tile truncated")?;
        let mut pb = [0.0; 6];
        for (k, v) in pb.iter_mut().enumerate() {
            *v = f(a + 36 + k * 4)?;
        }
        parts.push(PartOut {
            express_id: w[0],
            group: w[1],
            v0: w[2],
            vn: w[3],
            i0: w[4],
            n: w[5],
            lod0: w[6],
            lodn: w[7],
            colour: [c[0], c[1], c[2], c[3]],
            bbox: pb,
        });
    }
    let mut instances = Vec::with_capacity(ic);
    for i in 0..ic {
        let a = inst_at + i * INSTANCE_BYTES;
        let mut t = [0.0; 12];
        for (k, v) in t.iter_mut().enumerate() {
            *v = f(a + 12 + k * 4)?;
        }
        let c = b.get(a + 8..a + 12).ok_or("tile truncated")?;
        instances.push(InstanceOut {
            express_id: u(a)?,
            template: u(a + 4)?,
            colour: [c[0], c[1], c[2], c[3]],
            transform: t,
        });
    }
    let mut groups = Vec::with_capacity(gc);
    for g in 0..gc {
        let a = HEADER_BYTES + g * GROUP_BYTES;
        let (vc, inc, lc, width, off) =
            (u(a + 4)? as usize, u(a + 8)? as usize, u(a + 12)? as usize, u(a + 16)?, u(a + 28)? as usize);
        if width != 2 {
            return Err(format!("group {g}: index width {width}"));
        }
        let w = 2;
        let pad = |n: usize| n.div_ceil(4) * 4;
        let end = off + vc * VERTEX_BYTES + pad(inc * w) + pad(lc * w);
        let d = b.get(off..end).ok_or_else(|| format!("group {g} out of bounds"))?;
        let positions = (0..vc)
            .map(|v| [0, 1, 2, 3].map(|k| u16::from_le_bytes([d[v * 8 + k * 2], d[v * 8 + k * 2 + 1]])))
            .collect();
        let normals = (0..vc).map(|v| [0, 1, 2, 3].map(|k| d[vc * 8 + v * 4 + k] as i8)).collect();
        let list = |at: usize, n: usize| -> Vec<u32> {
            (0..n).map(|i| u16::from_le_bytes([d[at + i * w], d[at + i * w + 1]]) as u32).collect()
        };
        let indices = list(vc * VERTEX_BYTES, inc);
        let lod = list(vc * VERTEX_BYTES + pad(inc * w), lc);
        if indices.iter().chain(&lod).any(|&i| i as usize >= vc) {
            return Err(format!("group {g}: index out of range"));
        }
        groups.push(GroupOut { alpha: f(a)?, positions, normals, indices, lod });
    }
    for (k, p) in parts.iter().enumerate() {
        let g = groups.get(p.group as usize).ok_or("part of a missing group")?;
        if p.v0 + p.vn > g.positions.len() as u32
            || p.i0 + p.n > g.indices.len() as u32
            || p.lod0 + p.lodn > g.lod.len() as u32
        {
            return Err(format!("part {} out of its group", p.express_id));
        }
        if g.positions[p.v0 as usize..(p.v0 + p.vn) as usize].iter().any(|q| q[3] as usize != k) {
            return Err(format!("part {k}: a vertex names another part"));
        }
    }
    Ok(TileOut { cube, bbox, groups, parts, instances })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A box mesh (unwelded quads), 12 triangles, at `o` with size `s`.
    pub(crate) fn boxmesh(o: [f32; 3], s: f32) -> (Vec<f32>, Vec<f32>, Vec<u32>) {
        let (mut p, mut n, mut i) = (Vec::new(), Vec::new(), Vec::new());
        let faces: [([f32; 3], [[f32; 3]; 4]); 6] = [
            ([0.0, 0.0, -1.0], [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]]),
            ([0.0, 0.0, 1.0], [[0., 0., 1.], [1., 0., 1.], [1., 1., 1.], [0., 1., 1.]]),
            ([-1.0, 0.0, 0.0], [[0., 0., 0.], [0., 1., 0.], [0., 1., 1.], [0., 0., 1.]]),
            ([1.0, 0.0, 0.0], [[1., 0., 0.], [1., 1., 0.], [1., 1., 1.], [1., 0., 1.]]),
            ([0.0, -1.0, 0.0], [[0., 0., 0.], [1., 0., 0.], [1., 0., 1.], [0., 0., 1.]]),
            ([0.0, 1.0, 0.0], [[0., 1., 0.], [1., 1., 0.], [1., 1., 1.], [0., 1., 1.]]),
        ];
        for (nn, q) in faces {
            let b = (p.len() / 3) as u32;
            for c in q {
                p.extend_from_slice(&[o[0] + c[0] * s, o[1] + c[1] * s, o[2] + c[2] * s]);
                n.extend_from_slice(&nn);
            }
            i.extend_from_slice(&[b, b + 1, b + 2, b, b + 2, b + 3]);
        }
        (p, n, i)
    }

    #[test]
    fn round_trip_groups_parts_and_instances() {
        // element 10: two red meshes (one part) and one green (a part of its own)
        let a = boxmesh([0.0, 0.0, 0.0], 1.0);
        let b = boxmesh([2.0, 0.0, 0.0], 1.0);
        let c = boxmesh([4.0, 1.0, 0.0], 0.5);
        let d = boxmesh([0.0, 2.0, 0.0], 0.5);
        let meshes = [
            MeshIn { express_id: 10, positions: &a.0, normals: &a.1, indices: &a.2, color: [1.0, 0.0, 0.0, 1.0] },
            MeshIn { express_id: 10, positions: &b.0, normals: &b.1, indices: &b.2, color: [1.0, 0.0, 0.0, 1.0] },
            MeshIn { express_id: 10, positions: &d.0, normals: &d.1, indices: &d.2, color: [0.0, 1.0, 0.0, 1.0] },
            MeshIn { express_id: 11, positions: &c.0, normals: &c.1, indices: &c.2, color: [0.2, 0.4, 0.9, 0.304] },
            MeshIn { express_id: 12, positions: &[], normals: &[], indices: &[], color: [1.0; 4] },
        ];
        let inst = [InstanceIn {
            express_id: 99,
            template: 3,
            color: [0.5, 0.5, 0.5, 1.0],
            transform: [1.0, 0.0, 0.0, 5.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, -2.0],
        }];
        let bytes = encode(&meshes, &inst, false);
        assert_eq!(bytes.len() % 4, 0);
        let t = decode(&bytes).unwrap();
        assert_eq!(t.bbox, [0.0, 0.0, 0.0, 4.5, 2.5, 1.0]);
        assert_eq!(t.groups.len(), 2);
        assert_eq!((t.groups[0].alpha, t.groups[1].alpha), (1.0, 0.3));
        assert_eq!(t.groups[0].positions.len(), 72);
        // element 10's red meshes are one part, its green one another; the empty mesh is gone
        let ids: Vec<(u32, u32, u32, u32)> = t.parts.iter().map(|p| (p.express_id, p.group, p.vn, p.n)).collect();
        assert_eq!(ids, vec![(10, 0, 48, 72), (10, 0, 24, 36), (11, 1, 24, 36)]);
        assert_eq!(t.parts[0].bbox, [0.0, 0.0, 0.0, 3.0, 1.0, 1.0]);
        // vertices come back within the cube's step and name their part; colours and normals as the viewer writes them
        let v = t.cube.dequantize(t.groups[0].positions[24 + 6]);
        assert!((v[0] - b.0[18]).abs() < t.cube.max_error() + 1e-6);
        assert!(t.groups[0].positions[..48].iter().all(|q| q[3] == 0));
        assert!(t.groups[0].positions[48..].iter().all(|q| q[3] == 1));
        assert!(t.groups[1].positions.iter().all(|q| q[3] == 2));
        assert_eq!((t.parts[0].colour, t.parts[1].colour), ([255, 0, 0, 255], [0, 255, 0, 255]));
        assert_eq!(t.groups[0].normals[0], [0, 0, -127, 0]);
        assert_eq!(t.groups[0].indices[36], 24, "second mesh's indexes count from the group");
        assert_eq!(
            t.instances,
            vec![InstanceOut {
                express_id: 99,
                template: 3,
                colour: [188, 188, 188, 255],
                transform: inst[0].transform
            }]
        );
    }

    #[test]
    fn dense_groups_get_a_lod_range_per_part() {
        // two finely tessellated planes side by side, one element each: enough triangles for a LOD
        let a = crate::lod::tests::grid(40, 10.0, 0.0);
        let b = crate::lod::tests::grid(40, 10.0, 10.0);
        let meshes = [
            MeshIn { express_id: 1, positions: &a.0, normals: &a.1, indices: &a.2, color: [1.0; 4] },
            MeshIn { express_id: 2, positions: &b.0, normals: &b.1, indices: &b.2, color: [1.0; 4] },
        ];
        let t = decode(&encode(&meshes, &[], true)).unwrap();
        let g = &t.groups[0];
        assert!(!g.lod.is_empty() && g.lod.len() < g.indices.len());
        assert_eq!(t.parts.len(), 2);
        assert_eq!(t.parts.iter().map(|p| p.lodn).sum::<u32>() as usize, g.lod.len());
        for p in &t.parts {
            for &i in &g.lod[p.lod0 as usize..(p.lod0 + p.lodn) as usize] {
                assert!(i >= p.v0 && i < p.v0 + p.vn, "a part's LOD uses its own vertices");
            }
        }
    }

    #[test]
    fn a_transparency_past_65536_vertices_gets_another_group_and_bad_bytes_are_refused() {
        let (p, n, i) = boxmesh([0.0; 3], 1.0);
        let many: Vec<MeshIn> = (0..3000)
            .map(|k| MeshIn { express_id: k, positions: &p, normals: &n, indices: &i, color: [1.0; 4] })
            .collect();
        let bytes = encode(&many, &[], false);
        let t = decode(&bytes).unwrap();
        // 2730 boxes of 24 vertices fill the first group; every index fits 16 bits
        assert_eq!(t.groups.len(), 2);
        assert_eq!((t.groups[0].positions.len(), t.groups[1].positions.len()), (65_520, 6_480));
        assert_eq!(t.parts[2730].group, 1);
        assert_eq!(t.groups[1].positions[0][3], 2730, "a part's number counts over the whole tile");
        assert!(decode(&bytes[..bytes.len() - 4]).is_err());
        let mut bad = bytes.clone();
        bad[4] = 9;
        assert!(decode(&bad).unwrap_err().contains("version"));
        assert!(decode(b"nope").is_err());
        let empty = decode(&encode(&[], &[], true)).unwrap();
        assert!(empty.groups.is_empty() && empty.parts.is_empty());
    }
}
