// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The app for Claude and other AI assistants (crates/mcp). The assistant starts `open-model-viewer --mcp` ([`serve`]),
//! which asks the running app over a pipe ([`listen`]). The questions go to the page, which does what they ask as if its
//! buttons were clicked (apps/web/src/mcp.ts): it takes them with `mcp_take` when it hears [`ASKED_EVENT`], and answers
//! with `mcp_answer`. The same questions come from the command line (`open-model-viewer quantities talo.ifc`,
//! [`command_line`]). Here is only what the page must not be able to do: opening a file by its path, saving one.

use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use omv_mcp::{Answer, cli, link, pipe, server};
use serde::Serialize;
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::open::{self, OpenRequest, OpenSource};
use crate::recent::RecentFiles;
use crate::{dialogs, window};

/// The argument that makes the program the assistant's server instead of the app.
pub const MCP: &str = "--mcp";

pub const ASKED_EVENT: &str = "omv://mcp-asked";

/// How long a question may take: assistants give up after a minute.
const PATIENCE: Duration = Duration::from_secs(40);
/// How long an app started without its window waits for questions.
const IDLE: Duration = Duration::from_secs(60);

// ---------- open-model-viewer --mcp ----------

/// Serves an assistant on stdin and stdout until it closes them. `id`: the app's identifier.
pub fn serve(id: &str) {
    let mut app = link::Link::new(id, start_app);
    let call = move |tool: &str, args: Map<String, Value>| app.ask(tool, &args);
    server::serve(std::io::stdin().lock(), std::io::stdout(), env!("CARGO_PKG_VERSION"), call);
}

// ---------- open-model-viewer quantities talo.ifc ----------

/// Runs a command (omv_mcp::cli): the assistant's questions on the command line. `args`: without the program's name.
pub fn command_line(id: &str, args: &[String]) -> i32 {
    #[cfg(windows)]
    attach_console();
    let mut app = link::Link::new(id, start_app);
    let mut ask = |tool: &str, args: &Map<String, Value>| app.ask(tool, args);
    cli::main(args, env!("CARGO_PKG_VERSION"), &mut ask, &mut std::io::stdout(), &mut std::io::stderr())
}

/// A release build on Windows is a window program: it has no stdout or stderr when it is started in a console.
/// It writes to that console, then; what is redirected (`> table.csv`, an agent's pipe) stays where it goes.
#[cfg(windows)]
fn attach_console() {
    use std::os::windows::io::{IntoRawHandle, RawHandle};
    const ATTACH_PARENT_PROCESS: u32 = u32::MAX;
    const STD_OUTPUT_HANDLE: u32 = -11i32 as u32;
    const STD_ERROR_HANDLE: u32 = -12i32 as u32;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn AttachConsole(process: u32) -> i32;
        fn GetStdHandle(which: u32) -> RawHandle;
        fn SetStdHandle(which: u32, handle: RawHandle) -> i32;
    }
    let missing = |h: RawHandle| h.is_null() || h as isize == -1;
    let which = [STD_OUTPUT_HANDLE, STD_ERROR_HANDLE];
    let had = which.map(|w| unsafe { GetStdHandle(w) });
    // started by a program that reads them, or a debug build: nothing to do
    if !had.into_iter().any(missing) || unsafe { AttachConsole(ATTACH_PARENT_PROCESS) } == 0 {
        return;
    }
    for (w, h) in which.into_iter().zip(had) {
        // read too: a console's mode is read before it is written to
        let console = || OpenOptions::new().read(true).write(true).open("CONOUT$").ok().map(|f| f.into_raw_handle());
        let h = if missing(h) { console() } else { Some(h) };
        if let Some(h) = h {
            unsafe { SetStdHandle(w, h) };
        }
    }
}

/// Starts the app without its window.
fn start_app() -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    let mut command = match bundle(&exe) {
        // as Finder does: then the files it may read are its own matter, not the assistant's
        Some(app) => {
            let mut c = Command::new("/usr/bin/open");
            c.arg("-g").arg("-j").arg("-a").arg(app).arg("--args");
            c
        }
        None => Command::new(exe),
    };
    command.arg(window::BACKGROUND).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // the app stays when the assistant ends
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    keep_stdio();
    command.spawn().map(drop)
}

/// The assistant's pipes stay out of the app: with a copy of them in it, the assistant would not see this program end.
#[cfg(windows)]
fn keep_stdio() {
    use std::os::windows::io::{AsRawHandle, RawHandle};
    const HANDLE_FLAG_INHERIT: u32 = 1;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetHandleInformation(handle: RawHandle, mask: u32, flags: u32) -> i32;
    }
    for h in [std::io::stdin().as_raw_handle(), std::io::stdout().as_raw_handle(), std::io::stderr().as_raw_handle()] {
        // a handle that is not there is refused, and nothing is lost
        unsafe { SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0) };
    }
}

/// The .app a macOS program is in.
fn bundle(exe: &Path) -> Option<&Path> {
    let app = exe.parent()?.parent()?.parent()?;
    (cfg!(target_os = "macos") && app.extension()? == "app").then_some(app)
}

// ---------- the app ----------

/// A question for the page. Mirrors `McpCall` in packages/desktop-bridge/src/types.ts.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Call {
    id: u64,
    tool: String,
    args: Map<String, Value>,
}

/// The questions the page has not taken, and those it has not answered.
#[derive(Default)]
pub struct Calls {
    last: u64,
    pending: Vec<Call>,
    waiting: HashMap<u64, mpsc::Sender<Answer>>,
    clients: usize,
}

impl Calls {
    fn add(&mut self, tool: &str, args: Map<String, Value>) -> (u64, mpsc::Receiver<Answer>) {
        self.last += 1;
        let (answer, answered) = mpsc::channel();
        self.pending.push(Call { id: self.last, tool: tool.into(), args });
        self.waiting.insert(self.last, answer);
        (self.last, answered)
    }

    fn give_up(&mut self, id: u64) {
        self.waiting.remove(&id);
        self.pending.retain(|c| c.id != id);
    }

    fn answer(&mut self, id: u64, answer: Answer) {
        // nobody waits for it any more: fine
        let _ = self.waiting.remove(&id).map(|w| w.send(answer));
    }
}

fn calls<R: Runtime>(app: &AppHandle<R>) -> State<'_, Mutex<Calls>> {
    app.state()
}

/// Takes questions from the pipe as long as the app runs.
pub fn listen<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let listener = match pipe::listen(&app.config().identifier) {
        Ok(l) => l,
        Err(e) => return eprintln!("open-model-viewer: no pipe for assistants: {e}"),
    };
    let waiting = app.clone();
    thread::spawn(move || {
        thread::sleep(IDLE);
        quit_if_unused(&waiting);
    });
    thread::spawn(move || {
        loop {
            let Ok(stream) = listener.accept() else {
                thread::sleep(Duration::from_secs(1));
                continue;
            };
            let app = app.clone();
            calls(&app).lock().unwrap().clients += 1;
            thread::spawn(move || {
                link::answer(&stream, |tool, args| ask(&app, tool, args));
                calls(&app).lock().unwrap().clients -= 1;
                quit_if_unused(&app);
            });
        }
    });
}

/// An app without its window has nothing to do when nobody asks it anything.
fn quit_if_unused<R: Runtime>(app: &AppHandle<R>) {
    if window::in_background() && calls(app).lock().unwrap().clients == 0 {
        app.exit(0);
    }
}

fn ask<R: Runtime>(app: &AppHandle<R>, tool: &str, mut args: Map<String, Value>) -> Answer {
    let until = Instant::now() + PATIENCE;
    let left = || until.saturating_duration_since(Instant::now());
    if tool == "open_model" {
        let opened = match open_model(app, &args, left()) {
            Ok(requests) => requests,
            Err(answer) => return answer,
        };
        // the page opens them as it opens all models, and answers when they are open
        let opened: Vec<_> = opened.iter().map(|r| json!({ "id": r.id, "name": r.name })).collect();
        args = Map::from_iter([("requests".to_string(), opened.into())]);
    }
    let (id, answered) = calls(app).lock().unwrap().add(tool, args);
    let _ = app.emit(ASKED_EVENT, ());
    answered.recv_timeout(left()).unwrap_or_else(|_| {
        calls(app).lock().unwrap().give_up(id);
        Answer::refused(if tool == "open_model" {
            "The model is still opening: a large one takes a while. Ask model_overview again in a moment."
        } else {
            "The app is busy or waits for the user: ask them to look at it, or try again in a moment."
        })
    })
}

/// The models asked for, in the page's queue; or the answer when there are none.
fn open_model<R: Runtime>(
    app: &AppHandle<R>,
    args: &Map<String, Value>,
    patience: Duration,
) -> Result<Vec<OpenRequest>, Answer> {
    let add = args.get("add").is_some_and(|a| a == true);
    let file = args.get("file").and_then(Value::as_str).map(str::trim).filter(|f| !f.is_empty());
    let Some(file) = file else { return pick_model(app, add, patience) };
    let recent = app.state::<Mutex<RecentFiles>>().lock().unwrap().paths().to_vec();
    let path = find(file, std::env::home_dir(), &recent).map_err(Answer::refused)?;
    let request = open::request(app, &path, OpenSource::Assistant, Some(add)).map_err(Answer::refused)?;
    Ok(vec![request])
}

/// The user picks the models in the app's own dialog.
fn pick_model<R: Runtime>(app: &AppHandle<R>, add: bool, patience: Duration) -> Result<Vec<OpenRequest>, Answer> {
    window::bring_to_front(app);
    let (chosen, choice) = mpsc::channel();
    let handle = app.clone();
    dialogs::pick_models(app, add, move |paths| {
        let mut add = add;
        let mut requests = Vec::new();
        for p in paths {
            match open::request(&handle, &p, OpenSource::Dialog, Some(add)) {
                Ok(r) => {
                    requests.push(r);
                    add = true;
                }
                Err(e) => dialogs::cannot_open(&handle, &[e]),
            }
        }
        let _ = chosen.send(requests);
    });
    match choice.recv_timeout(patience) {
        Ok(requests) if requests.is_empty() => Err(Answer::new("The user closed the file dialog without a model.")),
        Ok(requests) => Ok(requests),
        Err(_) => Err(Answer::new(
            "The file dialog is open on the screen: ask the user to pick a model there, then go on with model_overview.",
        )),
    }
}

/// The file meant: a path, or part of the name of one of the recent files.
fn find(asked: &str, home: Option<PathBuf>, recent: &[PathBuf]) -> Result<PathBuf, String> {
    let path = match (asked.strip_prefix("~/"), home) {
        (Some(rest), Some(home)) => home.join(rest),
        _ => PathBuf::from(asked),
    };
    // \\server\share would be a network connection the user did not make
    if asked.len() > 1 && asked.chars().take(2).all(|c| c == '/' || c == '\\') && !recent.contains(&path) {
        return Err("The app does not open a path on another computer: leave file out to let the user pick.".into());
    }
    if path.is_absolute() {
        return Ok(path);
    }
    let part = asked.to_lowercase();
    let there: Vec<_> = recent.iter().filter(|p| p.is_file()).collect();
    let called = |ok: &dyn Fn(&str) -> bool| -> Vec<&PathBuf> {
        there.iter().copied().filter(|p| ok(&open::file_name(p).to_lowercase())).collect()
    };
    let mut hits = called(&|name| name == part || name.strip_suffix(".ifc") == Some(&part));
    if hits.is_empty() {
        hits = called(&|name| name.contains(&part));
    }
    let names = |ps: &[&PathBuf]| ps.iter().map(|p| open::file_name(p)).collect::<Vec<_>>().join(", ");
    match hits[..] {
        [one] => Ok(one.clone()),
        [] => Err(format!(
            "No recently opened model is called \"{asked}\". Recent ones: {}. Give the whole path, or leave file out to \
             let the user pick.",
            if there.is_empty() { "none".into() } else { names(&there) }
        )),
        _ => Err(format!("Which of these: {}?", names(&hits))),
    }
}

// ---------- the page's commands ----------

#[tauri::command]
pub fn mcp_take(calls: State<'_, Mutex<Calls>>) -> Vec<Call> {
    std::mem::take(&mut calls.lock().unwrap().pending)
}

#[tauri::command]
pub fn mcp_answer(calls: State<'_, Mutex<Calls>>, id: u64, text: String, refused: bool) {
    calls.lock().unwrap().answer(id, Answer { text, refused });
}

/// Saves a table in Downloads and returns its path.
#[tauri::command]
pub async fn mcp_save<R: Runtime>(app: AppHandle<R>, name: String, data: Vec<u8>) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    save(&dir, &name, &data).map(|p| p.to_string_lossy().into_owned())
}

/// Saves a new file: one that is there already is left as it is, and the new one gets a number.
fn save(dir: &Path, name: &str, data: &[u8]) -> Result<PathBuf, String> {
    let path = Path::new(name);
    let plain = path.file_name().is_some_and(|n| n == name) && !name.contains(['/', '\\', ':']);
    let ext = path.extension().and_then(|e| e.to_str()).filter(|e| plain && ["xlsx", "csv"].contains(e));
    let (Some(stem), Some(ext)) = (path.file_stem().and_then(|s| s.to_str()), ext) else {
        return Err(format!("{name} is not a table's name"));
    };
    for n in 1..1000 {
        let file = dir.join(if n == 1 { name.into() } else { format!("{stem} ({n}).{ext}") });
        match OpenOptions::new().write(true).create_new(true).open(&file) {
            Ok(mut f) => return f.write_all(data).map(|()| file).map_err(|e| e.to_string()),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("{}: {e}", file.display())),
        }
    }
    Err(format!("there are too many files called {name} in {}", dir.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_file_that_is_meant() {
        let dir = tempfile::tempdir().unwrap();
        let file = |n: &str| {
            let p = dir.path().join(n);
            std::fs::write(&p, "").unwrap();
            p
        };
        let recent = [file("Talo A.ifc"), file("Talo AB.ifc"), dir.path().join("poistettu.ifc")];
        let find = |asked: &str| find(asked, Some(PathBuf::from("/home/me")), &recent);
        assert_eq!(find("talo a"), Ok(recent[0].clone()), "by its whole name");
        assert_eq!(find("ab"), Ok(recent[1].clone()), "by a part of it");
        assert_eq!(find("talo").unwrap_err(), "Which of these: Talo A.ifc, Talo AB.ifc?");
        assert!(find("poistettu").unwrap_err().contains("Recent ones: Talo A.ifc, Talo AB.ifc."));
        for far in [r"\\server\share\x.ifc", "//server/share/x.ifc", r"/\server\x.ifc", r"\\?\UNC\server\x.ifc"] {
            assert!(find(far).unwrap_err().contains("another computer"), "{far}");
        }
        #[cfg(unix)]
        {
            assert_eq!(find("/m/x.ifc"), Ok(PathBuf::from("/m/x.ifc")));
            assert_eq!(find("~/x.ifc"), Ok(PathBuf::from("/home/me/x.ifc")));
        }
    }

    #[test]
    fn never_saves_over_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let save = |name: &str, data: &str| save(dir.path(), name, data.as_bytes());
        assert_eq!(save("talo.xlsx", "1"), Ok(dir.path().join("talo.xlsx")));
        assert_eq!(save("talo.xlsx", "2"), Ok(dir.path().join("talo (2).xlsx")));
        assert_eq!(save("talo.xlsx", "3"), Ok(dir.path().join("talo (3).xlsx")));
        assert_eq!(std::fs::read_to_string(dir.path().join("talo.xlsx")).unwrap(), "1");
    }

    #[test]
    fn saves_only_tables_and_only_there() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.sh", "a", "../a.csv", "sub/a.csv", "sub\\a.csv", "c:a.csv", "/a.csv", ".csv", ""] {
            assert!(save(dir.path(), name, b"").is_err(), "{name:?}");
        }
    }

    #[test]
    fn answers_the_question_that_was_asked() {
        let mut calls = Calls::default();
        let (a, first) = calls.add("show", Map::new());
        let (b, second) = calls.add("quantities", Map::new());
        assert_eq!(calls.pending.iter().map(|c| c.id).collect::<Vec<_>>(), [a, b]);
        calls.answer(b, Answer::new("b"));
        calls.answer(a, Answer::refused("a"));
        calls.answer(99, Answer::new("not asked"));
        assert_eq!((first.recv().unwrap(), second.recv().unwrap()), (Answer::refused("a"), Answer::new("b")));
        let (c, third) = calls.add("show", Map::new());
        calls.give_up(c);
        calls.answer(c, Answer::new("late"));
        assert!(third.recv().is_err());
    }
}
