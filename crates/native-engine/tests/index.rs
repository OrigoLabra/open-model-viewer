// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The native model index of the test models equals the committed outputs in test-models/native-index/, which
//! packages/engine-ifclite/test/native-parity.test.ts checks against the TS reader: together, the Rust index equals
//! the TS one. After a deliberate change, rewrite them with `OMV_UPDATE_FIXTURES=1 cargo test -p omv-native-engine
//! --test index` and run the parity test.

use std::path::PathBuf;
use std::sync::atomic::Ordering;

use omv_native_engine::index::{IndexError, IndexStatus, build_in_thread, placed};
use omv_native_engine::model::Model;
use serde_json::Value;

const MODELS: &[&str] = &[
    "omv-sample",
    "omv-index-features",
    "omv-index-ifc2x3",
    "omv-layers",
    "omv-synthetic",
    "omv-units",
    "omv-units-feet",
    "omv-unplaced",
    "omv-copies-a",
    "omv-copies-b",
];

fn models() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../test-models")
}

#[test]
fn the_index_of_each_test_model_equals_its_committed_output() {
    let update = std::env::var("OMV_UPDATE_FIXTURES").is_ok_and(|v| v == "1");
    for name in MODELS {
        let model = Model::open(&models().join(format!("{name}.ifc"))).unwrap();
        let status = IndexStatus::default();
        let (bytes, counts) = build_in_thread(&model, &status).unwrap();
        assert_eq!(status.progress.load(Ordering::Relaxed), 1000);
        assert!(counts.elements > 0);
        let fixture = models().join(format!("native-index/{name}.json"));
        if update {
            std::fs::write(&fixture, &bytes).unwrap();
            continue;
        }
        let expected = std::fs::read(&fixture).unwrap_or_default();
        if bytes != expected {
            let (a, b): (Value, Value) =
                (serde_json::from_slice(&bytes).unwrap(), serde_json::from_slice(&expected).unwrap_or_default());
            panic!(
                "{name}: the native index differs from {} (OMV_UPDATE_FIXTURES=1 rewrites it, then run the TS parity \
                 test)\n{}",
                fixture.display(),
                first_difference(&a, &b, "")
            );
        }
    }
}

fn first_difference(a: &Value, b: &Value, at: &str) -> String {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            for (k, v) in x {
                if y.get(k) != Some(v) {
                    return first_difference(v, y.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"));
                }
            }
            format!("{at}: keys differ")
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            for (i, (v, w)) in x.iter().zip(y).enumerate() {
                if v != w {
                    return first_difference(v, w, &format!("{at}[{i}]"));
                }
            }
            format!("{at}: equal")
        }
        _ => format!("{at}: native {a} ≠ committed {b}"),
    }
}

#[test]
fn a_build_can_be_cancelled() {
    let model = Model::open(&models().join("omv-index-features.ifc")).unwrap();
    let status = IndexStatus::default();
    status.cancel.store(true, Ordering::Relaxed);
    assert_eq!(build_in_thread(&model, &status).unwrap_err(), IndexError::Cancelled);
}

#[test]
fn a_file_without_a_project_fails_cleanly() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("empty.ifc");
    std::fs::write(&path, "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n#1=IFCWALL('x',$,$,$,$,$,$,$,$);\nENDSEC;\nEND-ISO-10303-21;\n").unwrap();
    let model = Model::open(&path).unwrap();
    let err = build_in_thread(&model, &IndexStatus::default()).unwrap_err();
    assert_eq!(err, IndexError::Failed("The file has no IfcProject".into()));
}

#[test]
fn raw_utf8_text_reads_like_escaped_text() {
    let escaped = std::fs::read_to_string(models().join("omv-index-features.ifc")).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("raw.ifc");
    std::fs::write(&path, escaped.replace("\\X2\\00E4\\X0\\", "ä")).unwrap();
    let index =
        |path: &std::path::Path| build_in_thread(&Model::open(path).unwrap(), &IndexStatus::default()).unwrap().0;
    assert!(index(&path) == index(&models().join("omv-index-features.ifc")));
}

#[test]
fn building_elements_and_places_are_those_of_the_schemas() {
    let text = std::fs::read_to_string(models().join("product-classes.json")).unwrap();
    let classes: Value = serde_json::from_str(&text).unwrap();
    for (kind, want) in [("building", true), ("place", true), ("other", false)] {
        let names = classes[kind].as_array().unwrap();
        assert!(!names.is_empty());
        for n in names {
            let n = n.as_str().unwrap();
            assert_eq!(placed(&n.to_uppercase()), want, "{n}");
        }
    }
    assert!(!placed("IFCRELNESTS") && !placed("IFCWALLTYPE") && !placed("IFCVENDORTHING") && placed("IFCSOLIDSTRATUM"));
}
