// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Builds the model index of an IFC file natively and writes the compact payload:
//! `cargo run --release -p omv-native-engine --example model_index -- model.ifc out.json`.
//! Prints the time, the payload size and the process's peak memory.

use std::time::Instant;

use omv_native_engine::index::{IndexStatus, build_in_thread};
use omv_native_engine::model::Model;

fn peak_rss_mb() -> f64 {
    #[cfg(unix)]
    {
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
        let max = usage.ru_maxrss as f64;
        return if cfg!(target_os = "macos") { max / 1e6 } else { max / 1e3 };
    }
    #[allow(unreachable_code)]
    0.0
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (Some(input), Some(output)) = (args.get(1), args.get(2)) else {
        eprintln!("usage: model_index <model.ifc> <out.json>");
        std::process::exit(2);
    };
    let t0 = Instant::now();
    let model = Model::open(std::path::Path::new(input)).expect("open");
    let status = IndexStatus::default();
    let (bytes, counts) = build_in_thread(&model, &status).expect("index");
    std::fs::write(output, &bytes).expect("write");
    eprintln!(
        "{} elements, {} sets, {} strings; {:.1} MB payload; {:.2} s; peak RSS {:.0} MB",
        counts.elements,
        counts.sets,
        counts.strings,
        bytes.len() as f64 / 1e6,
        t0.elapsed().as_secs_f64(),
        peak_rss_mb()
    );
}
