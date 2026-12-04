// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! An opened model: the IFC file mmapped (never read into memory), plus a lazy index for the data the page asks for
//! one element at a time. The index is built on the first request, with one scan of the file:
//!
//! - byte spans of every record except the bulk geometry records (points, faces, loops, representation items …),
//!   which are most of a large file and are never needed for properties;
//! - the relations: element → property/quantity sets, element → type, aggregation and spatial containment.
//!
//! Property sets are decoded on demand with IFClite's own decoders (`PropertyDecoder`, `decode_quantity_set`), so a
//! 1 GB model costs memory for spans and relations, not for millions of decoded property values.
//! Output types mirror `PropSet` / `TreeNode` in packages/core/src/types.ts.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use ifc_lite_core::{AttributeValue, DecodedEntity, EntityDecoder, EntityIndex, EntityScanner, ProjectUnits};
use ifc_lite_processing::data_model::property::{PropertyDecoder, PropertyScope};
use ifc_lite_processing::data_model::quantity::decode_quantity_set;
use memmap2::Mmap;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Prop {
    pub name: String,
    pub value: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PropSet {
    pub name: String,
    /// "attr" | "type" | "pset" | "qto" (packages/core `SetKind`).
    pub kind: &'static str,
    pub from_type: bool,
    pub props: Vec<Prop>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TreeNode {
    pub id: u32,
    #[serde(rename = "type")]
    pub ty: String,
    pub name: String,
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Storey {
    pub id: u32,
    pub name: String,
    /// Metres, as authored.
    pub elevation: Option<f64>,
}

/// Record keywords left out of the span index: geometry and presentation records, the bulk of a large file.
const BULK: &[&str] = &[
    "IFCCARTESIANPOINT",
    "IFCDIRECTION",
    "IFCPOLYLOOP",
    "IFCFACE",
    "IFCFACEOUTERBOUND",
    "IFCFACEBOUND",
    "IFCADVANCEDFACE",
    "IFCAXIS2PLACEMENT3D",
    "IFCAXIS2PLACEMENT2D",
    "IFCLOCALPLACEMENT",
    "IFCPOLYLINE",
    "IFCINDEXEDPOLYGONALFACE",
    "IFCINDEXEDPOLYGONALFACEWITHVOIDS",
    "IFCINDEXEDPOLYCURVE",
    "IFCTRIANGULATEDFACESET",
    "IFCPOLYGONALFACESET",
    "IFCCARTESIANPOINTLIST2D",
    "IFCCARTESIANPOINTLIST3D",
    "IFCSHAPEREPRESENTATION",
    "IFCPRODUCTDEFINITIONSHAPE",
    "IFCSTYLEDITEM",
    "IFCPRESENTATIONSTYLEASSIGNMENT",
    "IFCMAPPEDITEM",
    "IFCCARTESIANTRANSFORMATIONOPERATOR3D",
    "IFCEXTRUDEDAREASOLID",
    "IFCCLOSEDSHELL",
    "IFCOPENSHELL",
    "IFCFACETEDBREP",
    "IFCORIENTEDEDGE",
    "IFCEDGECURVE",
    "IFCEDGELOOP",
    "IFCVERTEXPOINT",
    "IFCVECTOR",
    "IFCLINE",
    "IFCCIRCLE",
    "IFCTRIMMEDCURVE",
    "IFCCOMPOSITECURVESEGMENT",
    "IFCBSPLINESURFACEWITHKNOTS",
    "IFCBSPLINECURVEWITHKNOTS",
    "IFCPLANE",
    "IFCHALFSPACESOLID",
    "IFCPOLYGONALBOUNDEDHALFSPACE",
    "IFCBOOLEANCLIPPINGRESULT",
    "IFCBOOLEANRESULT",
    "IFCARBITRARYCLOSEDPROFILEDEF",
    "IFCSHAPEASPECT",
];

/// Record types the model index ([`crate::index`]) reads by type, in file order: the project and the relations.
pub(crate) const INDEXED_TYPES: &[&str] = &[
    "IFCPROJECT",
    "IFCRELDEFINESBYPROPERTIES",
    "IFCRELDEFINESBYTYPE",
    "IFCRELASSOCIATESMATERIAL",
    "IFCRELASSIGNSTOGROUP",
    "IFCRELCOVERSBLDGELEMENTS",
    "IFCRELASSOCIATESCLASSIFICATION",
    "IFCRELAGGREGATES",
    "IFCRELCONTAINEDINSPATIALSTRUCTURE",
    "IFCRELVOIDSELEMENT",
    "IFCRELFILLSELEMENT",
    "IFCRELNESTS",
];

pub(crate) struct Index {
    pub(crate) spans: Arc<EntityIndex>,
    /// Ids of [`INDEXED_TYPES`] records by (upper-case) type, in file order.
    pub(crate) by_type: HashMap<&'static str, Vec<u32>>,
    /// element or type → IfcPropertySet / IfcElementQuantity ids (IfcRelDefinesByProperties, type HasPropertySets)
    defined_by: HashMap<u32, Vec<u32>>,
    type_of: HashMap<u32, u32>,
    /// spatial or element parent → aggregated parts and contained elements, in file order
    children: HashMap<u32, Vec<u32>>,
    project: Option<u32>,
    storeys: Vec<u32>,
    length_scale: f64,
    /// SI factor of the project's area, volume, mass and time units (IFC declares each on its own).
    area_scale: f64,
    volume_scale: f64,
    mass_scale: f64,
    time_scale: f64,
}

pub struct Model {
    path: PathBuf,
    map: Mmap,
    index: OnceLock<Result<Index, String>>,
    /// Decodes run one at a time per model; IFClite's decoder caches what it reads, so it is rebuilt per request.
    lock: Mutex<()>,
}

fn refs(v: Option<&AttributeValue>) -> Vec<u32> {
    match v {
        Some(AttributeValue::EntityRef(id)) => vec![*id],
        Some(AttributeValue::List(items)) => items.iter().filter_map(|i| i.as_entity_ref()).collect(),
        _ => Vec::new(),
    }
}

/// A STEP value as a JSON value: text, number, yes/no or null.
pub fn value(v: &AttributeValue) -> Value {
    match v {
        AttributeValue::Typed { value: inner, .. } => value(inner),
        AttributeValue::String(s) => Value::from(s.as_str()),
        AttributeValue::Integer(i) => Value::from(*i),
        AttributeValue::Float(f) if f.is_finite() => Value::from(*f),
        AttributeValue::Enum(e) => match e.trim_matches('.') {
            "T" | "TRUE" => Value::Bool(true),
            "F" | "FALSE" => Value::Bool(false),
            "U" | "UNKNOWN" => Value::Null,
            other => Value::from(other),
        },
        AttributeValue::List(items) => {
            let parts: Vec<String> = items
                .iter()
                .map(value)
                .filter(|v| !v.is_null())
                .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string))
                .collect();
            if parts.is_empty() { Value::Null } else { Value::from(parts.join(", ")) }
        }
        _ => Value::Null,
    }
}

fn text(e: &DecodedEntity, i: usize) -> String {
    e.get(i).and_then(|v| v.as_string()).unwrap_or("").to_string()
}

impl Model {
    pub fn open(path: &Path) -> std::io::Result<Self> {
        let file = File::open(path)?;
        // SAFETY: the file is mapped read-only. If another program truncates it while it is open, reading the
        // missing pages faults; that is the cost of not copying a 1 GB file, and the same trade IFClite makes.
        let map = unsafe { Mmap::map(&file)? };
        #[cfg(unix)]
        let _ = map.advise(memmap2::Advice::Sequential);
        Ok(Self { path: path.to_path_buf(), map, index: OnceLock::new(), lock: Mutex::new(()) })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn bytes(&self) -> &[u8] {
        &self.map
    }

    pub(crate) fn index(&self) -> Result<&Index, String> {
        self.index.get_or_init(|| build_index(&self.map)).as_ref().map_err(Clone::clone)
    }

    fn decoder(&self) -> Result<EntityDecoder<'_>, String> {
        let index = self.index()?;
        let mut d = EntityDecoder::with_arc_index(&self.map[..], index.spans.clone());
        d.seed_unit_scales(index.length_scale, 1.0);
        Ok(d)
    }

    /// Project → site → building → storey → elements (and the parts of assemblies).
    pub fn tree(&self) -> Result<Option<TreeNode>, String> {
        let _guard = self.lock.lock().unwrap();
        let index = self.index()?;
        let Some(project) = index.project else { return Ok(None) };
        let mut d = self.decoder()?;
        let mut seen = HashSet::new();
        Ok(Some(node(&mut d, index, project, &mut seen, 0)))
    }

    pub fn storeys(&self) -> Result<Vec<Storey>, String> {
        let _guard = self.lock.lock().unwrap();
        let index = self.index()?;
        let mut d = self.decoder()?;
        Ok(index
            .storeys
            .iter()
            .filter_map(|&id| d.decode_by_id(id).ok())
            .map(|e| Storey { id: e.id, name: text(&e, 2), elevation: e.get_float(9).map(|z| z * index.length_scale) })
            .collect())
    }

    /// The element's attributes, its type, and its property and quantity sets (its own first, then its type's).
    /// Quantities are converted to metres, m² and m³. An unknown id gives an empty list.
    pub fn properties(&self, id: u32) -> Result<Vec<PropSet>, String> {
        let _guard = self.lock.lock().unwrap();
        let index = self.index()?;
        let mut d = self.decoder()?;
        let Ok(e) = d.decode_by_id(id) else { return Ok(Vec::new()) };
        let mut sets = Vec::new();

        let mut attrs = vec![Prop { name: "IFC class".into(), value: Value::from(e.ifc_type.name()), unit: None }];
        for (i, name) in [(0, "GlobalId"), (2, "Name"), (3, "Description"), (4, "ObjectType"), (7, "Tag")] {
            let v = e.get(i).map(value).unwrap_or(Value::Null);
            if v.as_str().is_some_and(|s| !s.is_empty()) {
                attrs.push(Prop { name: name.into(), value: v, unit: None });
            }
        }
        sets.push(PropSet { name: "Attributes".into(), kind: "attr", from_type: false, props: attrs });

        let ty = index.type_of.get(&id).copied();
        if let Some(t) = ty.and_then(|t| d.decode_by_id(t).ok()) {
            let mut props = vec![Prop { name: "IFC class".into(), value: Value::from(t.ifc_type.name()), unit: None }];
            let n = text(&t, 2);
            if !n.is_empty() {
                props.insert(0, Prop { name: "Name".into(), value: Value::from(n), unit: None });
            }
            sets.push(PropSet { name: "Type".into(), kind: "type", from_type: true, props });
        }

        let mut pd = PropertyDecoder::for_input(self.map.len(), PropertyScope::AllKinds);
        let mut owners = vec![(id, false)];
        if let Some(t) = ty {
            owners.push((t, true));
        }
        for (owner, from_type) in owners {
            for &def_id in index.defined_by.get(&owner).map(Vec::as_slice).unwrap_or(&[]) {
                let Ok(def) = d.decode_by_id(def_id) else { continue };
                match def.ifc_type.as_str() {
                    "IFCPROPERTYSET" => {
                        let Some(row) = pd.decode_set(&mut d, &def) else { continue };
                        let props = row
                            .properties
                            .iter()
                            .map(|p| {
                                let v = match (&p.nominal, &p.display) {
                                    (Some(n), _) => value(n),
                                    (None, Some(disp)) => Value::from(disp.property_value.as_str()),
                                    _ => Value::Null,
                                };
                                Prop { name: p.name.clone(), value: v, unit: None }
                            })
                            .collect();
                        let name = row.name.unwrap_or_else(|| "Properties".into());
                        sets.push(PropSet { name, kind: "pset", from_type, props });
                    }
                    "IFCELEMENTQUANTITY" => {
                        let Some(q) = decode_quantity_set(&mut d, &def) else { continue };
                        let s = index.length_scale;
                        let props = q
                            .quantities
                            .iter()
                            .map(|q| {
                                let (v, unit) = match q.kind {
                                    "Length" => (q.value * s, Some("m")),
                                    "Area" => (q.value * index.area_scale, Some("m²")),
                                    "Volume" => (q.value * index.volume_scale, Some("m³")),
                                    "Count" => (q.value, Some("pcs")),
                                    "Weight" => (q.value * index.mass_scale, Some("kg")),
                                    "Time" => (q.value * index.time_scale, Some("s")),
                                    _ => (q.value, None),
                                };
                                Prop { name: q.name.clone(), value: Value::from(v), unit }
                            })
                            .collect();
                        let name = if q.name.is_empty() { "Quantities".into() } else { q.name };
                        sets.push(PropSet { name, kind: "qto", from_type, props });
                    }
                    _ => {}
                }
            }
        }
        Ok(sets)
    }
}

fn node(d: &mut EntityDecoder, index: &Index, id: u32, seen: &mut HashSet<u32>, depth: usize) -> TreeNode {
    seen.insert(id);
    let e = d.decode_by_id(id).ok();
    let (ty, name) = e.as_ref().map_or((String::new(), String::new()), |e| {
        let mut name = text(e, 2);
        if name.is_empty() {
            name = text(e, 7); // LongName of spatial elements
        }
        (e.ifc_type.name().to_string(), name)
    });
    let mut children = Vec::new();
    if depth < 64 {
        for &c in index.children.get(&id).map(Vec::as_slice).unwrap_or(&[]) {
            if !seen.contains(&c) && index.spans.contains_key(&c) {
                children.push(node(d, index, c, seen, depth + 1));
            }
        }
    }
    TreeNode { id, ty, name, children }
}

fn build_index(bytes: &[u8]) -> Result<Index, String> {
    let bulk: HashSet<&str> = BULK.iter().copied().collect();
    let mut spans = EntityIndex::default();
    let mut rels: Vec<(u32, &str, usize, usize)> = Vec::new();
    let mut types: Vec<(u32, usize, usize)> = Vec::new();
    let mut storeys = Vec::new();
    let mut project = None;
    let mut by_type: HashMap<&'static str, Vec<u32>> = HashMap::new();
    let mut scanner = EntityScanner::new(bytes);
    while let Some((id, kw, start, end)) = scanner.next_entity() {
        if bulk.contains(kw) {
            continue;
        }
        spans.insert(id, (start, end));
        if let Some(t) = INDEXED_TYPES.iter().find(|t| t.eq_ignore_ascii_case(kw)) {
            by_type.entry(t).or_default().push(id);
        }
        match kw {
            "IFCRELDEFINESBYPROPERTIES"
            | "IFCRELDEFINESBYTYPE"
            | "IFCRELAGGREGATES"
            | "IFCRELNESTS"
            | "IFCRELCONTAINEDINSPATIALSTRUCTURE" => rels.push((id, kw, start, end)),
            "IFCBUILDINGSTOREY" => storeys.push(id),
            "IFCPROJECT" if project.is_none() => project = Some(id),
            k if k.ends_with("TYPE") || k == "IFCDOORSTYLE" || k == "IFCWINDOWSTYLE" => types.push((id, start, end)),
            _ => {}
        }
    }
    let spans = Arc::new(spans);
    let mut d = EntityDecoder::with_arc_index(bytes, spans.clone());
    let length_scale = d.length_unit_scale();
    let units = project.map(|p| ProjectUnits::resolve(&mut d, p));
    let scale = |unit: &str, fallback: f64| {
        units.as_ref().and_then(|u| u.resolved_for_unit_type(unit)).map_or(fallback, |r| r.si_scale)
    };
    let (area_scale, volume_scale) = (scale("AREAUNIT", 1.0), scale("VOLUMEUNIT", 1.0));
    let (mass_scale, time_scale) = (scale("MASSUNIT", 1.0), scale("TIMEUNIT", 1.0));

    let mut defined_by: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut type_of = HashMap::new();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (_, kw, start, end) in rels {
        let Ok(r) = d.decode_at(start, end) else { continue };
        match kw {
            // RelatedObjects (4) → RelatingPropertyDefinition (5); IFC4 allows a set of definitions there
            "IFCRELDEFINESBYPROPERTIES" => {
                let defs = refs(r.get(5));
                for o in refs(r.get(4)) {
                    defined_by.entry(o).or_default().extend(&defs);
                }
            }
            "IFCRELDEFINESBYTYPE" => {
                if let Some(t) = r.get_ref(5) {
                    for o in refs(r.get(4)) {
                        type_of.insert(o, t);
                    }
                }
            }
            // RelatingObject (4) → RelatedObjects (5)
            "IFCRELAGGREGATES" | "IFCRELNESTS" => {
                if let Some(p) = r.get_ref(4) {
                    children.entry(p).or_default().extend(refs(r.get(5)));
                }
            }
            // RelatedElements (4) → RelatingStructure (5)
            _ => {
                if let Some(p) = r.get_ref(5) {
                    children.entry(p).or_default().extend(refs(r.get(4)));
                }
            }
        }
    }
    // A type object's own sets: HasPropertySets (attribute 5 of IfcTypeObject).
    for (id, start, end) in types {
        let Ok(t) = d.decode_at(start, end) else { continue };
        let sets = refs(t.get(5));
        if !sets.is_empty() {
            defined_by.entry(id).or_default().extend(sets);
        }
    }
    Ok(Index {
        spans,
        by_type,
        defined_by,
        type_of,
        children,
        project,
        storeys,
        length_scale,
        area_scale,
        volume_scale,
        mass_scale,
        time_scale,
    })
}
