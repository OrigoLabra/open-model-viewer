// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Facts about a model's geometry for the 3D view's design (`omv_native_engine::stats`), from a geometry cache entry
//! (`<cache>/geometry/<cacheKey>/`) or from an IFC file, meshed first into a temporary cache exactly as the desktop
//! app does it, optionally at another tessellation quality:
//!
//! ```text
//! cargo run --release -p omv-native-engine --example geometry_stats -- <entry-dir | model.ifc>
//!     [--quality lowest|low|medium|high|highest] [--json out.json]
//! ```
//!
//! Prints a summary; `--json` writes everything. Nothing about the model's content (names, properties) is read.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use ifc_lite_processing::TessellationQuality;
use omv_native_engine::budget::Budget;
use omv_native_engine::cache::{GeometryCache, Manifest, tile_name};
use omv_native_engine::model::Model;
use omv_native_engine::stats::{GeometryStats, StatsBuilder};
use omv_native_engine::stream::{StreamStatus, stream_to_cache_at};
use omv_native_engine::tiles::decode_meshes;
use serde_json::json;

fn peak_rss_mb() -> f64 {
    #[cfg(unix)]
    {
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
        let max = usage.ru_maxrss as f64;
        return if cfg!(target_os = "macos") { max / 1e6 } else { max / 1e3 };
    }
    #[allow(unreachable_code)]
    0.0
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// Reads every tile of a finished entry into the statistics.
fn stats_of_entry(dir: &Path) -> (Manifest, GeometryStats) {
    let manifest: Manifest =
        serde_json::from_slice(&std::fs::read(dir.join("manifest.json")).expect("manifest.json")).expect("manifest");
    let mut s = StatsBuilder::new();
    for i in 0..manifest.shard_count {
        let bytes = std::fs::read(dir.join(tile_name(i))).expect("tile");
        let meshes = decode_meshes(&bytes).expect("tile format");
        s.add_shard(&meshes, bytes.len() as u64);
    }
    (manifest, s.finish())
}

fn mb(b: u64) -> String {
    format!("{:.0} MB", b as f64 / 1e6)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let Some(input) = args.get(1).filter(|a| !a.starts_with("--")) else {
        eprintln!("usage: geometry_stats <entry-dir | model.ifc> [--quality medium] [--json out.json]");
        std::process::exit(2);
    };
    let quality = arg(&args, "--quality")
        .map(|q| TessellationQuality::parse_label(&q).unwrap_or_else(|| panic!("unknown quality {q}")))
        .unwrap_or_default();
    let input = PathBuf::from(input);
    let mut meshing = serde_json::Value::Null;
    let tmp;
    let entry = if input.is_dir() {
        input.clone()
    } else {
        tmp = tempfile::tempdir().expect("temp dir");
        let cache = GeometryCache::new(tmp.path(), u64::MAX);
        let model = Model::open(&input).expect("open");
        let status = StreamStatus::default();
        let t0 = Instant::now();
        let s = stream_to_cache_at(
            model.bytes(),
            "stats",
            &cache,
            Budget::from_env(),
            quality,
            Arc::new(AtomicBool::new(false)),
            &status,
            &|_| {},
        )
        .expect("meshing");
        meshing = json!({
            "quality": quality.label(),
            "seconds": t0.elapsed().as_secs_f64(),
            "firstShardMs": s.first_chunk_ready_time_ms,
            "geometryMs": s.geometry_time_ms,
            "meshes": s.total_meshes,
            "triangles": s.total_triangles,
            "vertices": s.total_vertices,
            "shardBytes": s.bytes,
            "peakRssMB": peak_rss_mb(),
        });
        eprintln!(
            "meshed at {} in {:.1} s: {} meshes, {:.2} M triangles, {}; peak RSS {:.0} MB",
            quality.label(),
            t0.elapsed().as_secs_f64(),
            s.total_meshes,
            s.total_triangles as f64 / 1e6,
            mb(s.bytes),
            peak_rss_mb()
        );
        cache.entry_dir("stats")
    };
    let t0 = Instant::now();
    let (_, st) = stats_of_entry(&entry);
    let t = &st.totals;
    let e = &st.encoding;
    let r = &st.reuse;
    println!(
        "{} shards, {} meshes, {} elements, {:.2} M vertices, {:.2} M triangles, {} of shards ({:.1} s to read)",
        t.shards,
        t.meshes,
        t.elements,
        t.vertices as f64 / 1e6,
        t.triangles as f64 / 1e6,
        mb(t.shard_bytes),
        t0.elapsed().as_secs_f64()
    );
    let size = t.model_bounds.size();
    println!("model box {:.0} × {:.0} × {:.0} m", size[0], size[1], size[2]);
    println!(
        "bytes: shard {} per vertex + {} per index; viewer {} + {} = {} (one copy); {:.2} vertices per triangle; \
         {:.1} % of meshes ({:.1} % of triangles) fit 16-bit indices; largest shard {} vertices",
        e.shard_bytes_per_vertex,
        e.shard_bytes_per_index,
        e.viewer_bytes_per_vertex,
        e.viewer_bytes_per_index,
        mb(e.viewer_bytes),
        e.vertices_per_triangle,
        e.meshes_u16_share * 100.0,
        e.triangles_in_u16_meshes_share * 100.0,
        e.max_shard_vertices
    );
    println!(
        "reuse: {} unique shapes moved only ({} moved or turned) of {} meshes; {:.1} % of triangles repeat \
         ({:.1} % if turned copies count); stored once + a transform each: {} instead of {}",
        r.unique_moved,
        r.unique_turned,
        t.meshes,
        r.triangles_saved_moved as f64 * 100.0 / t.triangles.max(1) as f64,
        r.triangles_saved_turned as f64 * 100.0 / t.triangles.max(1) as f64,
        mb(r.viewer_bytes_instanced_moved),
        mb(e.viewer_bytes)
    );
    print!("sizes at fit-all {}×{}:", st.sizes.view[0], st.sizes.view[1]);
    for c in &st.sizes.classes {
        let label = c.below_px.map_or("larger".to_string(), |p| format!("< {p} px"));
        print!(
            "  {label}: {} el ({:.1} %), {:.1} % of triangles;",
            c.elements,
            c.elements as f64 * 100.0 / t.elements.max(1) as f64,
            c.triangles as f64 * 100.0 / t.triangles.max(1) as f64
        );
    }
    println!();
    let sp = &st.spread;
    println!(
        "spread: shard box / model box volume p10 {:.3} p50 {:.3} p90 {:.3}; {} of {} shards over a quarter; \
         {} cells of {} m (triangles per cell p50 {:.0}, per shard p50 {:.0})",
        sp.volume_share.p10,
        sp.volume_share.p50,
        sp.volume_share.p90,
        sp.shards_over_quarter_volume,
        t.shards,
        sp.cells,
        sp.cell_m,
        sp.triangles_per_cell.p50,
        sp.triangles_per_shard.p50
    );
    if let Some(out) = arg(&args, "--json") {
        let v = json!({ "meshing": meshing, "stats": st });
        std::fs::write(&out, serde_json::to_vec_pretty(&v).unwrap()).expect("write json");
        eprintln!("wrote {out}");
    }
}
