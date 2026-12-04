// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The desktop app's native IFC engine, built on IFClite's Rust core (`ifc-lite-core`, `ifc-lite-processing`).
//! Free of Tauri so it can be tested on its own; apps/desktop/src-tauri/src/native_engine.rs exposes it to the page.
//!
//! - [`stream`]: geometry → [`tiles`] by where it is ([`cells`]) in the on-disk [`cache`], within a memory [`budget`].
//! - [`model`]: the opened (mmapped) file, its spatial tree, storeys and properties, read lazily by express id.
//! - [`pick`]: the element a ray meets, read from the tiles on disk.
//! - [`stats`]: facts about a model's geometry for the 3D view's design (benchmarks only).

pub mod budget;
pub mod cache;
pub mod cells;
pub mod index;
pub mod js;
pub mod model;
pub mod pick;
pub mod stats;
pub mod stream;
pub mod tiles;

/// The IFClite crates this engine is built on.
pub const IFCLITE_VERSION: &str = "31.3.0";
