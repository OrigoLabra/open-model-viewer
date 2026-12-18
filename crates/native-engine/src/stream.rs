// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! One geometry run: IFClite's native pipeline (`ifc_lite_processing::process`) over the mmapped file, in a worker
//! pool sized by the [`Budget`], with every batch packed into geometry tiles (crate::tiles) by where it is
//! (crate::cells), which a writer thread puts in the [`GeometryCache`]. Nothing is kept but the cubes still filling
//! (capped by the budget): a tile lives until it is on disk. The queue to the writer is bounded, so a slow disk slows
//! meshing down instead of filling memory. The page reads finished
//! tiles from disk at its own pace (IFClite's pull protocol), so it can never be flooded either.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub use ifc_lite_processing::TessellationQuality;
use ifc_lite_processing::{
    Batching, Features, FrameEvent, MeshData, ProcessingRequest, ProcessingSink, geometry_pool_builder, process,
};
use serde::Serialize;

use crate::budget::Budget;
use crate::cache::{GeometryCache, Manifest};
use crate::cells::CellTiler;
use crate::tiles::{TileMesh, encode_tile};

/// What `get_native_geometry_cache_stream_status` reports while a run writes tiles (the shape of IFClite's
/// `NativeGeometryCacheStreamStatus`: its "shards" are our tiles).
#[derive(Debug, Default)]
pub struct StreamStatus {
    pub ready_shards: AtomicU32,
    pub ready_meshes: AtomicU64,
    /// IFClite's estimate of the meshes the whole run makes (0 until the first batch): progress is
    /// `ready_meshes / total_meshes`.
    pub total_meshes: AtomicU64,
    pub done: AtomicBool,
    pub error: Mutex<Option<String>>,
    /// The model's frame (as `StreamStats::origin_shift`), known before the first tile: a page lines models up with
    /// it while they are still being meshed.
    pub origin_shift: Mutex<Option<[f64; 3]>>,
}

impl StreamStatus {
    pub fn fail(&self, message: impl Into<String>) {
        *self.error.lock().unwrap() = Some(message.into());
    }

    pub fn failed(&self) -> Option<String> {
        self.error.lock().unwrap().clone()
    }
}

/// The run's result, in the shape IFClite's `NativeBridge` reads from `get_geometry_streaming_from_path`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamStats {
    pub total_meshes: u64,
    pub total_vertices: u64,
    pub total_triangles: u64,
    pub parse_time_ms: u64,
    pub entity_scan_time_ms: u64,
    pub lookup_time_ms: u64,
    pub preprocess_time_ms: u64,
    pub geometry_time_ms: u64,
    pub total_time_ms: u64,
    pub first_chunk_ready_time_ms: u64,
    pub shard_count: u32,
    pub bytes: u64,
    pub origin_shift: [f64; 3],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamError {
    Cancelled,
    Failed(String),
}

impl std::fmt::Display for StreamError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => f.write_str("cancelled"),
            Self::Failed(m) => f.write_str(m),
        }
    }
}

/// IFC Z-up to the viewer's Y-up, `(x, y, z) → (x, z, −y)`: the same swap IFClite's WASM build makes
/// (`zup_to_yup`), so native meshes match the browser's `MeshData`. The mesh's own `origin` (f64) is added first,
/// because a tile has no per-mesh origin; positions are already relative to IFClite's model frame (RTC), so the f32
/// result keeps its precision.
pub fn bake(mesh: &MeshData) -> Option<TileMesh> {
    if mesh.indices.is_empty() || mesh.positions.len() < 9 {
        return None;
    }
    let o = mesh.origin;
    let mut positions = Vec::with_capacity(mesh.positions.len());
    for p in mesh.positions.as_chunks::<3>().0 {
        let (x, y, z) = (o[0] + p[0] as f64, o[1] + p[1] as f64, o[2] + p[2] as f64);
        positions.extend_from_slice(&[x as f32, z as f32, -y as f32]);
    }
    let mut normals = Vec::with_capacity(mesh.normals.len());
    for n in mesh.normals.as_chunks::<3>().0 {
        normals.extend_from_slice(&[n[0], n[2], -n[1]]);
    }
    Some(TileMesh { express_id: mesh.express_id, positions, normals, indices: mesh.indices.clone(), color: mesh.color })
}

/// A finished tile on its way to the disk: its number, its bytes, and the meshes made up to and including it.
type Finished = (u32, Vec<u8>, u64);

struct CacheSink<'a> {
    tiler: CellTiler,
    tx: SyncSender<Finished>,
    cancel: &'a AtomicBool,
    status: &'a StreamStatus,
    next_shard: u32,
    meshes: u64,
    vertices: u64,
    triangles: u64,
    total: u32,
    start: Instant,
    first_chunk_ms: Option<u64>,
    origin_shift: [f64; 3],
    /// Whether a class is a void (`crate::index::void`), by its name as IFClite gives it.
    voids: HashMap<String, bool>,
}

impl CacheSink<'_> {
    /// Encodes and queues a tile. `processed`: the meshes made up to and including it.
    fn send(&mut self, meshes: Vec<TileMesh>, processed: u64) {
        if meshes.is_empty() {
            return;
        }
        let bytes = encode_tile(&meshes);
        // Blocks while the queue is full: back-pressure from the disk to the meshing.
        if self.tx.send((self.next_shard, bytes, processed)).is_err() {
            self.cancel.store(true, Ordering::Relaxed);
        }
        self.next_shard += 1;
    }
}

impl ProcessingSink for CacheSink<'_> {
    fn on_frame(&mut self, frame: &FrameEvent) {
        let (x, y, z) = frame.frame.rtc_offset();
        self.origin_shift = [x, z, -y];
        *self.status.origin_shift.lock().unwrap() = Some(self.origin_shift);
    }

    fn on_batch(&mut self, meshes: &[MeshData], _processed: usize, total: usize) {
        self.total = total as u32;
        self.status.total_meshes.store(total as u64, Ordering::Release);
        self.first_chunk_ms.get_or_insert_with(|| self.start.elapsed().as_millis() as u64);
        for m in meshes {
            // an opening is a void, not a surface: no tile draws it (the index has no row for it either)
            if *self.voids.entry(m.ifc_type.clone()).or_insert_with(|| crate::index::void(&m.ifc_type)) {
                continue;
            }
            let Some(mesh) = bake(m) else { continue };
            self.meshes += 1;
            self.vertices += (mesh.positions.len() / 3) as u64;
            self.triangles += (mesh.indices.len() / 3) as u64;
            for tile in self.tiler.push(mesh) {
                // meshes still in a cube that is filling are not in any tile yet
                let processed = self.meshes - self.tiler.held_meshes() as u64;
                self.send(tile, processed);
            }
        }
    }
}

/// Meshes `bytes` (the mmapped IFC) into cache entry `key`. On success the entry is finished (manifest written) and
/// `status.done` is set; on failure or cancel the entry is removed. `on_shard` is called after each tile is on disk.
pub fn stream_to_cache(
    bytes: &[u8],
    key: &str,
    cache: &GeometryCache,
    budget: Budget,
    cancel: Arc<AtomicBool>,
    status: &StreamStatus,
    on_shard: &(dyn Fn(u32) + Sync),
) -> Result<StreamStats, StreamError> {
    stream_to_cache_at(bytes, key, cache, budget, TessellationQuality::default(), cancel, status, on_shard)
}

/// [`stream_to_cache`] at another tessellation quality than IFClite's default (benchmarks: the app always meshes at
/// the default). The cache key does not include the quality: use a cache of its own.
#[allow(clippy::too_many_arguments)]
pub fn stream_to_cache_at(
    bytes: &[u8],
    key: &str,
    cache: &GeometryCache,
    budget: Budget,
    quality: TessellationQuality,
    cancel: Arc<AtomicBool>,
    status: &StreamStatus,
    on_shard: &(dyn Fn(u32) + Sync),
) -> Result<StreamStats, StreamError> {
    let result = run(bytes, key, cache, budget, quality, cancel.clone(), status, on_shard);
    match &result {
        Ok(_) => status.done.store(true, Ordering::Release),
        Err(e) => {
            cache.discard(key);
            status.fail(e.to_string());
        }
    }
    result
}

#[allow(clippy::too_many_arguments)]
fn run(
    bytes: &[u8],
    key: &str,
    cache: &GeometryCache,
    budget: Budget,
    quality: TessellationQuality,
    cancel: Arc<AtomicBool>,
    status: &StreamStatus,
    on_shard: &(dyn Fn(u32) + Sync),
) -> Result<StreamStats, StreamError> {
    let start = Instant::now();
    let io = |e: std::io::Error| StreamError::Failed(format!("geometry cache: {e}"));
    cache.begin(key).map_err(io)?;
    let pool = geometry_pool_builder()
        .num_threads(budget.threads)
        .build()
        .map_err(|e| StreamError::Failed(format!("thread pool: {e}")))?;
    let (tx, rx) = sync_channel::<Finished>(budget.queue);
    let write_error: Mutex<Option<std::io::Error>> = Mutex::new(None);
    let written = AtomicU64::new(0);

    let (result, sink) = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            for (index, data, processed) in rx {
                if let Err(e) = cache.write_tile(key, index, &data) {
                    *write_error.lock().unwrap() = Some(e);
                    cancel.store(true, Ordering::Relaxed);
                    return;
                }
                written.fetch_add(data.len() as u64, Ordering::Relaxed);
                status.ready_meshes.store(processed, Ordering::Release);
                status.ready_shards.store(index + 1, Ordering::Release);
                on_shard(index);
            }
        });
        let mut sink = CacheSink {
            tiler: CellTiler::new(budget.cell_m, budget.shard_bytes, budget.cells_bytes),
            tx,
            cancel: &cancel,
            status,
            next_shard: 0,
            meshes: 0,
            vertices: 0,
            triangles: 0,
            total: 0,
            start,
            first_chunk_ms: None,
            origin_shift: [0.0; 3],
            voids: HashMap::new(),
        };
        let request = ProcessingRequest::default()
            .batching(Batching::new(budget.chunk.min(64), budget.chunk))
            // Each batch goes to disk as it is made; retaining it in the result would hold the whole model.
            .retain_meshes(false)
            .quality(quality)
            .features(Features::default().properties(false).presentation_layers(false))
            .cancel(cancel.clone());
        let result = pool.install(|| process(bytes, &request, &mut sink));
        let tiler = std::mem::replace(&mut sink.tiler, CellTiler::new(1.0, 1, 1));
        let processed = sink.meshes;
        for tile in tiler.finish() {
            sink.send(tile, processed);
        }
        let stats =
            (sink.meshes, sink.vertices, sink.triangles, sink.next_shard, sink.first_chunk_ms, sink.origin_shift);
        drop(sink); // drops the sender: the writer drains the queue and ends
        let _ = writer.join();
        (result, stats)
    });

    if let Some(e) = write_error.lock().unwrap().take() {
        return Err(io(e));
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(StreamError::Cancelled);
    }
    let (meshes, vertices, triangles, shards, first_chunk_ms, origin_shift) = sink;
    let s = &result.stats;
    let stats = StreamStats {
        total_meshes: meshes,
        total_vertices: vertices,
        total_triangles: triangles,
        parse_time_ms: s.parse_time_ms,
        entity_scan_time_ms: s.entity_scan_time_ms,
        lookup_time_ms: s.lookup_time_ms,
        preprocess_time_ms: s.preprocess_time_ms,
        geometry_time_ms: s.geometry_time_ms,
        total_time_ms: start.elapsed().as_millis() as u64,
        first_chunk_ready_time_ms: first_chunk_ms.unwrap_or(0),
        shard_count: shards,
        bytes: written.load(Ordering::Relaxed),
        origin_shift,
    };
    let manifest = Manifest {
        version: 3,
        total_meshes: meshes,
        total_vertices: vertices,
        total_triangles: triangles,
        shard_count: shards,
        metadata_snapshot_size: 0,
        source_size: bytes.len() as u64,
        bytes: stats.bytes,
        origin_shift,
    };
    cache.finish(key, &manifest).map_err(io)?;
    Ok(stats)
}
