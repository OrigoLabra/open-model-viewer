// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Native dialogs, shown from Rust in the app's language (i18n.rs). The page has no dialog permissions of its own.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::i18n::t;
use crate::open::{self, OpenSource};

/// The native open dialog: `done` gets the files the user chooses, none if it is closed without.
pub fn pick_models<R: Runtime>(app: &AppHandle<R>, add: bool, done: impl FnOnce(Vec<PathBuf>) + Send + 'static) {
    let title = if add { t("dialog.addTitle") } else { t("dialog.openTitle") };
    let mut dialog = app.dialog().file().set_title(title).add_filter(t("dialog.ifcFilter"), &["ifc", "IFC"]);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog.pick_files(move |picked| {
        done(picked.unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect());
    });
}

/// The native open dialog; the chosen files go to the open queue, in place of the open models or (`add`) next to them.
/// Several can be chosen: they open together.
pub fn open_model<R: Runtime>(app: &AppHandle<R>, add: bool) {
    let handle = app.clone();
    pick_models(app, add, move |paths| {
        cannot_open(&handle, &open::request_many(&handle, paths, OpenSource::Dialog, Some(add)));
    });
}

/// Tells the user which files could not be opened, if any.
pub fn cannot_open<R: Runtime>(app: &AppHandle<R>, errors: &[String]) {
    if !errors.is_empty() {
        error(app, t("dialog.cannotOpenFile"), &errors.join("\n"));
    }
}

pub fn error<R: Runtime>(app: &AppHandle<R>, title: &str, message: &str) {
    app.dialog().message(message).title(title).kind(MessageDialogKind::Error).show(|_| {});
}

pub fn info<R: Runtime>(app: &AppHandle<R>, title: &str, message: &str) {
    app.dialog().message(message).title(title).kind(MessageDialogKind::Info).show(|_| {});
}

/// The page's Open and Add buttons: the native dialog (the files are opened by path, large ones by the native engine).
#[tauri::command]
pub fn open_model_dialog<R: Runtime>(app: AppHandle<R>, add: Option<bool>) {
    open_model(&app, add.unwrap_or(false));
}
