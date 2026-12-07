// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! An opened model: the IFC file mmapped (never read into memory), plus an index of its records, built on the first
//! request with one scan of the file:
//!
//! - byte spans of every record except the bulk geometry records (points, faces, loops, representation items …),
//!   which are most of a large file and are never needed for the model's data (the few that say which elements are on
//!   the model's layers are kept when it has layers);
//! - the records the model index ([`crate::index`]) starts from, by type;
//! - aggregation and spatial containment, for the spatial tree (`TreeNode` in packages/core/src/types.ts).

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use ifc_lite_core::{AttributeValue, DecodedEntity, EntityDecoder, EntityIndex, EntityScanner};
use memmap2::Mmap;
use serde::Serialize;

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

/// Those of [`BULK`] on the way from an element to what its layers are assigned to: kept when the model has layers.
const SHAPES: &[&str] = &["IFCPRODUCTDEFINITIONSHAPE", "IFCSHAPEREPRESENTATION", "IFCMAPPEDITEM"];

/// The model's layers.
pub(crate) const LAYERS: &[&str] = &["IFCPRESENTATIONLAYERASSIGNMENT", "IFCPRESENTATIONLAYERWITHSTYLE"];

/// Record types the model index ([`crate::index`]) reads by type, in file order: the project, the relations and the
/// layers.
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
    "IFCPRESENTATIONLAYERASSIGNMENT",
    "IFCPRESENTATIONLAYERWITHSTYLE",
];

pub(crate) struct Index {
    pub(crate) spans: Arc<EntityIndex>,
    /// Ids of [`INDEXED_TYPES`] records by (upper-case) type, in file order.
    pub(crate) by_type: HashMap<&'static str, Vec<u32>>,
    /// Ids of the building elements and the spatial structure ([`crate::index::placed`]), ascending.
    pub(crate) placed: Vec<u32>,
    /// spatial or element parent → aggregated parts and contained elements, in file order
    children: HashMap<u32, Vec<u32>>,
    project: Option<u32>,
    storeys: Vec<u32>,
    length_scale: f64,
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
    let mut storeys = Vec::new();
    let mut project = None;
    let mut by_type: HashMap<&'static str, Vec<u32>> = HashMap::new();
    let mut placed = Vec::new();
    let mut placed_types: HashMap<&str, bool> = HashMap::new();
    let mut shapes: Vec<(u32, usize, usize)> = Vec::new();
    let mut scanner = EntityScanner::new(bytes);
    while let Some((id, kw, start, end)) = scanner.next_entity() {
        if bulk.contains(kw) {
            if SHAPES.contains(&kw) {
                shapes.push((id, start, end));
            }
            continue;
        }
        spans.insert(id, (start, end));
        if let Some(t) = INDEXED_TYPES.iter().find(|t| t.eq_ignore_ascii_case(kw)) {
            by_type.entry(t).or_default().push(id);
        }
        if *placed_types.entry(kw).or_insert_with(|| crate::index::placed(kw)) {
            placed.push(id);
        }
        match kw {
            "IFCRELAGGREGATES" | "IFCRELNESTS" | "IFCRELCONTAINEDINSPATIALSTRUCTURE" => rels.push((id, kw, start, end)),
            "IFCBUILDINGSTOREY" => storeys.push(id),
            "IFCPROJECT" if project.is_none() => project = Some(id),
            _ => {}
        }
    }
    placed.sort_unstable();
    placed.dedup();
    if LAYERS.iter().any(|t| by_type.contains_key(t)) {
        spans.extend(shapes.into_iter().map(|(id, start, end)| (id, (start, end))));
    }
    let spans = Arc::new(spans);
    let mut d = EntityDecoder::with_arc_index(bytes, spans.clone());
    let length_scale = d.length_unit_scale();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (_, kw, start, end) in rels {
        let Ok(r) = d.decode_at(start, end) else { continue };
        match kw {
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
    Ok(Index { spans, by_type, placed, children, project, storeys, length_scale })
}
