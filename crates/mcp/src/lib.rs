// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Open Model Viewer for Claude and other AI assistants, over the Model Context Protocol. Nothing here uses the
//! network:
//!
//! ```text
//! the assistant ── stdio (server.rs) ── open-model-viewer --mcp ── pipe (pipe.rs) ── the running app
//! ```
//!
//! The assistant starts `open-model-viewer --mcp`. It tells what can be asked (tools.json) by itself, and hands each
//! question over the pipe to the app (link.rs), which is started for the first one if it is not running. The same
//! questions can be asked on the command line (cli.rs): `open-model-viewer quantities talo.ifc`.

pub mod cli;
pub mod link;
pub mod pipe;
pub mod server;

/// An answer to a question: a text, and whether it says why the question could not be answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub text: String,
    pub refused: bool,
}

impl Answer {
    pub fn new(text: impl Into<String>) -> Self {
        Self { text: text.into(), refused: false }
    }

    pub fn refused(text: impl Into<String>) -> Self {
        Self { text: text.into(), refused: true }
    }
}
