// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Every way of opening a model (dialog, Finder/Explorer, drag and drop, Open Recent, command line) ends in
//! [`request`]: the file is checked, remembered as readable, added to recent files and queued for the page. The page
//! drains the queue with `take_open_requests` whenever it hears [`OPEN_REQUESTED_EVENT`] (and once at start-up), so a
//! file opened before the UI has loaded is not lost.
//!
//! The page can read a file back only if it came through here: it cannot read arbitrary paths.
//!
//! Each request says whether the model goes next to the open ones (`add`): File → Add Model… and the page's Add
//! button do; File → Open…, Open Recent, Finder/Explorer and the command line replace them; a drop leaves it to the
//! page (added when models are open, Shift replaces, as on the web page). Of several files opened at once the first
//! follows that rule and the rest are added, so they open together.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::{menu, recent::RecentFiles, window};

pub const OPEN_REQUESTED_EVENT: &str = "omv://open-requested";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OpenSource {
    Dialog,
    Association,
    Drop,
    Recent,
    Argv,
    /// An AI assistant, for the user (mcp.rs).
    Assistant,
}

impl OpenSource {
    /// Whether a file opened this way goes next to the open models: None leaves it to the page (a drop).
    pub fn default_add(self) -> Option<bool> {
        match self {
            OpenSource::Drop => None,
            OpenSource::Dialog
            | OpenSource::Association
            | OpenSource::Recent
            | OpenSource::Argv
            | OpenSource::Assistant => Some(false),
        }
    }
}

/// Mirrors `OpenRequest` in packages/desktop-bridge/src/types.ts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenRequest {
    pub id: u64,
    pub path: String,
    pub name: String,
    pub size: u64,
    pub source: OpenSource,
    /// Next to the open models (true), in place of them (false), or the page decides (null: a drop).
    pub add: Option<bool>,
}

/// Files the user has opened this run, and the requests the page has not taken yet.
#[derive(Default)]
pub struct OpenState {
    next_id: u64,
    pending: Vec<OpenRequest>,
    allowed: HashSet<PathBuf>,
    /// False until setup has finished. macOS delivers a file opened from Finder before that, on a cold start.
    ready: bool,
    early: Vec<(Vec<PathBuf>, OpenSource, Option<bool>)>,
}

impl OpenState {
    /// Before setup: keeps the paths for later and returns None. After: returns them back.
    pub fn defer_until_ready(
        &mut self,
        paths: Vec<PathBuf>,
        source: OpenSource,
        first: Option<bool>,
    ) -> Option<Vec<PathBuf>> {
        if self.ready {
            return Some(paths);
        }
        self.early.push((paths, source, first));
        None
    }

    /// Marks setup done and returns what arrived before it.
    pub fn set_ready(&mut self) -> Vec<(Vec<PathBuf>, OpenSource, Option<bool>)> {
        self.ready = true;
        std::mem::take(&mut self.early)
    }

    /// `path` must already be canonical.
    pub fn add(&mut self, path: PathBuf, size: u64, source: OpenSource, add: Option<bool>) -> OpenRequest {
        self.next_id += 1;
        let request = OpenRequest {
            id: self.next_id,
            name: file_name(&path),
            path: path.to_string_lossy().into_owned(),
            size,
            source,
            add,
        };
        self.allowed.insert(path);
        self.pending.push(request.clone());
        request
    }

    pub fn take(&mut self) -> Vec<OpenRequest> {
        std::mem::take(&mut self.pending)
    }

    pub fn is_allowed(&self, canonical: &Path) -> bool {
        self.allowed.contains(canonical)
    }
}

pub fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn is_ifc(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("ifc"))
}

/// The `.ifc` paths among command-line arguments (how Windows and Linux pass a double-clicked file).
pub fn ifc_args<I: IntoIterator<Item = S>, S: AsRef<str>>(args: I) -> Vec<PathBuf> {
    args.into_iter()
        .map(|a| PathBuf::from(a.as_ref()))
        .filter(|p| !p.as_os_str().to_string_lossy().starts_with('-') && is_ifc(p))
        .collect()
}

/// Checks the file and queues it for the page. Errors are returned for the caller to show or ignore.
pub fn request<R: Runtime>(
    app: &AppHandle<R>,
    path: &Path,
    source: OpenSource,
    add: Option<bool>,
) -> Result<OpenRequest, String> {
    let canonical = path.canonicalize().map_err(|e| format!("{}: {e}", path.display()))?;
    if !is_ifc(&canonical) {
        return Err(format!("{} is not an IFC file", file_name(&canonical)));
    }
    let meta = std::fs::metadata(&canonical).map_err(|e| format!("{}: {e}", canonical.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file", canonical.display()));
    }

    let request = app.state::<Mutex<OpenState>>().lock().unwrap().add(canonical.clone(), meta.len(), source, add);
    app.state::<Mutex<RecentFiles>>().lock().unwrap().push(canonical);
    if app.menu().is_some() {
        menu::refresh(app); // Open Recent (no menu yet during setup, nor in the tests)
    }

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&format!("{} — Open Model Viewer", request.name));
    }
    // a question about a model needs no window, and the user is typing to the assistant
    if source != OpenSource::Assistant {
        window::bring_to_front(app);
    }
    let _ = app.emit(OPEN_REQUESTED_EVENT, ());
    Ok(request)
}

/// Queues several paths opened at once (the way `source` opens files), skipping (and logging) the ones that cannot be
/// opened. Safe to call before setup has finished: the paths are then kept until [`finish_setup`].
pub fn request_all<R: Runtime>(app: &AppHandle<R>, paths: impl IntoIterator<Item = PathBuf>, source: OpenSource) {
    request_many(app, paths, source, source.default_add());
}

/// `request_all` with the first file's `add` given (File → Add Model…). The rest are added next to it; a file that
/// cannot be opened does not count as the first. Returns the errors.
pub fn request_many<R: Runtime>(
    app: &AppHandle<R>,
    paths: impl IntoIterator<Item = PathBuf>,
    source: OpenSource,
    first: Option<bool>,
) -> Vec<String> {
    let paths =
        app.state::<Mutex<OpenState>>().lock().unwrap().defer_until_ready(paths.into_iter().collect(), source, first);
    let mut errors = Vec::new();
    let mut add = first;
    for path in paths.unwrap_or_default() {
        match request(app, &path, source, add) {
            Ok(_) => add = Some(true),
            Err(e) => {
                eprintln!("open: {e}");
                errors.push(e);
            }
        }
    }
    errors
}

/// Called at the end of setup: opens the files that arrived before it.
pub fn finish_setup<R: Runtime>(app: &AppHandle<R>) {
    let early = app.state::<Mutex<OpenState>>().lock().unwrap().set_ready();
    for (paths, source, first) in early {
        request_many(app, paths, source, first);
    }
}

/// The canonical path of a file the user has opened this run, or an error. The native engine (see
/// native_engine.rs) must read files only through this check, like `read_model_file` does.
pub fn allowed_path<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<PathBuf, String> {
    let canonical = Path::new(path).canonicalize().map_err(|e| format!("{path}: {e}"))?;
    if app.state::<Mutex<OpenState>>().lock().unwrap().is_allowed(&canonical) {
        Ok(canonical)
    } else {
        Err("this file was not opened by the user".into())
    }
}

#[tauri::command]
pub fn take_open_requests(state: tauri::State<'_, Mutex<OpenState>>) -> Vec<OpenRequest> {
    state.lock().unwrap().take()
}

/// The file's bytes as an ArrayBuffer (raw IPC response, no JSON). Runs off the main thread.
#[tauri::command]
pub async fn read_model_file<R: Runtime>(app: AppHandle<R>, path: String) -> Result<tauri::ipc::Response, String> {
    let path = allowed_path(&app, &path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_ifc_files_case_insensitively() {
        assert!(is_ifc(Path::new("/a/talo.ifc")));
        assert!(is_ifc(Path::new("C:\\a\\TALO.IFC")));
        assert!(!is_ifc(Path::new("/a/talo.ifczip")));
        assert!(!is_ifc(Path::new("/a/ifc")));
    }

    #[test]
    fn picks_ifc_paths_from_arguments() {
        let args = ["--flag", "/m/a.ifc", "notes.txt", "-psn_0_1234", "B.IFC"];
        assert_eq!(ifc_args(args), vec![PathBuf::from("/m/a.ifc"), PathBuf::from("B.IFC")]);
    }

    #[test]
    fn queues_requests_once_and_remembers_allowed_paths() {
        let mut state = OpenState::default();
        let a = state.add(PathBuf::from("/m/a.ifc"), 10, OpenSource::Dialog, Some(false));
        let b = state.add(PathBuf::from("/m/b.ifc"), 20, OpenSource::Drop, None);
        assert_eq!((a.id, b.id), (1, 2));
        assert_eq!(a.name, "a.ifc");
        assert_eq!(state.take(), vec![a, b]);
        assert!(state.take().is_empty());
        assert!(state.is_allowed(Path::new("/m/a.ifc")));
        assert!(!state.is_allowed(Path::new("/m/c.ifc")));
    }

    #[test]
    fn keeps_files_that_arrive_before_setup() {
        let mut state = OpenState::default();
        assert_eq!(
            state.defer_until_ready(vec![PathBuf::from("/m/a.ifc")], OpenSource::Association, Some(false)),
            None
        );
        assert_eq!(state.set_ready(), vec![(vec![PathBuf::from("/m/a.ifc")], OpenSource::Association, Some(false))]);
        let later = state.defer_until_ready(vec![PathBuf::from("/m/b.ifc")], OpenSource::Drop, None);
        assert_eq!(later, Some(vec![PathBuf::from("/m/b.ifc")]));
        assert!(state.set_ready().is_empty());
    }

    #[test]
    fn serialises_like_the_typescript_interface() {
        let mut state = OpenState::default();
        let r = state.add(PathBuf::from("/m/a.ifc"), 10, OpenSource::Association, Some(false));
        let json = serde_json::to_value(r).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "id": 1, "path": "/m/a.ifc", "name": "a.ifc", "size": 10, "source": "association", "add": false
            })
        );
        let drop = serde_json::to_value(state.add(PathBuf::from("/m/b.ifc"), 1, OpenSource::Drop, None)).unwrap();
        assert_eq!(drop["add"], serde_json::Value::Null);
    }

    #[test]
    fn says_which_way_each_source_opens() {
        assert_eq!(OpenSource::Drop.default_add(), None, "a drop: the page decides");
        for s in [OpenSource::Dialog, OpenSource::Association, OpenSource::Recent, OpenSource::Argv] {
            assert_eq!(s.default_add(), Some(false), "{s:?} replaces the open models");
        }
    }

    /// Several files opened at once on Tauri's mock runtime: the first as asked, the rest next to it; a file that
    /// cannot be opened does not count as the first.
    #[test]
    fn opens_several_files_together() {
        use tauri::Manager;
        use tauri::test::{mock_builder, mock_context, noop_assets};

        let dir = tempfile::tempdir().unwrap();
        let file = |n: &str| {
            let p = dir.path().join(n);
            std::fs::write(&p, "ISO-10303-21;").unwrap();
            p
        };
        let (a, b, c) = (file("a.ifc"), file("b.ifc"), file("c.ifc"));
        let app = mock_builder()
            .manage(Mutex::new(OpenState::default()))
            .manage(Mutex::new(RecentFiles::load(None)))
            .build(mock_context(noop_assets()))
            .unwrap();
        let h = app.handle();
        let take = || app.state::<Mutex<OpenState>>().lock().unwrap().take();
        let adds = |r: Vec<OpenRequest>| r.iter().map(|r| (r.name.clone(), r.add)).collect::<Vec<_>>();

        // before setup: kept, then opened as one group
        request_all(h, [a.clone(), b.clone()], OpenSource::Association);
        assert!(take().is_empty());
        finish_setup(h);
        assert_eq!(adds(take()), [("a.ifc".into(), Some(false)), ("b.ifc".into(), Some(true))]);

        // a drop: the first is the page's to decide, the rest are added
        request_all(h, [a.clone(), b.clone(), c.clone()], OpenSource::Drop);
        assert_eq!(adds(take()), [("a.ifc".into(), None), ("b.ifc".into(), Some(true)), ("c.ifc".into(), Some(true))]);

        // File → Add Model…: all added; a missing file is skipped and reported
        let errors = request_many(h, [dir.path().join("gone.ifc"), c.clone()], OpenSource::Dialog, Some(true));
        assert_eq!(errors.len(), 1);
        assert_eq!(adds(take()), [("c.ifc".into(), Some(true))]);

        // File → Open… of two, the first missing: the second replaces
        request_many(h, [dir.path().join("gone.ifc"), b.clone()], OpenSource::Dialog, Some(false));
        assert_eq!(adds(take()), [("b.ifc".into(), Some(false))]);
    }
}
