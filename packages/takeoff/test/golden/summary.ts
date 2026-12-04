/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A normalised summary of what a reader made of one model, for comparing two readers (or one reader before and after
// a change) field by field: elements per class, GlobalIds, every set's and property's value count, systems, storeys,
// the takeoff's sums per group and a SHA-256 of every element's data. Engine-neutral: it takes plain data, so any
// reader can be summarised. Runs in Node as it is (type imports only), so a script outside the tests can use it too.
import { createHash } from "node:crypto";
import type { PropSet, TreeNode, Value } from "@open-model-viewer/core";

/** One node of the spatial tree (project excluded) with everything the reader says of it. */
export interface GoldenElement {
  id: number;
  cls: string;
  globalId: string;
  name: string;
  /** Its storey's id, or null. */
  storey: number | null;
  systems: string[];
  systemTypes: string[];
  /** Every set of the element: attributes first, then type, material, classification, systems, psets, qtos. */
  sets: PropSet[];
}

type Cell = string | number | null;
export type GoldenRow = { id: number } & Record<string, Cell>;

/** What a reader made of a model. */
export interface GoldenInput {
  schema: string;
  tree: TreeNode;
  /** The tree's nodes except the project, in tree order (a node the tree has twice is here twice). */
  elements: GoldenElement[];
  /** Storey id → elevation in metres. */
  elevations: Record<number, number>;
  /** The takeoff's rows: rooms and building elements. */
  rooms: GoldenRow[];
  items: GoldenRow[];
}

type Sums = Record<string, number>;

export interface GoldenSummary {
  schema: string;
  nodes: number;
  /** Nodes that are building elements (not spatial containers). */
  elements: number;
  /** Ids the tree has more than once. */
  duplicates: number[];
  /** Tree nodes per class (lower case: class spellings differ between readers). */
  byClass: Record<string, number>;
  /** Instances per class counted in the STEP text (no parser involved), for the classes in the tree and those whose
   *  instances belong in it. */
  step: Record<string, number>;
  /** Classes whose tree count differs from the STEP count: [tree, step]. */
  stepMismatch: Record<string, [number, number]>;
  globalIds: { count: number; unique: number; sha256: string };
  /** Elements per set name. */
  sets: Record<string, number>;
  /** Values per "set › property" (an empty value is not counted). */
  props: Record<string, number>;
  /** Building elements with a set that comes from their system or group (FI_Järjestelmä), per set name. */
  groupSets: Record<string, number>;
  /** Building elements per system name and per system type. */
  systems: Record<string, number>;
  systemTypes: Record<string, number>;
  /** Spatial containers in tree order: depth, class, name, GlobalId and their direct children. */
  spatial: string[];
  /** Per storey (by GlobalId): name, elevation, its building elements and spaces. */
  storeys: Record<string, { name: string; elevation: number | null; elements: number; spaces: number }>;
  takeoff: {
    items: { rows: number; total: Sums; byClass: Record<string, Sums>; byStorey: Record<string, Sums> } & {
      bySystemType: Record<string, Sums>;
      bySystem: Record<string, Sums>;
    };
    rooms: { rows: number; total: Sums; byStorey: Record<string, Sums> };
  };
  /** SHA-256 of every element's normalised data, sorted by GlobalId. */
  elementsSha256: string;
}

const SPATIAL = new Set(
  [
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
  ].map((c) => c.toLowerCase()),
);
export const isSpatial = (cls: string) => SPATIAL.has(cls.toLowerCase());

/** A number with the float noise of a different summing order removed. */
export const num = (v: number) => Number(v.toPrecision(10));
const norm = (v: Value): Value => (typeof v === "number" ? num(v) : v);
const filled = (v: Value | undefined) => v != null && v !== "";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const inc = (o: Record<string, number>, k: string, by = 1) => {
  o[k] = (o[k] ?? 0) + by;
};
const sorted = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Instances per entity type in the STEP text, counted with a regular expression (no parser): `#12=IFCWALL(`. */
export function stepCounts(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /(?:^|;)\s*#\d+\s*=\s*([A-Za-z][A-Za-z0-9_]*)\s*\(/g;
  for (let m = re.exec(text); m; m = re.exec(text)) inc(out, m[1].toUpperCase());
  return out;
}

/** An element as one comparable record: names as given, class in lower case, numbers without float noise. */
export function elementRecord(e: GoldenElement, gidOf: (id: number | null) => string | null) {
  return {
    gid: e.globalId,
    cls: e.cls.toLowerCase(),
    name: e.name,
    storey: gidOf(e.storey),
    systems: [...new Set(e.systems)].sort(),
    systemTypes: [...new Set(e.systemTypes)].sort(),
    sets: e.sets.map((s) => ({
      name: s.name,
      kind: s.kind,
      fromType: s.fromType,
      fromGroup: !!s.fromGroup,
      props: s.props.map((p) => [
        p.name,
        p.name === "IFC class" && typeof p.value === "string" ? p.value.toLowerCase() : norm(p.value),
        p.unit ?? null,
      ]),
    })),
  };
}
export type ElementRecord = ReturnType<typeof elementRecord>;

/** Every element's record by GlobalId (a GlobalId the model has twice gets "#2" …). */
export function elementRecords(input: GoldenInput): Map<string, ElementRecord> {
  const gid = gidLookup(input);
  const out = new Map<string, ElementRecord>();
  const seen = new Set<number>();
  for (const e of input.elements) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    let k = e.globalId || `#${e.id}`;
    for (let n = 2; out.has(k); n++) k = `${e.globalId}#${n}`;
    out.set(k, elementRecord(e, gid));
  }
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function gidLookup(input: GoldenInput) {
  const byId = new Map(input.elements.map((e) => [e.id, e.globalId]));
  return (id: number | null) => (id == null ? null : (byId.get(id) ?? `#${id}`));
}

const QTY = ["count", "length", "area", "volume"];
const ROOM_QTY = ["count", "floor", "walls", "perimeter"];
function groupSums(rows: GoldenRow[], key: (r: GoldenRow) => string, cols: string[]) {
  const out: Record<string, Sums> = {};
  for (const r of rows) {
    const g = (out[key(r)] ??= {});
    for (const c of cols) if (typeof r[c] === "number") inc(g, c, r[c] as number);
  }
  for (const g of Object.values(out)) for (const c of Object.keys(g)) g[c] = num(g[c]);
  return sorted(out);
}
const total = (rows: GoldenRow[], cols: string[]) => groupSums(rows, () => "", cols)[""] ?? {};

/** The summary of what a reader made of a model; `step` is the model's STEP text (or its stepCounts), `placed` tells
 *  the classes (upper case) whose every instance belongs in the tree. */
export function summarize(
  input: GoldenInput,
  step?: string | Record<string, number>,
  placed?: (type: string) => boolean,
): GoldenSummary {
  const gid = gidLookup(input);
  const byClass: Record<string, number> = {};
  const seen = new Set<number>();
  const duplicates: number[] = [];
  for (const e of input.elements) {
    if (seen.has(e.id)) duplicates.push(e.id);
    seen.add(e.id);
    inc(byClass, e.cls.toLowerCase());
  }
  const unique = [...new Map(input.elements.map((e) => [e.id, e])).values()];
  const building = unique.filter((e) => !isSpatial(e.cls));

  const counts = typeof step === "string" ? stepCounts(step) : (step ?? {});
  const stepOf: Record<string, number> = {};
  const stepMismatch: Record<string, [number, number]> = {};
  if (step) {
    // the tree's classes, and every class of the file whose instances belong in the tree
    const classes = new Set(Object.keys(byClass));
    for (const t of Object.keys(counts)) if (placed?.(t)) classes.add(t.toLowerCase());
    for (const c of classes) {
      const s = counts[c.toUpperCase()] ?? 0;
      const n = byClass[c] ?? 0;
      stepOf[c] = s;
      if (s !== n) stepMismatch[c] = [n, s];
    }
  }

  const gids = unique.map((e) => e.globalId).sort();
  const sets: Record<string, number> = {};
  const props: Record<string, number> = {};
  const groupSets: Record<string, number> = {};
  for (const e of unique) {
    const own = new Set<string>();
    for (const s of e.sets) {
      if (!own.has(s.name)) inc(sets, s.name);
      own.add(s.name);
      if (s.fromGroup && !isSpatial(e.cls)) inc(groupSets, s.name);
      for (const p of s.props) if (filled(p.value)) inc(props, `${s.name} › ${p.name}`);
    }
  }
  // a building element with two sets of the same name from two groups counts once
  for (const k of Object.keys(groupSets)) {
    groupSets[k] = building.filter((e) => e.sets.some((s) => s.fromGroup && s.name === k)).length;
  }
  const systems: Record<string, number> = {};
  const systemTypes: Record<string, number> = {};
  for (const e of building) {
    for (const s of new Set(e.systems)) inc(systems, s);
    for (const t of new Set(e.systemTypes)) inc(systemTypes, t);
  }

  const spatial: string[] = [];
  const walk = (n: TreeNode, depth: number) => {
    if (isSpatial(n.type)) {
      const kids = n.children.filter((c) => isSpatial(c.type)).length;
      spatial.push(
        `${depth} ${n.type.toLowerCase()} ${JSON.stringify(n.name)} ${gid(n.id) ?? ""} ` +
          `spatial=${kids} other=${n.children.length - kids}`,
      );
    }
    for (const c of n.children) walk(c, depth + 1);
  };
  walk(input.tree, 0);

  const storeys: GoldenSummary["storeys"] = {};
  for (const e of unique)
    if (e.cls.toLowerCase() === "ifcbuildingstorey") {
      const el = input.elevations[e.id];
      storeys[e.globalId] = { name: e.name, elevation: el == null ? null : num(el), elements: 0, spaces: 0 };
    }
  for (const e of unique) {
    const st = e.storey != null && e.storey !== e.id ? storeys[gid(e.storey) ?? ""] : undefined;
    if (!st) continue;
    if (e.cls.toLowerCase() === "ifcspace") st.spaces++;
    else if (!isSpatial(e.cls)) st.elements++;
  }

  const cell = (r: GoldenRow, k: string) => String(r[k] ?? "");
  const items = input.items;
  const rooms = input.rooms;
  const recs = elementRecords(input);
  return {
    schema: input.schema,
    nodes: input.elements.length,
    elements: building.length,
    duplicates,
    byClass: sorted(byClass),
    step: sorted(stepOf),
    stepMismatch: sorted(stepMismatch),
    globalIds: { count: gids.length, unique: new Set(gids).size, sha256: sha(gids.join("\n")) },
    sets: sorted(sets),
    props: sorted(props),
    groupSets: sorted(groupSets),
    systems: sorted(systems),
    systemTypes: sorted(systemTypes),
    spatial,
    storeys: sorted(storeys),
    takeoff: {
      items: {
        rows: items.length,
        total: total(items, QTY),
        byClass: groupSums(items, (r) => cell(r, "ifc").toLowerCase(), QTY),
        byStorey: groupSums(items, (r) => cell(r, "storey"), QTY),
        bySystemType: groupSums(items, (r) => cell(r, "systemType"), QTY),
        bySystem: groupSums(items, (r) => cell(r, "system"), QTY),
      },
      rooms: {
        rows: rooms.length,
        total: total(rooms, ROOM_QTY),
        byStorey: groupSums(rooms, (r) => cell(r, "storey"), ROOM_QTY),
      },
    },
    elementsSha256: sha(JSON.stringify([...recs])),
  };
}

/** The paths where two summaries (or any two JSON values) differ, as "path: a ≠ b" lines. */
export function diff(a: unknown, b: unknown, path = "", out: string[] = [], max = 500): string[] {
  if (out.length >= max) return out;
  if (a === b) return out;
  const obj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
  if (obj(a) && obj(b) && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && Array.isArray(b) && a.every((x) => !obj(x)) && b.every((x) => !obj(x))) {
      // lists of plain values: what one has and the other not
      const sa = new Set(a);
      const sb = new Set(b);
      const onlyA = a.filter((x) => !sb.has(x));
      const onlyB = b.filter((x) => !sa.has(x));
      if (onlyA.length || onlyB.length || a.length !== b.length)
        out.push(
          `${path}: only in a ${JSON.stringify(onlyA.slice(0, 20))}, only in b ${JSON.stringify(onlyB.slice(0, 20))}`,
        );
      else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}: same items, different order`);
      return out;
    }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out, max);
    return out;
  }
  out.push(`${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  return out;
}
