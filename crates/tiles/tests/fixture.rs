// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The tile the TypeScript reader is tested against (packages/viewer/test/tile-format.test.ts): made here from
//! generated geometry, kept byte for byte in test-models/tiles/. `OMV_UPDATE_FIXTURES=1 cargo test -p omv-tiles`
//! writes it anew after a deliberate format change.

use std::path::PathBuf;

use omv_tiles::format::{InstanceIn, MeshIn, decode, encode};

/// A welded plane of n × n quads in the xz plane at height y.
fn plane(n: usize, size: f32, x0: f32, y: f32) -> (Vec<f32>, Vec<f32>, Vec<u32>) {
    let (mut p, mut nrm, mut ind) = (Vec::new(), Vec::new(), Vec::new());
    let s = size / n as f32;
    for i in 0..=n {
        for j in 0..=n {
            p.extend_from_slice(&[x0 + i as f32 * s, y, j as f32 * s]);
            nrm.extend_from_slice(&[0.0, 1.0, 0.0]);
        }
    }
    let v = |i: usize, j: usize| (i * (n + 1) + j) as u32;
    for i in 0..n {
        for j in 0..n {
            ind.extend_from_slice(&[v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1)]);
        }
    }
    (p, nrm, ind)
}

/// Two opaque elements (dense: they get a LOD), a glass pane, and two instances of template 7.
pub fn sample() -> Vec<u8> {
    let a = plane(40, 2.0, 0.0, 0.0);
    let b = plane(40, 2.0, 2.0, 0.25);
    let glass = plane(1, 1.0, 1.0, 0.5);
    let meshes = [
        MeshIn { express_id: 101, positions: &a.0, normals: &a.1, indices: &a.2, color: [0.8, 0.2, 0.1, 1.0] },
        MeshIn { express_id: 102, positions: &b.0, normals: &b.1, indices: &b.2, color: [0.1, 0.5, 0.9, 1.0] },
        MeshIn {
            express_id: 103,
            positions: &glass.0,
            normals: &glass.1,
            indices: &glass.2,
            color: [0.6, 0.8, 1.0, 0.4],
        },
    ];
    let instances = [
        InstanceIn {
            express_id: 201,
            template: 7,
            color: [0.5, 0.5, 0.5, 1.0],
            transform: [1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 2.0, 0.0, 0.0, 1.0, 3.0],
        },
        InstanceIn {
            express_id: 202,
            template: 7,
            color: [1.0, 1.0, 0.0, 1.0],
            transform: [0.0, 0.0, -1.0, 4.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.5],
        },
    ];
    encode(&meshes, &instances, true)
}

#[test]
fn the_typescript_readers_fixture_is_current() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../test-models/tiles/sample-v2.omvt");
    let bytes = sample();
    let t = decode(&bytes).unwrap();
    assert_eq!(t.groups.len(), 2);
    assert!(!t.groups[0].lod.is_empty(), "the dense planes have a LOD");
    if std::env::var_os("OMV_UPDATE_FIXTURES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &bytes).unwrap();
    }
    let kept = std::fs::read(&path).expect("fixture missing: run with OMV_UPDATE_FIXTURES=1");
    assert!(kept == bytes, "the tile format changed: update the fixture (OMV_UPDATE_FIXTURES=1) and the TS reader");
}
