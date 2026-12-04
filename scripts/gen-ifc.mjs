/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Writes synthetic IFC4 files for memory and speed benchmarks. Generated files are never committed (*.ifc is
// git-ignored outside test-models/).
//
//   node scripts/gen-ifc.mjs <out.ifc> <megabytes>
//     walls: a grid of walls, each with its own placement, extruded geometry and property set, up to about the size
//   node scripts/gen-ifc.mjs <out.ifc> --mep <elements> [--storeys 8] [--order type|space]
//     an MEP-like model of exactly <elements> elements: long thin pipes and ducts (each its own extrusion), elbows,
//     valves, hangers, sprinklers and air terminals that share a few mapped representations (IfcRepresentationMap),
//     spread over storeys. --order type writes all elements of one class before the next (as many exporters do, so a
//     run of elements spans the building); --order space writes them run by run (neighbours together).
import { createWriteStream } from "node:fs";
import { pathToFileURL } from "node:url";

const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
/** A 22-character IFC GUID from a number (unique per number, not random). */
export const guid = (n) => {
  let s = "";
  for (let i = 0; i < 22; i++) {
    s = B64[n % 64] + s;
    n = Math.floor(n / 64);
  }
  return s;
};

/** IFC real: always with a decimal point. */
const r = (x) => (Number.isInteger(x) ? `${x}.` : String(+x.toFixed(4)));

const HEAD = [
  "ISO-10303-21;",
  "HEADER;",
  "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
  "FILE_NAME('generated.ifc','2026-12-03T00:00:00',('open-model-viewer'),('open-model-viewer'),'gen-ifc.mjs','','');",
  "FILE_SCHEMA(('IFC4'));",
  "ENDSEC;",
  "DATA;",
];

/** Walls up to about `targetBytes` of text: the original benchmark model. */
export function* wallModel(targetBytes) {
  let written = 0;
  const out = (s) => {
    written += s.length + 1;
    return s;
  };
  for (const h of HEAD) yield out(h);
  yield out("#1=IFCPROJECT('0YvctVUKr0kugbFTf53OA0',$,'Generated',$,$,$,$,(#20),#10);");
  yield out("#10=IFCUNITASSIGNMENT((#11));\n#11=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);");
  yield out("#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,$);\n#21=IFCAXIS2PLACEMENT3D(#22,$,$);");
  yield out(
    "#22=IFCCARTESIANPOINT((0.,0.,0.));\n#23=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#20,$,.MODEL_VIEW.,$);",
  );
  yield out("#24=IFCDIRECTION((0.,0.,1.));");
  yield out(
    "#30=IFCSITE('0YvctVUKr0kugbFTf53OA1',$,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);\n#31=IFCLOCALPLACEMENT($,#21);",
  );
  yield out(
    "#40=IFCBUILDING('0YvctVUKr0kugbFTf53OA2',$,'Building',$,$,#41,$,$,.ELEMENT.,$,$,$);\n#41=IFCLOCALPLACEMENT(#31,#21);",
  );
  yield out(
    "#50=IFCBUILDINGSTOREY('0YvctVUKr0kugbFTf53OA3',$,'1',$,$,#51,$,$,.ELEMENT.,0.);\n#51=IFCLOCALPLACEMENT(#41,#21);",
  );
  yield out("#60=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53OA5',$,$,$,#1,(#30));");
  yield out("#61=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53OA6',$,$,$,#30,(#40));");
  yield out("#62=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53OA7',$,$,$,#40,(#50));");
  const walls = [];
  let id = 1000;
  let g = 1000;
  for (let i = 0; written < targetBytes; i++) {
    const w = id;
    const x = (i % 400) * 6000;
    const y = Math.floor(i / 400) * 1000;
    const len = 3000 + (i % 37) * 50;
    walls.push(`#${w}`);
    yield out(`#${w}=IFCWALL('${guid(g++)}',$,'Wall ${i}',$,$,#${w + 1},#${w + 4},'W${i}',.STANDARD.);`);
    yield out(`#${w + 1}=IFCLOCALPLACEMENT(#51,#${w + 2});\n#${w + 2}=IFCAXIS2PLACEMENT3D(#${w + 3},$,$);`);
    yield out(`#${w + 3}=IFCCARTESIANPOINT((${x}.,${y}.,0.));`);
    yield out(`#${w + 4}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${w + 5}));`);
    yield out(`#${w + 5}=IFCSHAPEREPRESENTATION(#23,'Body','SweptSolid',(#${w + 6}));`);
    yield out(`#${w + 6}=IFCEXTRUDEDAREASOLID(#${w + 7},#21,#24,3000.);`);
    yield out(`#${w + 7}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#${w + 8},${len}.,200.);`);
    yield out(`#${w + 8}=IFCAXIS2PLACEMENT2D(#${w + 9},$);\n#${w + 9}=IFCCARTESIANPOINT((${len / 2},100.));`);
    yield out(`#${w + 10}=IFCPROPERTYSET('${guid(g++)}',$,'Pset_WallCommon',$,(#${w + 11},#${w + 12},#${w + 13}));`);
    yield out(`#${w + 11}=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.${i % 2 ? "T" : "F"}.),$);`);
    yield out(`#${w + 12}=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('EI${30 * (1 + (i % 4))}'),$);`);
    yield out(`#${w + 13}=IFCPROPERTYSINGLEVALUE('Length',$,IFCLENGTHMEASURE(${len}.),$);`);
    yield out(`#${w + 14}=IFCRELDEFINESBYPROPERTIES('${guid(g++)}',$,$,$,(#${w}),#${w + 10});`);
    id += 20;
  }
  yield `#${id}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid(g++)}',$,$,$,(${walls.join(",")}),#50);`;
  yield "ENDSEC;";
  yield "END-ISO-10303-21;";
}

/** Pipe sizes: outer radius and wall (mm). Every size has its own elbow and profile. */
const PIPES = [
  { r: 14, t: 2 },
  { r: 27, t: 3 },
  { r: 44, t: 3.5 },
  { r: 70, t: 4 },
];

/**
 * The classes of an MEP run, in the order a run is laid out. `every` n-th run has one; `per` of them per run. A run
 * is one pipe with its elbow at the end, two hangers and a sprinkler below; every third run also has a duct with an
 * air terminal, every fourth a valve.
 */
export const MEP_KINDS = [
  { kind: "pipe", ifc: "IFCPIPESEGMENT", predefined: ".RIGIDSEGMENT.", every: 1, per: 1 },
  { kind: "elbow", ifc: "IFCPIPEFITTING", predefined: ".BEND.", every: 1, per: 1, mapped: true },
  { kind: "hanger", ifc: "IFCDISCRETEACCESSORY", predefined: ".NOTDEFINED.", every: 1, per: 2, mapped: true },
  {
    kind: "sprinkler",
    ifc: "IFCFIRESUPPRESSIONTERMINAL",
    predefined: ".SPRINKLER.",
    every: 1,
    per: 1,
    mapped: true,
  },
  { kind: "duct", ifc: "IFCDUCTSEGMENT", predefined: ".RIGIDSEGMENT.", every: 3, per: 1 },
  { kind: "terminal", ifc: "IFCAIRTERMINAL", predefined: ".DIFFUSER.", every: 3, per: 1, mapped: true },
  { kind: "valve", ifc: "IFCVALVE", predefined: ".ISOLATING.", every: 4, per: 1, mapped: true },
];

/** The MEP model's `elements` elements, run by run: kind, storey, run, position (mm), pipe size, run direction. */
export function mepElements(elements, storeys) {
  const perRun = MEP_KINDS.reduce((a, k) => a + k.per / k.every, 0);
  const runs = Math.ceil(elements / perRun) + 1;
  const runsPerStorey = Math.ceil(runs / storeys);
  // runs side by side 0.9 m apart, 7 m long, in rows; the plate grows with the count (about 2:1)
  const cols = Math.max(1, Math.round(Math.sqrt(runsPerStorey / 4.5)));
  const out = [];
  for (let run = 0; out.length < elements; run++) {
    const storey = Math.floor(run / runsPerStorey);
    const k = run % runsPerStorey;
    const row = Math.floor(k / cols);
    const col = k % cols;
    const z = storey * 3600;
    // half of each storey runs along X, half along Y (a turned zone): the same fittings in other directions
    const alongY = row % 2 === 1;
    const x0 = col * 7500;
    const y0 = row * 900;
    const size = (run * 7) % PIPES.length;
    // pipe and duct lengths to the millimetre, as cut on site: few runs share one
    const len = 1500 + ((run * 7919) % 7500);
    const dir = alongY ? [0, 1, 0] : [1, 0, 0];
    const at = (s, dz) => [x0 + dir[0] * s, y0 + dir[1] * s, z + dz];
    const turn = run % 4; // which way the elbow and the valve face
    for (const kind of MEP_KINDS) {
      if (run % kind.every) continue;
      for (let j = 0; j < kind.per && out.length < elements; j++) {
        const e = { kind: kind.kind, storey, run, size, dir, turn, len };
        if (kind.kind === "pipe") e.at = at(0, 3000);
        else if (kind.kind === "elbow") e.at = at(len, 3000);
        else if (kind.kind === "hanger") e.at = at(len * (j ? 0.75 : 0.25), 3000 + PIPES[size].r);
        else if (kind.kind === "sprinkler") e.at = at(len / 2, 2700);
        else if (kind.kind === "duct") e.at = at(0, 3350);
        else if (kind.kind === "terminal") e.at = at(len / 2, 3050);
        else e.at = at(len / 3, 3000);
        out.push(e);
      }
    }
  }
  return out;
}

/**
 * An MEP-like model of exactly `elements` elements (see the file's head). Yields the file a line at a time;
 * deterministic for the same options.
 */
export function* mepModel({ elements = 120_000, storeys = 8, order = "type" } = {}) {
  if (!(elements > 0) || !(storeys > 0)) throw new Error("elements and storeys must be positive");
  if (order !== "type" && order !== "space") throw new Error(`order must be type or space, not ${order}`);
  let next = 100;
  const id = () => next++;
  let g = 100;
  for (const h of HEAD) yield h;
  yield "#1=IFCPROJECT('0YvctVUKr0kugbFTf53OA0',$,'Generated MEP',$,$,$,$,(#20),#10);";
  yield "#10=IFCUNITASSIGNMENT((#11,#12));";
  yield "#11=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);";
  yield "#12=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);";
  yield "#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,$);";
  yield "#21=IFCAXIS2PLACEMENT3D(#22,$,$);";
  yield "#22=IFCCARTESIANPOINT((0.,0.,0.));";
  yield "#23=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#20,$,.MODEL_VIEW.,$);";
  yield "#24=IFCDIRECTION((0.,0.,1.));";
  yield "#25=IFCCARTESIANPOINT((0.,0.));";
  yield "#26=IFCDIRECTION((1.,0.,0.));";
  yield "#27=IFCDIRECTION((0.,1.,0.));";
  yield "#28=IFCAXIS2PLACEMENT2D(#25,$);";
  yield "#29=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#22,$,$);";
  yield "#32=IFCDIRECTION((-1.,0.,0.));";
  yield "#33=IFCDIRECTION((0.,-1.,0.));";
  yield "#34=IFCDIRECTION((0.,0.,-1.));";
  yield "#30=IFCSITE('0YvctVUKr0kugbFTf53OA1',$,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);";
  yield "#31=IFCLOCALPLACEMENT($,#21);";
  yield "#40=IFCBUILDING('0YvctVUKr0kugbFTf53OA2',$,'Building',$,$,#41,$,$,.ELEMENT.,$,$,$);";
  yield "#41=IFCLOCALPLACEMENT(#31,#21);";
  yield "#60=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53OA5',$,$,$,#1,(#30));";
  yield "#61=IFCRELAGGREGATES('0YvctVUKr0kugbFTf53OA6',$,$,$,#30,(#40));";
  const storeyIds = [];
  for (let s = 0; s < storeys; s++) {
    const sid = id();
    const pl = id();
    const ax = id();
    const pt = id();
    storeyIds.push({ sid, pl });
    yield `#${sid}=IFCBUILDINGSTOREY('${guid(g++)}',$,'${s + 1}',$,$,#${pl},$,$,.ELEMENT.,${r(s * 3600)});`;
    yield `#${pl}=IFCLOCALPLACEMENT(#41,#${ax});`;
    yield `#${ax}=IFCAXIS2PLACEMENT3D(#${pt},$,$);`;
    yield `#${pt}=IFCCARTESIANPOINT((0.,0.,${r(s * 3600)}));`;
  }
  yield `#${id()}=IFCRELAGGREGATES('${guid(g++)}',$,$,$,#40,(${storeyIds.map((s) => `#${s.sid}`).join(",")}));`;

  // ---- shared profiles and representation maps ----
  const hollow = PIPES.map((p) => {
    const pid = id();
    return { pid, line: `#${pid}=IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,$,#28,${r(p.r)},${r(p.t)});` };
  });
  for (const h of hollow) yield h.line;
  /** A representation map of solids (each solid written by the caller), returning the map's id. */
  function* repMap(items, kind, out) {
    const rep = id();
    const map = id();
    yield `#${rep}=IFCSHAPEREPRESENTATION(#23,'Body','SweptSolid',(${items.map((i) => `#${i}`).join(",")}));`;
    yield `#${map}=IFCREPRESENTATIONMAP(#21,#${rep});`;
    out[kind] = map;
  }
  const maps = {};
  // elbows: a hollow circle revolved a quarter turn about an axis at 1.5 × the diameter
  for (let s = 0; s < PIPES.length; s++) {
    const p = PIPES[s];
    const bend = 3 * p.r;
    const [pt, pl, prof, ax, solid] = [id(), id(), id(), id(), id()];
    yield `#${pt}=IFCCARTESIANPOINT((${r(bend)},0.));`;
    yield `#${pl}=IFCAXIS2PLACEMENT2D(#${pt},$);`;
    yield `#${prof}=IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,$,#${pl},${r(p.r)},${r(p.t)});`;
    yield `#${ax}=IFCAXIS1PLACEMENT(#22,#27);`;
    yield `#${solid}=IFCREVOLVEDAREASOLID(#${prof},#21,#${ax},1.5707963);`;
    yield* repMap([solid], `elbow${s}`, maps);
  }
  // valves: a body and a handle
  for (let s = 0; s < PIPES.length; s++) {
    const p = PIPES[s];
    const [bodyProf, body, hPt, hPl, hProf, hAt, hAx, handle] = [id(), id(), id(), id(), id(), id(), id(), id()];
    yield `#${bodyProf}=IFCCIRCLEPROFILEDEF(.AREA.,$,#28,${r(p.r * 1.5)});`;
    yield `#${body}=IFCEXTRUDEDAREASOLID(#${bodyProf},#21,#24,${r(p.r * 5)});`;
    yield `#${hPt}=IFCCARTESIANPOINT((0.,0.));`;
    yield `#${hPl}=IFCAXIS2PLACEMENT2D(#${hPt},$);`;
    yield `#${hProf}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#${hPl},${r(p.r * 6)},20.);`;
    yield `#${hAt}=IFCCARTESIANPOINT((0.,${r(p.r * 2)},${r(p.r * 2.5)}));`;
    yield `#${hAx}=IFCAXIS2PLACEMENT3D(#${hAt},#27,#26);`;
    yield `#${handle}=IFCEXTRUDEDAREASOLID(#${hProf},#${hAx},#24,${r(p.r * 1.5)});`;
    yield* repMap([body, handle], `valve${s}`, maps);
  }
  {
    // hanger: a threaded rod and its clamp ring
    const [rodProf, rod, clampProf, clamp] = [id(), id(), id(), id()];
    yield `#${rodProf}=IFCCIRCLEPROFILEDEF(.AREA.,$,#28,5.);`;
    yield `#${rod}=IFCEXTRUDEDAREASOLID(#${rodProf},#21,#24,500.);`;
    yield `#${clampProf}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#28,60.,8.);`;
    yield `#${clamp}=IFCEXTRUDEDAREASOLID(#${clampProf},#21,#24,30.);`;
    yield* repMap([rod, clamp], "hanger", maps);
  }
  {
    // sprinkler: a body and a deflector disc (a small rectangle revolved a full turn)
    const [bodyProf, body, dPt, dPl, dProf, dAt, dAx, dAxis, disc] = [
      id(),
      id(),
      id(),
      id(),
      id(),
      id(),
      id(),
      id(),
      id(),
    ];
    yield `#${bodyProf}=IFCCIRCLEPROFILEDEF(.AREA.,$,#28,11.);`;
    yield `#${body}=IFCEXTRUDEDAREASOLID(#${bodyProf},#21,#24,55.);`;
    yield `#${dPt}=IFCCARTESIANPOINT((14.,0.));`;
    yield `#${dPl}=IFCAXIS2PLACEMENT2D(#${dPt},$);`;
    yield `#${dProf}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#${dPl},24.,3.);`;
    yield `#${dAt}=IFCCARTESIANPOINT((0.,0.,60.));`;
    yield `#${dAx}=IFCAXIS2PLACEMENT3D(#${dAt},#27,#26);`;
    yield `#${dAxis}=IFCAXIS1PLACEMENT(#22,#27);`;
    yield `#${disc}=IFCREVOLVEDAREASOLID(#${dProf},#${dAx},#${dAxis},6.2831853);`;
    yield* repMap([body, disc], "sprinkler", maps);
  }
  {
    // air terminal: a face plate and a neck
    const [plateProf, plate, neckProf, neck] = [id(), id(), id(), id()];
    yield `#${plateProf}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#28,600.,600.);`;
    yield `#${plate}=IFCEXTRUDEDAREASOLID(#${plateProf},#21,#24,30.);`;
    yield `#${neckProf}=IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,$,#28,100.,2.);`;
    yield `#${neck}=IFCEXTRUDEDAREASOLID(#${neckProf},#21,#24,250.);`;
    yield* repMap([plate, neck], "terminal", maps);
  }
  const ductProf = id();
  yield `#${ductProf}=IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,$,#28,400.,250.,1.,$,$);`;

  // ---- the elements ----
  const list = mepElements(elements, storeys);
  if (order === "type") {
    const rank = new Map(MEP_KINDS.map((k, i) => [k.kind, i]));
    list.sort((a, b) => rank.get(a.kind) - rank.get(b.kind)); // stable: runs stay in order within a class
  }
  const byKind = new Map(MEP_KINDS.map((k) => [k.kind, k]));
  const contained = storeyIds.map(() => []);
  const ofKind = new Map(MEP_KINDS.map((k) => [k.kind, []]));
  const dirId = (d) => (d[0] === 1 ? 26 : d[0] === -1 ? 32 : d[1] === 1 ? 27 : d[1] === -1 ? 33 : d[2] === 1 ? 24 : 34);
  let n = 0;
  for (const e of list) {
    const k = byKind.get(e.kind);
    const [el, lp, ax, pt, pds, rep, item] = [id(), id(), id(), id(), id(), id(), id()];
    contained[e.storey].push(el);
    ofKind.get(e.kind).push(el);
    // the local frame: extrusions run along the frame's Z; fittings face one of four ways
    let axis = 24;
    let ref = 26;
    if (e.kind === "pipe" || e.kind === "duct") {
      axis = dirId(e.dir);
      ref = 24 === axis ? 26 : e.dir[0] ? 27 : 26;
    } else if (e.kind === "elbow" || e.kind === "valve") {
      const ways = [26, 27, 32, 33];
      axis = 24;
      ref = ways[(e.turn + (e.dir[1] ? 1 : 0)) % 4];
      if (e.kind === "valve") axis = dirId(e.dir);
      if (e.kind === "valve") ref = 24;
    } else if (e.kind === "sprinkler") {
      axis = 34;
    }
    const name = `${e.kind} ${++n}`;
    yield `#${el}=${k.ifc}('${guid(g++)}',$,'${name}',$,$,#${lp},#${pds},$,${k.predefined});`;
    yield `#${lp}=IFCLOCALPLACEMENT(#${storeyIds[e.storey].pl},#${ax});`;
    yield `#${ax}=IFCAXIS2PLACEMENT3D(#${pt},#${axis},#${ref});`;
    yield `#${pt}=IFCCARTESIANPOINT((${r(e.at[0])},${r(e.at[1])},${r(e.at[2] - e.storey * 3600)}));`;
    yield `#${pds}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${rep}));`;
    if (k.mapped) {
      const key = e.kind === "elbow" || e.kind === "valve" ? `${e.kind}${e.size}` : e.kind;
      yield `#${rep}=IFCSHAPEREPRESENTATION(#23,'Body','MappedRepresentation',(#${item}));`;
      yield `#${item}=IFCMAPPEDITEM(#${maps[key]},#29);`;
    } else {
      const prof = e.kind === "pipe" ? hollow[e.size].pid : ductProf;
      yield `#${rep}=IFCSHAPEREPRESENTATION(#23,'Body','SweptSolid',(#${item}));`;
      yield `#${item}=IFCEXTRUDEDAREASOLID(#${prof},#21,#24,${r(e.len)});`;
    }
  }
  const refs = (ids) => ids.map((i) => `#${i}`).join(",");
  for (let s = 0; s < storeys; s++)
    if (contained[s].length)
      yield `#${id()}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid(g++)}',$,$,$,(${refs(contained[s])}),#${storeyIds[s].sid});`;
  // one shared property set per class
  for (const [kind, ids] of ofKind) {
    if (!ids.length) continue;
    const [ps, prop, rel] = [id(), id(), id()];
    yield `#${ps}=IFCPROPERTYSET('${guid(g++)}',$,'Pset_Generated',$,(#${prop}));`;
    yield `#${prop}=IFCPROPERTYSINGLEVALUE('Kind',$,IFCLABEL('${kind}'),$);`;
    yield `#${rel}=IFCRELDEFINESBYPROPERTIES('${guid(g++)}',$,$,$,(${refs(ids)}),#${ps});`;
  }
  yield "ENDSEC;";
  yield "END-ISO-10303-21;";
}

/** Writes lines to a file; resolves with the bytes written. */
export async function writeLines(out, lines) {
  const ws = createWriteStream(out);
  let written = 0;
  let buf = "";
  const flush = async () => {
    written += Buffer.byteLength(buf);
    if (!ws.write(buf)) await new Promise((ok) => ws.once("drain", ok));
    buf = "";
  };
  for (const l of lines) {
    buf += `${l}\n`;
    if (buf.length > 1 << 20) await flush();
  }
  await flush();
  ws.end();
  await new Promise((ok) => ws.on("finish", ok));
  return written;
}

async function main(argv) {
  const [out, ...rest] = argv;
  const opt = (name, def) => {
    const i = rest.indexOf(`--${name}`);
    return i < 0 ? def : rest[i + 1];
  };
  if (!out) {
    console.error("usage: node scripts/gen-ifc.mjs <out.ifc> <megabytes>");
    console.error("       node scripts/gen-ifc.mjs <out.ifc> --mep <elements> [--storeys 8] [--order type|space]");
    process.exit(1);
  }
  if (rest.includes("--mep")) {
    const elements = Number(opt("mep", "120000"));
    const storeys = Number(opt("storeys", "8"));
    const order = opt("order", "type");
    const bytes = await writeLines(out, mepModel({ elements, storeys, order }));
    console.log(
      `${out}: ${elements} MEP elements on ${storeys} storeys (${order} order), ${(bytes / 1048576).toFixed(1)} MB`,
    );
    return;
  }
  const target = Number(rest[0] || 200) * 1024 * 1024;
  let walls = 0;
  const bytes = await writeLines(
    out,
    (function* () {
      for (const l of wallModel(target)) {
        if (l.includes("=IFCWALL(")) walls++;
        yield l;
      }
    })(),
  );
  console.log(`${out}: ${walls} walls, ${(bytes / 1048576).toFixed(1)} MB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
