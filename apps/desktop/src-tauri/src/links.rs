// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The only links the app has, opened in the system browser when the user clicks them. The app itself never fetches
//! them (or anything else), and the page cannot open links at all: there is no opener/shell permission.

use std::process::Command;

/// Help → "Releases Page": new versions are downloaded by hand from here.
pub const RELEASES_URL: &str = "https://github.com/OrigoLabra/open-model-viewer/releases";
/// Microsoft's WebView2 Runtime page, for installing the runtime by hand (Windows).
pub const WEBVIEW2_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

/// Opens one of the constants above in the system browser.
pub fn open(url: &'static str) -> std::io::Result<()> {
    debug_assert!([RELEASES_URL, WEBVIEW2_URL].contains(&url));
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ())
}
