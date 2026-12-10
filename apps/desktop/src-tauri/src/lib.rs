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
mod mcp;
mod menu;
mod native_engine;
mod open;
mod recent;
mod updater;
mod webview2;
mod window;

use std::sync::Mutex;

use tauri::{DragDropEvent, Manager, WindowEvent};
use tauri_plugin_window_state::StateFlags;

use open::{OpenSource, OpenState};
use recent::RecentFiles;

pub fn run() {
    let is = |arg: &str| std::env::args().skip(1).any(|a| a == arg);
    let mut context = tauri::generate_context!();
    // a command for an agent or a script (`open-model-viewer quantities talo.ifc`): asks the app, as Claude does
    let args: Vec<String> = std::env::args().skip(1).collect();
    if omv_mcp::cli::is_command(&args) {
        std::process::exit(mcp::command_line(&context.config().identifier, &args));
    }
    // Claude's end of the pipe (mcp.rs), not the app: it needs no window.
    if is(mcp::MCP) {
        return mcp::serve(&context.config().identifier);
    }
    if is(window::BACKGROUND) {
        window::start_in_background(context.config_mut());
    }
    // Windows: without the WebView2 Runtime there is no window to show anything in. Say so and stop; never download.
    if !webview2::runtime_present() {
        webview2::explain_missing();
        return;
    }
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut app = tauri::Builder::default()
        // First: a second launch (double-clicking another .ifc on Windows/Linux) hands its files to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            open::request_all(app, open::ifc_args(argv.iter().skip(1)), OpenSource::Association);
            if !argv.iter().any(|a| a == window::BACKGROUND) {
                window::bring_to_front(app);
            }
        }))
        // whether the window is visible is not remembered: the app can run without it (window.rs)
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        // Registered only; nothing checks until the user picks the menu item (updater.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Mutex::new(OpenState::default()))
        .manage(Mutex::new(mcp::Calls::default()))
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
            mcp::listen(app.handle());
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
            mcp::mcp_take,
            mcp::mcp_answer,
            mcp::mcp_save,
            window::app_window,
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
            native_engine::native_spatial_tree,
            native_engine::native_storeys,
            native_engine::native_clear_cache,
        ])
        .build(context)
        .expect("error while building Open Model Viewer");
    #[cfg(target_os = "macos")]
    if window::in_background() {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        match _event {
            // macOS delivers files opened from Finder (file association) as an event, also on first launch.
            tauri::RunEvent::Opened { urls } => {
                let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok());
                open::request_all(_app, paths, OpenSource::Association);
            }
            // the user opens the app that runs without its window
            tauri::RunEvent::Reopen { .. } => window::bring_to_front(_app),
            _ => {}
        }
    });
}
