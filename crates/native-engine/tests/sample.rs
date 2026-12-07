// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The engine on test-models/omv-sample.ifc (hand-written, values listed in test-models/README.md).

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use omv_native_engine::budget::Budget;
use omv_native_engine::cache::{GeometryCache, cache_key};
use omv_native_engine::model::Model;
use omv_native_engine::stream::{StreamError, StreamStatus, stream_to_cache};

fn sample() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../test-models/omv-sample.ifc")
}

#[test]
fn builds_the_spatial_tree_and_storeys() {
    let model = Model::open(&sample()).unwrap();
    let tree = model.tree().unwrap().expect("the sample has a project");
    assert_eq!((tree.id, tree.ty.as_str(), tree.name.as_str()), (1, "IfcProject", "Test project"));
    let building = &tree.children[0].children[0];
    assert_eq!(building.ty, "IfcBuilding");
    let first = &building.children[0];
    assert_eq!(first.name, "1. krs");
    let ids: Vec<u32> = first.children.iter().map(|c| c.id).collect();
    for id in [200, 100, 400, 300] {
        assert!(ids.contains(&id), "storey 1 holds #{id}: {ids:?}");
    }

    let storeys = model.storeys().unwrap();
    assert_eq!(storeys.len(), 2);
    assert_eq!((storeys[1].name.as_str(), storeys[1].elevation), ("2. krs", Some(3.0)));
}

#[test]
fn streams_the_sample_into_the_cache_and_replays_it() {
    let dir = tempfile::tempdir().unwrap();
    let cache = GeometryCache::new(dir.path(), u64::MAX);
    let model = Model::open(&sample()).unwrap();
    let key = cache_key(model.path()).unwrap();
    let status = StreamStatus::default();
    let notified = AtomicU32::new(0);
    let stats = stream_to_cache(
        model.bytes(),
        &key,
        &cache,
        Budget::new(512 << 20, 2),
        Arc::new(AtomicBool::new(false)),
        &status,
        &|_| {
            notified.fetch_add(1, Ordering::Relaxed);
        },
    )
    .unwrap();

    assert_eq!(stats.total_meshes, 4, "two walls, a space and a pipe: {stats:?}");
    assert!(stats.total_triangles >= 4 * 12);
    assert!(status.done.load(Ordering::Acquire));
    assert_eq!(status.ready_shards.load(Ordering::Acquire), stats.shard_count);
    assert_eq!(notified.load(Ordering::Relaxed), stats.shard_count);

    let manifest = cache.manifest(&key).expect("a finished entry");
    assert_eq!((manifest.total_meshes, manifest.shard_count), (4, stats.shard_count));

    let mut ids = Vec::new();
    let mut max_y = f32::MIN;
    for i in 0..manifest.shard_count {
        let t = omv_tiles::format::decode(&cache.read_tile(&key, i).unwrap()).unwrap();
        for p in &t.parts {
            ids.push(p.express_id);
            let g = &t.groups[p.group as usize];
            assert_eq!(g.positions.len(), g.normals.len());
            if p.express_id == 100 {
                for q in &g.positions[p.v0 as usize..(p.v0 + p.vn) as usize] {
                    max_y = max_y.max(t.cube.dequantize(*q)[1]);
                }
            }
        }
    }
    ids.sort();
    ids.dedup();
    assert_eq!(ids, vec![100, 200, 300, 400]);
    // Y is up and in metres: wall 1 is 3000 mm high on storey 1 at 0 mm
    assert!((max_y - 3.0).abs() < 2e-3, "wall top at {max_y} (within the tile's quantization step)");
}

#[test]
fn a_cancelled_run_leaves_no_cache_entry() {
    let dir = tempfile::tempdir().unwrap();
    let cache = GeometryCache::new(dir.path(), u64::MAX);
    let model = Model::open(&sample()).unwrap();
    let key = cache_key(model.path()).unwrap();
    let status = StreamStatus::default();
    let cancel = Arc::new(AtomicBool::new(true));
    let err =
        stream_to_cache(model.bytes(), &key, &cache, Budget::new(512 << 20, 1), cancel, &status, &|_| {}).unwrap_err();
    assert_eq!(err, StreamError::Cancelled);
    assert!(status.failed().is_some());
    assert!(!cache.entry_dir(&key).exists());
    assert!(cache.manifest(&key).is_none());
}
