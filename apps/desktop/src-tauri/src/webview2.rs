// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Windows needs the Microsoft Edge WebView2 Runtime. The installers handle it (windows/hooks.nsh asks before
//! downloading it, windows/webview2.wxs blocks the .msi without it); if it is still missing at startup, the app says
//! so (in the system's language, i18n.rs) with a link to Microsoft's page and exits. It never downloads anything itself.

/// Whether the runtime is installed. Asks WebView2's loader (GetAvailableCoreWebView2BrowserVersionString, the check
/// Microsoft recommends); other platforms always have their webview.
pub fn runtime_present() -> bool {
    #[cfg(windows)]
    return tauri::webview_version().is_ok_and(|v| is_valid_version(&v));
    #[cfg(not(windows))]
    true
}

/// The registry's `pv` value and the loader report "0.0.0.0" or nothing for a removed runtime.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_valid_version(version: &str) -> bool {
    let v = version.trim();
    !v.is_empty() && v != "0.0.0.0"
}

/// The startup message: "open Microsoft's page?" Yes opens it in the browser; the app exits either way.
pub fn explain_missing() {
    #[cfg(windows)]
    {
        use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
        let answer = MessageDialog::new()
            .set_level(MessageLevel::Error)
            .set_title("Open Model Viewer")
            .set_description(format!(
                "{}\n\n{}\n\n{}",
                crate::i18n::t("webview2.missing"),
                crate::links::WEBVIEW2_URL,
                crate::i18n::t("webview2.openPage")
            ))
            .set_buttons(MessageButtons::YesNo)
            .show();
        if answer == MessageDialogResult::Yes {
            let _ = crate::links::open(crate::links::WEBVIEW2_URL);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_removed_runtime_is_not_a_runtime() {
        assert!(is_valid_version("131.0.2903.70"));
        assert!(!is_valid_version(""));
        assert!(!is_valid_version("0.0.0.0"));
        assert!(!is_valid_version("  "));
        assert!(runtime_present() || cfg!(windows));
    }
}
