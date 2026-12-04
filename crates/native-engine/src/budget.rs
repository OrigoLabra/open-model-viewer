// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The memory budget of one geometry run, and what it decides: worker threads, how many elements are meshed per
//! chunk, how big a shard is and how many finished shards may wait for the disk.
//!
//! What a run holds besides the (file-backed, evictable) mmap: IFClite's entity index and resolved lookups (measured
//! about 0.5–0.8 GB on a 1 GB MEP model), the chunk being meshed (per thread), the shard being filled and the queue to
//! the writer. Only the last three scale with the settings here; the index scales with the file.

/// Default budget: what a large (~1 GB) MEP model peaked at in the benchmark, plus headroom, well inside an 8 GB machine.
pub const DEFAULT_BUDGET_BYTES: u64 = 2 << 30;
const MIB: u64 = 1 << 20;

/// Edge of the cubes the geometry is grouped by into tiles (metres; IFClite's renderer groups by 32 m too). A setting:
/// `OMV_TILE_CELL_M`. A model already in the cache keeps its tiles until the cache is cleared.
pub const DEFAULT_CELL_M: f32 = 32.0;
/// Fixed part we keep for IFClite's index and lookups before giving anything to threads.
const BASE_BYTES: u64 = 768 * MIB;
/// What one meshing thread costs at peak (its chunk of meshes plus CSG scratch).
const PER_THREAD_BYTES: u64 = 160 * MIB;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Budget {
    pub bytes: u64,
    pub threads: usize,
    /// Elements per meshing chunk after the first (the first is small, for a quick first picture).
    pub chunk: usize,
    pub shard_bytes: usize,
    /// Finished shards that may wait for the writer before meshing blocks.
    pub queue: usize,
    /// Edge of the cubes tiles are grouped by (metres).
    pub cell_m: f32,
    /// Bytes of meshes the cubes still filling may hold (1/16 of the budget); past it the fullest goes early.
    pub cells_bytes: usize,
}

impl Budget {
    /// The settings for `bytes`, on a machine with `cpus` cores.
    pub fn new(bytes: u64, cpus: usize) -> Self {
        let bytes = bytes.max(256 * MIB);
        let threads = (bytes.saturating_sub(BASE_BYTES) / PER_THREAD_BYTES).clamp(1, cpus.max(1) as u64) as usize;
        let shard_bytes = if bytes >= 1 << 30 { 4 * MIB } else { 2 * MIB } as usize;
        // The queue is at most 1/16 of the budget.
        let queue = ((bytes / 16) / shard_bytes as u64).clamp(2, 32) as usize;
        let chunk = if bytes >= 1 << 30 { 256 } else { 96 };
        let cells_bytes = (bytes / 16).max(shard_bytes as u64) as usize;
        Self { bytes, threads, chunk, shard_bytes, queue, cell_m: DEFAULT_CELL_M, cells_bytes }
    }

    /// From `OMV_NATIVE_MEMORY_MB` when set, else [`DEFAULT_BUDGET_BYTES`]; the cube edge from `OMV_TILE_CELL_M`,
    /// else [`DEFAULT_CELL_M`].
    pub fn from_env() -> Self {
        let bytes = std::env::var("OMV_NATIVE_MEMORY_MB")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map_or(DEFAULT_BUDGET_BYTES, |mb| mb * MIB);
        let mut b = Self::new(bytes, std::thread::available_parallelism().map_or(4, |n| n.get()));
        if let Some(cell) = std::env::var("OMV_TILE_CELL_M").ok().and_then(|v| v.parse::<f32>().ok())
            && cell.is_finite()
            && cell > 0.0
        {
            b.cell_m = cell;
        }
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_budgets_get_one_thread_and_small_shards() {
        let b = Budget::new(512 * MIB, 8);
        assert_eq!(b.threads, 1);
        assert_eq!(b.shard_bytes, 2 * MIB as usize);
        assert!(b.queue as u64 * b.shard_bytes as u64 <= 512 * MIB / 16);
    }

    #[test]
    fn threads_grow_with_the_budget_but_not_past_the_cores() {
        assert_eq!(Budget::new(2 << 30, 8).threads, 8);
        assert_eq!(Budget::new(2 << 30, 4).threads, 4);
        assert_eq!(Budget::new(1 << 30, 16).threads, 1);
        assert_eq!(Budget::new(4 << 30, 64).threads, 20);
    }
}
