// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The geometry cache on disk: one folder per model, `<root>/<cacheKey>/tile-000000.omvt …` (crate::tiles) plus
//! `manifest.json`,
//! written last (an entry without a manifest is unfinished and never served). The key is a hash of the file's size,
//! modification time and its first and last MiB, so a changed or replaced file gets a new entry without reading the
//! whole file. The folder is size-capped (least recently opened entries go first) and can be cleared from the menu.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Bumped when the tile content for the same input changes (our baking, IFClite's version), so old entries miss.
pub const CACHE_FORMAT: &str = "omv-native-3/ifc-lite-31.3.0";
const SAMPLE: u64 = 1 << 20;
pub const MANIFEST: &str = "manifest.json";

/// IFClite's `NativeGeometryCacheManifest` (camelCase on the wire) plus what we need to manage the folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    pub total_meshes: u64,
    pub total_vertices: u64,
    pub total_triangles: u64,
    pub shard_count: u32,
    /// IFClite reserves this for a metadata snapshot; we keep metadata out of the geometry cache.
    pub metadata_snapshot_size: u64,
    pub source_size: u64,
    pub bytes: u64,
    /// The frame's translation that IFClite subtracted from the model's coordinates (metres), so federated models
    /// can be lined up.
    pub origin_shift: [f64; 3],
}

/// The cache key for a file: hex, 32 chars, safe as a folder name.
pub fn cache_key(path: &Path) -> std::io::Result<String> {
    let meta = fs::metadata(path)?;
    let size = meta.len();
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    let mut h = Sha256::new();
    h.update(CACHE_FORMAT.as_bytes());
    h.update(size.to_le_bytes());
    h.update(mtime.to_le_bytes());
    let mut f = fs::File::open(path)?;
    let mut buf = vec![0u8; SAMPLE.min(size) as usize];
    f.read_exact(&mut buf)?;
    h.update(&buf);
    if size > SAMPLE {
        let tail = SAMPLE.min(size - SAMPLE);
        f.seek(SeekFrom::Start(size - tail))?;
        buf.resize(tail as usize, 0);
        f.read_exact(&mut buf)?;
        h.update(&buf);
    }
    let digest = h.finalize();
    Ok(digest[..16].iter().map(|b| format!("{b:02x}")).collect())
}

/// A key we accept from the page: exactly what [`cache_key`] produces, so it can never name another folder.
pub fn is_valid_key(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn tile_name(index: u32) -> String {
    format!("tile-{index:06}.omvt")
}

#[derive(Debug, Clone)]
pub struct GeometryCache {
    root: PathBuf,
    cap_bytes: u64,
}

impl GeometryCache {
    pub fn new(root: impl Into<PathBuf>, cap_bytes: u64) -> Self {
        Self { root: root.into(), cap_bytes }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn cap_bytes(&self) -> u64 {
        self.cap_bytes
    }

    pub fn entry_dir(&self, key: &str) -> PathBuf {
        self.root.join(key)
    }

    pub fn tile_path(&self, key: &str, index: u32) -> PathBuf {
        self.entry_dir(key).join(tile_name(index))
    }

    /// The manifest of a finished entry. Marks the entry as used now (for eviction).
    pub fn manifest(&self, key: &str) -> Option<Manifest> {
        let path = self.entry_dir(key).join(MANIFEST);
        let manifest: Manifest = serde_json::from_slice(&fs::read(&path).ok()?).ok()?;
        if let Ok(f) = fs::File::options().write(true).open(&path) {
            let _ = f.set_modified(SystemTime::now());
        }
        Some(manifest)
    }

    pub fn read_tile(&self, key: &str, index: u32) -> std::io::Result<Vec<u8>> {
        fs::read(self.tile_path(key, index))
    }

    /// Starts a fresh entry (anything left of an earlier, unfinished one is removed).
    pub fn begin(&self, key: &str) -> std::io::Result<PathBuf> {
        let dir = self.entry_dir(key);
        if dir.exists() {
            fs::remove_dir_all(&dir)?;
        }
        fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    /// Writes a tile atomically (temp file, then rename), so a reader never sees half a tile.
    pub fn write_tile(&self, key: &str, index: u32, bytes: &[u8]) -> std::io::Result<()> {
        let path = self.tile_path(key, index);
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, bytes)?;
        fs::rename(tmp, path)
    }

    pub fn finish(&self, key: &str, manifest: &Manifest) -> std::io::Result<()> {
        let path = self.entry_dir(key).join(MANIFEST);
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec(manifest).map_err(std::io::Error::other)?)?;
        fs::rename(tmp, path)
    }

    /// The model index file of an entry; its name carries the index format, so a new format misses old files.
    pub fn index_path(&self, key: &str) -> PathBuf {
        self.entry_dir(key).join(format!("model-index-{}.json", crate::index::INDEX_FORMAT_VERSION))
    }

    /// The cached model index of a finished entry. Marks the entry as used now.
    pub fn read_index(&self, key: &str) -> Option<Vec<u8>> {
        self.manifest(key)?;
        fs::read(self.index_path(key)).ok()
    }

    /// Keeps a model index next to the entry's geometry (only in a finished entry: an unfinished one is wiped when
    /// its geometry is made again). Atomic, like the shards. False when the entry is not finished.
    pub fn write_index(&self, key: &str, bytes: &[u8]) -> std::io::Result<bool> {
        if !self.entry_dir(key).join(MANIFEST).is_file() {
            return Ok(false);
        }
        let path = self.index_path(key);
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, bytes)?;
        fs::rename(tmp, path)?;
        Ok(true)
    }

    pub fn discard(&self, key: &str) {
        let _ = fs::remove_dir_all(self.entry_dir(key));
    }

    /// Entries on disk: (key, bytes, last used, finished).
    fn entries(&self) -> Vec<(String, u64, SystemTime, bool)> {
        let Ok(dirs) = fs::read_dir(&self.root) else { return Vec::new() };
        let mut out = Vec::new();
        for d in dirs.flatten() {
            let name = d.file_name().to_string_lossy().into_owned();
            if !is_valid_key(&name) || !d.path().is_dir() {
                continue;
            }
            let mut bytes = 0;
            let mut used = SystemTime::UNIX_EPOCH;
            let mut finished = false;
            for f in fs::read_dir(d.path()).into_iter().flatten().flatten() {
                if let Ok(m) = f.metadata() {
                    bytes += m.len();
                    if f.file_name() == MANIFEST {
                        finished = true;
                        used = m.modified().unwrap_or(used);
                    }
                }
            }
            out.push((name, bytes, used, finished));
        }
        out
    }

    pub fn total_bytes(&self) -> u64 {
        self.entries().iter().map(|e| e.1).sum()
    }

    /// Removes unfinished entries and then the least recently used finished ones until the folder is under its cap.
    /// `busy` keys (being written or read) are left alone. Returns the bytes freed.
    pub fn evict(&self, busy: &[String]) -> u64 {
        let mut entries = self.entries();
        entries.retain(|e| !busy.contains(&e.0));
        let mut freed = 0;
        let mut total: u64 = entries.iter().map(|e| e.1).sum::<u64>();
        for e in entries.iter().filter(|e| !e.3) {
            self.discard(&e.0);
            freed += e.1;
            total -= e.1;
        }
        let mut finished: Vec<_> = entries.into_iter().filter(|e| e.3).collect();
        finished.sort_by_key(|e| e.2);
        for e in finished {
            if total <= self.cap_bytes {
                break;
            }
            self.discard(&e.0);
            freed += e.1;
            total -= e.1;
        }
        freed
    }

    /// Clears the whole cache except `busy` entries. Returns the bytes freed.
    pub fn clear(&self, busy: &[String]) -> u64 {
        let mut freed = 0;
        for e in self.entries() {
            if !busy.contains(&e.0) {
                self.discard(&e.0);
                freed += e.1;
            }
        }
        freed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(shards: u32) -> Manifest {
        Manifest {
            version: 1,
            total_meshes: 1,
            total_vertices: 3,
            total_triangles: 1,
            shard_count: shards,
            metadata_snapshot_size: 0,
            source_size: 10,
            bytes: 0,
            origin_shift: [0.0; 3],
        }
    }

    #[test]
    fn key_follows_content_size_and_mtime() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.ifc");
        fs::write(&a, b"ISO-10303-21; one").unwrap();
        let k1 = cache_key(&a).unwrap();
        assert!(is_valid_key(&k1));
        assert_eq!(k1, cache_key(&a).unwrap());
        fs::write(&a, b"ISO-10303-21; two").unwrap();
        let f = fs::File::options().write(true).open(&a).unwrap();
        f.set_modified(SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        assert_ne!(k1, cache_key(&a).unwrap());
    }

    #[test]
    fn key_samples_head_and_tail_of_big_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("big.ifc");
        let mut bytes = vec![b'x'; 3 << 20];
        fs::write(&a, &bytes).unwrap();
        let t = fs::metadata(&a).unwrap().modified().unwrap();
        let k1 = cache_key(&a).unwrap();
        *bytes.last_mut().unwrap() = b'y';
        fs::write(&a, &bytes).unwrap();
        fs::File::options().write(true).open(&a).unwrap().set_modified(t).unwrap();
        assert_ne!(k1, cache_key(&a).unwrap(), "a change in the last MiB changes the key even with the same mtime");
    }

    #[test]
    fn rejects_keys_that_are_not_ours() {
        assert!(!is_valid_key("../../etc"));
        assert!(!is_valid_key("ABCDEFABCDEFABCDEFABCDEFABCDEFAB"));
        assert!(is_valid_key("0123456789abcdef0123456789abcdef"));
    }

    #[test]
    fn only_finished_entries_have_a_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let cache = GeometryCache::new(dir.path(), u64::MAX);
        let key = "0123456789abcdef0123456789abcdef";
        cache.begin(key).unwrap();
        cache.write_tile(key, 0, b"abc").unwrap();
        assert!(cache.manifest(key).is_none());
        cache.finish(key, &manifest(1)).unwrap();
        assert_eq!(cache.manifest(key).unwrap().shard_count, 1);
        assert_eq!(cache.read_tile(key, 0).unwrap(), b"abc");
    }

    #[test]
    fn keeps_a_model_index_only_in_a_finished_entry() {
        let dir = tempfile::tempdir().unwrap();
        let cache = GeometryCache::new(dir.path(), u64::MAX);
        let key = "0123456789abcdef0123456789abcdef";
        cache.begin(key).unwrap();
        assert!(!cache.write_index(key, b"{}").unwrap(), "not before the geometry is finished");
        assert!(cache.read_index(key).is_none());
        cache.finish(key, &manifest(1)).unwrap();
        assert!(cache.write_index(key, b"{\"x\":1}").unwrap());
        assert_eq!(cache.read_index(key).unwrap(), b"{\"x\":1}");
        // counted with the entry and gone with it
        assert!(cache.total_bytes() > 0);
        cache.discard(key);
        assert!(cache.read_index(key).is_none());
    }

    #[test]
    fn evicts_unfinished_then_least_recently_used_down_to_the_cap() {
        let dir = tempfile::tempdir().unwrap();
        let cache = GeometryCache::new(dir.path(), 2500);
        let keys: Vec<String> = (0..4).map(|i| format!("{i:032x}")).collect();
        for (i, k) in keys.iter().enumerate() {
            cache.begin(k).unwrap();
            cache.write_tile(k, 0, &vec![0u8; 1000]).unwrap();
            if i < 3 {
                cache.finish(k, &manifest(1)).unwrap();
                let m = cache.entry_dir(k).join(MANIFEST);
                let when = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1000 + i as u64);
                fs::File::options().write(true).open(m).unwrap().set_modified(when).unwrap();
            }
        }
        // keys[3] is unfinished, keys[0] is the oldest finished one
        cache.evict(&[]);
        assert!(!cache.entry_dir(&keys[3]).exists());
        assert!(!cache.entry_dir(&keys[0]).exists());
        assert!(cache.entry_dir(&keys[1]).exists() && cache.entry_dir(&keys[2]).exists());
        assert!(cache.total_bytes() <= 2500);
        // busy entries survive a clear
        assert!(cache.clear(&[keys[2].clone()]) > 0);
        assert!(!cache.entry_dir(&keys[1]).exists() && cache.entry_dir(&keys[2]).exists());
    }
}
