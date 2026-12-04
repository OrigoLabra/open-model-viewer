// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Open Model Viewer desktop shell: the web UI (apps/web) in a Tauri 2 window, plus native file opening, recent
//! files, remembered window size and position, and the native IFClite engine for large models (native_engine.rs).
//! The app connects to the network only when the user chooses Help → Check for Updates… (updater.rs); there are no
//! background or startup checks and no telemetry. The links (links.rs) open in the system browser when clicked.

#[cfg(feature = "bench")]
mod bench;
mod dialogs;
mod i18n;
mod links;
mod menu;
mod native_engine;
mod open;
mod recent;
mod updater;
mod webview2;

use std::sync::Mutex;

use tauri::{DragDropEvent, Manager, WindowEvent};

use open::{OpenSource, OpenState};
use recent::RecentFiles;

pub fn run() {
    // Windows: without the WebView2 Runtime there is no window to show anything in. Say so and stop; never download.
    if !webview2::runtime_present() {
        webview2::explain_missing();
        return;
    }
    tauri::Builder::default()
        // First: a second launch (double-clicking another .ifc on Windows/Linux) hands its files to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            open::request_all(app, open::ifc_args(argv.iter().skip(1)), OpenSource::Association);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        // Registered only; nothing checks until the user picks the menu item (updater.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Mutex::new(OpenState::default()))
        .setup(|app| {
            i18n::setup(app.handle());
            let recent_file = app.path().app_config_dir().ok().map(|d| d.join("recent.json"));
            app.manage(Mutex::new(RecentFiles::load(recent_file)));
            let cache_dir = app.path().app_cache_dir()?.join("geometry");
            app.manage(native_engine::NativeEngine::new(cache_dir));
            app.set_menu(menu::build(app.handle())?)?;
            app.on_menu_event(menu::handle);
            // Windows and Linux pass a double-clicked file as an argument.
            open::finish_setup(app.handle());
            open::request_all(app.handle(), open::ifc_args(std::env::args().skip(1)), OpenSource::Argv);
            // the 3D view's benchmark: only in a build with the `bench` feature, and only with OMV_BENCH set
            #[cfg(feature = "bench")]
            bench::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                let ifc: Vec<_> = paths.iter().filter(|p| open::is_ifc(p)).cloned().collect();
                open::request_all(window.app_handle(), ifc, OpenSource::Drop);
            }
        })
        .invoke_handler(tauri::generate_handler![
            dialogs::open_model_dialog,
            i18n::app_language,
            open::take_open_requests,
            open::read_model_file,
            recent::recent_files,
            recent::open_recent,
            recent::clear_recent_files,
            native_engine::native_engine_status,
            native_engine::native_model_open,
            native_engine::native_model_close,
            native_engine::get_geometry_streaming_from_path,
            native_engine::get_native_geometry_cache_stream_status,
            native_engine::get_native_geometry_cache_manifest,
            native_engine::native_geometry_tile,
            native_engine::native_pick,
            native_engine::native_cancel,
            native_engine::native_model_index,
            native_engine::native_index_status,
            native_engine::native_properties,
            native_engine::native_spatial_tree,
            native_engine::native_storeys,
            native_engine::native_clear_cache,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Open Model Viewer")
        .run(|_app, _event| {
            // macOS delivers files opened from Finder (file association) as an event, also on first launch.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok());
                open::request_all(_app, paths, OpenSource::Association);
            }
        });
}
