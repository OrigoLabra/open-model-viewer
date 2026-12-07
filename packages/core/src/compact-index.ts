/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The compact wire format of a ModelIndexData, as the desktop app's native engine sends it
// (crates/native-engine/src/index.rs): every text once in a string table, each distinct prop list once, sets once,
// elements by index. Expanding it gives the same ModelIndexData the browser's reader builds, with every repeated text
// one shared string and equal prop lists one shared array.
import {
  type ElementData,
  type FileHeader,
  type ModelIndexData,
  type Prop,
  type PropSet,
  type SetKind,
  type TreeNode,
  type Value,
  VIAS,
} from "./types.ts";

/** Set kinds in the order the format numbers them. */
export const COMPACT_KINDS: readonly SetKind[] = [
  "attr",
  "type",
  "material",
  "class",
  "system",
  "group",
  "rel",
  "pset",
  "qto",
];
/** The usual units, 1-based in the format (0 is none); any other is a string index, counted on from them. */
export const COMPACT_UNITS: readonly string[] = ["m", "m²", "m³", "pcs", "kg", "s"];

/** A value: a string index, a number wrapped in an array, yes/no, or null. */
type CompactValue = number | [number] | boolean | null;
type CompactTree = [number, number, number, CompactTree[]];
/** name, kind, flags (1 fromType, 2 fromGroup), index into `props`, for a set further away its relations (indexes into
 *  VIAS), and for a System or Group set the systems or groups (indexes into `groups`). */
type CompactSet = [number, number, number, number, number[]?, number[]?];
/** name, code, type, the groups it is in. */
type CompactGroup = [number, number, number, number[]];
type CompactElement = [
  number,
  number,
  number,
  number,
  number,
  number,
  number | null,
  CompactValue[],
  number[],
  number[],
  number[],
  number[],
  number[]?,
];

export interface CompactIndex {
  format: "omv-index";
  version: 1;
  schema: string;
  strings: string[];
  tree: CompactTree;
  /** Prop lists, each distinct list once: [name, value, unit, …]. */
  props: CompactValue[][];
  sets: CompactSet[];
  elements: CompactElement[];
  elevations: [number, number][];
  /** [element, relation (index into VIAS), host]. */
  hosts?: [number, number, number][];
  header?: FileHeader;
  groups?: CompactGroup[];
}

export function isCompactIndex(x: unknown): x is CompactIndex {
  return typeof x === "object" && x !== null && (x as CompactIndex).format === "omv-index";
}

/** The ModelIndexData of a compact index. */
export function expandIndex(c: CompactIndex): ModelIndexData {
  if (c.format !== "omv-index" || c.version !== 1) throw new Error(`Unsupported model index format ${c.version}`);
  const S = c.strings;
  const props = (flat: CompactValue[]): Prop[] => {
    const out: Prop[] = [];
    for (let i = 0; i + 2 < flat.length; i += 3) {
      const v = flat[i + 1];
      const value: Value = typeof v === "number" ? S[v] : Array.isArray(v) ? v[0] : v;
      const name = S[flat[i] as number];
      const unit = flat[i + 2] as number;
      out.push(
        unit ? { name, value, unit: COMPACT_UNITS[unit - 1] ?? S[unit - 1 - COMPACT_UNITS.length] } : { name, value },
      );
    }
    return out;
  };
  const node = ([id, type, name, children]: CompactTree): TreeNode => ({
    id,
    type: S[type],
    name: S[name],
    children: children.map(node),
  });
  // sets with equal props share one array, as the TS reader's copies of a set do
  const lists = c.props.map(props);
  const sets: PropSet[] = c.sets.map(([name, kind, flags, p, via, groups]) => {
    const s: PropSet = { name: S[name], kind: COMPACT_KINDS[kind], fromType: (flags & 1) !== 0, props: lists[p] };
    if (flags & 2) s.fromGroup = true;
    if (via?.length) s.via = via.map((v) => VIAS[v]);
    if (groups) s.groups = groups;
    return s;
  });
  const elements: ElementData[] = c.elements.map((e) => ({
    id: e[0],
    cls: S[e[1]],
    name: S[e[2]],
    longName: S[e[3]],
    objectType: S[e[4]],
    typeName: S[e[5]],
    storey: e[6],
    attrs: props(e[7]),
    sets: e[8],
    psets: e[9],
    systems: e[10].map((i) => S[i]),
    systemTypes: e[11].map((i) => S[i]),
    ...(e[12] ? { layers: e[12].map((i) => S[i]) } : {}),
  }));
  const elevations: Record<number, number> = {};
  for (const [id, z] of c.elevations) elevations[id] = z;
  const hosts: ModelIndexData["hosts"] = (c.hosts ?? []).map(([e, v, h]) => [e, VIAS[v], h]);
  const groups = c.groups?.map(([name, code, type, up]) => ({ name: S[name], code: S[code], type: S[type], in: up }));
  return {
    version: 1,
    schema: c.schema,
    tree: node(c.tree),
    sets,
    elements,
    elevations,
    hosts,
    ...(c.header ? { header: c.header } : {}),
    ...(groups ? { groups } : {}),
  };
}
