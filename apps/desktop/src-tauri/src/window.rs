// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The app without its window: `--mcp` starts it so (mcp.rs) to answer questions about a model. The page runs as ever,
//! unseen; the window comes to the screen when something is to be seen, or when the user opens the app.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::utils::config::Config;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// The argument that starts the app without its window.
pub const BACKGROUND: &str = "--background";

/// Told to the page when the window comes to the screen.
pub const SHOWN_EVENT: &str = "omv://window-shown";

static IN_BACKGROUND: AtomicBool = AtomicBool::new(false);

/// Started without the window, and it has not been shown since.
pub fn in_background() -> bool {
    IN_BACKGROUND.load(Ordering::Relaxed)
}

/// Starts without the window.
pub fn start_in_background(config: &mut Config) {
    IN_BACKGROUND.store(true, Ordering::Relaxed);
    for w in &mut config.app.windows {
        w.visible = false;
        w.focus = false;
    }
}

/// The window on the screen. One that is there already is left where it is.
pub fn reveal<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else { return };
    if IN_BACKGROUND.swap(false, Ordering::Relaxed) {
        #[cfg(target_os = "macos")]
        {
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
            let _ = app.show();
        }
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit(SHOWN_EVENT, ());
    } else if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
}

/// `reveal`, and to the front.
pub fn bring_to_front<R: Runtime>(app: &AppHandle<R>) {
    reveal(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Whether the app has its window; with `show`, it gets it.
#[tauri::command]
pub async fn app_window<R: Runtime>(app: AppHandle<R>, show: bool) -> bool {
    if show {
        reveal(&app);
    }
    !in_background()
}
