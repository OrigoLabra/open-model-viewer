// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Help → "Check for Updates…": the only network access the app has, and only when the user picks it. Nothing checks
//! at startup or in the background, and the page cannot start a check (there is no command for it).
//!
//! The check reads `latest.json` from the newest GitHub Release (endpoint in tauri.conf.json). If a newer version is
//! there, the user sees its version and release notes and is asked whether to download and install it; only Yes
//! downloads. The download is verified against the minisign public key in tauri.conf.json before it is installed,
//! then the user is offered a restart. Up to date or offline: a message says so.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::i18n::{t, tf};
use crate::{dialogs, links};

static BUSY: AtomicBool = AtomicBool::new(false);

/// Release notes longer than this are cut in the dialog (the full text is on the Releases page).
const NOTES_MAX_CHARS: usize = 1200;

/// The menu item's handler: the one and only entry point to the updater.
pub fn check_from_menu<R: Runtime>(app: &AppHandle<R>) {
    if BUSY.swap(true, Ordering::SeqCst) {
        return; // a check or an install is already running
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = match app.updater() {
            Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        match result {
            Ok(Some(update)) => offer(app, update),
            Ok(None) => {
                let version = app.package_info().version.to_string();
                dialogs::info(&app, t("update.title"), &tf("update.latest", &[("version", &version)]));
                BUSY.store(false, Ordering::SeqCst);
            }
            Err(e) => {
                dialogs::error(
                    &app,
                    t("update.title"),
                    &format!("{}\n\n{e}\n\n{}", t("update.offline"), links::RELEASES_URL),
                );
                BUSY.store(false, Ordering::SeqCst);
            }
        }
    });
}

/// "Version X is available, notes…, download and install now?"
fn offer<R: Runtime>(app: AppHandle<R>, update: Update) {
    let available = tf("update.available", &[("new", &update.version), ("current", &update.current_version)]);
    let message = format!("{available}\n\n{}\n\n{}", notes(update.body.as_deref()), t("update.ask"));
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title(t("update.title"))
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNo)
        .show(move |yes| {
            if !yes {
                BUSY.store(false, Ordering::SeqCst);
                return;
            }
            tauri::async_runtime::spawn(async move { install(handle, update).await });
        });
}

/// Downloads, verifies the signature (the plugin refuses an unsigned or wrongly signed file), installs, then offers
/// the restart.
async fn install<R: Runtime>(app: AppHandle<R>, update: Update) {
    match update.download_and_install(|_, _| {}, || {}).await {
        Ok(()) => {
            let handle = app.clone();
            app.dialog()
                .message(t("update.installed"))
                .title(t("update.title"))
                .kind(MessageDialogKind::Info)
                .buttons(MessageDialogButtons::YesNo)
                .show(move |yes| {
                    BUSY.store(false, Ordering::SeqCst);
                    if yes {
                        handle.restart();
                    }
                });
        }
        Err(e) => {
            dialogs::error(&app, t("update.title"), &format!("{}\n\n{e}", t("update.failed")));
            BUSY.store(false, Ordering::SeqCst);
        }
    }
}

/// The release notes for the dialog: trimmed, cut at `NOTES_MAX_CHARS`.
pub fn notes(body: Option<&str>) -> String {
    let body = body.unwrap_or("").trim();
    if body.chars().count() <= NOTES_MAX_CHARS {
        return body.to_string();
    }
    let cut: String = body.chars().take(NOTES_MAX_CHARS).collect();
    format!("{}…\n\n{}", cut.trim_end(), links::RELEASES_URL)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_notes_are_cut_with_a_link() {
        assert_eq!(notes(None), "");
        assert_eq!(notes(Some("  Fixes.  ")), "Fixes.");
        let long = "ä".repeat(NOTES_MAX_CHARS + 10);
        let shown = notes(Some(&long));
        assert!(shown.starts_with(&"ä".repeat(NOTES_MAX_CHARS)));
        assert!(shown.ends_with(links::RELEASES_URL));
    }
}
