// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Declaring the app's commands makes Tauri generate an `allow-<command>` permission for each, so the page can call
// only the commands granted in capabilities/main.json.
const COMMANDS: &[&str] = &[
    "open_model_dialog",
    "app_language",
    "take_open_requests",
    "read_model_file",
    "recent_files",
    "open_recent",
    "clear_recent_files",
    "mcp_take",
    "mcp_answer",
    "mcp_save",
    "app_window",
    "native_engine_status",
    "native_model_open",
    "native_model_close",
    "get_geometry_streaming_from_path",
    "get_native_geometry_cache_stream_status",
    "get_native_geometry_cache_manifest",
    "native_geometry_tile",
    "native_pick",
    "native_cancel",
    "native_model_index",
    "native_index_status",
    "native_spatial_tree",
    "native_storeys",
    "native_clear_cache",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri build script failed");
}
