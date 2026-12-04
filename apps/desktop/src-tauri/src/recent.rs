// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Recent files: the last [`MAX_RECENT`] opened models, newest first, kept in `recent.json` in the app's config
//! folder (paths only, never model contents).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Runtime};

use crate::{
    menu,
    open::{self, OpenSource},
};

pub const MAX_RECENT: usize = 10;

pub struct RecentFiles {
    file: Option<PathBuf>,
    paths: Vec<PathBuf>,
}

impl RecentFiles {
    /// Loads the list; a missing or unreadable file gives an empty list. `file: None` keeps it in memory only.
    pub fn load(file: Option<PathBuf>) -> Self {
        let paths = file
            .as_deref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|bytes| serde_json::from_slice::<Vec<PathBuf>>(&bytes).ok())
            .unwrap_or_default();
        Self { file, paths: dedupe(paths) }
    }

    pub fn paths(&self) -> &[PathBuf] {
        &self.paths
    }

    pub fn contains(&self, path: &Path) -> bool {
        self.paths.iter().any(|p| p == path)
    }

    pub fn push(&mut self, path: PathBuf) {
        self.paths.retain(|p| p != &path);
        self.paths.insert(0, path);
        self.paths.truncate(MAX_RECENT);
        self.save();
    }

    pub fn clear(&mut self) {
        self.paths.clear();
        self.save();
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let result = file
            .parent()
            .map_or(Ok(()), std::fs::create_dir_all)
            .and_then(|()| std::fs::write(file, serde_json::to_vec_pretty(&self.paths).unwrap_or_default()));
        if let Err(e) = result {
            eprintln!("recent files: cannot save {}: {e}", file.display());
        }
    }
}

fn dedupe(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for p in paths {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out.truncate(MAX_RECENT);
    out
}

/// Mirrors `RecentFile` in packages/desktop-bridge/src/types.ts.
#[derive(Debug, Serialize)]
pub struct RecentFile {
    pub path: String,
    pub name: String,
    pub exists: bool,
}

#[tauri::command]
pub fn recent_files(state: tauri::State<'_, Mutex<RecentFiles>>) -> Vec<RecentFile> {
    state
        .lock()
        .unwrap()
        .paths()
        .iter()
        .map(|p| RecentFile { path: p.to_string_lossy().into_owned(), name: open::file_name(p), exists: p.is_file() })
        .collect()
}

/// Opens a file from the recent list. Only paths on the list are accepted, so the page cannot open arbitrary files.
#[tauri::command]
pub fn open_recent<R: Runtime>(app: AppHandle<R>, path: String) -> Result<(), String> {
    open_recent_path(&app, Path::new(&path))
}

pub fn open_recent_path<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<(), String> {
    let known = {
        let state = tauri::Manager::state::<Mutex<RecentFiles>>(app);
        state.lock().unwrap().contains(path)
    };
    if !known {
        return Err("not a recent file".into());
    }
    open::request(app, path, OpenSource::Recent, Some(false)).map(|_| ())
}

#[tauri::command]
pub fn clear_recent_files<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, Mutex<RecentFiles>>) {
    state.lock().unwrap().clear();
    menu::refresh(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_first_without_duplicates_and_capped() {
        let mut recent = RecentFiles::load(None);
        for i in 0..12 {
            recent.push(PathBuf::from(format!("/m/{i}.ifc")));
        }
        recent.push(PathBuf::from("/m/5.ifc"));
        assert_eq!(recent.paths().len(), MAX_RECENT);
        assert_eq!(recent.paths()[0], PathBuf::from("/m/5.ifc"));
        assert_eq!(recent.paths()[1], PathBuf::from("/m/11.ifc"));
        assert_eq!(recent.paths().iter().filter(|p| p.ends_with("5.ifc")).count(), 1);
    }

    #[test]
    fn persists_and_reloads() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("sub").join("recent.json");
        let mut recent = RecentFiles::load(Some(file.clone()));
        recent.push(PathBuf::from("/m/a.ifc"));
        recent.push(PathBuf::from("/m/b.ifc"));
        let again = RecentFiles::load(Some(file.clone()));
        assert_eq!(again.paths(), &[PathBuf::from("/m/b.ifc"), PathBuf::from("/m/a.ifc")]);

        let mut again = again;
        again.clear();
        assert!(RecentFiles::load(Some(file)).paths().is_empty());
    }

    #[test]
    fn a_corrupt_file_gives_an_empty_list() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        std::fs::write(&file, b"{not json").unwrap();
        assert!(RecentFiles::load(Some(file)).paths().is_empty());
    }
}
