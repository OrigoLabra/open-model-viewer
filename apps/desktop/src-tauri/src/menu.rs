// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The native menu: Open…, Add Model…, Open Recent, Clear Geometry Cache, the standard Edit/View/Window items, and Help with Check for Updates…
//! (the only network access, updater.rs), Releases Page (GitHub Releases in the system browser) and About.
//! Rebuilt when the recent list or the language changes; every word comes from i18n.rs.

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::menu::{Menu, MenuBuilder, MenuEvent, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

use crate::i18n::t;
use crate::{dialogs, links, native_engine, open, recent::RecentFiles, updater};

const OPEN: &str = "open";
const ADD: &str = "add";
const CLEAR_RECENT: &str = "clear-recent";
const RELEASES: &str = "releases";
const CHECK_UPDATES: &str = "check-updates";
const CLEAR_GEOMETRY_CACHE: &str = "clear-geometry-cache";
const RECENT_PREFIX: &str = "recent:";

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let recent_paths: Vec<PathBuf> = {
        let state = tauri::Manager::state::<Mutex<RecentFiles>>(app);
        state.lock().unwrap().paths().to_vec()
    };

    let mut recent = SubmenuBuilder::new(app, t("menu.openRecent"));
    if recent_paths.is_empty() {
        recent = recent.item(&MenuItemBuilder::new(t("menu.noRecent")).enabled(false).build(app)?);
    }
    for (i, path) in recent_paths.iter().enumerate() {
        recent = recent.item(
            &MenuItemBuilder::with_id(format!("{RECENT_PREFIX}{i}"), open::file_name(path))
                .enabled(path.is_file())
                .build(app)?,
        );
    }
    let recent = recent
        .separator()
        .item(
            &MenuItemBuilder::with_id(CLEAR_RECENT, t("menu.clearRecent"))
                .enabled(!recent_paths.is_empty())
                .build(app)?,
        )
        .build()?;

    let open = MenuItemBuilder::with_id(OPEN, t("menu.open")).accelerator("CmdOrCtrl+O").build(app)?;
    let add = MenuItemBuilder::with_id(ADD, t("menu.add")).accelerator("CmdOrCtrl+Shift+O").build(app)?;
    let releases = MenuItemBuilder::with_id(RELEASES, t("menu.releases")).build(app)?;
    let check_updates = MenuItemBuilder::with_id(CHECK_UPDATES, t("menu.checkUpdates")).build(app)?;

    let clear_cache = MenuItemBuilder::with_id(CLEAR_GEOMETRY_CACHE, t("menu.clearCache")).build(app)?;
    let file = SubmenuBuilder::new(app, t("menu.file"))
        .item(&open)
        .item(&add)
        .item(&recent)
        .separator()
        .item(&clear_cache)
        .separator()
        .close_window_with_text(t("menu.closeWindow"));
    #[cfg(not(target_os = "macos"))]
    let file = file.separator().quit_with_text(t("menu.quit"));
    let file = file.build()?;

    let edit = SubmenuBuilder::new(app, t("menu.edit"))
        .undo_with_text(t("menu.undo"))
        .redo_with_text(t("menu.redo"))
        .separator()
        .cut_with_text(t("menu.cut"))
        .copy_with_text(t("menu.copy"))
        .paste_with_text(t("menu.paste"))
        .select_all_with_text(t("menu.selectAll"))
        .build()?;
    let view = SubmenuBuilder::new(app, t("menu.view")).fullscreen_with_text(t("menu.fullscreen")).build()?;
    let window = SubmenuBuilder::new(app, t("menu.window"))
        .minimize_with_text(t("menu.minimize"))
        .maximize_with_text(t("menu.maximize"))
        .build()?;

    let mut menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    {
        let app_menu = SubmenuBuilder::new(app, "Open Model Viewer")
            .about_with_text(t("menu.about"), None)
            .separator()
            .services_with_text(t("menu.services"))
            .separator()
            .hide_with_text(t("menu.hide"))
            .hide_others_with_text(t("menu.hideOthers"))
            .show_all_with_text(t("menu.showAll"))
            .separator()
            .quit_with_text(t("menu.quit"))
            .build()?;
        menu = menu.item(&app_menu);
    }
    menu = menu.item(&file).item(&edit).item(&view).item(&window);
    let help = SubmenuBuilder::new(app, t("menu.help")).item(&check_updates).item(&releases);
    #[cfg(not(target_os = "macos"))]
    let help = help.separator().about_with_text(t("menu.about"), None);
    menu.item(&help.build()?).build()
}

/// Rebuilds the menu (after the recent list or the language changed).
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    match build(app) {
        Ok(menu) => {
            if let Err(e) = app.set_menu(menu) {
                eprintln!("menu: {e}");
            }
        }
        Err(e) => eprintln!("menu: {e}"),
    }
}

pub fn handle<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    match id {
        OPEN => dialogs::open_model(app, false),
        ADD => dialogs::open_model(app, true),
        CHECK_UPDATES => updater::check_from_menu(app),
        RELEASES => {
            if let Err(e) = links::open(links::RELEASES_URL) {
                dialogs::error(app, t("dialog.cannotOpenBrowser"), &format!("{}\n\n{e}", links::RELEASES_URL));
            }
        }
        CLEAR_GEOMETRY_CACHE => native_engine::clear_cache_from_menu(app),
        CLEAR_RECENT => {
            let state = tauri::Manager::state::<Mutex<RecentFiles>>(app);
            state.lock().unwrap().clear();
            refresh(app);
        }
        _ => {
            let Some(index) = id.strip_prefix(RECENT_PREFIX).and_then(|i| i.parse::<usize>().ok()) else { return };
            let path = {
                let state = tauri::Manager::state::<Mutex<RecentFiles>>(app);
                state.lock().unwrap().paths().get(index).cloned()
            };
            if let Some(path) = path
                && let Err(e) = open::request(app, &path, open::OpenSource::Recent, Some(false))
            {
                dialogs::error(app, t("dialog.cannotOpenFile"), &e);
            }
        }
    }
}
