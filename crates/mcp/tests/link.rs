// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Questions and answers through a real pipe, with an app that is started for the first one and closed after it.

use std::io;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use omv_mcp::link::{Link, answer};
use omv_mcp::{Answer, pipe};
use serde_json::{Map, json};

/// An app that answers `times` questions and closes.
fn app(id: &'static str, times: usize) -> io::Result<()> {
    let listener = pipe::listen(id)?;
    std::thread::spawn(move || {
        let stream = listener.accept().unwrap();
        let mut left = times;
        answer(&stream, |tool, args| {
            left -= 1;
            // after its last answer the app takes no more questions
            #[cfg(unix)]
            if left == 0 {
                stream.shutdown(std::net::Shutdown::Read).unwrap();
            }
            Answer { text: format!("{tool} {}", args["n"]), refused: tool == "show" }
        });
    });
    Ok(())
}

#[test]
fn starts_the_app_and_asks_it() {
    const ID: &str = "omv-mcp-test";
    // a socket's path must be short
    let dir = if cfg!(unix) { tempfile::tempdir_in("/tmp") } else { tempfile::tempdir() }.unwrap();
    // SAFETY: the only test of this binary, before any thread of it
    unsafe {
        std::env::set_var("HOME", dir.path());
        std::env::remove_var("XDG_RUNTIME_DIR");
    }
    let started = Arc::new(AtomicUsize::new(0));
    let n = started.clone();
    let mut link = Link::new(ID, move || {
        n.fetch_add(1, Ordering::SeqCst);
        app(ID, 2)
    });
    link.patience = Duration::from_secs(5);
    let args = |n: i32| Map::from_iter([("n".to_string(), json!(n))]);
    assert_eq!(link.ask("quantities", &args(1)), Answer::new("quantities 1"));
    assert_eq!(link.ask("show", &args(2)), Answer::refused("show 2"));
    assert_eq!(started.load(Ordering::SeqCst), 1, "started once");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let pipe = walk(dir.path()).into_iter().find(|p| p.ends_with("mcp/pipe")).expect("the socket");
        let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&pipe), 0o600, "only the user's");
        assert_eq!(mode(pipe.parent().unwrap()), 0o700, "and so is its folder");
        // closed since: started again
        assert_eq!(link.ask("quantities", &args(3)), Answer::new("quantities 3"));
        assert_eq!(started.load(Ordering::SeqCst), 2, "started again");
    }
}

#[cfg(unix)]
fn walk(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        if e.path().is_dir() {
            out.extend(walk(&e.path()));
        } else {
            out.push(e.path());
        }
    }
    out
}
