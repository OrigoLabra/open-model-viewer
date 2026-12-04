// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The shell's own words (menus, dialogs, the updater's messages) in Finnish and English, following the language the
//! user picks in the page (the FI | EN switch). Until they pick one, the operating system's language decides: Finnish
//! for Finnish, English for everything else. The choice is kept in the app's config folder, so the menu is right
//! from the first frame of the next start.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, Ordering};

use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    En,
    Fi,
}

impl Lang {
    /// "fi", "fi-FI", "fi_FI.UTF-8" → Finnish; anything else → English.
    pub fn from_tag(tag: &str) -> Lang {
        if tag.trim().to_ascii_lowercase().starts_with("fi") { Lang::Fi } else { Lang::En }
    }

    pub fn code(self) -> &'static str {
        match self {
            Lang::En => "en",
            Lang::Fi => "fi",
        }
    }

    fn table(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Lang::En => EN,
            Lang::Fi => FI,
        }
    }
}

const UNSET: u8 = u8::MAX;
static CURRENT: AtomicU8 = AtomicU8::new(UNSET);

/// The operating system's language.
pub fn os_lang() -> Lang {
    sys_locale::get_locale().map_or(Lang::En, |l| Lang::from_tag(&l))
}

/// The language in use: the user's choice, else the operating system's.
pub fn current() -> Lang {
    match CURRENT.load(Ordering::Relaxed) {
        0 => Lang::En,
        1 => Lang::Fi,
        _ => os_lang(),
    }
}

fn set_current(lang: Lang) {
    CURRENT.store(if lang == Lang::Fi { 1 } else { 0 }, Ordering::Relaxed);
}

/// A string in the language in use. A missing key is a bug (the parity test catches it); it shows as the key.
pub fn t(key: &str) -> &'static str {
    lookup(current(), key)
}

/// `t` with `{name}` placeholders filled in.
pub fn tf(key: &str, vars: &[(&str, &str)]) -> String {
    fill(t(key), vars)
}

fn lookup(lang: Lang, key: &str) -> &'static str {
    lang.table().iter().find(|(k, _)| *k == key).map_or_else(
        || {
            debug_assert!(false, "missing string {key}");
            ""
        },
        |(_, v)| *v,
    )
}

fn fill(text: &str, vars: &[(&str, &str)]) -> String {
    let mut out = text.to_string();
    for (name, value) in vars {
        out = out.replace(&format!("{{{name}}}"), value);
    }
    out
}

/// A number with one decimal in the language's notation (1,5 in Finnish).
pub fn decimal1(v: f64) -> String {
    let s = format!("{v:.1}");
    if current() == Lang::Fi { s.replace('.', ",") } else { s }
}

/// Where the choice is kept (the app's config folder), managed as state.
pub struct LangFile(pub Option<PathBuf>);

/// Reads the kept choice at startup (no file: the operating system's language).
pub fn load(file: Option<&Path>) {
    let kept = file.and_then(|f| std::fs::read_to_string(f).ok());
    if let Some(code) = kept.as_deref().map(str::trim).filter(|c| matches!(*c, "en" | "fi")) {
        set_current(Lang::from_tag(code));
    }
}

/// The page's language: with `lang` the user's choice (kept, and the menu rebuilt in it); without, a question. Returns
/// the language in use, so a page without a choice of its own follows the shell.
#[tauri::command]
pub fn app_language<R: Runtime>(app: AppHandle<R>, file: State<'_, Mutex<LangFile>>, lang: Option<String>) -> String {
    if let Some(tag) = lang {
        let lang = Lang::from_tag(&tag);
        let changed = CURRENT.load(Ordering::Relaxed) != if lang == Lang::Fi { 1 } else { 0 };
        set_current(lang);
        if changed {
            if let Some(path) = &file.lock().unwrap().0 {
                if let Some(dir) = path.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                if let Err(e) = std::fs::write(path, lang.code()) {
                    eprintln!("open-model-viewer: the language was not saved: {e}");
                }
            }
            crate::menu::refresh(&app);
        }
    }
    current().code().to_string()
}

/// Sets up the state and reads the kept choice.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    let file = app.path().app_config_dir().ok().map(|d| d.join("language"));
    load(file.as_deref());
    app.manage(Mutex::new(LangFile(file)));
}

const EN: &[(&str, &str)] = &[
    ("menu.file", "File"),
    ("menu.edit", "Edit"),
    ("menu.view", "View"),
    ("menu.window", "Window"),
    ("menu.help", "Help"),
    ("menu.open", "Open…"),
    ("menu.add", "Add Model…"),
    ("menu.openRecent", "Open Recent"),
    ("menu.noRecent", "No Recent Files"),
    ("menu.clearRecent", "Clear Menu"),
    ("menu.clearCache", "Clear Geometry Cache"),
    ("menu.checkUpdates", "Check for Updates…"),
    ("menu.releases", "Releases Page"),
    ("menu.about", "About Open Model Viewer"),
    ("menu.services", "Services"),
    ("menu.hide", "Hide Open Model Viewer"),
    ("menu.hideOthers", "Hide Others"),
    ("menu.showAll", "Show All"),
    ("menu.quit", "Quit Open Model Viewer"),
    ("menu.closeWindow", "Close Window"),
    ("menu.undo", "Undo"),
    ("menu.redo", "Redo"),
    ("menu.cut", "Cut"),
    ("menu.copy", "Copy"),
    ("menu.paste", "Paste"),
    ("menu.selectAll", "Select All"),
    ("menu.fullscreen", "Toggle Full Screen"),
    ("menu.minimize", "Minimize"),
    ("menu.maximize", "Zoom"),
    ("dialog.openTitle", "Open IFC model"),
    ("dialog.addTitle", "Add an IFC model next to the open ones"),
    ("dialog.ifcFilter", "IFC model"),
    ("dialog.cannotOpenFile", "Cannot open the file"),
    ("dialog.cannotOpenBrowser", "Cannot open the browser"),
    ("cache.clearedTitle", "Geometry cache cleared"),
    ("cache.cleared", "Freed {gb} GB. Models open now keep their geometry."),
    ("update.title", "Check for Updates"),
    ("update.latest", "Open Model Viewer {version} is the latest version."),
    ("update.offline", "Could not check for updates (offline?)."),
    ("update.available", "Open Model Viewer {new} is available (you have {current})."),
    ("update.ask", "Download and install now?"),
    ("update.installed", "The update is installed. Restart the app now?"),
    ("update.failed", "The update failed."),
    (
        "webview2.missing",
        "The Microsoft Edge WebView2 Runtime is missing. Open Model Viewer needs it.\nInstall it from Microsoft's page and start the app again.",
    ),
    ("webview2.openPage", "Open the page in your browser?"),
];

const FI: &[(&str, &str)] = &[
    ("menu.file", "Tiedosto"),
    ("menu.edit", "Muokkaa"),
    ("menu.view", "Näytä"),
    ("menu.window", "Ikkuna"),
    ("menu.help", "Ohje"),
    ("menu.open", "Avaa…"),
    ("menu.add", "Lisää malli…"),
    ("menu.openRecent", "Avaa viimeaikainen"),
    ("menu.noRecent", "Ei viimeaikaisia tiedostoja"),
    ("menu.clearRecent", "Tyhjennä valikko"),
    ("menu.clearCache", "Tyhjennä geometriavälimuisti"),
    ("menu.checkUpdates", "Tarkista päivitykset…"),
    ("menu.releases", "Julkaisusivu"),
    ("menu.about", "Tietoja: Open Model Viewer"),
    ("menu.services", "Palvelut"),
    ("menu.hide", "Kätke Open Model Viewer"),
    ("menu.hideOthers", "Kätke muut"),
    ("menu.showAll", "Näytä kaikki"),
    ("menu.quit", "Lopeta Open Model Viewer"),
    ("menu.closeWindow", "Sulje ikkuna"),
    ("menu.undo", "Kumoa"),
    ("menu.redo", "Tee uudelleen"),
    ("menu.cut", "Leikkaa"),
    ("menu.copy", "Kopioi"),
    ("menu.paste", "Sijoita"),
    ("menu.selectAll", "Valitse kaikki"),
    ("menu.fullscreen", "Koko näyttö päälle/pois"),
    ("menu.minimize", "Pienennä"),
    ("menu.maximize", "Zoomaa"),
    ("dialog.openTitle", "Avaa IFC-malli"),
    ("dialog.addTitle", "Lisää IFC-malli avoimien rinnalle"),
    ("dialog.ifcFilter", "IFC-malli"),
    ("dialog.cannotOpenFile", "Tiedostoa ei voi avata"),
    ("dialog.cannotOpenBrowser", "Selainta ei voi avata"),
    ("cache.clearedTitle", "Geometriavälimuisti tyhjennetty"),
    ("cache.cleared", "Vapautettiin {gb} Gt. Nyt avoinna olevat mallit säilyttävät geometriansa."),
    ("update.title", "Päivitysten tarkistus"),
    ("update.latest", "Open Model Viewer {version} on uusin versio."),
    ("update.offline", "Päivityksiä ei voitu tarkistaa (ei verkkoyhteyttä?)."),
    ("update.available", "Open Model Viewer {new} on saatavilla (sinulla on {current})."),
    ("update.ask", "Ladataanko ja asennetaanko nyt?"),
    ("update.installed", "Päivitys on asennettu. Käynnistetäänkö sovellus uudelleen nyt?"),
    ("update.failed", "Päivitys epäonnistui."),
    (
        "webview2.missing",
        "Microsoft Edge WebView2 Runtime puuttuu. Open Model Viewer tarvitsee sen.\nAsenna se Microsoftin sivulta ja käynnistä sovellus uudelleen.",
    ),
    ("webview2.openPage", "Avataanko sivu selaimessa?"),
];

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    fn keys(table: &'static [(&'static str, &'static str)]) -> Vec<&'static str> {
        table.iter().map(|(k, _)| *k).collect()
    }

    #[test]
    fn both_languages_have_the_same_keys_and_no_empty_strings() {
        let en = keys(EN);
        let fi = keys(FI);
        assert_eq!(en, fi, "the same keys in the same order");
        assert_eq!(en.iter().collect::<BTreeSet<_>>().len(), en.len(), "no key twice");
        for (k, v) in EN.iter().chain(FI) {
            assert!(!v.trim().is_empty(), "{k} is empty");
        }
        // the same placeholders in both
        let holes = |s: &str| {
            s.match_indices('{').map(|(i, _)| s[i..].split('}').next().unwrap().to_string()).collect::<Vec<_>>()
        };
        for ((k, e), (_, f)) in EN.iter().zip(FI) {
            assert_eq!(holes(e), holes(f), "{k}: placeholders differ");
        }
    }

    #[test]
    fn every_key_the_code_uses_exists() {
        let src = [
            include_str!("menu.rs"),
            include_str!("dialogs.rs"),
            include_str!("updater.rs"),
            include_str!("native_engine.rs"),
            include_str!("webview2.rs"),
        ]
        .join("\n");
        let mut used = 0;
        for call in ["t(\"", "tf(\""] {
            for (i, _) in src.match_indices(call) {
                // a call of `t`/`tf` itself, not of `text(` or `emit(`
                if src[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
                    continue;
                }
                let key = src[i + call.len()..].split('"').next().unwrap();
                assert!(EN.iter().any(|(k, _)| *k == key), "{key} is not in the strings");
                used += 1;
            }
        }
        assert!(used > 20, "the shell's words come from here ({used} uses found)");
    }

    #[test]
    fn the_webview2_message_matches_the_installers() {
        // windows/hooks.nsh and windows/webview2.wxs say the same
        assert!(lookup(Lang::Fi, "webview2.missing").starts_with("Microsoft Edge WebView2 Runtime puuttuu."));
        assert!(lookup(Lang::En, "webview2.missing").starts_with("The Microsoft Edge WebView2 Runtime is missing."));
    }

    #[test]
    fn languages_and_fills() {
        assert_eq!(Lang::from_tag("fi-FI"), Lang::Fi);
        assert_eq!(Lang::from_tag("fi_FI.UTF-8"), Lang::Fi);
        assert_eq!(Lang::from_tag("FI"), Lang::Fi);
        assert_eq!(Lang::from_tag("sv-FI"), Lang::En);
        assert_eq!(Lang::from_tag("en-US"), Lang::En);
        assert_eq!(Lang::from_tag(""), Lang::En);
        assert_eq!(lookup(Lang::Fi, "menu.file"), "Tiedosto");
        assert_eq!(lookup(Lang::En, "menu.file"), "File");
        assert_eq!(
            fill(lookup(Lang::Fi, "update.available"), &[("new", "0.2.0"), ("current", "0.1.0")]),
            "Open Model Viewer 0.2.0 on saatavilla (sinulla on 0.1.0)."
        );
    }
}
