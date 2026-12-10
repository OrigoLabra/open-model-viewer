// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Questions and answers over the pipe, a line of JSON each: `{"tool", "args"}` and `{"text", "refused"}`.

use std::io::{self, BufRead, BufReader, Write};
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};

use crate::{Answer, pipe};

fn line(stream: &mut impl BufRead) -> io::Result<Value> {
    let mut text = String::new();
    if stream.read_line(&mut text)? == 0 {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(serde_json::from_str(&text)?)
}

/// The app's end: answers a client's questions until it leaves.
pub fn answer(stream: &pipe::Stream, mut to: impl FnMut(&str, Map<String, Value>) -> Answer) {
    let mut questions = BufReader::new(stream);
    while let Ok(q) = line(&mut questions) {
        let Answer { text, refused } = to(q["tool"].as_str().unwrap_or_default(), args(&q));
        let mut out = stream;
        if writeln!(out, "{}", json!({ "text": text, "refused": refused })).is_err() {
            break;
        }
    }
}

fn args(q: &Value) -> Map<String, Value> {
    q["args"].as_object().cloned().unwrap_or_default()
}

/// What [`Link::ask`] answers when the app could not be reached.
pub const NO_ANSWER: &str = "Open Model Viewer did not answer. Ask the user to close it if it is open, and try again.";

/// The assistant's end: asks the app, which `start` starts when it is not there.
pub struct Link<F> {
    id: String,
    start: F,
    stream: Option<BufReader<pipe::Stream>>,
    /// How long the app may take to start.
    pub patience: Duration,
}

impl<F: FnMut() -> io::Result<()>> Link<F> {
    pub fn new(id: &str, start: F) -> Self {
        Self { id: id.into(), start, stream: None, patience: Duration::from_secs(15) }
    }

    pub fn ask(&mut self, tool: &str, args: &Map<String, Value>) -> Answer {
        // the app may have been closed since the last question: once more, with it started again
        for last in [false, true] {
            match self.try_ask(tool, args) {
                Ok(a) => return a,
                Err(e) => {
                    self.stream = None;
                    if last {
                        eprintln!("open-model-viewer: {e}");
                    }
                }
            }
        }
        Answer::refused(NO_ANSWER)
    }

    fn try_ask(&mut self, tool: &str, args: &Map<String, Value>) -> io::Result<Answer> {
        if self.stream.is_none() {
            self.stream = Some(BufReader::new(self.connect()?));
        }
        let stream = self.stream.as_mut().expect("connected");
        writeln!(stream.get_mut(), "{}", json!({ "tool": tool, "args": args }))?;
        let a = line(stream)?;
        let text = a["text"].as_str().unwrap_or_default();
        Ok(Answer { text: text.into(), refused: a["refused"] == true })
    }

    fn connect(&mut self) -> io::Result<pipe::Stream> {
        if let Ok(s) = pipe::connect(&self.id) {
            return Ok(s);
        }
        (self.start)()?;
        let until = Instant::now() + self.patience;
        loop {
            std::thread::sleep(Duration::from_millis(100));
            match pipe::connect(&self.id) {
                Err(_) if Instant::now() < until => {}
                done => return done,
            }
        }
    }
}
