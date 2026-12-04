// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The 3D view's benchmark in the real webview (cargo feature `bench`, never in a release build; macOS has no
//! WebDriver for WKWebView, so the page is not driven from outside). Built and run by
//! apps/bench/scripts/run-desktop.mjs, which reads what this prints.
//!
//! With `OMV_BENCH` set (the page's options, JSON) the window is sized and kept in front, the page is reloaded with
//! `?omvBench=<options>` (apps/web/src/bench.ts) and the native engine for any size, then the model in
//! `OMV_BENCH_MODEL` is opened like a file from the command line when the page asks for it (`open-model`, sent
//! once its timers are in place). The page's messages are taken from `window.__omvBench` with `eval_with_callback`
//! (no IPC command, no permission) and printed as `OMV_BENCH <json>` lines; the app quits after the `done` or `error`
//! message, or after `OMV_BENCH_TIMEOUT_S`.
//! `OMV_BENCH_QUALITY` meshes at another tessellation quality (lowest, low, medium, high, highest). With
//! `OMV_BENCH_LOG` the lines also go to that file (a Windows release build is a GUI program: its stdout may go nowhere).

use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

use omv_native_engine::stream::TessellationQuality;
use tauri::{AppHandle, LogicalSize, Manager};

use crate::open::{self, OpenSource};

/// Defaults, in one place.
const WINDOW: (f64, f64) = (1440.0, 900.0);
const POLL: Duration = Duration::from_millis(200);
const TIMEOUT_S: u64 = 1800;

/// The tessellation quality to mesh at: `OMV_BENCH_QUALITY`, else IFClite's default.
pub fn quality() -> TessellationQuality {
    std::env::var("OMV_BENCH_QUALITY").ok().and_then(|q| TessellationQuality::parse_label(&q)).unwrap_or_default()
}

fn say(line: &str) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "OMV_BENCH {line}");
    let _ = out.flush();
    if let Some(path) = std::env::var_os("OMV_BENCH_LOG")
        && let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path)
    {
        let _ = writeln!(f, "OMV_BENCH {line}");
    }
}

pub fn start(app: &AppHandle) {
    let Ok(options) = std::env::var("OMV_BENCH") else { return };
    let model = std::env::var("OMV_BENCH_MODEL").ok().map(PathBuf::from);
    let timeout = std::env::var("OMV_BENCH_TIMEOUT_S").ok().and_then(|v| v.parse().ok()).unwrap_or(TIMEOUT_S);
    let app = app.clone();
    std::thread::spawn(move || {
        let t0 = Instant::now();
        let window = loop {
            if let Some(w) = app.get_webview_window("main") {
                break w;
            }
            std::thread::sleep(POLL);
        };
        let _ = window.set_size(LogicalSize::new(WINDOW.0, WINDOW.1));
        // kept in front and on every desktop space: a covered or hidden webview gets no animation frames
        let _ = window.set_always_on_top(true);
        let _ = window.set_visible_on_all_workspaces(true);
        let _ = window.set_focus();
        let Ok(mut url) = window.url() else { return say(r#"{"type":"error","message":"no page URL"}"#) };
        url.query_pairs_mut()
            .append_pair("omvBench", &options)
            .append_pair("nativeMB", "0")
            .append_pair("noticeMB", "1000000");
        let _ = window.navigate(url);
        let start = serde_json::json!({
            "type": "start",
            "pid": std::process::id(),
            "quality": quality().label(),
            "webview": tauri::webview_version().unwrap_or_default(),
        });
        say(&start.to_string());
        let mut asked = false;
        loop {
            std::thread::sleep(POLL);
            if t0.elapsed().as_secs() > timeout {
                say(r#"{"type":"error","message":"timed out"}"#);
                return app.exit(2);
            }
            let (tx, rx) = channel();
            let js = "JSON.stringify(window.__omvBench ? window.__omvBench.take() : [])";
            if window.eval_with_callback(js, move |r| drop(tx.send(r))).is_err() {
                continue;
            }
            let Ok(reply) = rx.recv_timeout(Duration::from_secs(30)) else { continue };
            // the callback gets the result as JSON: here a JSON string holding the message array
            let text: String = serde_json::from_str(&reply).unwrap_or_default();
            let messages: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap_or_default();
            for m in messages {
                say(&m.to_string());
                match m["type"].as_str() {
                    // the page is timing opens: open the model as if it came on the command line
                    Some("open-model") if !asked => {
                        asked = true;
                        if let Some(p) = &model {
                            open::request_all(&app, [p.clone()], OpenSource::Argv);
                        }
                    }
                    Some("done") => return app.exit(0),
                    Some("error") => return app.exit(1),
                    _ => {}
                }
            }
        }
    });
}
