// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The full model index of a natively opened model: the same `ModelIndexData` (packages/core/src/types.ts) the
//! browser's reader builds (packages/engine-ifclite/src/reader.ts), so the takeoff tables, the Columns menu and the
//! inspector work the same for a 1 GB model as for a small one.
//!
//! This is a line-by-line port of `IfcLiteReader`: the same elements and fields, the same shared-set keys and
//! synthetic sets (Type, Material, Classification, System/Group and their sets, Relations), layers, the same unit conversion
//! and FI_Järjestelmä system types, and the same JavaScript value rules (how IFClite's TS extractor shapes a STEP value,
//! `String(number)`, `||` / `??`). Parity is tested: the expansion of this output equals the TS reader's index of the
//! same file (packages/engine-ifclite/test/native-parity.test.ts, against fixtures this crate's tests keep current).
//!
//! Memory: records are decoded one at a time from the mmapped file, without IFClite's decode cache; strings are
//! interned; sets are stored once and elements refer to them by index; elements are written to the output as they are
//! made. The output is the compact wire format below, expanded in the page by `expandIndex` (packages/core).
//!
//! ```text
//! { "format": "omv-index", "version": 1, "schema": "IFC4",
//!   "strings": [..],                                   every text, once; everything below refers to it by index
//!   "tree": [id, type, name, [children..]],
//!   "props": [[name, value, unit, ..], ..]              prop lists, each distinct list once
//!   "sets": [[name, kind, flags, props], ..]            flags: 1 fromType, 2 fromGroup; props indexes "props"; after it, where
//!                                                      there are any, [relations..] and [groups..]
//!   "elements": [[id, cls, name, longName, objectType, typeName, storey|null,
//!                 [attr props..], [sets..], [psets..], [systems..], [systemTypes..], [layers..]?], ..],
//!   "elevations": [[storey, metres], ..],
//!   "hosts": [[element, relation, host], ..],
//!   "header": { "author", "organization", "application", "time" },
//!   "groups": [[name, code, type, [groups it is in..]], ..] }
//! ```
//! A prop is three slots: name (string index), value (string index, `[number]`, true/false or null) and unit
//! (0 none, else 1-based into [`UNITS`] and on from its end into the strings). `kind` indexes [`KINDS`].

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use ifc_lite_core::parser::header::{
    MAX_HEADER_BYTES, Then, decode_opt_string, decode_string_list, extract_record_args, find_keyword_then,
    split_top_level,
};
use ifc_lite_core::{
    AttrKind, AttributeValue, EntityDecoder, EntityIndex, IfcType, SchemaFamily, SchemaVersion,
    attribute_names_for_schema,
};

use crate::js::{decode_ifc, ifc_class_name, number_to_string};
use crate::model::{LAYERS, Model};

/// Bumped whenever the output for the same file changes (a fix here or in reader.ts): cached indexes then miss.
/// 2: every direct attribute from the schema, a set or system related twice counted once.
/// 3: the sets of every system and group an element is in (merged by name), type classes in schema spelling.
/// 4: the elements' hosts (covers, fills, nests, aggregates), the systems and groups above an element's own (their
///    names, their sets marked as theirs).
/// 5: units: any SI prefix, conversion-based units (feet …), a property's own unit; a unit the model does not state is
///    not guessed; masses in kg.
/// 6: units: any SI or derived unit a property or quantity states as its own (flow, power, pressure …).
/// 7: what the file's header says (`header`).
/// 10: the systems and groups by themselves, with those they are in (`groups`).
/// 11: the presentation layers an element is on.
/// 12: every building element, also one the model places nowhere; nested elements under what they are nested in.
/// 13: a system's or group's type: a system's FI_Järjestelmä "Järjestelmätyyppi", never NOTDEFINED or USERDEFINED;
///     without one, a system's type is its FI_Järjestelmä name before its IFC name.
pub const INDEX_FORMAT_VERSION: u32 = 13;
/// The wire format's own version, which `expandIndex` (packages/core) reads.
const WIRE_VERSION: u32 = 1;
/// `SetKind` of packages/core, in the order the wire format numbers them.
pub const KINDS: &[&str] = &["attr", "type", "material", "class", "system", "group", "rel", "pset", "qto"];
/// The usual units; any other goes to the strings.
pub const UNITS: &[&str] = &["m", "m²", "m³", "pcs", "kg", "s"];
/// `VIAS` of packages/core: the relations from an element to a host, in the order the wire format numbers them.
pub const VIAS: &[&str] = &["covers", "fills", "nests", "aggregates", "group"];
const V_COVERS: u8 = 0;
const V_FILLS: u8 = 1;
const V_NESTS: u8 = 2;
const V_AGGREGATES: u8 = 3;
const V_GROUP: u8 = 4;
/// `SPATIAL` of packages/core: the spatial structure, never a host or an element with one.
const SPATIAL: &[&str] = &[
    "IfcProject",
    "IfcSite",
    "IfcBuilding",
    "IfcBuildingStorey",
    "IfcSpace",
    "IfcFacility",
    "IfcBridge",
    "IfcRoad",
    "IfcRailway",
    "IfcFacilityPart",
    "IfcBuildingSection",
    "IfcMarineFacility",
    "IfcTunnel",
    "IfcFacilityPartCommon",
    "IfcBridgePart",
    "IfcRoadPart",
    "IfcRailwayPart",
    "IfcMarinePart",
    "IfcSpatialZone",
    "IfcExternalSpatialElement",
];

const K_TYPE: u8 = 1;
const K_MATERIAL: u8 = 2;
const K_CLASS: u8 = 3;
const K_SYSTEM: u8 = 4;
const K_GROUP: u8 = 5;
const K_REL: u8 = 6;
const K_PSET: u8 = 7;
const K_QTO: u8 = 8;

const U_PCS: u32 = 4;

/// The unit types whose project unit counts (reader.ts `UNIT_TYPES`). Every other figure needs a unit of its own.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum UnitType {
    Len,
    Area,
    Vol,
    Mass,
    Time,
}

impl UnitType {
    fn from_ifc(name: &str) -> Option<Self> {
        Some(match name {
            "LENGTHUNIT" => Self::Len,
            "AREAUNIT" => Self::Area,
            "VOLUMEUNIT" => Self::Vol,
            "MASSUNIT" => Self::Mass,
            "TIMEUNIT" => Self::Time,
            _ => return None,
        })
    }

    /// Our unit of it, 1-based into [`UNITS`].
    fn code(self) -> u32 {
        match self {
            Self::Len => 1,
            Self::Area => 2,
            Self::Vol => 3,
            Self::Mass => 5,
            Self::Time => U_SECOND,
        }
    }
}

const U_SECOND: u32 = 6;

/// reader.ts `SI_UNITS`: IFC's SI units by name: the unit type it is of, the symbol, the symbol's power (a prefix is
/// raised to it) and what is left of the power of ten (a gram is 10⁻³ kg).
fn si_unit(name: &str) -> Option<(&'static str, &'static str, i32, i32)> {
    Some(match name {
        "METRE" => ("LENGTHUNIT", "m", 1, 0),
        "SQUARE_METRE" => ("AREAUNIT", "m", 2, 0),
        "CUBIC_METRE" => ("VOLUMEUNIT", "m", 3, 0),
        "GRAM" => ("MASSUNIT", "kg", 1, -3),
        "SECOND" => ("TIMEUNIT", "s", 1, 0),
        "AMPERE" => ("ELECTRICCURRENTUNIT", "A", 1, 0),
        "KELVIN" => ("THERMODYNAMICTEMPERATUREUNIT", "K", 1, 0),
        "DEGREE_CELSIUS" => ("THERMODYNAMICTEMPERATUREUNIT", "°C", 1, 0),
        "MOLE" => ("AMOUNTOFSUBSTANCEUNIT", "mol", 1, 0),
        "CANDELA" => ("LUMINOUSINTENSITYUNIT", "cd", 1, 0),
        "RADIAN" => ("PLANEANGLEUNIT", "rad", 1, 0),
        "STERADIAN" => ("SOLIDANGLEUNIT", "sr", 1, 0),
        "HERTZ" => ("FREQUENCYUNIT", "Hz", 1, 0),
        "NEWTON" => ("FORCEUNIT", "N", 1, 0),
        "PASCAL" => ("PRESSUREUNIT", "Pa", 1, 0),
        "JOULE" => ("ENERGYUNIT", "J", 1, 0),
        "WATT" => ("POWERUNIT", "W", 1, 0),
        "COULOMB" => ("ELECTRICCHARGEUNIT", "C", 1, 0),
        "VOLT" => ("ELECTRICVOLTAGEUNIT", "V", 1, 0),
        "FARAD" => ("ELECTRICCAPACITANCEUNIT", "F", 1, 0),
        "OHM" => ("ELECTRICRESISTANCEUNIT", "Ω", 1, 0),
        "SIEMENS" => ("ELECTRICCONDUCTANCEUNIT", "S", 1, 0),
        "WEBER" => ("MAGNETICFLUXUNIT", "Wb", 1, 0),
        "TESLA" => ("MAGNETICFLUXDENSITYUNIT", "T", 1, 0),
        "HENRY" => ("INDUCTANCEUNIT", "H", 1, 0),
        "LUMEN" => ("LUMINOUSFLUXUNIT", "lm", 1, 0),
        "LUX" => ("ILLUMINANCEUNIT", "lx", 1, 0),
        "BECQUEREL" => ("RADIOACTIVITYUNIT", "Bq", 1, 0),
        "GRAY" => ("ABSORBEDDOSEUNIT", "Gy", 1, 0),
        "SIEVERT" => ("DOSEEQUIVALENTUNIT", "Sv", 1, 0),
        _ => return None,
    })
}

/// reader.ts `SYMBOLS`: the order of the symbols in a derived unit's label.
const SYMBOLS: &[&str] = &[
    "W", "J", "N", "Pa", "kg", "mol", "A", "V", "C", "F", "Ω", "S", "Wb", "T", "H", "cd", "lm", "lx", "Hz", "Bq", "Gy",
    "Sv", "m", "s", "K", "rad", "sr",
];

const TEMPERATURE: &str = "THERMODYNAMICTEMPERATUREUNIT";

/// A unit the model states: one of it is `num` / `den` × 10^`exp` of the product of `symbols` to their powers; `ty` is
/// IFC's unit type, of a derived unit "" (reader.ts `Scale`).
struct Scale {
    ty: &'static str,
    symbols: HashMap<&'static str, i32>,
    num: f64,
    den: f64,
    exp: i32,
}

/// The unit of a figure (its code in the output) and how to get there (reader.ts `Unit`).
#[derive(Clone, Copy)]
struct Unit {
    code: u32,
    num: f64,
    den: f64,
    exp: i32,
}

/// reader.ts `unitLabel`: the label of symbols to their powers: m³/s, W/(m²·K), 1/s.
fn unit_label(symbols: &HashMap<&'static str, i32>) -> String {
    let part = |sign: i32| -> Vec<String> {
        let power = |p: i32| {
            let digits = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
            p.to_string().bytes().map(|d| digits[usize::from(d - b'0')]).collect::<String>()
        };
        SYMBOLS
            .iter()
            .filter_map(|s| match symbols.get(s).copied().unwrap_or(0) * sign {
                1 => Some((*s).to_string()),
                p if p > 1 => Some(format!("{s}{}", power(p))),
                _ => None,
            })
            .collect()
    };
    let (up, down) = (part(1).join("·"), part(-1));
    match down.len() {
        0 => up,
        n => {
            let up = if up.is_empty() { "1" } else { &up };
            if n > 1 { format!("{up}/({})", down.join("·")) } else { format!("{up}/{}", down[0]) }
        }
    }
}

/// A figure to 12 significant digits (JavaScript's `toPrecision(12)`).
fn clean(v: V) -> V {
    match v {
        V::Num(n) => V::Num(format!("{n:.11e}").parse().unwrap_or(n)),
        v => v,
    }
}

/// `x` × 10^`e`. Divided by 1000, not multiplied by 0.001: 102 mm is 0.102 m, not 0.10200000000000001.
fn scaled(x: f64, e: i32) -> f64 {
    if e < 0 { x / pow10(-e) } else { x * pow10(e) }
}

/// SI prefixes as powers of ten (reader.ts `PREFIX`).
fn prefix_exp(prefix: &str) -> Option<i32> {
    Some(match prefix {
        "EXA" => 18,
        "PETA" => 15,
        "TERA" => 12,
        "GIGA" => 9,
        "MEGA" => 6,
        "KILO" => 3,
        "HECTO" => 2,
        "DECA" => 1,
        "DECI" => -1,
        "CENTI" => -2,
        "MILLI" => -3,
        "MICRO" => -6,
        "NANO" => -9,
        "PICO" => -12,
        "FEMTO" => -15,
        "ATTO" => -18,
        _ => return None,
    })
}

/// 10^e exactly as JavaScript's `Number("1e…")` reads it.
fn pow10(e: i32) -> f64 {
    format!("1e{e}").parse().unwrap_or(f64::NAN)
}

/// What a quantity's value attribute is: a measure of a unit type, a count in pcs, a bare number.
#[derive(Clone, Copy)]
enum Quantity {
    Measure(UnitType),
    Count,
    Number,
}

/// reader.ts `QTO_TYPE`, in its key order (the first present value wins).
const QTO_TYPE: &[(&str, Quantity)] = &[
    ("AreaValue", Quantity::Measure(UnitType::Area)),
    ("LengthValue", Quantity::Measure(UnitType::Len)),
    ("VolumeValue", Quantity::Measure(UnitType::Vol)),
    ("CountValue", Quantity::Count),
    ("WeightValue", Quantity::Measure(UnitType::Mass)),
    ("TimeValue", Quantity::Measure(UnitType::Time)),
    ("NumberValue", Quantity::Number),
];

/// reader.ts `MEASURE`: the measure types converted like quantities.
fn measure_type(type_name: &str) -> Option<UnitType> {
    match type_name {
        "IFCLENGTHMEASURE" | "IFCPOSITIVELENGTHMEASURE" | "IFCNONNEGATIVELENGTHMEASURE" => Some(UnitType::Len),
        "IFCAREAMEASURE" => Some(UnitType::Area),
        "IFCVOLUMEMEASURE" => Some(UnitType::Vol),
        _ => None,
    }
}

const SYSTEM_TYPE_PROPS: &[&str] = &["järjestelmätyyppi", "systemtype", "system type"];
/// FI_Järjestelmä's name of a system ("06 Järjestelmän nimi"): its type where the model gives no other, before an IFC
/// name that is often only its code (LSI001). reader.ts `SYSTEM_NAME_PROPS`.
const SYSTEM_NAME_PROPS: &[&str] = &["järjestelmän nimi"];

/// The direct attributes of objects and types (IfcObjectDefinition and below) declared as a length, area or volume
/// measure in IFC2X3, IFC4 or IFC4X3. reader.ts reads an attribute's declared type from IFClite's TS schema tables; the
/// Rust crate's tables have only its value kind (REAL). Within object definitions an attribute name has one declared
/// type in every schema, so the name is the key. Taken from @ifc-lite/parser and checked against it, both ways, by
/// packages/engine-ifclite/test/native-schema.test.ts.
const MEASURE_ATTRS: &[(&str, &str)] = &[
    ("AnchorageSlip", "IFCPOSITIVELENGTHMEASURE"),
    ("BarLength", "IFCPOSITIVELENGTHMEASURE"),
    ("CrossSectionArea", "IFCAREAMEASURE"),
    ("Elevation", "IFCLENGTHMEASURE"),
    ("ElevationOfRefHeight", "IFCLENGTHMEASURE"),
    ("ElevationOfTerrain", "IFCLENGTHMEASURE"),
    ("ElevationWithFlooring", "IFCLENGTHMEASURE"),
    ("FeatureLength", "IFCPOSITIVELENGTHMEASURE"),
    ("Height", "IFCPOSITIVELENGTHMEASURE"),
    ("LongitudinalBarCrossSectionArea", "IFCAREAMEASURE"),
    ("LongitudinalBarNominalDiameter", "IFCPOSITIVELENGTHMEASURE"),
    ("LongitudinalBarSpacing", "IFCPOSITIVELENGTHMEASURE"),
    ("MaxRequiredArea", "IFCAREAMEASURE"),
    ("MeshLength", "IFCPOSITIVELENGTHMEASURE"),
    ("MeshWidth", "IFCPOSITIVELENGTHMEASURE"),
    ("MinCurvatureRadius", "IFCPOSITIVELENGTHMEASURE"),
    ("MinRequiredArea", "IFCAREAMEASURE"),
    ("NominalDiameter", "IFCPOSITIVELENGTHMEASURE"),
    ("NominalLength", "IFCPOSITIVELENGTHMEASURE"),
    ("OverallHeight", "IFCPOSITIVELENGTHMEASURE"),
    ("OverallWidth", "IFCPOSITIVELENGTHMEASURE"),
    ("Radius", "IFCPOSITIVELENGTHMEASURE"),
    ("RailHeadDistance", "IFCPOSITIVELENGTHMEASURE"),
    ("RefElevation", "IFCLENGTHMEASURE"),
    ("RiserHeight", "IFCPOSITIVELENGTHMEASURE"),
    ("SheathDiameter", "IFCPOSITIVELENGTHMEASURE"),
    ("StandardRequiredArea", "IFCAREAMEASURE"),
    ("SubsequentThickness", "IFCPOSITIVELENGTHMEASURE"),
    ("Thickness", "IFCPOSITIVELENGTHMEASURE"),
    ("TransverseBarCrossSectionArea", "IFCAREAMEASURE"),
    ("TransverseBarNominalDiameter", "IFCPOSITIVELENGTHMEASURE"),
    ("TransverseBarSpacing", "IFCPOSITIVELENGTHMEASURE"),
    ("TreadLength", "IFCPOSITIVELENGTHMEASURE"),
    ("Width", "IFCPOSITIVELENGTHMEASURE"),
];

/// The type set has its name and class first; its GlobalId is not the element's (reader.ts `TYPE_SKIP`).
const TYPE_SKIP: &[&str] = &["GlobalId", "Name"];

/// What a direct attribute holds by its declared type (reader.ts `AttrKind`): a reference (left out), a select (a
/// reference through it is left out), a yes/no, a measure.
#[derive(Clone, Copy, Default)]
struct AttrSort {
    reference: bool,
    select: bool,
    boolean: bool,
    measure: Option<UnitType>,
}

/// A value as reader.ts's `val` returns it.
#[derive(Clone, Debug, PartialEq)]
enum V {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
}

impl V {
    /// JavaScript `String(v)`.
    fn js_string(&self) -> String {
        match self {
            V::Null => "null".into(),
            V::Bool(b) => b.to_string(),
            V::Num(n) => number_to_string(*n),
            V::Str(s) => s.clone(),
        }
    }

    /// An item of `Array.prototype.join`: null is "".
    fn join_item(&self) -> String {
        if *self == V::Null { String::new() } else { self.js_string() }
    }

    fn truthy(&self) -> bool {
        match self {
            V::Null => false,
            V::Bool(b) => *b,
            V::Num(n) => *n != 0.0 && !n.is_nan(),
            V::Str(s) => !s.is_empty(),
        }
    }

    fn is_empty(&self) -> bool {
        matches!(self, V::Null) || matches!(self, V::Str(s) if s.is_empty())
    }

    /// JavaScript `Number(v)` where reader.ts multiplies a value (`null` counts as 0 there, through `?? 0` or `*`).
    fn to_number(&self) -> f64 {
        match self {
            V::Null => 0.0,
            V::Bool(b) => f64::from(u8::from(*b)),
            V::Num(n) => *n,
            V::Str(s) => {
                let t = s.trim();
                if t.is_empty() { 0.0 } else { t.parse().unwrap_or(f64::NAN) }
            }
        }
    }

    /// `SameValueZero`, the equality of a JavaScript `Set`.
    fn same(&self, other: &V) -> bool {
        match (self, other) {
            (V::Num(a), V::Num(b)) => a == b || (a.is_nan() && b.is_nan()),
            _ => self == other,
        }
    }
}

fn dedupe(values: impl IntoIterator<Item = V>) -> Vec<V> {
    let mut out: Vec<V> = Vec::new();
    for v in values {
        if !out.iter().any(|o| o.same(&v)) {
            out.push(v);
        }
    }
    out
}

fn join(values: &[V], sep: &str) -> String {
    values.iter().map(V::join_item).collect::<Vec<_>>().join(sep)
}

/// `/^\.[A-Z0-9_]+\.$/`
fn is_dotted_enum(s: &str) -> bool {
    s.len() >= 3
        && s.starts_with('.')
        && s.ends_with('.')
        && s[1..s.len() - 1].bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

/// An enumeration without its dots (IFClite's tokenizer already drops them; kept defensive).
fn bare_enum(e: &str) -> &str {
    let s = e.strip_prefix('.').unwrap_or(e);
    s.strip_suffix('.').unwrap_or(s)
}

/// reader.ts `val` over the value IFClite's TS extractor gives. `top`: an attribute of the record itself, where
/// `line()` has already stripped an enumeration's dots and turned `*` into null; deeper (in a list or a typed value)
/// an enumeration is the text `.VALUE.`.
fn val(a: Option<&AttributeValue>, top: bool) -> V {
    match a {
        None | Some(AttributeValue::Null | AttributeValue::Derived | AttributeValue::List(_)) => V::Null,
        Some(AttributeValue::String(s)) => {
            if s == "*" {
                V::Null
            } else {
                V::Str(decode_ifc(s))
            }
        }
        Some(AttributeValue::Enum(e)) => {
            let bare = bare_enum(e);
            if top { V::Str(decode_ifc(bare)) } else { V::Str(format!(".{bare}.")) }
        }
        Some(AttributeValue::Integer(i)) => V::Num(*i as f64),
        Some(AttributeValue::Float(f)) => V::Num(*f),
        Some(AttributeValue::EntityRef(id)) => V::Num(f64::from(*id)),
        Some(AttributeValue::Binary(b)) => V::Str(format!("\"{b}\"")),
        Some(AttributeValue::Typed { name, value }) => typed(name, value),
    }
}

/// `val` of a typed value `[TYPE, inner]`.
fn typed(name: &str, inner: &AttributeValue) -> V {
    if name == "IFCBOOLEAN" || name == "IFCLOGICAL" {
        let s = match inner {
            AttributeValue::Enum(e) => bare_enum(e).to_string(),
            AttributeValue::String(s) => s.replace('.', ""),
            other => val(Some(other), false).js_string().replace('.', ""),
        };
        return match s.as_str() {
            "T" => V::Bool(true),
            "F" => V::Bool(false),
            _ => V::Null,
        };
    }
    // texts are texts, even one that looks like an enumeration (".A.")
    if matches!(name, "IFCLABEL" | "IFCTEXT" | "IFCIDENTIFIER") && matches!(inner, AttributeValue::String(_)) {
        return val(Some(inner), false);
    }
    let as_text = match inner {
        AttributeValue::Enum(e) => Some(format!(".{}.", bare_enum(e))),
        AttributeValue::String(s) => Some(s.clone()),
        _ => None,
    };
    match as_text {
        Some(t) if is_dotted_enum(&t) => V::Str(t[1..t.len() - 1].to_string()),
        _ => val(Some(inner), false),
    }
}

/// reader.ts `text`: the value as text, or "".
fn text(a: Option<&AttributeValue>) -> String {
    match val(a, true) {
        V::Null => String::new(),
        v => v.js_string(),
    }
}

/// reader.ts `isPlacedProductType`: a class whose every instance is in the model's structure, wherever the model places
/// it: building elements and the spatial structure, not openings nor virtual elements.
pub fn placed(kw: &str) -> bool {
    subtype(kw, &["IfcSpatialStructureElement"])
        || (subtype(kw, &["IfcElement"]) && !subtype(kw, &["IfcFeatureElement", "IfcVirtualElement"]))
}

/// A class whose geometry is a void another element is cut by, not anything built: openings (IfcOpeningElement and
/// its subtypes) and voiding features. IFClite meshes them as a translucent overlay; the view leaves them out, as the
/// index does.
pub fn void(kw: &str) -> bool {
    subtype(kw, &["IfcFeatureElementSubtraction"])
}

/// Whether a class is one of these or below one, by the newest schema that has it (as IFClite's union of schemas in TS).
fn subtype(kw: &str, of: &[&str]) -> bool {
    let info = |name: &str| {
        [SchemaVersion::Ifc4x3, SchemaVersion::Ifc4, SchemaVersion::Ifc2x3].iter().find_map(|v| v.entity_info(name))
    };
    let upper = kw.to_ascii_uppercase();
    // drafts of IFC4.3 in real files, which no schema table has (the parser's ENTITY_NAME_ALIASES)
    let mut cur = info(match upper.as_str() {
        "IFCSOLIDSTRATUM" | "IFCVOIDSTRATUM" | "IFCWATERSTRATUM" => "IFCGEOTECHNICALSTRATUM",
        k => k,
    });
    while let Some(i) = cur {
        if of.iter().any(|o| o.eq_ignore_ascii_case(i.name)) {
            return true;
        }
        cur = i.parent.and_then(info);
    }
    false
}

/// An object and everything under it, those already there left alone.
fn reach(from: u32, children: &HashMap<u32, Vec<u32>>, out: &mut HashSet<u32>) {
    let mut todo = vec![from];
    while let Some(id) = todo.pop() {
        if out.insert(id) {
            todo.extend(children.get(&id).into_iter().flatten());
        }
    }
}

fn ref_(a: Option<&AttributeValue>) -> Option<u32> {
    match a {
        Some(AttributeValue::EntityRef(id)) => Some(*id),
        _ => None,
    }
}

/// reader.ts `refs`: the numbers of an array (a typed value is an array there too).
fn refs(a: Option<&AttributeValue>) -> Vec<u32> {
    match a {
        Some(AttributeValue::List(items)) => items.iter().filter_map(AttributeValue::as_entity_ref).collect(),
        Some(AttributeValue::Typed { value, .. }) => value.as_entity_ref().into_iter().collect(),
        _ => Vec::new(),
    }
}

/// reader.ts `list`: an array that is not a typed value.
fn list(a: Option<&AttributeValue>) -> &[AttributeValue] {
    match a {
        Some(AttributeValue::List(items)) => items,
        _ => &[],
    }
}

/// Whether the attribute is truthy in JavaScript as `line()` gives it.
fn truthy(a: Option<&AttributeValue>) -> bool {
    match a {
        None | Some(AttributeValue::Null | AttributeValue::Derived) => false,
        Some(AttributeValue::String(s)) => !s.is_empty() && s != "*",
        Some(AttributeValue::Integer(i)) => *i != 0,
        Some(AttributeValue::Float(f)) => *f != 0.0 && !f.is_nan(),
        Some(AttributeValue::EntityRef(id)) => *id != 0,
        Some(_) => true,
    }
}

/// `typeof x === "number"` of a value as IFClite's TS extractor gives it: references and numbers alike.
fn is_js_number(a: &AttributeValue) -> bool {
    matches!(a, AttributeValue::EntityRef(_) | AttributeValue::Integer(_) | AttributeValue::Float(_))
}

/// An IfcBoolean / IfcLogical without its dots: T, F, else (.U.) nothing.
fn js_bool(s: &str) -> V {
    match s {
        "T" => V::Bool(true),
        "F" => V::Bool(false),
        _ => V::Null,
    }
}

/// `x != null` of an attribute as `line()` gives it.
fn present(a: Option<&AttributeValue>) -> bool {
    !matches!(a, None | Some(AttributeValue::Null | AttributeValue::Derived))
        && !matches!(a, Some(AttributeValue::String(s)) if s == "*")
}

/// One decoded record with its attribute names (reader.ts `Line`).
struct Line {
    attrs: Arc<Vec<AttributeValue>>,
    names: &'static [&'static str],
}

impl Line {
    fn get(&self, name: &str) -> Option<&AttributeValue> {
        let i = self.names.iter().position(|n| *n == name)?;
        self.attrs.get(i)
    }
}

fn get<'l>(l: Option<&'l Line>, name: &str) -> Option<&'l AttributeValue> {
    l.and_then(|l| l.get(name))
}

/// What a value of the output is: interned text, a number, yes/no or nothing.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Out {
    Null,
    Bool(bool),
    Num(f64),
    Str(u32),
}

#[derive(Clone, Debug)]
struct P {
    name: u32,
    value: Out,
    unit: u32,
}

/// Exact identity of a prop, for storing equal prop lists once (numbers by their bits).
impl PartialEq for P {
    fn eq(&self, o: &Self) -> bool {
        self.name == o.name
            && self.unit == o.unit
            && match (self.value, o.value) {
                (Out::Num(a), Out::Num(b)) => a.to_bits() == b.to_bits(),
                (a, b) => a == b,
            }
    }
}
impl Eq for P {}
impl std::hash::Hash for P {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.name.hash(h);
        self.unit.hash(h);
        match self.value {
            Out::Null => 0u8.hash(h),
            Out::Bool(b) => (1u8, b).hash(h),
            Out::Num(n) => (2u8, n.to_bits()).hash(h),
            Out::Str(i) => (3u8, i).hash(h),
        }
    }
}

#[derive(Clone, Debug)]
struct Set {
    name: u32,
    kind: u8,
    from_type: bool,
    from_group: bool,
    /// A set of a system or group this many assignments above the element's own systems and groups (`via`:
    /// ["group", …] in packages/core); 0: the element's.
    up: u8,
    /// Index into the prop lists: sets with equal props share one list (as reader.ts's spread copies do).
    props: u32,
}

#[derive(Hash, PartialEq, Eq)]
enum Key {
    Type(u32),
    Mat(u32, bool),
    Cls(Vec<u32>, bool),
    System(Vec<u32>),
    Group(Vec<u32>),
    Grp(Vec<u32>),
    Set(u32, bool),
    Up(u8, u32),
}

/// `GroupData` of packages/core: a system or group, its texts as string indexes, the groups it is in by their places.
struct Group {
    name: u32,
    code: u32,
    ty: u32,
    up: Vec<usize>,
}

/// The places of a System or Group set's systems or groups among the [`Group`]s, by set.
type SetGroups = HashMap<usize, Vec<usize>>;

struct Node {
    id: u32,
    ty: u32,
    name: u32,
    children: Vec<Node>,
}

/// Progress and cancellation of one index build.
#[derive(Debug, Default)]
pub struct IndexStatus {
    /// Per mille.
    pub progress: AtomicU32,
    pub cancel: AtomicBool,
}

impl IndexStatus {
    fn set(&self, fraction: f64) {
        self.progress.store((fraction.clamp(0.0, 1.0) * 1000.0) as u32, Ordering::Relaxed);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IndexError {
    Cancelled,
    Failed(String),
}

impl std::fmt::Display for IndexError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => f.write_str("cancelled"),
            Self::Failed(m) => f.write_str(m),
        }
    }
}

/// What a build made, besides the payload.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct IndexCounts {
    pub elements: usize,
    pub sets: usize,
    pub strings: usize,
    /// Distinct prop lists (sets with equal props share one).
    pub prop_lists: usize,
}

/// Builds the model index of an opened model as the compact JSON payload (see the module docs).
pub fn build(model: &Model, status: &IndexStatus) -> Result<(Vec<u8>, IndexCounts), IndexError> {
    status.set(0.0);
    let index = model.index().map_err(IndexError::Failed)?;
    status.set(0.3);
    let bytes = model.bytes();
    let mut r = Reader::new(bytes, index.spans.clone(), &index.by_type, &index.placed, status);
    r.read()
}

/// [`build`] on a thread of its own with a large stack: the spatial tree and complex properties are walked
/// recursively, as in reader.ts, and a malformed file can nest deeply.
pub fn build_in_thread(model: &Model, status: &IndexStatus) -> Result<(Vec<u8>, IndexCounts), IndexError> {
    std::thread::scope(|s| {
        std::thread::Builder::new()
            .name("omv-model-index".into())
            .stack_size(256 << 20)
            .spawn_scoped(s, || build(model, status))
            .map_err(|e| IndexError::Failed(e.to_string()))?
            .join()
            .map_err(|_| IndexError::Failed("the model index failed".into()))?
    })
}

struct Reader<'a> {
    bytes: &'a [u8],
    spans: Arc<EntityIndex>,
    decoder: EntityDecoder<'a>,
    by_type: &'a HashMap<&'static str, Vec<u32>>,
    placed: &'a [u32],
    status: &'a IndexStatus,
    schema: String,
    names: HashMap<String, &'static [&'static str]>,
    attr_sorts: HashMap<(String, &'static str), AttrSort>,
    class_names: HashMap<String, u32>,
    /// The project's units by type; one it does not state (or states as something unknown) is None.
    units: [Option<Unit>; 5],
    own_units: HashMap<u32, Option<Unit>>,
    defs: HashMap<u32, Vec<(u32, bool)>>,
    type_of: HashMap<u32, u32>,
    material_of: HashMap<u32, u32>,
    class_of: HashMap<u32, Vec<u32>>,
    groups_of: HashMap<u32, Vec<u32>>,
    coverings_of: HashMap<u32, Vec<u32>>,
    covered_by: HashMap<u32, u32>,
    /// [element, relation, host] candidates; `hosts` keeps those whose two ends are elements of the index.
    host_links: Vec<(u32, u8, u32)>,
    /// The names of the layers a representation or an item of one is assigned to.
    layer_names: HashMap<u32, Vec<u32>>,
    drawn_layers: HashMap<u32, Vec<u32>>,
    pset_cache: HashMap<u32, Option<Rc<Set>>>,
    system_type_cache: HashMap<u32, String>,
    name_cache: HashMap<u32, String>,
    sets: Vec<Set>,
    set_index: HashMap<Key, usize>,
    strings: Vec<Box<str>>,
    string_index: HashMap<Box<str>, u32>,
    lists: Vec<Rc<Vec<P>>>,
    list_index: HashMap<Rc<Vec<P>>, u32>,
}

const EMPTY: &[&str] = &[];

impl<'a> Reader<'a> {
    fn new(
        bytes: &'a [u8],
        spans: Arc<EntityIndex>,
        by_type: &'a HashMap<&'static str, Vec<u32>>,
        placed: &'a [u32],
        status: &'a IndexStatus,
    ) -> Self {
        let schema = SchemaFamily::detect(bytes).map_or("IFC4", SchemaFamily::as_str).to_string();
        let decoder = EntityDecoder::with_arc_index(bytes, spans.clone());
        let mut r = Self {
            bytes,
            spans,
            decoder,
            by_type,
            placed,
            status,
            schema,
            names: HashMap::new(),
            attr_sorts: HashMap::new(),
            class_names: HashMap::new(),
            units: [None; 5],
            own_units: HashMap::new(),
            defs: HashMap::new(),
            type_of: HashMap::new(),
            material_of: HashMap::new(),
            class_of: HashMap::new(),
            groups_of: HashMap::new(),
            coverings_of: HashMap::new(),
            covered_by: HashMap::new(),
            host_links: Vec::new(),
            layer_names: HashMap::new(),
            drawn_layers: HashMap::new(),
            pset_cache: HashMap::new(),
            system_type_cache: HashMap::new(),
            name_cache: HashMap::new(),
            sets: Vec::new(),
            set_index: HashMap::new(),
            strings: Vec::new(),
            string_index: HashMap::new(),
            lists: Vec::new(),
            list_index: HashMap::new(),
        };
        r.s(""); // index 0 is the empty text
        r
    }

    fn s(&mut self, text: &str) -> u32 {
        if let Some(&i) = self.string_index.get(text) {
            return i;
        }
        let i = self.strings.len() as u32;
        let b: Box<str> = text.into();
        self.strings.push(b.clone());
        self.string_index.insert(b, i);
        i
    }

    /// Stores a prop list once; equal lists share an index.
    fn pool(&mut self, props: Vec<P>) -> u32 {
        if let Some(&i) = self.list_index.get(&props) {
            return i;
        }
        let i = self.lists.len() as u32;
        let rc = Rc::new(props);
        self.lists.push(rc.clone());
        self.list_index.insert(rc, i);
        i
    }

    fn out(&mut self, v: &V) -> Out {
        match v {
            V::Null => Out::Null,
            V::Bool(b) => Out::Bool(*b),
            V::Num(n) => Out::Num(*n),
            V::Str(s) => Out::Str(self.s(s)),
        }
    }

    fn prop(&mut self, name: &str, value: &V, unit: u32) -> P {
        P { name: self.s(name), value: self.out(value), unit }
    }

    fn cancelled(&self) -> bool {
        self.status.cancel.load(Ordering::Relaxed)
    }

    fn ids(&self, ty: &str) -> &'a [u32] {
        self.by_type.get(ty).map_or(&[], Vec::as_slice)
    }

    fn exists(&self, id: u32) -> bool {
        self.spans.contains_key(&id)
    }

    /// The record's upper-case type (IFCWALL), read from its bytes, or "".
    fn kw(&self, id: u32) -> String {
        let Some(&(start, end)) = self.spans.get(&id) else { return String::new() };
        let rec = &self.bytes[start..end.min(self.bytes.len())];
        let Some(eq) = rec.iter().position(|&b| b == b'=') else { return String::new() };
        let rest = &rec[eq + 1..];
        let open = rest.iter().position(|&b| b == b'(').unwrap_or(rest.len());
        String::from_utf8_lossy(&rest[..open]).trim().to_ascii_uppercase()
    }

    fn attribute_names(&mut self, kw: &str) -> &'static [&'static str] {
        if let Some(n) = self.names.get(kw) {
            return n;
        }
        let n = attribute_names_for_schema(&self.schema, kw)
            .or_else(|| ["IFC4X3", "IFC4", "IFC2X3"].iter().find_map(|s| attribute_names_for_schema(s, kw)))
            .unwrap_or(EMPTY);
        self.names.insert(kw.to_string(), n);
        n
    }

    fn line(&mut self, id: u32) -> Option<Line> {
        let &(start, end) = self.spans.get(&id)?;
        let e = self.decoder.decode_at_uncached(start, end).ok()?;
        let kw = self.kw(id);
        let names = self.attribute_names(&kw);
        Some(Line { attrs: e.attributes, names })
    }

    fn line_of(&mut self, id: Option<u32>) -> Option<Line> {
        id.and_then(|id| self.line(id))
    }

    /// Schema spelling (IfcAirToAirHeatRecovery) from IFClite's schema tables, else by the word list.
    fn class_name(&mut self, id: u32) -> u32 {
        let upper = self.kw(id);
        if let Some(&c) = self.class_names.get(&upper) {
            return c;
        }
        // IFClite's schema spelling (reader.ts `normalizeIfcTypeName`): IfcAirToAirHeatRecoveryType
        let n = IfcType::from_str(&upper).name().to_string();
        let c = if n.chars().any(|c| c.is_ascii_lowercase()) { n } else { ifc_class_name(&upper) };
        let i = self.s(&c);
        self.class_names.insert(upper, i);
        i
    }

    fn class_text(&mut self, id: u32) -> String {
        let i = self.class_name(id);
        self.strings[i as usize].to_string()
    }

    fn name(&mut self, id: u32) -> String {
        if let Some(n) = self.name_cache.get(&id) {
            return n.clone();
        }
        let l = self.line(id);
        let n = text(get(l.as_ref(), "Name"));
        // types, groups and hosts are asked for again and again; elements once
        if self.name_cache.len() < 1 << 20 {
            self.name_cache.insert(id, n.clone());
        }
        n
    }

    /// A unit's code in the output: 1-based into [`UNITS`], on from its end into the strings.
    fn unit_code(&mut self, label: &str) -> u32 {
        match UNITS.iter().position(|u| *u == label) {
            Some(i) => i as u32 + 1,
            None => self.s(label) + 1 + UNITS.len() as u32,
        }
    }

    fn unit_label(&self, code: u32) -> &str {
        let i = code as usize - 1;
        UNITS.get(i).copied().unwrap_or_else(|| &self.strings[i - UNITS.len()])
    }

    /// reader.ts `metric`: a figure in SI units, with its unit: by the unit its property states (`own`), else for a
    /// length, area, volume, mass or time by the project's. A unit the model does not state is never guessed.
    /// `temperature`: the figure is an absolute temperature, not a difference.
    fn metric(&mut self, v: f64, ty: Option<UnitType>, own: Option<u32>, temperature: bool) -> (f64, u32) {
        let u = match own {
            // a property's own unit also says what a bare number is; a time's only where it is a time already
            Some(id) => self.own_unit(id).filter(|u| match ty {
                Some(t) => u.code == t.code(),
                None => u.code != U_SECOND,
            }),
            None => ty.and_then(|t| self.units[t as usize]),
        };
        let Some(u) = u.filter(|u| u.code != U_SECOND || (u.num == 1.0 && u.den == 1.0 && u.exp == 0)) else {
            return (v, 0);
        };
        let si = scaled(v * u.num / u.den, u.exp);
        if temperature && u.code == self.unit_code("K") {
            return (si - 273.15, self.unit_code("°C"));
        }
        (si, u.code)
    }

    /// reader.ts `ownUnit`: the unit a property states, or None when there is no telling what its figures are in SI
    /// units.
    fn own_unit(&mut self, id: u32) -> Option<Unit> {
        if let Some(u) = self.own_units.get(&id) {
            return *u;
        }
        let u = self.read_own_unit(id);
        self.own_units.insert(id, u);
        u
    }

    fn read_own_unit(&mut self, id: u32) -> Option<Unit> {
        let s = self.unit_scale(id, 0)?;
        let label = if s.symbols.get("°C") == Some(&1) { "°C".to_string() } else { unit_label(&s.symbols) };
        // no unit left (m/m), or a temperature scale whose zero is not stated (a degree Fahrenheit)
        if label.is_empty() || (label == "K" && s.ty.is_empty()) {
            return None;
        }
        if s.ty == TEMPERATURE && self.kw(id) != "IFCSIUNIT" {
            return None;
        }
        if label != "rad" {
            return Some(Unit { code: self.unit_code(&label), num: s.num, den: s.den, exp: s.exp });
        }
        // angles in degrees; a degree is one, however many digits of π / 180 the model gives it
        let deg = 180.0 / std::f64::consts::PI;
        let code = self.unit_code("°");
        if (scaled(s.num / s.den * deg, s.exp) - 1.0).abs() < 1e-6 {
            return Some(Unit { code, num: 1.0, den: 1.0, exp: 0 });
        }
        Some(Unit { code, num: s.num * deg, den: s.den, exp: s.exp })
    }

    /// reader.ts `unitScale`: what a unit entity is in SI units.
    fn unit_scale(&mut self, id: u32, depth: u32) -> Option<Scale> {
        let l = self.line(id)?;
        if depth > 4 {
            return None;
        }
        let kind = self.kw(id);
        if kind == "IFCDERIVEDUNIT" {
            return self.derived_scale(&refs(l.get("Elements")), depth);
        }
        let ty = text(l.get("UnitType"));
        if kind == "IFCSIUNIT" {
            let (si_type, symbol, power, base) = si_unit(&text(l.get("Name"))).filter(|u| u.0 == ty)?;
            let prefix = text(l.get("Prefix"));
            let e = if prefix.is_empty() { 0 } else { prefix_exp(&prefix)? };
            let symbols = HashMap::from([(symbol, power)]);
            return Some(Scale { ty: si_type, symbols, num: 1.0, den: 1.0, exp: e * power + base });
        }
        if kind != "IFCCONVERSIONBASEDUNIT" {
            return None;
        }
        let m = self.line(ref_(l.get("ConversionFactor"))?)?;
        let V::Num(factor) = val(m.get("ValueComponent"), true) else { return None };
        let s = self.unit_scale(ref_(m.get("UnitComponent"))?, depth + 1)?;
        (factor > 0.0 && s.ty == ty && !ty.is_empty()).then_some(Scale { num: factor * s.num, ..s })
    }

    fn derived_scale(&mut self, elements: &[u32], depth: u32) -> Option<Scale> {
        let mut out = Scale { ty: "", symbols: HashMap::new(), num: 1.0, den: 1.0, exp: 0 };
        for &e in elements {
            let l = self.line(e)?;
            let V::Num(n) = val(l.get("Exponent"), true) else { return None };
            let s = self.unit_scale(ref_(l.get("Unit"))?, depth + 1).filter(|s| !s.ty.is_empty())?;
            if n.fract() != 0.0 || n.abs() > 9.0 {
                return None;
            }
            let n = n as i32;
            for (symbol, p) in s.symbols {
                // a degree of difference
                *out.symbols.entry(if symbol == "°C" { "K" } else { symbol }).or_default() += p * n;
            }
            for _ in 0..n.abs() {
                out.num *= if n > 0 { s.num } else { s.den };
                out.den *= if n > 0 { s.den } else { s.num };
            }
            out.exp += s.exp * n;
        }
        // powers of ten and factors a float holds
        let ok = out.exp.abs() <= 300 && [out.num, out.den].iter().all(|x| *x > 1e-300 && *x < 1e300);
        (!elements.is_empty() && ok).then_some(out)
    }

    fn read(&mut self) -> Result<(Vec<u8>, IndexCounts), IndexError> {
        self.read_units();
        self.index_relations();
        if self.cancelled() {
            return Err(IndexError::Cancelled);
        }
        self.status.set(0.4);
        let mut parents = HashMap::new();
        let tree = self.spatial_tree(&mut parents)?;
        let mut order = Vec::new();
        fn walk(n: &Node, out: &mut Vec<(u32, u32)>) {
            out.push((n.id, n.ty));
            for c in &n.children {
                walk(c, out);
            }
        }
        walk(&tree, &mut order);
        let project = self.s("IfcProject");
        let storey_cls = self.s("IfcBuildingStorey");
        let mut elements = Vec::with_capacity(order.len() * 256);
        let mut elevations: Vec<(u32, f64)> = Vec::new();
        let total = order.len().max(1);
        let mut count = 0;
        for (i, &(id, cls)) in order.iter().enumerate() {
            if i % 256 == 0 {
                if self.cancelled() {
                    return Err(IndexError::Cancelled);
                }
                self.status.set(0.4 + 0.55 * i as f64 / total as f64);
            }
            if cls != project {
                if count > 0 {
                    elements.push(b',');
                }
                self.element(id, cls, storey_cls, &parents, &mut elements);
                count += 1;
            }
            if cls == storey_cls {
                let l = self.line(id);
                if let V::Num(v) = val(get(l.as_ref(), "Elevation"), true) {
                    elevations.push((id, self.metric(v, Some(UnitType::Len), None, false).0));
                }
            }
        }
        elevations.sort_by_key(|e| e.0);
        elevations.dedup_by_key(|e| e.0);
        let (groups, set_groups) = self.groups();
        let counts = IndexCounts {
            elements: count,
            sets: self.sets.len(),
            strings: self.strings.len(),
            prop_lists: self.lists.len(),
        };
        let hosts = self.hosts(&order);
        let out = self.write(&tree, &elements, &elevations, &hosts, &groups, &set_groups);
        self.status.set(1.0);
        Ok((out, counts))
    }

    fn read_units(&mut self) {
        let Some(&proj) = self.ids("IFCPROJECT").first() else { return };
        let pl = self.line(proj);
        let Some(ua) = ref_(get(pl.as_ref(), "UnitsInContext")) else { return };
        let ul = self.line(ua);
        for u in refs(get(ul.as_ref(), "Units")) {
            if let Some(s) = self.unit_scale(u, 0)
                && let Some(ty) = UnitType::from_ifc(s.ty)
            {
                self.units[ty as usize] = Some(Unit { code: ty.code(), num: s.num, den: s.den, exp: s.exp });
            }
        }
    }

    fn index_relations(&mut self) {
        // the same entity related twice (two relationships naming one set, system or classification) counts once
        fn push<K: std::hash::Hash + Eq, T: PartialEq>(m: &mut HashMap<K, Vec<T>>, k: K, v: T) {
            let a = m.entry(k).or_default();
            if !a.contains(&v) {
                a.push(v);
            }
        }
        fn push_def(m: &mut HashMap<u32, Vec<(u32, bool)>>, o: u32, def: u32, from_type: bool) {
            let a = m.entry(o).or_default();
            if !a.iter().any(|d| d.0 == def) {
                a.push((def, from_type));
            }
        }
        for &r in self.ids("IFCRELDEFINESBYPROPERTIES") {
            let l = self.line(r);
            // IFC4: one set, or a list of them
            let d = get(l.as_ref(), "RelatingPropertyDefinition");
            let defs = match d {
                Some(AttributeValue::EntityRef(id)) => vec![*id],
                _ => refs(d),
            };
            for o in refs(get(l.as_ref(), "RelatedObjects")) {
                for &def in &defs {
                    push_def(&mut self.defs, o, def, false);
                }
            }
        }
        for &r in self.ids("IFCRELDEFINESBYTYPE") {
            let l = self.line(r);
            let Some(t) = ref_(get(l.as_ref(), "RelatingType")) else { continue };
            let tl = self.line(t);
            let sets = refs(get(tl.as_ref(), "HasPropertySets"));
            for o in refs(get(l.as_ref(), "RelatedObjects")) {
                self.type_of.insert(o, t);
                // a set the element has as its own too is its own (once)
                for &s in &sets {
                    push_def(&mut self.defs, o, s, true);
                }
            }
        }
        for &r in self.ids("IFCRELASSOCIATESMATERIAL") {
            let l = self.line(r);
            if let Some(mat) = ref_(get(l.as_ref(), "RelatingMaterial")) {
                for o in refs(get(l.as_ref(), "RelatedObjects")) {
                    self.material_of.insert(o, mat);
                }
            }
        }
        for &r in self.ids("IFCRELASSIGNSTOGROUP") {
            let l = self.line(r);
            if let Some(g) = ref_(get(l.as_ref(), "RelatingGroup")) {
                for o in refs(get(l.as_ref(), "RelatedObjects")) {
                    push(&mut self.groups_of, o, g);
                }
            }
        }
        for &r in self.ids("IFCRELCOVERSBLDGELEMENTS") {
            let l = self.line(r);
            let Some(host) = ref_(get(l.as_ref(), "RelatingBuildingElement")) else { continue };
            for c in refs(get(l.as_ref(), "RelatedCoverings")) {
                push(&mut self.coverings_of, host, c);
                self.covered_by.insert(c, host);
            }
        }
        // hosts: a door or window fills an opening, the opening voids its host; nested and aggregated parts
        let mut opening_host: HashMap<u32, u32> = HashMap::new();
        for &r in self.ids("IFCRELVOIDSELEMENT") {
            let l = self.line(r);
            if let (Some(host), Some(o)) =
                (ref_(get(l.as_ref(), "RelatingBuildingElement")), ref_(get(l.as_ref(), "RelatedOpeningElement")))
            {
                opening_host.entry(o).or_insert(host);
            }
        }
        for &r in self.ids("IFCRELFILLSELEMENT") {
            let l = self.line(r);
            let host = ref_(get(l.as_ref(), "RelatingOpeningElement")).and_then(|o| opening_host.get(&o).copied());
            if let (Some(host), Some(e)) = (host, ref_(get(l.as_ref(), "RelatedBuildingElement"))) {
                self.host_links.push((e, V_FILLS, host));
            }
        }
        for (&host, cs) in &self.coverings_of {
            for &c in cs {
                self.host_links.push((c, V_COVERS, host));
            }
        }
        for (rel, via) in [("IFCRELNESTS", V_NESTS), ("IFCRELAGGREGATES", V_AGGREGATES)] {
            for &r in self.ids(rel) {
                let l = self.line(r);
                if let Some(whole) = ref_(get(l.as_ref(), "RelatingObject")) {
                    for part in refs(get(l.as_ref(), "RelatedObjects")) {
                        self.host_links.push((part, via, whole));
                    }
                }
            }
        }
        for &r in self.ids("IFCRELASSOCIATESCLASSIFICATION") {
            let l = self.line(r);
            if let Some(c) = ref_(get(l.as_ref(), "RelatingClassification")) {
                for o in refs(get(l.as_ref(), "RelatedObjects")) {
                    push(&mut self.class_of, o, c);
                }
            }
        }
        for ty in LAYERS {
            for &r in self.ids(ty) {
                let l = self.line(r);
                let name = text(get(l.as_ref(), "Name"));
                if name.is_empty() {
                    continue;
                }
                let name = self.s(&name);
                for o in refs(get(l.as_ref(), "AssignedItems")) {
                    push(&mut self.layer_names, o, name);
                }
            }
        }
    }

    /// Whether a record is of a class of building elements.
    fn is_building(&self, id: u32) -> bool {
        self.placed.binary_search(&id).is_ok() && !subtype(&self.kw(id), &["IfcSpatialStructureElement"])
    }

    fn spatial_tree(&mut self, parents: &mut HashMap<u32, u32>) -> Result<Node, IndexError> {
        let Some(&proj) = self.ids("IFCPROJECT").first() else {
            return Err(IndexError::Failed("The file has no IfcProject".into()));
        };
        // what each object may be under, the best first: the whole it is a part of, the spatial element containing it,
        // what it is nested in (building elements only: a port is no part)
        let mut links: Vec<(u32, u32)> = Vec::new();
        for (rel, parent, kids) in [
            ("IFCRELAGGREGATES", "RelatingObject", "RelatedObjects"),
            ("IFCRELCONTAINEDINSPATIALSTRUCTURE", "RelatingStructure", "RelatedElements"),
            ("IFCRELNESTS", "RelatingObject", "RelatedObjects"),
        ] {
            for &r in self.ids(rel) {
                let l = self.line(r);
                let Some(p) = ref_(get(l.as_ref(), parent)) else { continue };
                for c in refs(get(l.as_ref(), kids)) {
                    if p != c && self.exists(p) && self.exists(c) && (rel != "IFCRELNESTS" || self.is_building(c)) {
                        links.push((p, c));
                    }
                }
            }
        }
        let mut below: HashMap<u32, Vec<u32>> = HashMap::new();
        for &(p, c) in &links {
            below.entry(p).or_default().push(c);
        }
        let mut leads = HashSet::new();
        reach(proj, &below, &mut leads);
        // the first parent that leads to the project, else the first (a malformed model can give several)
        for &(p, c) in &links {
            if leads.contains(&p) {
                parents.entry(c).or_insert(p);
            }
        }
        for &(p, c) in &links {
            parents.entry(c).or_insert(p);
        }
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut set = HashSet::new();
        for &(p, c) in &links {
            if parents.get(&c) == Some(&p) && set.insert(c) {
                children.entry(p).or_default().push(c);
            }
        }
        // a building element the model places nowhere is still one: it, or the topmost one it is part of, under the
        // project
        let mut reached = HashSet::new();
        reach(proj, &children, &mut reached);
        for &id in self.placed {
            if reached.contains(&id) {
                continue;
            }
            let mut top = id;
            let mut way = HashSet::new();
            let mut cur = Some(id);
            while let Some(c) = cur {
                if !way.insert(c) {
                    break;
                }
                if self.placed.binary_search(&c).is_ok() {
                    top = c;
                }
                cur = parents.get(&c).copied();
            }
            parents.insert(top, proj);
            children.entry(proj).or_default().push(top);
            reach(top, &children, &mut reached);
        }
        let mut seen = HashSet::new();
        Ok(self.node(proj, &children, &mut seen))
    }

    fn node(&mut self, id: u32, children: &HashMap<u32, Vec<u32>>, seen: &mut HashSet<u32>) -> Node {
        seen.insert(id);
        let l = self.line(id);
        let mut name = text(get(l.as_ref(), "Name"));
        if name.is_empty() {
            name = text(get(l.as_ref(), "LongName"));
        }
        let ty = self.class_name(id);
        let name = self.s(&name);
        // filtered first, then each made (as the TS filter → map)
        let kids: Vec<u32> = children
            .get(&id)
            .map(|c| c.iter().copied().filter(|c| !seen.contains(c) && self.exists(*c)).collect())
            .unwrap_or_default();
        let children = kids.into_iter().map(|c| self.node(c, children, seen)).collect();
        Node { id, ty, name, children }
    }

    fn shared(&mut self, key: Key, make: impl FnOnce(&mut Self) -> Set) -> usize {
        if let Some(&i) = self.set_index.get(&key) {
            return i;
        }
        let s = make(self);
        let i = self.add(s);
        self.set_index.insert(key, i);
        i
    }

    fn add(&mut self, s: Set) -> usize {
        self.sets.push(s);
        self.sets.len() - 1
    }

    fn is_system(&self, g: u32) -> bool {
        self.kw(g).ends_with("SYSTEM")
    }

    fn type_name(&mut self, id: u32) -> String {
        match self.type_of.get(&id).copied() {
            Some(t) => self.name(t),
            None => String::new(),
        }
    }

    fn element(&mut self, id: u32, cls: u32, storey_cls: u32, parents: &HashMap<u32, u32>, out: &mut Vec<u8>) {
        let l = self.line(id);
        let mut storey = None;
        let mut cur = parents.get(&id).copied();
        let mut i = 0;
        while let Some(c) = cur {
            if i >= 50 {
                break;
            }
            if self.kw(c) == "IFCBUILDINGSTOREY" {
                storey = Some(c);
                break;
            }
            cur = parents.get(&c).copied();
            i += 1;
        }
        if cls == storey_cls {
            storey = Some(id);
        }
        let t = self.type_of.get(&id).copied();
        let groups = self.groups_of.get(&id).cloned().unwrap_or_default();
        let systems: Vec<u32> = groups.iter().copied().filter(|&g| self.is_system(g)).collect();
        let others: Vec<u32> = groups.iter().copied().filter(|&g| !self.is_system(g)).collect();
        let mut own: Vec<usize> = Vec::new();
        // type, material, classification, systems (and their own sets), other groups (and theirs), relations
        if let Some(t) = t {
            own.push(self.shared(Key::Type(t), |r| r.type_set(t)));
        }
        let mat = self.material_of.get(&id).copied().or_else(|| t.and_then(|t| self.material_of.get(&t).copied()));
        if let Some(mat) = mat {
            let from_type = !self.material_of.contains_key(&id);
            own.push(self.shared(Key::Mat(mat, from_type), |r| {
                let props = r.material(mat);
                Set {
                    name: r.s("Material"),
                    kind: K_MATERIAL,
                    from_type,
                    from_group: false,
                    up: 0,
                    props: r.pool(props),
                }
            }));
        }
        let mut cls2 = self.class_of.get(&id).cloned().unwrap_or_default();
        if let Some(t) = t {
            cls2.extend(self.class_of.get(&t).cloned().unwrap_or_default());
        }
        if !cls2.is_empty() {
            let from_type = !self.class_of.contains_key(&id);
            let c = cls2.clone();
            own.push(self.shared(Key::Cls(cls2, from_type), |r| {
                let props = r.classification(&c);
                Set {
                    name: r.s("Classification"),
                    kind: K_CLASS,
                    from_type,
                    from_group: false,
                    up: 0,
                    props: r.pool(props),
                }
            }));
        }
        for (kind, gs) in [(K_SYSTEM, &systems), (K_GROUP, &others)] {
            if gs.is_empty() {
                continue;
            }
            let key = if kind == K_SYSTEM { Key::System(gs.clone()) } else { Key::Group(gs.clone()) };
            own.push(self.shared(key, |r| r.group_set(kind, gs)));
            // a set a system and a group of the element both have is the element's once
            for i in self.group_sets(gs) {
                if !own.contains(&i) {
                    own.push(i);
                }
            }
        }
        // the sets of the systems and groups those are in, marked as theirs
        for i in self.ancestor_sets(&groups) {
            if !own.contains(&i) {
                own.push(i);
            }
        }
        let covers = self.coverings_of.get(&id).cloned();
        let host = self.covered_by.get(&id).copied();
        if covers.as_ref().is_some_and(|c| !c.is_empty()) || host.is_some() {
            let mut props = Vec::new();
            let coverings = match &covers {
                Some(c) if !c.is_empty() => {
                    let names: Vec<V> = c
                        .iter()
                        .map(|&c| {
                            let n = self.name(c);
                            V::Str(if n.is_empty() { self.type_name(c) } else { n })
                        })
                        .collect();
                    V::Str(join(&dedupe(names), " / "))
                }
                _ => V::Null,
            };
            let covered = match host {
                Some(h) => {
                    let n = self.name(h);
                    V::Str(if n.is_empty() { self.class_text(h) } else { n })
                }
                None => V::Null,
            };
            for (name, v) in [("Coverings", coverings), ("Covers", covered)] {
                if !v.is_empty() {
                    props.push(self.prop(name, &v, 0));
                }
            }
            let s = Set {
                name: self.s("Relations"),
                kind: K_REL,
                from_type: false,
                from_group: false,
                up: 0,
                props: self.pool(props),
            };
            own.push(self.add(s));
        }
        let layers = self.on_layers(l.as_ref());
        let mut psets = Vec::new();
        for (d, from_type) in self.defs.get(&id).cloned().unwrap_or_default() {
            if let Some(ps) = self.read_set(d) {
                psets.push(self.shared(Key::Set(d, from_type), |_| Set { from_type, ..(*ps).clone() }));
            }
        }

        let name = text(get(l.as_ref(), "Name"));
        let long_name = text(get(l.as_ref(), "LongName"));
        let object_type = text(get(l.as_ref(), "ObjectType"));
        let type_name = self.type_name(id);
        let kw = self.kw(id);
        let attrs = self.attributes(&kw, l.as_ref(), &[]);
        let sets: Vec<usize> = own
            .iter()
            .copied()
            .filter(|&i| !self.lists[self.sets[i].props as usize].is_empty())
            .chain(psets.iter().copied())
            .collect();
        let mut system_names: Vec<u32> = Vec::new();
        for &g in &systems {
            let n = self.name(g);
            let n = if n.is_empty() { format!("#{g}") } else { n };
            let n = self.s(&n);
            if !system_names.contains(&n) {
                system_names.push(n);
            }
        }
        let mut system_types: Vec<u32> = Vec::new();
        for &g in &systems {
            let t = self.system_type(g);
            let t = self.s(&t);
            if !system_types.contains(&t) {
                system_types.push(t);
            }
        }

        let (name, long_name, object_type, type_name) =
            (self.s(&name), self.s(&long_name), self.s(&object_type), self.s(&type_name));
        use std::io::Write;
        let _ = write!(out, "[{id},{cls},{name},{long_name},{object_type},{type_name},");
        match storey {
            Some(s) => {
                let _ = write!(out, "{s},");
            }
            None => out.extend_from_slice(b"null,"),
        }
        write_props(out, &attrs);
        out.push(b',');
        write_list(out, sets.iter().map(|&i| i as u32));
        out.push(b',');
        write_list(out, psets.iter().map(|&i| i as u32));
        out.push(b',');
        write_list(out, system_names.iter().copied());
        out.push(b',');
        write_list(out, system_types.iter().copied());
        if !layers.is_empty() {
            out.push(b',');
            write_list(out, layers.iter().copied());
        }
        out.push(b']');
    }

    /// Every direct attribute of an entity that holds a value, in schema order and named as in the schema: text,
    /// numbers (lengths, areas, volumes converted), enumerations, yes/no, lists of values. References to other entities
    /// (placement, representation, owner history, its sets) are left out. reader.ts `attributes`.
    fn attributes(&mut self, kw: &str, l: Option<&Line>, skip: &[&str]) -> Vec<P> {
        let mut out = Vec::new();
        let Some(l) = l else { return out };
        for (i, raw) in l.attrs.iter().enumerate() {
            let Some(&name) = l.names.get(i) else { continue };
            if !present(Some(raw)) || skip.contains(&name) {
                continue;
            }
            let k = self.attr_sort(kw, name);
            if k.reference {
                continue;
            }
            let v = match raw {
                AttributeValue::List(items) => {
                    if k.select && items.iter().any(is_js_number) {
                        continue; // references through a select
                    }
                    let parts: Vec<String> = items
                        .iter()
                        .map(|x| val(Some(x), false))
                        .filter(|x| !x.is_empty())
                        .map(|x| x.js_string())
                        .collect();
                    V::Str(parts.join(", "))
                }
                x if k.select && is_js_number(x) => continue,
                AttributeValue::Enum(e) if k.boolean => js_bool(&e.replace('.', "")),
                AttributeValue::String(s) if k.boolean => js_bool(&s.replace('.', "")),
                x => val(Some(x), true),
            };
            if v.is_empty() {
                continue;
            }
            match (v, k.measure) {
                (V::Num(n), Some(ty)) => {
                    let (m, unit) = self.metric(n, Some(ty), None, false);
                    out.push(self.prop(name, &V::Num(m), unit));
                }
                (v, _) => out.push(self.prop(name, &v, 0)),
            }
        }
        out
    }

    /// reader.ts `attrKind`: from the schema of the file, else (a class it does not declare) IFC4, IFC4X3, IFC2X3.
    fn attr_sort(&mut self, kw: &str, name: &'static str) -> AttrSort {
        if let Some(&k) = self.attr_sorts.get(&(kw.to_string(), name)) {
            return k;
        }
        let slot = [self.schema.as_str(), "IFC4", "IFC4X3", "IFC2X3"]
            .iter()
            .filter_map(|s| SchemaVersion::from_file_schema(s))
            .find_map(|v| v.attribute(kw, name));
        let kind = slot.map(|s| s.kind);
        let k = AttrSort {
            reference: matches!(kind, Some(AttrKind::Ref | AttrKind::RefList)),
            select: matches!(kind, Some(AttrKind::Select)),
            boolean: matches!(kind, Some(AttrKind::Logical)),
            measure: MEASURE_ATTRS.iter().find(|(n, _)| *n == name).and_then(|(_, t)| measure_type(t)),
        };
        self.attr_sorts.insert((kw.to_string(), name), k);
        k
    }

    /// reader.ts `onLayers`: the names of the layers an element is on, each once, in order: those of its representations.
    fn on_layers(&mut self, l: Option<&Line>) -> Vec<u32> {
        if self.layer_names.is_empty() {
            return Vec::new();
        }
        let shape = self.line_of(ref_(get(l, "Representation")));
        let mut out = Vec::new();
        for r in refs(get(shape.as_ref(), "Representations")) {
            let some = self.layers_of(r);
            add_new(&mut out, &some);
        }
        // as JavaScript sorts texts: by UTF-16 code units
        out.sort_by(|&a, &b| self.strings[a as usize].encode_utf16().cmp(self.strings[b as usize].encode_utf16()));
        out
    }

    /// reader.ts `layersOf`: the layers of a representation: its own, its items', and those of the shared
    /// representations its items draw.
    fn layers_of(&mut self, rep: u32) -> Vec<u32> {
        if let Some(known) = self.drawn_layers.get(&rep) {
            return known.clone();
        }
        let mut out = self.layer_names.get(&rep).cloned().unwrap_or_default();
        let l = self.line(rep);
        for item in refs(get(l.as_ref(), "Items")) {
            if let Some(some) = self.layer_names.get(&item) {
                add_new(&mut out, some);
            }
            if self.kw(item) != "IFCMAPPEDITEM" {
                continue;
            }
            let il = self.line(item);
            let map = self.line_of(ref_(get(il.as_ref(), "MappingSource")));
            if let Some(drawn) = ref_(get(map.as_ref(), "MappedRepresentation")) {
                self.drawn_layers.insert(rep, out.clone()); // a loop in a malformed model ends here
                let some = self.layers_of(drawn);
                add_new(&mut out, &some);
            }
        }
        self.drawn_layers.insert(rep, out.clone());
        out
    }

    fn type_set(&mut self, t: u32) -> Set {
        let tl = self.line(t);
        let n = self.name(t);
        let class = self.class_text(t);
        let mut props = Vec::new();
        for (name, v) in [("Name", if n.is_empty() { V::Null } else { V::Str(n) }), ("IFC class", V::Str(class))] {
            if !v.is_empty() {
                props.push(self.prop(name, &v, 0));
            }
        }
        // then every direct attribute it gives (PredefinedType, OperationType, ElementType …)
        let kw = self.kw(t);
        props.extend(self.attributes(&kw, tl.as_ref(), TYPE_SKIP));
        Set { name: self.s("Type"), kind: K_TYPE, from_type: true, from_group: false, up: 0, props: self.pool(props) }
    }

    /// The own sets of the systems (or groups) an element is in, as reader.ts `groupSets`: one set per name, in the
    /// order the systems give them. A set only one of them has is that set; sets of one name from several systems are
    /// one, each property's distinct non-empty values joined " / " (one value stays as it is, with its unit).
    fn group_sets(&mut self, gs: &[u32]) -> Vec<usize> {
        let mut by_name: Vec<(u32, u8, Vec<u32>)> = Vec::new();
        for &g in gs {
            for (d, _) in self.defs.get(&g).cloned().unwrap_or_default() {
                let Some(ps) = self.read_set(d) else { continue };
                match by_name.iter_mut().find(|(n, k, _)| *n == ps.name && *k == ps.kind) {
                    Some((_, _, ids)) => {
                        if !ids.contains(&d) {
                            ids.push(d);
                        }
                    }
                    None => by_name.push((ps.name, ps.kind, vec![d])),
                }
            }
        }
        let mut out = Vec::with_capacity(by_name.len());
        for (_, _, ids) in by_name {
            let i = self.shared(Key::Grp(ids.clone()), |r| {
                let sets: Vec<Rc<Set>> = ids.iter().filter_map(|&d| r.read_set(d)).collect();
                if sets.len() == 1 {
                    return Set { from_group: true, ..(*sets[0]).clone() };
                }
                // property names in the order of first appearance, each with its values in the systems' order
                let mut cols: Vec<(u32, Vec<P>)> = Vec::new();
                for s in &sets {
                    for p in r.lists[s.props as usize].iter() {
                        match cols.iter_mut().find(|(n, _)| *n == p.name) {
                            Some((_, vs)) => vs.push(p.clone()),
                            None => cols.push((p.name, vec![p.clone()])),
                        }
                    }
                }
                let mut props = Vec::with_capacity(cols.len());
                for (name, vs) in cols {
                    // non-empty values, distinct as text (reader.ts compares `String(v)`)
                    let mut distinct: Vec<(String, P)> = Vec::new();
                    for p in vs {
                        if let Some(t) = r.out_text(p.value)
                            && !distinct.iter().any(|(d, _)| *d == t)
                        {
                            distinct.push((t, p));
                        }
                    }
                    props.push(match distinct.len() {
                        0 => P { name, value: Out::Null, unit: 0 },
                        1 => distinct.pop().unwrap().1,
                        _ => {
                            let joined = distinct.iter().map(|(t, _)| t.as_str()).collect::<Vec<_>>().join(" / ");
                            P { name, value: Out::Str(r.s(&joined)), unit: 0 }
                        }
                    });
                }
                let first = &sets[0];
                Set {
                    name: first.name,
                    kind: first.kind,
                    from_type: false,
                    from_group: true,
                    up: 0,
                    props: r.pool(props),
                }
            });
            out.push(i);
        }
        out
    }

    /// The systems and groups the given ones are assigned to in turn, nearest first, to any depth, each once (not the
    /// given ones): (group, steps from the given ones). reader.ts `ancestors`.
    fn ancestors(&self, gs: &[u32]) -> Vec<(u32, u8)> {
        let mut seen: HashSet<u32> = gs.iter().copied().collect();
        let mut out = Vec::new();
        let mut level = gs.to_vec();
        let mut d: u8 = 1;
        while !level.is_empty() {
            let mut next = Vec::new();
            for g in level {
                for &a in self.groups_of.get(&g).map(Vec::as_slice).unwrap_or_default() {
                    if seen.insert(a) {
                        next.push(a);
                        out.push((a, d));
                    }
                }
            }
            level = next;
            d = d.saturating_add(1);
        }
        out
    }

    /// The sets of the systems and groups an element's systems and groups are in, each marked as theirs.
    /// reader.ts `ancestorSets`.
    fn ancestor_sets(&mut self, gs: &[u32]) -> Vec<usize> {
        let mut out = Vec::new();
        for (a, d) in self.ancestors(gs) {
            for (def, _) in self.defs.get(&a).cloned().unwrap_or_default() {
                let Some(ps) = self.read_set(def) else { continue };
                let i = self.shared(Key::Up(d, def), |_| Set {
                    from_type: false,
                    from_group: true,
                    up: d,
                    ..(*ps).clone()
                });
                if !out.contains(&i) {
                    out.push(i);
                }
            }
        }
        out
    }

    /// The host links whose element and host are both elements of the index (not its spatial structure), each once,
    /// by element, relation and host. reader.ts `hosts`.
    fn hosts(&self, order: &[(u32, u32)]) -> Vec<(u32, u8, u32)> {
        let spatial: HashSet<u32> = SPATIAL.iter().filter_map(|c| self.string_index.get(*c).copied()).collect();
        let elements: HashSet<u32> =
            order.iter().filter(|(_, cls)| !spatial.contains(cls)).map(|&(id, _)| id).collect();
        let mut out: Vec<(u32, u8, u32)> = self
            .host_links
            .iter()
            .copied()
            .filter(|&(e, _, h)| e != h && elements.contains(&e) && elements.contains(&h))
            .collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    /// The systems and groups of the System and Group sets, then those they are in in turn, each once; and which of
    /// them each set is of. reader.ts `groups`.
    fn groups(&mut self) -> (Vec<Group>, SetGroups) {
        fn at(g: u32, ids: &mut Vec<u32>, places: &mut HashMap<u32, usize>) -> usize {
            *places.entry(g).or_insert_with(|| {
                ids.push(g);
                ids.len() - 1
            })
        }
        // in the order of the sets, as reader.ts meets them
        let mut sets: Vec<(usize, Vec<u32>)> = self
            .set_index
            .iter()
            .filter_map(|(k, &i)| match k {
                Key::System(gs) | Key::Group(gs) => Some((i, gs.clone())),
                _ => None,
            })
            .collect();
        sets.sort_unstable();
        let (mut ids, mut places) = (Vec::new(), HashMap::new());
        let set_groups = sets
            .into_iter()
            .map(|(i, gs)| (i, gs.into_iter().map(|g| at(g, &mut ids, &mut places)).collect()))
            .collect();
        let mut out = Vec::new();
        while let Some(&g) = ids.get(out.len()) {
            let l = self.line(g);
            let or = |a: String, b: &str| if a.is_empty() { text(get(l.as_ref(), b)) } else { a };
            let name = text(get(l.as_ref(), "Name"));
            let code = or(text(get(l.as_ref(), "LongName")), "Description");
            let ty = self.declared_type(g);
            let up = self.groups_of.get(&g).map(Vec::as_slice).unwrap_or_default();
            let up = up.iter().map(|&a| at(a, &mut ids, &mut places)).collect();
            out.push(Group { name: self.s(&name), code: self.s(&code), ty: self.s(&ty), up });
        }
        (out, set_groups)
    }

    fn group_set(&mut self, kind: u8, gs: &[u32]) -> Set {
        let mut cols: [Vec<V>; 5] = Default::default();
        for &g in gs {
            let l = self.line(g);
            let or = |a: V, b: V| if a == V::Null { b } else { a };
            cols[0].push(V::Str(self.name(g)));
            cols[1].push(or(val(get(l.as_ref(), "LongName"), true), val(get(l.as_ref(), "Description"), true)));
            let ty = self.declared_type(g);
            cols[2].push(if ty.is_empty() { V::Null } else { V::Str(ty) });
            cols[3].push(V::Str(self.class_text(g)));
            // the systems and groups it is in in turn, nearest first
            let names: Vec<String> =
                self.ancestors(&[g]).into_iter().map(|(a, _)| self.name(a)).filter(|n| !n.is_empty()).collect();
            cols[4].push(if names.is_empty() { V::Null } else { V::Str(names.join(" › ")) });
        }
        let mut props = Vec::new();
        for (name, col) in ["Name", "Code", "Type", "IFC class", "Part of"].iter().zip(cols) {
            let joined = join(&dedupe(col.into_iter().filter(|v| !v.is_empty())), " / ");
            if !joined.is_empty() {
                props.push(self.prop(name, &V::Str(joined), 0));
            }
        }
        let name = self.s(if kind == K_SYSTEM { "System" } else { "Group" });
        Set { name, kind, from_type: false, from_group: false, up: 0, props: self.pool(props) }
    }

    /// A system's FI_Järjestelmä "Järjestelmätyyppi" (Tuloilma …), or "". reader.ts `fiSystemType`.
    fn fi_system_type(&mut self, g: u32) -> String {
        self.fi_system_prop(g, SYSTEM_TYPE_PROPS)
    }

    /// The first of these FI_Järjestelmä properties a system has a value of, or "".
    fn fi_system_prop(&mut self, g: u32, names: &[&str]) -> String {
        for (d, _) in self.defs.get(&g).cloned().unwrap_or_default() {
            let Some(ps) = self.read_set(d) else { continue };
            let list = self.lists[ps.props as usize].clone();
            let hit = list.iter().find(|p| {
                let name = &self.strings[p.name as usize];
                names.contains(&bare_prop_name(name).as_str())
            });
            if let Some(p) = hit
                && let Some(v) = self.out_text(p.value)
            {
                return v;
            }
        }
        String::new()
    }

    /// A system's or group's type as the model says it: a system's FI_Järjestelmä "Järjestelmätyyppi", else its
    /// PredefinedType where that says something (not NOTDEFINED or USERDEFINED), else its ObjectType; or "".
    /// reader.ts `declaredType`.
    fn declared_type(&mut self, g: u32) -> String {
        let t = if self.is_system(g) { self.fi_system_type(g) } else { String::new() };
        if !t.is_empty() {
            return t;
        }
        let l = self.line(g);
        let pre = text(get(l.as_ref(), "PredefinedType"));
        if matches!(pre.as_str(), "" | "NOTDEFINED" | "USERDEFINED") {
            text(get(l.as_ref(), "ObjectType"))
        } else {
            pre
        }
    }

    /// FI_Järjestelmä's "Järjestelmätyyppi" (Tuloilma …), else its PredefinedType or ObjectType, else its FI_Järjestelmä
    /// name ("06 Järjestelmän nimi"), else its name; without a code in brackets.
    fn system_type(&mut self, g: u32) -> String {
        if let Some(t) = self.system_type_cache.get(&g) {
            return t.clone();
        }
        let mut t = self.fi_system_type(g);
        if t.is_empty() {
            let l = self.line(g);
            let pre = val(get(l.as_ref(), "PredefinedType"), true);
            let pre_ok = pre.truthy() && !matches!(&pre, V::Str(s) if s == "NOTDEFINED" || s == "USERDEFINED");
            t = if pre_ok { pre.js_string() } else { text(get(l.as_ref(), "ObjectType")) };
            if t.is_empty() {
                t = strip_bracket_code(&self.fi_system_prop(g, SYSTEM_NAME_PROPS));
            }
            if t.is_empty() {
                t = strip_bracket_code(&self.name(g));
            }
            if t.is_empty() {
                t = format!("#{g}");
            }
        }
        self.system_type_cache.insert(g, t.clone());
        t
    }

    /// `String(value)` of a prop value that is neither null nor "".
    fn out_text(&self, v: Out) -> Option<String> {
        match v {
            Out::Null => None,
            Out::Bool(b) => Some(b.to_string()),
            Out::Num(n) => Some(number_to_string(n)),
            Out::Str(i) => Some(self.strings[i as usize].to_string()).filter(|s| !s.is_empty()),
        }
    }

    /// Material, layer set (usage), constituent set, profile set (usage) or list: names, and layers with thickness.
    fn material(&mut self, id: u32) -> Vec<P> {
        let l = self.line(id);
        let kind = self.kw(id);
        let mut names: Vec<String> = Vec::new();
        let mut props: Vec<(String, V, u32)> = Vec::new();
        let set = |r: &mut Self, a: Option<&AttributeValue>| r.line_of(ref_(a));
        match kind.as_str() {
            "IFCMATERIALLAYERSETUSAGE" => {
                let ls = set(self, get(l.as_ref(), "ForLayerSet"));
                self.layers(ls.as_ref(), &mut names, &mut props);
            }
            "IFCMATERIALLAYERSET" => self.layers(l.as_ref(), &mut names, &mut props),
            "IFCMATERIALLIST" => {
                names = refs(get(l.as_ref(), "Materials")).into_iter().map(|m| self.name_of(Some(m))).collect();
            }
            "IFCMATERIALCONSTITUENTSET" => {
                for x in refs(get(l.as_ref(), "MaterialConstituents")) {
                    let xl = self.line(x);
                    names.push(self.name_of(ref_(get(xl.as_ref(), "Material"))));
                }
            }
            "IFCMATERIALPROFILESETUSAGE" | "IFCMATERIALPROFILESET" => {
                let ps = if kind == "IFCMATERIALPROFILESET" { l } else { set(self, get(l.as_ref(), "ForProfileSet")) };
                for x in refs(get(ps.as_ref(), "MaterialProfiles")) {
                    let xl = self.line(x);
                    names.push(self.name_of(ref_(get(xl.as_ref(), "Material"))));
                }
            }
            _ => names = vec![text(get(l.as_ref(), "Name"))],
        }
        let value = join(&dedupe(names.into_iter().filter(|n| !n.is_empty()).map(V::Str)), " / ");
        let mut out = Vec::new();
        if !value.is_empty() {
            out.push(self.prop("Material", &V::Str(value), 0));
        }
        for (name, v, unit) in props {
            if !v.is_empty() {
                out.push(self.prop(&name, &v, unit));
            }
        }
        out
    }

    /// reader.ts `nameOf`: the name of a referenced material, or "".
    fn name_of(&mut self, r: Option<u32>) -> String {
        let l = self.line_of(r);
        text(get(l.as_ref(), "Name"))
    }

    fn layers(&mut self, ls: Option<&Line>, names: &mut Vec<String>, props: &mut Vec<(String, V, u32)>) {
        let items: Vec<Option<Line>> = refs(get(ls, "MaterialLayers")).into_iter().map(|x| self.line(x)).collect();
        *names = items
            .iter()
            .map(|x| {
                let n = self.name_of(ref_(get(x.as_ref(), "Material")));
                if n.is_empty() { text(get(x.as_ref(), "Name")) } else { n }
            })
            .collect();
        let thick: Vec<(f64, u32)> = items
            .iter()
            .map(|x| {
                let t = val(get(x.as_ref(), "LayerThickness"), true).to_number();
                self.metric(t, Some(UnitType::Len), None, false)
            })
            .collect();
        let set_name = val(get(ls, "LayerSetName"), true);
        if set_name.truthy() {
            props.push(("Layer set".into(), set_name, 0));
        }
        if !items.is_empty() {
            let layers: Vec<String> = names
                .iter()
                .zip(&thick)
                .map(|(n, &(t, unit))| {
                    let n = if n.is_empty() { "?" } else { n };
                    if unit == 0 {
                        format!("{n} {}", number_to_string(t))
                    } else {
                        format!("{n} {} mm", number_to_string(js_round(t * 1000.0)))
                    }
                })
                .collect();
            props.push(("Layers".into(), V::Str(layers.join(" / ")), 0));
            props.push(("Thickness".into(), V::Num(thick.iter().fold(0.0, |a, b| a + b.0)), thick[0].1));
        }
    }

    /// Classification references per system: its code and name, e.g. Talo 2000: 1231 Ulkoseinät.
    fn classification(&mut self, ids: &[u32]) -> Vec<P> {
        let mut out: Vec<(String, String)> = Vec::new();
        for &id in ids {
            let l = self.line(id);
            let mut code = text(get(l.as_ref(), "Identification"));
            if code.is_empty() {
                code = text(get(l.as_ref(), "ItemReference"));
            }
            let name = text(get(l.as_ref(), "Name"));
            let mut src = ref_(get(l.as_ref(), "ReferencedSource"));
            let mut system = String::new();
            let mut guard = 0;
            while let Some(s) = src {
                if guard >= 10 {
                    break;
                }
                let sl = self.line(s);
                if self.kw(s) == "IFCCLASSIFICATION" {
                    system = text(get(sl.as_ref(), "Name"));
                    break;
                }
                src = ref_(get(sl.as_ref(), "ReferencedSource"));
                guard += 1;
            }
            let v = [code, name].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
            let key = if system.is_empty() { "Classification".to_string() } else { system };
            if !v.is_empty() && !out.iter().any(|(k, _)| *k == key) {
                out.push((key, v));
            }
        }
        out.into_iter().map(|(k, v)| self.prop(&k, &V::Str(v), 0)).collect()
    }

    /// reader.ts `measure`: a value, a figure converted where the model states its unit (its property's own, else the
    /// project's for its measure type).
    fn measure(&mut self, a: Option<&AttributeValue>, own: Option<u32>) -> (V, u32) {
        let (ty, temperature) = match a {
            Some(AttributeValue::Typed { name, .. }) => {
                (measure_type(name), &**name == "IFCTHERMODYNAMICTEMPERATUREMEASURE")
            }
            _ => (None, false),
        };
        match val(a, true) {
            V::Num(n) => {
                let (v, unit) = self.metric(n, ty, own, temperature);
                (V::Num(v), unit)
            }
            v => (v, 0),
        }
    }

    fn read_set(&mut self, id: u32) -> Option<Rc<Set>> {
        if let Some(c) = self.pset_cache.get(&id) {
            return c.clone();
        }
        let l = self.line(id);
        let ps = if self.kw(id) == "IFCELEMENTQUANTITY" {
            let mut props = Vec::new();
            let items = refs(get(l.as_ref(), "Quantities"));
            self.take_quantities(&items, "", &mut props);
            let n = text(get(l.as_ref(), "Name"));
            let name = self.s(if n.is_empty() { "Quantities" } else { &n });
            Some(Set { name, kind: K_QTO, from_type: false, from_group: false, up: 0, props: self.pool(props) })
        } else if truthy(get(l.as_ref(), "HasProperties")) {
            let mut props = Vec::new();
            let items = refs(get(l.as_ref(), "HasProperties"));
            self.take_properties(&items, "", &mut props);
            let n = text(get(l.as_ref(), "Name"));
            let name = self.s(if n.is_empty() { "Properties" } else { &n });
            Some(Set { name, kind: K_PSET, from_type: false, from_group: false, up: 0, props: self.pool(props) })
        } else {
            None
        };
        let ps = ps.map(Rc::new);
        self.pset_cache.insert(id, ps.clone());
        ps
    }

    fn take_quantities(&mut self, items: &[u32], prefix: &str, props: &mut Vec<P>) {
        for &q in items {
            let ql = self.line(q);
            if truthy(get(ql.as_ref(), "HasQuantities")) {
                // IfcPhysicalComplexQuantity
                let inner = refs(get(ql.as_ref(), "HasQuantities"));
                let p = format!("{prefix}{}.", text(get(ql.as_ref(), "Name")));
                self.take_quantities(&inner, &p, props);
                continue;
            }
            let Some(l) = ql.as_ref() else { continue };
            let Some(&(key, q)) = QTO_TYPE.iter().find(|(k, _)| present(l.get(k))) else { continue };
            let v = val(l.get(key), true).to_number();
            let own = ref_(l.get("Unit"));
            let name = format!("{prefix}{}", text(l.get("Name")));
            let (value, unit) = match q {
                Quantity::Measure(ty) => self.metric(v, Some(ty), own, false),
                Quantity::Count => (v, U_PCS),
                Quantity::Number => self.metric(v, None, own, false),
            };
            props.push(self.prop(&name, &V::Num(value), unit));
        }
    }

    fn take_properties(&mut self, items: &[u32], prefix: &str, props: &mut Vec<P>) {
        for &p in items {
            let Some(pl) = self.line(p) else { continue };
            let name = format!("{prefix}{}", text(pl.get("Name")));
            if truthy(pl.get("HasProperties")) {
                // IfcComplexProperty
                let inner = refs(pl.get("HasProperties"));
                self.take_properties(&inner, &format!("{name}."), props);
                continue;
            }
            let kind = self.kw(p);
            let mut unit = 0;
            let v = match kind.as_str() {
                "IFCPROPERTYSINGLEVALUE" => {
                    let (v, u) = self.measure(pl.get("NominalValue"), ref_(pl.get("Unit")));
                    unit = u;
                    v
                }
                "IFCPROPERTYENUMERATEDVALUE" => V::Str(join_list(list(pl.get("EnumerationValues")))),
                "IFCPROPERTYLISTVALUE" => V::Str(join_list(list(pl.get("ListValues")))),
                "IFCPROPERTYBOUNDEDVALUE" => {
                    // the set point, else "min – max unit"
                    let own = ref_(pl.get("Unit"));
                    let (lo, u1) = self.measure(pl.get("LowerBoundValue"), own);
                    let (hi, u2) = self.measure(pl.get("UpperBoundValue"), own);
                    let (sp, u3) = self.measure(pl.get("SetPointValue"), own);
                    unit = [u1, u2, u3].into_iter().find(|u| *u != 0).unwrap_or(0);
                    if sp != V::Null {
                        sp
                    } else {
                        let parts: Vec<V> = [lo, hi].into_iter().filter(|x| *x != V::Null).map(clean).collect();
                        let mut range = join(&parts, " – ");
                        if unit != 0 {
                            range = format!("{range} {}", self.unit_label(unit));
                            unit = 0;
                        }
                        V::Str(range)
                    }
                }
                "IFCPROPERTYTABLEVALUE" => {
                    let defined = list(pl.get("DefinedValues"));
                    let rows: Vec<String> = list(pl.get("DefiningValues"))
                        .iter()
                        .enumerate()
                        .map(|(i, e)| {
                            format!("{}: {}", val(Some(e), false).js_string(), val(defined.get(i), false).js_string())
                        })
                        .collect();
                    V::Str(rows.join(", "))
                }
                "IFCPROPERTYREFERENCEVALUE" => match ref_(pl.get("PropertyReference")) {
                    Some(r) => V::Str(format!("#{r}")),
                    None => V::Null,
                },
                _ => V::Null,
            };
            props.push(self.prop(&name, &v, unit));
        }
    }

    fn write(
        &self,
        tree: &Node,
        elements: &[u8],
        elevations: &[(u32, f64)],
        hosts: &[(u32, u8, u32)],
        groups: &[Group],
        set_groups: &SetGroups,
    ) -> Vec<u8> {
        use std::io::Write;
        let mut out = Vec::with_capacity(elements.len() + self.strings.len() * 24 + self.sets.len() * 64 + 1024);
        let _ = write!(out, "{{\"format\":\"omv-index\",\"version\":{WIRE_VERSION},\"schema\":");
        let _ = serde_json::to_writer(&mut out, &self.schema);
        out.extend_from_slice(b",\"strings\":[");
        for (i, s) in self.strings.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            let _ = serde_json::to_writer(&mut out, &**s);
        }
        out.extend_from_slice(b"],\"tree\":");
        write_node(&mut out, tree);
        out.extend_from_slice(b",\"props\":[");
        for (i, l) in self.lists.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            write_props(&mut out, l);
        }
        out.extend_from_slice(b"],\"sets\":[");
        for (i, s) in self.sets.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            let flags = u8::from(s.from_type) | (u8::from(s.from_group) << 1);
            let _ = write!(out, "[{},{},{},{}", s.name, s.kind, flags, s.props);
            if s.up > 0 {
                out.extend_from_slice(b",[");
                for i in 0..s.up {
                    if i > 0 {
                        out.push(b',');
                    }
                    let _ = write!(out, "{V_GROUP}");
                }
                out.push(b']');
            }
            if let Some(gs) = set_groups.get(&i) {
                out.extend_from_slice(b",[],");
                write_list(&mut out, gs.iter().map(|&g| g as u32));
            }
            out.push(b']');
        }
        out.extend_from_slice(b"],\"elements\":[");
        out.extend_from_slice(elements);
        out.extend_from_slice(b"],\"elevations\":[");
        for (i, (id, z)) in elevations.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            let _ = write!(out, "[{id},");
            write_num(&mut out, *z);
            out.push(b']');
        }
        out.extend_from_slice(b"],\"hosts\":[");
        for (i, (e, v, h)) in hosts.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            let _ = write!(out, "[{e},{v},{h}]");
        }
        out.extend_from_slice(b"],\"header\":");
        let _ = serde_json::to_writer(&mut out, &FileHeader::read(self.bytes));
        out.extend_from_slice(b",\"groups\":[");
        for (i, g) in groups.iter().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            let _ = write!(out, "[{},{},{},", g.name, g.code, g.ty);
            write_list(&mut out, g.up.iter().map(|&a| a as u32));
            out.push(b']');
        }
        out.extend_from_slice(b"]}");
        out
    }
}

fn add_new(out: &mut Vec<u32>, some: &[u32]) {
    for &x in some {
        if !out.contains(&x) {
            out.push(x);
        }
    }
}

/// `FileHeader` of packages/core: who made the file, with what and when, as its header states it.
#[derive(Default, serde::Serialize)]
struct FileHeader {
    author: String,
    organization: String,
    application: String,
    time: String,
}

impl FileHeader {
    /// `FILE_NAME(name, time_stamp, (author), (organization), preprocessor_version, originating_system, ..)`, with
    /// IFClite's header reader (reader.ts: its twin, `parseSourceHeader`).
    fn read(bytes: &[u8]) -> Self {
        let window = &bytes[..bytes.len().min(MAX_HEADER_BYTES)];
        let end = find_keyword_then(window, b"ENDSEC", Then::Semicolon).map_or(window.len(), |hit| hit.start);
        let Some(record) = extract_record_args(&String::from_utf8_lossy(&window[..end]), "FILE_NAME") else {
            return Self::default();
        };
        let args = split_top_level(&record);
        let arg = |i: usize| args.get(i).map_or("", String::as_str);
        let names = |i| decode_string_list(arg(i)).into_iter().filter(|n| !n.is_empty()).collect::<Vec<_>>().join(", ");
        Self {
            author: names(2),
            organization: names(3),
            application: decode_opt_string(arg(5)).unwrap_or_default(),
            time: decode_opt_string(arg(1)).unwrap_or_default(),
        }
    }
}

/// `list(x).map(val).join(", ")`
fn join_list(items: &[AttributeValue]) -> String {
    items.iter().map(|x| val(Some(x), false).join_item()).collect::<Vec<_>>().join(", ")
}

/// `"04 Järjestelmätyyppi"` → `"järjestelmätyyppi"`: a leading number dropped, trimmed, lower case.
fn bare_prop_name(n: &str) -> String {
    let digits = n.bytes().take_while(u8::is_ascii_digit).count();
    let rest = &n[digits..];
    let spaces = rest.len() - rest.trim_start().len();
    let s = if digits > 0 && spaces > 0 { &rest[spaces..] } else { n };
    s.trim().to_lowercase()
}

/// `name.replace(/\s*\([^)]*\)\s*$/, "")`: a trailing code in brackets, "KV1 (01)" → "KV1".
fn strip_bracket_code(name: &str) -> String {
    let trimmed = name.trim_end();
    if !trimmed.ends_with(')') {
        return name.to_string();
    }
    let close = trimmed.len() - 1;
    let prev_close = trimmed[..close].rfind(')').map_or(0, |i| i + 1);
    let Some(open) = trimmed[prev_close..close].find('(').map(|i| i + prev_close) else { return name.to_string() };
    let start = trimmed[..open].trim_end().len();
    name[..start].to_string()
}

/// JavaScript `Math.round`: halves up.
fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

fn write_num(out: &mut Vec<u8>, n: f64) {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.0e15 {
        use std::io::Write;
        let _ = write!(out, "{}", n as i64);
    } else {
        let _ = serde_json::to_writer(&mut *out, &n);
    }
}

fn write_list(out: &mut Vec<u8>, items: impl Iterator<Item = u32>) {
    use std::io::Write;
    out.push(b'[');
    for (i, x) in items.enumerate() {
        if i > 0 {
            out.push(b',');
        }
        let _ = write!(out, "{x}");
    }
    out.push(b']');
}

fn write_props(out: &mut Vec<u8>, props: &[P]) {
    use std::io::Write;
    out.push(b'[');
    for (i, p) in props.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        let _ = write!(out, "{},", p.name);
        match p.value {
            Out::Null => out.extend_from_slice(b"null"),
            Out::Bool(b) => out.extend_from_slice(if b { b"true" } else { b"false" }),
            Out::Str(s) => {
                let _ = write!(out, "{s}");
            }
            Out::Num(n) => {
                out.push(b'[');
                write_num(out, n);
                out.push(b']');
            }
        }
        let _ = write!(out, ",{}", p.unit);
    }
    out.push(b']');
}

fn write_node(out: &mut Vec<u8>, n: &Node) {
    use std::io::Write;
    let _ = write!(out, "[{},{},{},[", n.id, n.ty, n.name);
    for (i, c) in n.children.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        write_node(out, c);
    }
    out.extend_from_slice(b"]]");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openings_and_voiding_features_are_voids_and_nothing_built_is() {
        for kw in ["IfcOpeningElement", "IFCOPENINGSTANDARDCASE", "IfcVoidingFeature"] {
            assert!(void(kw), "{kw}");
        }
        for kw in ["IfcWall", "IfcDoor", "IfcProjectionElement", "IfcSpace", "IfcBuildingElementProxy"] {
            assert!(!void(kw), "{kw}");
        }
    }

    #[test]
    fn strips_a_trailing_code_like_the_regex() {
        assert_eq!(strip_bracket_code("KV1 (01)"), "KV1");
        assert_eq!(strip_bracket_code("A (x) B (y)  "), "A (x) B");
        assert_eq!(strip_bracket_code("A (x(y)"), "A");
        assert_eq!(strip_bracket_code("No code"), "No code");
        assert_eq!(strip_bracket_code("(only)"), "");
    }

    #[test]
    fn bare_property_names() {
        assert_eq!(bare_prop_name("04 Järjestelmätyyppi"), "järjestelmätyyppi");
        assert_eq!(bare_prop_name(" System Type "), "system type");
        assert_eq!(bare_prop_name("04Järjestelmätyyppi"), "04järjestelmätyyppi");
    }

    #[test]
    fn rounds_halves_up() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(0.49999999999999994), 0.0);
    }
}
