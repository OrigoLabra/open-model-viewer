// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The native IFClite engine (crates/native-engine) as Tauri commands.
//!
//! Meshing and its progress keep the names and shapes of IFClite's documented host contract
//! (https://ifclite.dev/docs/guide/desktop/, `NativeBridge` in `@ifc-lite/geometry`, its path-and-cache variant; its
//! "shards" are our tiles). The geometry itself is our tile format (`OMVT`, crates/tiles: the GPU's layout, 12 bytes
//! a vertex), not IFClite's packed shard, so IFClite's own JS does not read this cache:
//!
//! | command                                    | what it does                                                   |
//! |--------------------------------------------|----------------------------------------------------------------|
//! | `get_geometry_streaming_from_path`         | meshes the file into cache tiles; resolves with the stats     |
//! | `get_native_geometry_cache_stream_status`  | how many tiles are on disk, done/failed                        |
//! | `native_geometry_tile`                     | one tile, raw bytes (an `ArrayBuffer` in the page, no JSON)    |
//! | `native_pick`                              | the element a ray meets, tried on the tiles on disk            |
//! | `get_native_geometry_cache_manifest`       | a finished cache entry, or null: a second open replays it     |
//! | event `native-shard-ready`                 | `{ shardIndex, cacheKey, jobId }` after each tile is written  |
//!
//! The page pulls tiles one by one at its own pace, so it is never flooded; meshing waits for the disk through a
//! bounded queue, so memory stays within the budget whatever the page does. The page keeps no copy of a tile once
//! the GPU has it: it picks with `native_pick` and reads a tile again when it needs it again.
//!
//! IFClite's other commands (`get_geometry`, `get_geometry_from_path`, `get_geometry_streaming`) are deliberately
//! NOT registered: they pass the file's bytes through IPC or return all geometry at once as JSON, which is exactly
//! what freezes an 8 GB machine on a 1 GB model. A page must use the path commands above (our adapter in
//! packages/desktop-bridge does; IFClite's `GeometryProcessor` needs `processStreamingPath` /
//! `processStreamingCache`, not `processStreaming(bytes)`).
//!
//! Our own commands: `native_model_open` / `native_model_close` (mmap the file, compute its cache key),
//! `native_model_index` (the full model index the tables need, raw bytes of the compact format of
//! crates/native-engine/src/index.rs, cached next to the geometry) with `native_index_status` (its progress),
//! `native_properties`, `native_spatial_tree`, `native_storeys` (lazy, by express id), `native_cancel` (geometry and
//! index), `native_clear_cache`. Every path goes through [`crate::open::allowed_path`]: the engine reads only files the user
//! opened.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use omv_native_engine::budget::Budget;
use omv_native_engine::cache::{self, GeometryCache, Manifest, is_valid_key};
use omv_native_engine::index::{IndexStatus, build_in_thread};
use omv_native_engine::model::{Model, PropSet, Storey, TreeNode};
use omv_native_engine::pick;
#[cfg(not(feature = "bench"))]
use omv_native_engine::stream::stream_to_cache;
use omv_native_engine::stream::{StreamStats, StreamStatus};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

/// Default size cap of the geometry cache: a few large models (a large MEP model can make more geometry than its IFC file's size).
const DEFAULT_CACHE_CAP: u64 = 8 << 30;
pub const SHARD_READY_EVENT: &str = "native-shard-ready";

/// Mirrors `NativeEngineStatus` in packages/desktop-bridge/src/types.ts.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NativeEngineStatus {
    pub available: bool,
    pub engine: Option<&'static str>,
    pub version: Option<&'static str>,
    /// The machine's memory in bytes (for the warning before large models are opened together), when known.
    pub memory: Option<u64>,
}

/// The machine's physical memory, when the system says.
pub fn physical_memory() -> Option<u64> {
    #[cfg(unix)]
    {
        // SAFETY: sysconf only reads system configuration.
        let (pages, size) = unsafe { (libc::sysconf(libc::_SC_PHYS_PAGES), libc::sysconf(libc::_SC_PAGESIZE)) };
        (pages > 0 && size > 0).then(|| pages as u64 * size as u64)
    }
    #[cfg(not(unix))]
    None
}

struct Job {
    status: StreamStatus,
    cancel: Arc<AtomicBool>,
}

/// The engine's state in the app: the cache, the budget, opened models and running streams, all by cache key.
pub struct NativeEngine {
    cache: GeometryCache,
    budget: Budget,
    models: Mutex<HashMap<String, Arc<Model>>>,
    /// How many times the page has each model open (the same file can be open next to itself).
    opens: Mutex<HashMap<String, usize>>,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    /// Model index builds running now.
    indexes: Mutex<HashMap<String, Arc<IndexStatus>>>,
}

impl NativeEngine {
    pub fn new(cache_root: PathBuf) -> Self {
        let cap = std::env::var("OMV_GEOMETRY_CACHE_MB")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map_or(DEFAULT_CACHE_CAP, |mb| mb << 20);
        let engine = Self {
            cache: GeometryCache::new(cache_root, cap),
            budget: Budget::from_env(),
            models: Mutex::default(),
            opens: Mutex::default(),
            jobs: Mutex::default(),
            indexes: Mutex::default(),
        };
        // Leftovers of a run that was killed, and anything over the cap.
        engine.cache.evict(&[]);
        engine
    }

    fn busy(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.jobs.lock().unwrap().keys().cloned().collect();
        keys.extend(self.indexes.lock().unwrap().keys().cloned());
        keys.extend(self.models.lock().unwrap().keys().cloned());
        keys
    }

    fn model(&self, key: &str) -> Result<Arc<Model>, String> {
        self.models.lock().unwrap().get(key).cloned().ok_or_else(|| "this model is not open".to_string())
    }

    /// Clears the geometry cache except entries in use; returns the bytes freed.
    pub fn clear_cache(&self) -> u64 {
        self.cache.clear(&self.busy())
    }
}

fn valid(key: &str) -> Result<(), String> {
    if is_valid_key(key) { Ok(()) } else { Err("invalid cache key".into()) }
}

#[tauri::command]
pub fn native_engine_status() -> NativeEngineStatus {
    NativeEngineStatus {
        available: true,
        engine: Some("ifc-lite"),
        version: Some(omv_native_engine::IFCLITE_VERSION),
        memory: physical_memory(),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedModel {
    /// Names the model in every later call, and its geometry in the cache.
    pub cache_key: String,
    /// The geometry is already in the cache: stream it with the cache commands, no meshing needed.
    pub cached: bool,
    pub size: u64,
}

/// Maps the file (nothing is read yet) and computes its cache key.
#[tauri::command]
pub async fn native_model_open<R: Runtime>(
    app: AppHandle<R>,
    engine: State<'_, NativeEngine>,
    path: String,
) -> Result<OpenedModel, String> {
    let path = crate::open::allowed_path(&app, &path)?;
    let p = path.clone();
    let (key, model) = tauri::async_runtime::spawn_blocking(move || -> std::io::Result<(String, Model)> {
        Ok((cache::cache_key(&p)?, Model::open(&p)?))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("{}: {e}", path.display()))?;
    let size = model.bytes().len() as u64;
    engine.models.lock().unwrap().entry(key.clone()).or_insert_with(|| Arc::new(model));
    *engine.opens.lock().unwrap().entry(key.clone()).or_default() += 1;
    let cached = engine.cache.manifest(&key).is_some();
    Ok(OpenedModel { cache_key: key, cached, size })
}

/// Closes one open of the model; the last one unmaps the file (a running index build stops). Its cached geometry and
/// index stay.
#[tauri::command]
pub fn native_model_close(engine: State<'_, NativeEngine>, cache_key: String) {
    {
        let mut opens = engine.opens.lock().unwrap();
        match opens.get_mut(&cache_key) {
            Some(n) if *n > 1 => {
                *n -= 1;
                return;
            }
            _ => {
                opens.remove(&cache_key);
            }
        }
    }
    if let Some(s) = engine.indexes.lock().unwrap().get(&cache_key) {
        s.cancel.store(true, Ordering::Relaxed);
    }
    engine.models.lock().unwrap().remove(&cache_key);
}

/// The model's full index (packages/core `ModelIndexData` in the compact format, expanded by `expandIndex`) as raw
/// bytes: from the cache next to the geometry, else built from the mmapped file (stopped by `native_cancel`, its
/// progress in `native_index_status`) and cached for the next open. The page asks for it once the geometry is done
/// (or at once when the geometry comes from the cache), so the two never hold memory at the same time.
#[tauri::command]
pub async fn native_model_index(
    engine: State<'_, NativeEngine>,
    cache_key: String,
) -> Result<tauri::ipc::Response, String> {
    valid(&cache_key)?;
    let model = engine.model(&cache_key)?;
    let status = {
        let mut indexes = engine.indexes.lock().unwrap();
        if indexes.contains_key(&cache_key) {
            return Err("this model's index is already being made".into());
        }
        let status = Arc::new(IndexStatus::default());
        indexes.insert(cache_key.clone(), status.clone());
        status
    };
    let (cache, key, st) = (engine.cache.clone(), cache_key.clone(), status.clone());
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        if let Some(bytes) = cache.read_index(&key) {
            st.progress.store(1000, Ordering::Relaxed);
            return Ok(bytes);
        }
        let started = std::time::Instant::now();
        let (bytes, counts) = build_in_thread(&model, &st).map_err(|e| e.to_string())?;
        eprintln!(
            "open-model-viewer: model index of {} elements ({} sets, {} prop lists, {} strings), {:.1} MB in {:.1} s",
            counts.elements,
            counts.sets,
            counts.prop_lists,
            counts.strings,
            bytes.len() as f64 / 1e6,
            started.elapsed().as_secs_f64()
        );
        if let Err(e) = cache.write_index(&key, &bytes) {
            eprintln!("open-model-viewer: the model index was not cached: {e}");
        }
        Ok(bytes)
    })
    .await
    .map_err(|e| e.to_string());
    engine.indexes.lock().unwrap().remove(&cache_key);
    Ok(tauri::ipc::Response::new(result??))
}

/// How far a running index build is, 0–1; null when none is running.
#[tauri::command]
pub fn native_index_status(engine: State<'_, NativeEngine>, cache_key: String) -> Option<f64> {
    engine.indexes.lock().unwrap().get(&cache_key).map(|s| f64::from(s.progress.load(Ordering::Relaxed)) / 1000.0)
}

#[derive(Debug, Clone, Serialize)]
struct ShardReady<'a> {
    #[serde(rename = "shardIndex")]
    shard_index: u32,
    #[serde(rename = "cacheKey")]
    cache_key: &'a str,
    #[serde(rename = "jobId", skip_serializing_if = "Option::is_none")]
    job_id: Option<&'a str>,
}

/// IFClite's `get_geometry_streaming_from_path`: meshes the file into the cache entry `cache_key`, which must be the
/// file's current key (from `native_model_open`). Resolves when the entry is finished.
#[tauri::command]
pub async fn get_geometry_streaming_from_path<R: Runtime>(
    app: AppHandle<R>,
    engine: State<'_, NativeEngine>,
    path: String,
    cache_key: String,
    job_id: Option<String>,
) -> Result<StreamStats, String> {
    valid(&cache_key)?;
    let path = crate::open::allowed_path(&app, &path)?;
    let model = match engine.models.lock().unwrap().get(&cache_key) {
        Some(m) if m.path() == path => Some(m.clone()),
        _ => None,
    };
    let model = match model {
        Some(m) => m,
        None => {
            // Not opened through native_model_open: open it now, and refuse a key that is not this file's.
            let p = path.clone();
            let (key, m) = tauri::async_runtime::spawn_blocking(move || -> std::io::Result<(String, Model)> {
                Ok((cache::cache_key(&p)?, Model::open(&p)?))
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
            if key != cache_key {
                return Err("the file has changed since it was opened; open it again".into());
            }
            let m = Arc::new(m);
            engine.models.lock().unwrap().insert(key, m.clone());
            m
        }
    };
    let job = {
        let mut jobs = engine.jobs.lock().unwrap();
        if jobs.get(&cache_key).is_some_and(|j| !j.status.done.load(Ordering::Acquire) && j.status.failed().is_none()) {
            return Err("this model's geometry is already being made".into());
        }
        let job = Arc::new(Job { status: StreamStatus::default(), cancel: Arc::new(AtomicBool::new(false)) });
        jobs.insert(cache_key.clone(), job.clone());
        job
    };

    let cache = engine.cache.clone();
    let budget = engine.budget;
    let (key, handle) = (cache_key.clone(), app.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let emit = |index: u32| {
            let payload = ShardReady { shard_index: index, cache_key: &key, job_id: job_id.as_deref() };
            let _ = handle.emit(SHARD_READY_EVENT, payload);
        };
        #[cfg(not(feature = "bench"))]
        return stream_to_cache(model.bytes(), &key, &cache, budget, job.cancel.clone(), &job.status, &emit);
        // the benchmark build may mesh at another quality (bench.rs)
        #[cfg(feature = "bench")]
        omv_native_engine::stream::stream_to_cache_at(
            model.bytes(),
            &key,
            &cache,
            budget,
            crate::bench::quality(),
            job.cancel.clone(),
            &job.status,
            &emit,
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    if result.is_ok() {
        // Finished entries are served from disk from now on.
        engine.jobs.lock().unwrap().remove(&cache_key);
    }
    let busy = engine.busy();
    let cache = engine.cache.clone();
    tauri::async_runtime::spawn_blocking(move || cache.evict(&busy));
    result.map_err(|e| e.to_string())
}

/// IFClite's `NativeGeometryCacheStreamStatus`.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StreamStatusDto {
    pub cache_key: String,
    pub total_meshes: u64,
    pub ready_shard_count: u32,
    pub ready_meshes: u64,
    pub done: bool,
    pub failed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    /// Ours: the model's frame (metres, Y up) once known, so a page lines models up while they are being meshed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin_shift: Option<[f64; 3]>,
}

#[tauri::command]
pub fn get_native_geometry_cache_stream_status(
    engine: State<'_, NativeEngine>,
    cache_key: String,
) -> Result<Option<StreamStatusDto>, String> {
    valid(&cache_key)?;
    if let Some(job) = engine.jobs.lock().unwrap().get(&cache_key) {
        let s = &job.status;
        let ready_meshes = s.ready_meshes.load(Ordering::Acquire);
        let error = s.failed();
        return Ok(Some(StreamStatusDto {
            cache_key,
            total_meshes: s.total_meshes.load(Ordering::Acquire).max(ready_meshes),
            ready_shard_count: s.ready_shards.load(Ordering::Acquire),
            ready_meshes,
            done: s.done.load(Ordering::Acquire),
            failed: error.is_some(),
            error_message: error,
            origin_shift: *s.origin_shift.lock().unwrap(),
        }));
    }
    Ok(engine.cache.manifest(&cache_key).map(|m| StreamStatusDto {
        cache_key,
        total_meshes: m.total_meshes,
        ready_shard_count: m.shard_count,
        ready_meshes: m.total_meshes,
        done: true,
        failed: false,
        error_message: None,
        origin_shift: Some(m.origin_shift),
    }))
}

#[tauri::command]
pub fn get_native_geometry_cache_manifest(
    engine: State<'_, NativeEngine>,
    cache_key: String,
) -> Result<Option<Manifest>, String> {
    valid(&cache_key)?;
    Ok(engine.cache.manifest(&cache_key))
}

/// One geometry tile (`OMVT`, crates/tiles) as raw bytes: an `ArrayBuffer` in the page, no JSON. The page uploads it
/// to the GPU and lets it go; it asks again when it needs the tile again (a lost GPU context).
#[tauri::command]
pub async fn native_geometry_tile(
    engine: State<'_, NativeEngine>,
    cache_key: String,
    tile: u32,
) -> Result<tauri::ipc::Response, String> {
    valid(&cache_key)?;
    let cache = engine.cache.clone();
    tauri::async_runtime::spawn_blocking(move || cache.read_tile(&cache_key, tile))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("tile {tile}: {e}"))
}

/// The element a ray meets ([`pick::pick`]): the page sends the elements whose box the ray meets, nearest first, and
/// gets back which one is hit and how far along the ray, or null.
#[tauri::command]
pub async fn native_pick(
    engine: State<'_, NativeEngine>,
    cache_key: String,
    ray: pick::Ray,
    candidates: Vec<pick::Candidate>,
    near: f64,
) -> Result<Option<pick::Hit>, String> {
    valid(&cache_key)?;
    let cache = engine.cache.clone();
    tauri::async_runtime::spawn_blocking(move || pick::pick(&cache, &cache_key, ray, &candidates, near))
        .await
        .map_err(|e| e.to_string())
}

/// Stops a running stream (its partial cache entry is removed) and a running index build. False when nothing was
/// running.
#[tauri::command]
pub fn native_cancel(engine: State<'_, NativeEngine>, cache_key: String) -> bool {
    let mut any = false;
    if let Some(job) = engine.jobs.lock().unwrap().get(&cache_key) {
        job.cancel.store(true, Ordering::Relaxed);
        any = true;
    }
    if let Some(s) = engine.indexes.lock().unwrap().get(&cache_key) {
        s.cancel.store(true, Ordering::Relaxed);
        any = true;
    }
    any
}

async fn with_model<T: Send + 'static>(
    engine: &NativeEngine,
    cache_key: &str,
    f: impl FnOnce(&Model) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let model = engine.model(cache_key)?;
    tauri::async_runtime::spawn_blocking(move || f(&model)).await.map_err(|e| e.to_string())?
}

/// The element's attributes, type and property/quantity sets (packages/core `PropSet[]`), read on demand.
#[tauri::command]
pub async fn native_properties(
    engine: State<'_, NativeEngine>,
    cache_key: String,
    express_id: u32,
) -> Result<Vec<PropSet>, String> {
    with_model(&engine, &cache_key, move |m| m.properties(express_id)).await
}

#[tauri::command]
pub async fn native_spatial_tree(
    engine: State<'_, NativeEngine>,
    cache_key: String,
) -> Result<Option<TreeNode>, String> {
    with_model(&engine, &cache_key, |m| m.tree()).await
}

#[tauri::command]
pub async fn native_storeys(engine: State<'_, NativeEngine>, cache_key: String) -> Result<Vec<Storey>, String> {
    with_model(&engine, &cache_key, |m| m.storeys()).await
}

/// Clears the geometry cache (entries in use stay); returns the bytes freed.
#[tauri::command]
pub fn native_clear_cache(engine: State<'_, NativeEngine>) -> u64 {
    engine.clear_cache()
}

/// The menu's File → Clear Geometry Cache.
pub fn clear_cache_from_menu<R: Runtime>(app: &AppHandle<R>) {
    let freed = app.state::<NativeEngine>().clear_cache();
    let message = crate::i18n::tf("cache.cleared", &[("gb", &crate::i18n::decimal1(freed as f64 / 1e9))]);
    crate::dialogs::info(app, crate::i18n::t("cache.clearedTitle"), &message);
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU32, Ordering};

    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
    use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;
    use tauri::{Listener, Manager, WebviewWindow, WebviewWindowBuilder};

    use crate::open::{OpenSource, OpenState};

    #[test]
    fn reports_the_native_engine() {
        let json = serde_json::to_value(super::native_engine_status()).unwrap();
        assert_eq!(json["available"], true);
        assert_eq!(json["engine"], "ifc-lite");
        assert_eq!(json["version"], "31.3.0");
        // the machine's memory: known on macOS and Linux
        assert!(cfg!(windows) || json["memory"].as_u64().is_some_and(|m| m > (256 << 20)));
    }

    fn sample() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../test-models/omv-sample.ifc").canonicalize().unwrap()
    }

    /// The app's native commands on Tauri's mock runtime, with `allowed` opened by the user.
    fn app(
        cache: &std::path::Path,
        allowed: &std::path::Path,
    ) -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let app = mock_builder()
            .manage(Mutex::new(OpenState::default()))
            .manage(super::NativeEngine::new(cache.to_path_buf()))
            .invoke_handler(tauri::generate_handler![
                super::native_model_open,
                super::native_model_close,
                super::get_geometry_streaming_from_path,
                super::get_native_geometry_cache_stream_status,
                super::get_native_geometry_cache_manifest,
                super::native_geometry_tile,
                super::native_pick,
                super::native_properties,
                super::native_spatial_tree,
                super::native_model_index,
                super::native_index_status,
                super::native_clear_cache,
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        app.state::<Mutex<OpenState>>().lock().unwrap().add(allowed.to_path_buf(), 0, OpenSource::Dialog, Some(false));
        let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        (app, window)
    }

    fn invoke(w: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> Result<InvokeResponseBody, Value> {
        get_ipc_response(
            w,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
    }

    fn json_of(r: Result<InvokeResponseBody, Value>) -> Value {
        r.unwrap().deserialize::<Value>().unwrap()
    }

    #[test]
    fn streams_the_sample_as_tiles_through_the_ipc_and_picks_on_them() {
        let cache = tempfile::tempdir().unwrap();
        let path = sample();
        let (app, w) = app(cache.path(), &path);
        let ready = Arc::new(AtomicU32::new(0));
        let r = ready.clone();
        app.listen_any(super::SHARD_READY_EVENT, move |e| {
            let payload: Value = serde_json::from_str(e.payload()).unwrap();
            assert_eq!(payload["jobId"], "job-1");
            r.fetch_add(1, Ordering::Relaxed);
        });

        let opened = json_of(invoke(&w, "native_model_open", json!({ "path": path })));
        let key = opened["cacheKey"].as_str().unwrap().to_string();
        assert_eq!(opened["cached"], false);

        let stats = json_of(invoke(
            &w,
            "get_geometry_streaming_from_path",
            json!({ "path": path, "cacheKey": key, "preferPackedShards": true, "jobId": "job-1" }),
        ));
        assert_eq!(stats["totalMeshes"], 4);
        let shards = stats["shardCount"].as_u64().unwrap() as u32;
        assert!(shards >= 1);
        assert_eq!(ready.load(Ordering::Relaxed), shards, "one native-shard-ready per shard");

        let status = json_of(invoke(&w, "get_native_geometry_cache_stream_status", json!({ "cacheKey": key })));
        assert_eq!((status["done"].clone(), status["readyShardCount"].clone()), (json!(true), json!(shards)));
        assert_eq!(status["originShift"].as_array().map(Vec::len), Some(3), "the frame, to line models up");

        // Tiles come back as raw bytes (an ArrayBuffer in the page), never as JSON.
        let mut ids = Vec::new();
        let mut first = None;
        for i in 0..shards {
            match invoke(&w, "native_geometry_tile", json!({ "cacheKey": key, "tile": i })) {
                Ok(InvokeResponseBody::Raw(bytes)) => {
                    let t = omv_tiles::format::decode(&bytes).unwrap();
                    ids.extend(t.parts.iter().map(|p| p.express_id));
                    first.get_or_insert((i, t.parts[0].bbox));
                }
                other => panic!("tile {i} was not raw bytes: {other:?}"),
            }
        }
        ids.sort();
        ids.dedup();
        assert_eq!(ids, vec![100, 200, 300, 400]);

        // A ray through a part's box along its thinnest side meets it, found on the tile on disk.
        let (tile, b) = first.unwrap();
        let size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
        let axis = (0..3).min_by(|&i, &j| size[i].total_cmp(&size[j])).unwrap();
        let centre: Vec<f64> = (0..3).map(|k| ((b[k] + b[k + 3]) / 2.0) as f64).collect();
        let mut origin = centre.clone();
        origin[axis] -= 10.0;
        let mut dir = vec![0.0; 3];
        dir[axis] = 1.0;
        let ray = json!({ "origin": origin, "dir": dir });
        let candidates = json!([{ "boxDistance": 9.0, "parts": [[tile, 0]] }]);
        let hit = json_of(invoke(
            &w,
            "native_pick",
            json!({ "cacheKey": key, "ray": ray, "candidates": candidates, "near": 0.0 }),
        ));
        assert_eq!(hit["candidate"], 0);
        assert!((hit["distance"].as_f64().unwrap() - (10.0 - size[axis] as f64 / 2.0)).abs() < 0.01, "{hit}");

        // A second open finds the cache: IFClite replays it without meshing.
        let manifest = json_of(invoke(&w, "get_native_geometry_cache_manifest", json!({ "cacheKey": key })));
        assert_eq!((manifest["totalMeshes"].clone(), manifest["shardCount"].clone()), (json!(4), json!(shards)));
        let again = json_of(invoke(&w, "native_model_open", json!({ "path": path })));
        assert_eq!(again["cached"], true);

        let props = json_of(invoke(&w, "native_properties", json!({ "cacheKey": key, "expressId": 100 })));
        assert!(props.as_array().unwrap().iter().any(|s| s["name"] == "Pset_WallCommon" && s["fromType"] == false));
        let tree = json_of(invoke(&w, "native_spatial_tree", json!({ "cacheKey": key })));
        assert_eq!(tree["type"], "IfcProject");

        // The full model index comes as raw bytes (compact JSON) and is cached next to the geometry.
        let index = |w: &WebviewWindow<MockRuntime>| match invoke(w, "native_model_index", json!({ "cacheKey": key })) {
            Ok(InvokeResponseBody::Raw(bytes)) => serde_json::from_slice::<Value>(&bytes).unwrap(),
            other => panic!("the model index was not raw bytes: {other:?}"),
        };
        let first = index(&w);
        assert_eq!(first["format"], "omv-index");
        assert_eq!(first["elements"].as_array().unwrap().len(), 8);
        assert!(
            cache
                .path()
                .join(&key)
                .read_dir()
                .unwrap()
                .flatten()
                .any(|f| { f.file_name().to_string_lossy().starts_with("model-index-") })
        );
        assert_eq!(index(&w), first, "a second request reads the cache");
        assert_eq!(json_of(invoke(&w, "native_index_status", json!({ "cacheKey": key }))), Value::Null);

        // The open model's entry survives a clear.
        let _ = json_of(invoke(&w, "native_clear_cache", json!({})));
        assert_eq!(json_of(invoke(&w, "native_model_open", json!({ "path": path })))["cached"], true);

        // Opened three times (the same file next to itself): it stays open until the last close.
        let tree = |w: &WebviewWindow<MockRuntime>| invoke(w, "native_spatial_tree", json!({ "cacheKey": key }));
        for _ in 0..2 {
            let _ = json_of(invoke(&w, "native_model_close", json!({ "cacheKey": key })));
            assert!(tree(&w).is_ok(), "still open");
        }
        let _ = json_of(invoke(&w, "native_model_close", json!({ "cacheKey": key })));
        assert!(tree(&w).unwrap_err().to_string().contains("not open"));
    }

    #[test]
    fn refuses_files_the_user_did_not_open_and_foreign_keys() {
        let cache = tempfile::tempdir().unwrap();
        let other = tempfile::NamedTempFile::new().unwrap();
        let (_app, w) = app(cache.path(), other.path());
        let path = sample();
        assert!(invoke(&w, "native_model_open", json!({ "path": path })).is_err());
        let err =
            invoke(&w, "get_geometry_streaming_from_path", json!({ "path": other.path(), "cacheKey": "../../etc" }));
        assert!(err.unwrap_err().to_string().contains("invalid cache key"));
        let err = invoke(&w, "native_geometry_tile", json!({ "cacheKey": "..", "tile": 0 }));
        assert!(err.is_err());
    }
}
