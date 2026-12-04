// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Peak memory of a geometry run stays under its budget even when the model's geometry is larger than the budget.
//!
//! The model is generated into a temporary folder (never committed): round pipes, whose meshes are many times larger
//! than their IFC text, so a small file makes more geometry than the budget could hold. This file holds a single test
//! so the process's peak RSS (`getrusage`) is this run's alone.
//!
//! Size: `OMV_MEMTEST_ELEMENTS` (default 120 000 pipes: a ~50 MB file, ~620 MB of geometry). The budget is
//! `OMV_MEMTEST_BUDGET_MB` (default 512).

#![cfg(unix)]

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use omv_native_engine::budget::Budget;
use omv_native_engine::cache::{GeometryCache, cache_key};
use omv_native_engine::model::Model;
use omv_native_engine::stream::{StreamStatus, stream_to_cache};

fn env(name: &str, default: u64) -> u64 {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

/// Peak resident set size of this process, in bytes.
fn peak_rss() -> u64 {
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    let max = usage.ru_maxrss as u64;
    if cfg!(target_os = "macos") { max } else { max * 1024 }
}

/// A storey of `n` pipes on a grid, each with its own placement and a property set.
fn write_model(path: &Path, n: u64) -> std::io::Result<()> {
    let mut w = BufWriter::new(File::create(path)?);
    writeln!(w, "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');")?;
    writeln!(w, "FILE_NAME('synthetic.ifc','2026-12-04T00:00:00',(''),(''),'omv memory test','','');")?;
    writeln!(w, "FILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;")?;
    writeln!(w, "#1=IFCPROJECT('0000000000000000000001',$,'Synthetic',$,$,$,$,(#20),#10);")?;
    writeln!(w, "#10=IFCUNITASSIGNMENT((#11));\n#11=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);")?;
    writeln!(w, "#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,$);")?;
    writeln!(w, "#21=IFCAXIS2PLACEMENT3D(#22,$,$);\n#22=IFCCARTESIANPOINT((0.,0.,0.));")?;
    writeln!(w, "#23=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#20,$,.MODEL_VIEW.,$);")?;
    writeln!(w, "#24=IFCDIRECTION((0.,0.,1.));\n#25=IFCCARTESIANPOINT((0.,0.));")?;
    writeln!(w, "#30=IFCSITE('0000000000000000000002',$,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);")?;
    writeln!(w, "#31=IFCLOCALPLACEMENT($,#21);")?;
    writeln!(w, "#40=IFCBUILDING('0000000000000000000003',$,'Building',$,$,#41,$,$,.ELEMENT.,$,$,$);")?;
    writeln!(w, "#41=IFCLOCALPLACEMENT(#31,#21);")?;
    writeln!(w, "#50=IFCBUILDINGSTOREY('0000000000000000000004',$,'Storey',$,$,#51,$,$,.ELEMENT.,0.);")?;
    writeln!(w, "#51=IFCLOCALPLACEMENT(#41,#21);")?;
    writeln!(w, "#60=IFCRELAGGREGATES('0000000000000000000005',$,$,$,#1,(#30));")?;
    writeln!(w, "#61=IFCRELAGGREGATES('0000000000000000000006',$,$,$,#30,(#40));")?;
    writeln!(w, "#62=IFCRELAGGREGATES('0000000000000000000007',$,$,$,#40,(#50));")?;
    // one shared round profile; each pipe has its own extrusion (so nothing can be instanced away)
    writeln!(w, "#70=IFCCIRCLEPROFILEDEF(.AREA.,$,#71,40.);\n#71=IFCAXIS2PLACEMENT2D(#25,$);")?;
    writeln!(w, "#80=IFCPROPERTYSET('0000000000000000000008',$,'Pset_Synthetic',$,(#81));")?;
    writeln!(w, "#81=IFCPROPERTYSINGLEVALUE('Kind',$,IFCLABEL('pipe'),$);")?;
    let first = 1000u64;
    let mut ids = Vec::with_capacity(n as usize);
    for i in 0..n {
        let id = first + i * 8;
        let (x, y, z) = ((i % 200) as f64 * 150.0, ((i / 200) % 200) as f64 * 150.0, (i / 40_000) as f64 * 3000.0);
        let len = 1000.0 + (i % 7) as f64 * 100.0;
        writeln!(w, "#{id}=IFCPIPESEGMENT('{:022}',$,'Pipe {i}',$,$,#{},#{},$,.RIGIDSEGMENT.);", id, id + 1, id + 4)?;
        writeln!(w, "#{}=IFCLOCALPLACEMENT(#51,#{});", id + 1, id + 2)?;
        writeln!(w, "#{}=IFCAXIS2PLACEMENT3D(#{},$,$);", id + 2, id + 3)?;
        writeln!(w, "#{}=IFCCARTESIANPOINT(({x:.1},{y:.1},{z:.1}));", id + 3)?;
        writeln!(w, "#{}=IFCPRODUCTDEFINITIONSHAPE($,$,(#{}));", id + 4, id + 5)?;
        writeln!(w, "#{}=IFCSHAPEREPRESENTATION(#23,'Body','SweptSolid',(#{}));", id + 5, id + 6)?;
        writeln!(w, "#{}=IFCEXTRUDEDAREASOLID(#70,#21,#24,{len:.1});", id + 6)?;
        ids.push(id);
    }
    let list = |ids: &[u64]| ids.iter().map(|i| format!("#{i}")).collect::<Vec<_>>().join(",");
    writeln!(w, "#90=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000009',$,$,$,({}),#50);", list(&ids))?;
    writeln!(w, "#91=IFCRELDEFINESBYPROPERTIES('0000000000000000000010',$,$,$,({}),#80);", list(&ids))?;
    writeln!(w, "ENDSEC;\nEND-ISO-10303-21;")?;
    w.flush()
}

#[test]
fn peak_memory_stays_under_the_budget_while_geometry_exceeds_it() {
    let n = env("OMV_MEMTEST_ELEMENTS", 120_000);
    let budget_bytes = env("OMV_MEMTEST_BUDGET_MB", 512) << 20;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("synthetic.ifc");
    write_model(&path, n).unwrap();
    let file_bytes = std::fs::metadata(&path).unwrap().len();

    let cache = GeometryCache::new(dir.path().join("cache"), u64::MAX);
    let model = Model::open(&path).unwrap();
    let key = cache_key(&path).unwrap();
    let budget = Budget::new(budget_bytes, std::thread::available_parallelism().map_or(4, |n| n.get()));
    let started = std::time::Instant::now();
    let stats = stream_to_cache(
        model.bytes(),
        &key,
        &cache,
        budget,
        Arc::new(AtomicBool::new(false)),
        &StreamStatus::default(),
        &|_| {},
    )
    .unwrap();
    // the lazy property index on top of the run
    assert!(!model.properties(1000).unwrap().is_empty());
    let peak = peak_rss();

    let mb = |b: u64| b as f64 / 1e6;
    // what IFClite made (f32 positions and normals, u32 indexes), before the tiles packed it
    let made = stats.total_vertices * 24 + stats.total_triangles * 12;
    eprintln!(
        "memory test: {n} pipes, IFC {:.0} MB, geometry made {:.0} MB, on disk {:.0} MB in {} tiles, {} triangles, \
         peak RSS {:.0} MB, budget {:.0} MB ({} threads), {:.1} s",
        mb(file_bytes),
        mb(made),
        mb(stats.bytes),
        stats.shard_count,
        stats.total_triangles,
        mb(peak),
        mb(budget_bytes),
        budget.threads,
        started.elapsed().as_secs_f64()
    );
    assert_eq!(stats.total_meshes, n);
    assert!(
        made > budget_bytes,
        "the test needs more geometry ({:.0} MB) than the budget ({:.0} MB); raise OMV_MEMTEST_ELEMENTS",
        mb(made),
        mb(budget_bytes)
    );
    assert!(peak < budget_bytes, "peak RSS {:.0} MB is over the budget {:.0} MB", mb(peak), mb(budget_bytes));
}

/// Writes the generated model to `OMV_SYNTH_OUT` for trying the desktop app by hand (never committed):
/// `OMV_SYNTH_OUT=/tmp/synth.ifc OMV_MEMTEST_ELEMENTS=260000 cargo test -p omv-native-engine --release --test memory -- --ignored`
#[test]
#[ignore]
fn write_synthetic_model() {
    let Ok(out) = std::env::var("OMV_SYNTH_OUT") else { return };
    write_model(Path::new(&out), env("OMV_MEMTEST_ELEMENTS", 120_000)).unwrap();
}
