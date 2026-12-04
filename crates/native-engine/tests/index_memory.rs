// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The model index of a large model stays within its memory budget, and its payload stays small enough to send.
//!
//! The model is generated into a temporary folder (never committed) the way large MEP exports are written: every
//! element has its own property set and quantity set (each with its own relation), a type out of a few hundred, a
//! material, a classification and a system with an FI_Järjestelmä set. One test in this file, so the peak RSS
//! (`getrusage`) is this build's alone. The mmapped file's pages count in RSS while they are resident (they are
//! file-backed and evictable), so the budget is checked on the memory above the file.
//!
//! Size: `OMV_INDEXTEST_ELEMENTS` (default 120 000, the element count of the 1 GB MEP model we measure against).
//! Budget: `OMV_INDEXTEST_BUDGET_MB` (default 768) above the file's size.

#![cfg(unix)]

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::atomic::Ordering;

use omv_native_engine::index::{IndexStatus, build_in_thread};
use omv_native_engine::model::Model;

fn env(name: &str, default: u64) -> u64 {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn peak_rss() -> u64 {
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    let max = usage.ru_maxrss as u64;
    if cfg!(target_os = "macos") { max } else { max * 1024 }
}

const TYPES: u64 = 300;
const SYSTEMS: u64 = 60;
const STOREYS: u64 = 8;

fn write_model(path: &Path, n: u64) -> std::io::Result<()> {
    let mut w = BufWriter::new(File::create(path)?);
    writeln!(w, "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');")?;
    writeln!(w, "FILE_NAME('synthetic.ifc','2026-12-04T00:00:00',(''),(''),'omv index memory test','','');")?;
    writeln!(w, "FILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;")?;
    writeln!(w, "#1=IFCPROJECT('0000000000000000000001',$,'Synthetic MEP',$,$,$,$,$,#10);")?;
    writeln!(w, "#10=IFCUNITASSIGNMENT((#11));\n#11=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);")?;
    writeln!(w, "#20=IFCSITE('0000000000000000000002',$,'Site',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);")?;
    writeln!(w, "#21=IFCBUILDING('0000000000000000000003',$,'Building',$,$,$,$,$,.ELEMENT.,$,$,$);")?;
    writeln!(w, "#22=IFCRELAGGREGATES('0000000000000000000004',$,$,$,#1,(#20));")?;
    writeln!(w, "#23=IFCRELAGGREGATES('0000000000000000000005',$,$,$,#20,(#21));")?;
    let storey = |s: u64| 100 + s * 2;
    for s in 0..STOREYS {
        writeln!(
            w,
            "#{}=IFCBUILDINGSTOREY('S{:021}',$,'{}. kerros',$,$,$,$,$,.ELEMENT.,{}.);",
            storey(s),
            s,
            s + 1,
            s * 3200
        )?;
    }
    let storeys: Vec<String> = (0..STOREYS).map(|s| format!("#{}", storey(s))).collect();
    writeln!(w, "#24=IFCRELAGGREGATES('0000000000000000000006',$,$,$,#21,({}));", storeys.join(","))?;
    writeln!(w, "#30=IFCMATERIAL('Ter\\X2\\00E4\\X0\\s',$,$);\n#31=IFCMATERIAL('Kupari',$,$);")?;
    writeln!(w, "#32=IFCCLASSIFICATION('RT',$,$,'Talo 2000',$,$,$);")?;
    // types with their own sets
    let type_id = |t: u64| 1000 + t * 4;
    for t in 0..TYPES {
        let id = type_id(t);
        writeln!(
            w,
            "#{id}=IFCPIPESEGMENTTYPE('T{t:021}',$,'Putki DN{}',$,$,(#{}),$,$,$,.RIGIDSEGMENT.);",
            15 + t,
            id + 1
        )?;
        writeln!(w, "#{}=IFCPROPERTYSET('TP{t:020}',$,'Pset_PipeSegmentTypeCommon',$,(#{}));", id + 1, id + 2)?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSINGLEVALUE('NominalDiameter',$,IFCPOSITIVELENGTHMEASURE({}.),$);",
            id + 2,
            15 + t
        )?;
    }
    // systems with FI_Järjestelmä
    let system_id = |s: u64| 3000 + s * 4;
    for s in 0..SYSTEMS {
        let id = system_id(s);
        writeln!(w, "#{id}=IFCDISTRIBUTIONSYSTEM('Y{s:021}',$,'KV{s} (0{s})',$,$,$,.DOMESTICCOLDWATER.);")?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSET('YP{s:020}',$,'FI_J\\X2\\00E4\\X0\\rjestelm\\X2\\00E4\\X0\\',$,(#{}));",
            id + 1,
            id + 2
        )?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSINGLEVALUE('04 J\\X2\\00E4\\X0\\rjestelm\\X2\\00E4\\X0\\tyyppi',$,IFCLABEL('K\\X2\\00E4\\X0\\ytt\\X2\\00F6\\X0\\vesi {}'),$);",
            id + 2,
            s % 4
        )?;
        writeln!(w, "#{}=IFCRELDEFINESBYPROPERTIES('YR{s:020}',$,$,$,(#{id}),#{});", id + 3, id + 1)?;
    }
    for c in 0..20u64 {
        writeln!(w, "#{}=IFCCLASSIFICATIONREFERENCE($,'{}',$,#32,$,$);", 3500 + c, 2300 + c)?;
    }
    // elements: 16 records each
    let first = 10_000u64;
    let mut by_storey: Vec<Vec<u64>> = vec![Vec::new(); STOREYS as usize];
    let mut by_type: Vec<Vec<u64>> = vec![Vec::new(); TYPES as usize];
    let mut by_system: Vec<Vec<u64>> = vec![Vec::new(); SYSTEMS as usize];
    let mut by_class: Vec<Vec<u64>> = vec![Vec::new(); 20];
    let mut by_material: Vec<Vec<u64>> = vec![Vec::new(); 2];
    for i in 0..n {
        let id = first + i * 16;
        writeln!(
            w,
            "#{id}=IFCPIPESEGMENT('E{i:021}',$,'Putki {i}',$,'Putki:DN{}',$,$,'{}',.RIGIDSEGMENT.);",
            15 + i % TYPES,
            100_000 + i
        )?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSET('P{i:021}',$,'Pset_PipeSegmentCommon',$,(#{},#{},#{},#{},#{},#{}));",
            id + 1,
            id + 2,
            id + 3,
            id + 4,
            id + 5,
            id + 6,
            id + 7
        )?;
        writeln!(w, "#{}=IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER('R-{}'),$);", id + 2, i % 997)?;
        writeln!(w, "#{}=IFCPROPERTYSINGLEVALUE('Status',$,IFCLABEL('NEW'),$);", id + 3)?;
        writeln!(w, "#{}=IFCPROPERTYSINGLEVALUE('Pressure',$,IFCPRESSUREMEASURE({}.),$);", id + 4, 1000 + i % 50)?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSINGLEVALUE('InnerDiameter',$,IFCPOSITIVELENGTHMEASURE({}.5),$);",
            id + 5,
            12 + i % 40
        )?;
        writeln!(
            w,
            "#{}=IFCPROPERTYSINGLEVALUE('IsInsulated',$,IFCBOOLEAN(.{}.),$);",
            id + 6,
            if i % 3 == 0 { "T" } else { "F" }
        )?;
        writeln!(w, "#{}=IFCPROPERTYSINGLEVALUE('Comments',$,IFCTEXT('Asennettu vaiheessa {}'),$);", id + 7, i % 13)?;
        writeln!(w, "#{}=IFCRELDEFINESBYPROPERTIES('Q{i:021}',$,$,$,(#{id}),#{});", id + 8, id + 1)?;
        writeln!(
            w,
            "#{}=IFCELEMENTQUANTITY('Z{i:021}',$,'Qto_PipeSegmentBaseQuantities',$,$,(#{},#{},#{}));",
            id + 9,
            id + 10,
            id + 11,
            id + 12
        )?;
        writeln!(w, "#{}=IFCQUANTITYLENGTH('Length',$,$,{}.,$);", id + 10, 500 + i % 3000)?;
        writeln!(w, "#{}=IFCQUANTITYAREA('OuterSurfaceArea',$,$,{}.25,$);", id + 11, i % 7)?;
        writeln!(w, "#{}=IFCQUANTITYWEIGHT('GrossWeight',$,$,{}.5,$);", id + 12, i % 11)?;
        writeln!(w, "#{}=IFCRELDEFINESBYPROPERTIES('W{i:021}',$,$,$,(#{id}),#{});", id + 13, id + 9)?;
        by_storey[(i % STOREYS) as usize].push(id);
        by_type[(i % TYPES) as usize].push(id);
        by_system[(i % SYSTEMS) as usize].push(id);
        by_class[(i % 20) as usize].push(id);
        by_material[(i % 2) as usize].push(id);
    }
    let list = |ids: &[u64]| ids.iter().map(|i| format!("#{i}")).collect::<Vec<_>>().join(",");
    // relations after the elements, each with its own id
    let mut rid = first + n * 16;
    let mut emit = |w: &mut BufWriter<File>, body: String| -> std::io::Result<()> {
        rid += 1;
        writeln!(w, "#{rid}={}", body.replace("{rid}", &format!("{rid:021}")))
    };
    for (s, ids) in by_storey.iter().enumerate() {
        emit(
            &mut w,
            format!("IFCRELCONTAINEDINSPATIALSTRUCTURE('C{{rid}}',$,$,$,({}),#{});", list(ids), storey(s as u64)),
        )?;
    }
    for (t, ids) in by_type.iter().enumerate() {
        emit(&mut w, format!("IFCRELDEFINESBYTYPE('D{{rid}}',$,$,$,({}),#{});", list(ids), type_id(t as u64)))?;
    }
    for (s, ids) in by_system.iter().enumerate() {
        emit(&mut w, format!("IFCRELASSIGNSTOGROUP('G{{rid}}',$,$,$,({}),$,#{});", list(ids), system_id(s as u64)))?;
    }
    for (c, ids) in by_class.iter().enumerate() {
        emit(&mut w, format!("IFCRELASSOCIATESCLASSIFICATION('K{{rid}}',$,$,$,({}),#{});", list(ids), 3500 + c))?;
    }
    for (m, ids) in by_material.iter().enumerate() {
        emit(&mut w, format!("IFCRELASSOCIATESMATERIAL('M{{rid}}',$,$,$,({}),#{});", list(ids), 30 + m))?;
    }
    writeln!(w, "ENDSEC;\nEND-ISO-10303-21;")?;
    w.flush()
}

#[test]
fn the_index_of_a_large_model_stays_within_its_budget() {
    let n = env("OMV_INDEXTEST_ELEMENTS", 120_000);
    let budget = env("OMV_INDEXTEST_BUDGET_MB", 768) << 20;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("synthetic.ifc");
    write_model(&path, n).unwrap();
    let file_bytes = std::fs::metadata(&path).unwrap().len();
    let before = peak_rss();

    let started = std::time::Instant::now();
    let model = Model::open(&path).unwrap();
    let status = IndexStatus::default();
    let (payload, counts) = build_in_thread(&model, &status).unwrap();
    let seconds = started.elapsed().as_secs_f64();
    let peak = peak_rss();
    let above_file = peak.saturating_sub(file_bytes.min(peak));

    let mb = |b: u64| b as f64 / 1e6;
    eprintln!(
        "index memory test: {n} elements, IFC {:.0} MB → payload {:.1} MB ({} sets, {} strings) in {seconds:.1} s; \
         peak RSS {:.0} MB (before {:.0} MB), {:.0} MB above the file, budget {:.0} MB",
        mb(file_bytes),
        mb(payload.len() as u64),
        counts.sets,
        counts.strings,
        mb(peak),
        mb(before),
        mb(above_file),
        mb(budget)
    );
    assert_eq!(status.progress.load(Ordering::Relaxed), 1000);
    // every element, its storeys, the site and the building
    assert_eq!(counts.elements as u64, n + STOREYS + 2);
    assert!(above_file < budget, "{:.0} MB above the file is over the budget {:.0} MB", mb(above_file), mb(budget));
    // the payload is far smaller than the file: text is interned, sets stored once
    assert!((payload.len() as u64) < file_bytes / 2, "payload {:.0} MB", mb(payload.len() as u64));
}
