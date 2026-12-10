// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The command line against the real desktop app, end to end, with test-models/omv-sample.ifc. It needs the app
//! (0.2 or later), so it runs only when asked:
//!
//! ```text
//! OMV_APP="/Applications/Open Model Viewer.app" cargo test -p omv-mcp --test cli -- --ignored
//! OMV_APP="C:\Program Files\Open Model Viewer\open-model-viewer.exe" cargo test -p omv-mcp --test cli -- --ignored
//! ```
//!
//! The app is started without its window if it is not running. If it is, the sample model opens in it.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use omv_mcp::cli;
use omv_mcp::link::Link;
use serde_json::Value;

const ID: &str = "io.github.origolabra.openmodelviewer";

/// Starts the app as `open-model-viewer --mcp` does.
fn start(app: &Path) -> std::io::Result<()> {
    let mut c = if app.extension().is_some_and(|e| e == "app") {
        let mut c = Command::new("/usr/bin/open");
        c.arg("-g").arg("-j").arg("-a").arg(app).arg("--args");
        c
    } else {
        Command::new(app)
    };
    c.arg("--background").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(drop)
}

fn sample() -> String {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../test-models/omv-sample.ifc");
    p.canonicalize().unwrap().display().to_string()
}

#[test]
#[ignore = "needs the desktop app: OMV_APP=<its path>"]
fn the_commands_with_the_real_app() {
    let app = PathBuf::from(std::env::var_os("OMV_APP").expect("OMV_APP: the app's path"));
    let mut link = Link::new(ID, || start(&app));
    link.patience = std::time::Duration::from_secs(60);
    let mut ask = |tool: &str, args: &serde_json::Map<String, Value>| link.ask(tool, args);
    let mut run = |line: &[&str]| {
        let args: Vec<String> = line.iter().map(|s| s.to_string()).collect();
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = cli::main(&args, "test", &mut ask, &mut out, &mut err);
        let (out, err) = (String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap());
        eprintln!("$ open-model-viewer {}\n{out}{err}exit {code}\n", line.join(" "));
        (code, out, err)
    };
    let model = sample();
    let json = |out: &str| serde_json::from_str::<Value>(out).unwrap();

    let (code, out, _) = run(&["overview", &model, "--json"]);
    assert_eq!(code, cli::exit::OK);
    let o = json(&out);
    assert!(o["text"].as_str().unwrap().contains("omv-sample.ifc"), "{o}");

    let (code, out, _) = run(&["quantities", &model, "--group-by", "type", "--json"]);
    assert_eq!((code, &json(&out)["ok"]), (cli::exit::OK, &Value::Bool(true)));

    let (code, out, err) = run(&["quantities", &model, "--format", "csv"]);
    assert_eq!(code, cli::exit::OK);
    assert!(out.lines().count() > 1 && out.ends_with('\n'), "a table: {out}");
    assert!(!err.contains("Saved:"), "the file is not left in Downloads");

    let dir = tempfile::tempdir().unwrap();
    let xlsx = dir.path().join("table.xlsx");
    let (code, _, _) = run(&["export", &model, "--table", "rooms", "--out", &xlsx.display().to_string()]);
    assert_eq!(code, cli::exit::OK);
    assert_eq!(std::fs::read(&xlsx).unwrap()[..2], *b"PK", "an Excel file");

    let (code, out, _) = run(&["properties", &model, "--class", "walls", "--search", "name"]);
    assert_eq!(code, cli::exit::OK);
    assert!(!out.is_empty());

    let (code, out, _) = run(&["properties", &model, "--id", "0YvctVUKr0kugbFTf53OB1", "--search", "name"]);
    assert_eq!(code, cli::exit::OK);
    assert!(out.contains("Wall 2") && !out.contains("Wall 1"), "the one with that GlobalId: {out}");

    let (code, out, _) = run(&["quantities", &model, "--where", "FireRating=EI60", "--json"]);
    assert_eq!(code, cli::exit::OK);
    assert!(json(&out)["text"].as_str().unwrap().contains("EI60"), "{out}");

    let (code, _, err) = run(&["quantities", &model, "--class", "no such kind"]);
    assert_eq!(code, cli::exit::REFUSED);
    assert!(err.contains("no such kind"), "{err}");
}
