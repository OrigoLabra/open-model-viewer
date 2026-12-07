/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The same part more than once in the open models, and what the user is told about it. A part is counted once where it
// is surely the same: its GlobalId, its class and its place. A GlobalId alone is not enough: programs give it to copies
// that are other parts (a linked model placed twice).
import { type ModelIndex, SPATIAL, slotOf, type TreeNode } from "@open-model-viewer/core";
import type { Labels } from "./labels.ts";
import { type Dataset, elementsDataset, roomsDataset } from "./tables.ts";

/** A box in the world, in metres: min x, y, z, max x, y, z. */
export type Box = readonly number[];

export interface Copies {
  /** The part that is counted → its copies, which are not. */
  of: ReadonlyMap<number, readonly number[]>;
  /** A copy → the part that is counted. */
  counted: ReadonlyMap<number, number>;
  /** Parts that have their GlobalId in common, all counted: in different places, and not surely the same or not. */
  apart: readonly number[];
  unsure: readonly number[];
}

export const NO_COPIES: Copies = { of: new Map(), counted: new Map(), apart: [], unsure: [] };

/** Boxes this near each other (metres) are the same: a millimetre, and what rounding makes of one. */
const NEAR = 0.001001;
const near = (a: Box, b: Box) => a.every((v, i) => Math.abs(v - b[i]) <= NEAR);

const isPart = (cls: string) => !SPATIAL.has(cls) || cls === "IfcSpace";

/**
 * The copies among the models' elements and rooms. `boxOf`: the box around an element's geometry in the world, null
 * for one without, and for one whose coordinates are not known to a millimetre. A whole without geometry is where its
 * parts are. The part counted is the one with the smallest id: of the model opened first.
 */
export function findCopies(m: ModelIndex, boxOf: (id: number) => Box | null): Copies {
  const first = new Map<string, number>();
  const several = new Map<string, number[]>();
  for (const e of m.elements()) {
    if (!isPart(e.cls)) continue;
    const guid = e.attrs.find((a) => a.name === "GlobalId")?.value;
    if (typeof guid !== "string" || !guid) continue;
    const f = first.get(guid);
    if (f == null) first.set(guid, e.id);
    else {
      const ids = several.get(guid);
      if (ids) ids.push(e.id);
      else several.set(guid, [f, e.id]);
    }
  }
  if (!several.size) return NO_COPIES;

  let nodes: Map<number, TreeNode> | undefined;
  const place = (id: number): Box | null => {
    const own = boxOf(id);
    if (own) return own;
    if (!nodes) {
      const all = new Map<number, TreeNode>();
      const walk = (n: TreeNode) => {
        all.set(n.id, n);
        n.children.forEach(walk);
      };
      walk(m.tree);
      nodes = all;
    }
    let out: number[] | null = null;
    const join = (n: TreeNode) => {
      const b = boxOf(n.id);
      if (b) out = out ? out.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i]))) : [...b];
      n.children.forEach(join);
    };
    nodes.get(id)?.children.forEach(join);
    return out;
  };

  const of = new Map<number, number[]>();
  const counted = new Map<number, number>();
  const apart: number[] = [];
  const unsure: number[] = [];
  for (const ids of several.values()) {
    const parts: { cls: string; box: Box | null; ids: number[] }[] = [];
    for (const id of ids.sort((a, b) => a - b)) {
      const cls = m.cls(id);
      const box = place(id);
      const same = box && parts.find((p) => p.cls === cls && p.box && near(p.box, box));
      if (same) same.ids.push(id);
      else parts.push({ cls, box, ids: [id] });
    }
    for (const { ids } of parts) {
      const [id, ...copies] = ids;
      if (copies.length) of.set(id, copies);
      for (const c of copies) counted.set(c, id);
    }
    if (parts.length < 2) continue;
    const known = parts.every((p) => p.box && p.cls === parts[0].cls);
    (known ? apart : unsure).push(...parts.map((p) => p.ids[0]));
  }
  return { of, counted, apart, unsure };
}

/** One thing to tell of how the models' parts were counted. */
export interface Note {
  /**
   * - models, model: parts in several models, or several times in one, counted once
   * - apart, unsure: parts with a GlobalId in common, all counted: in different places, or not surely the same
   * - wholes: wholes that have a figure in the same column as their parts
   */
  kind: "models" | "model" | "apart" | "unsure" | "wholes";
  count: number;
  /** models, model: how many of them have other figures in their copies. */
  differ?: number;
  /** The elements it is about. */
  ids: number[];
}

/** What to tell of the open models' tables; nothing: an empty list. */
export function takeoffNotes(m: ModelIndex, copies: Copies, tables: readonly Dataset[], L: Labels): Note[] {
  const out: Note[] = [];
  const several = (id: number) => (copies.of.get(id) ?? []).some((c) => slotOf(c) !== slotOf(id));
  const other = new Set(differing(m, copies, L));
  for (const kind of ["models", "model"] as const) {
    const once = [...copies.of.keys()].filter((id) => several(id) === (kind === "models"));
    if (!once.length) continue;
    const differ = once.filter((id) => other.has(id)).length;
    const ids = once.flatMap((id) => [id, ...(copies.of.get(id) ?? [])]);
    out.push({ kind, count: once.length, ...(differ ? { differ } : {}), ids });
  }
  for (const kind of ["apart", "unsure"] as const) {
    const parts = copies[kind];
    const ids = parts.flatMap((id) => [id, ...(copies.of.get(id) ?? [])]);
    if (parts.length) out.push({ kind, count: parts.length, ids });
  }
  const { wholes, parts } = wholesAndParts(m, copies, tables);
  if (wholes.length) out.push({ kind: "wholes", count: wholes.length, ids: [...new Set([...wholes, ...parts])] });
  return out;
}

/** The wholes that have a figure in the same column of a table as a part of theirs, and those parts. */
export function wholesAndParts(
  m: ModelIndex,
  copies: Copies,
  tables: readonly Dataset[],
): { wholes: number[]; parts: number[] } {
  const wholes = new Set<number>();
  const parts = new Set<number>();
  for (const d of tables) {
    const cols = d.cols.filter((c) => c.num && !c.noSum && !c.set && c.key !== "count");
    const rows = new Map(d.rows.map((r) => [r.id, r]));
    for (const r of d.rows) {
      const seen = new Set([r.id]);
      // what it is a part of, and what that is, to any depth
      for (const id of seen)
        for (const [via, above] of m.hosts(id)) {
          if (via !== "aggregates" || seen.has(above)) continue;
          seen.add(above);
          const whole = copies.counted.get(above) ?? above;
          const w = rows.get(whole);
          if (!w || whole === r.id || !cols.some((c) => r[c.key] != null && w[c.key] != null)) continue;
          wholes.add(whole);
          parts.add(r.id);
        }
    }
  }
  return { wholes: [...wholes], parts: [...parts] };
}

/** The parts counted once whose copies have other figures: in the tables' columns, or in their quantity sets. */
function differing(m: ModelIndex, copies: Copies, L: Labels): number[] {
  const figures = (ids: readonly number[]) => {
    const rooms = ids.filter((id) => m.cls(id) === "IfcSpace");
    const tables = [
      roomsDataset(m, L, rooms),
      elementsDataset(
        m,
        ids.filter((id) => m.cls(id) !== "IfcSpace"),
        L,
      ),
    ];
    const out = new Map<number, Map<string, number>>();
    for (const d of tables)
      for (const r of d.rows) {
        const own = new Map<string, number>();
        for (const c of d.cols) if (c.num && typeof r[c.key] === "number") own.set(c.key, r[c.key] as number);
        for (const s of m.propertySets(r.id))
          if (s.kind === "qto" && !s.fromGroup)
            for (const p of s.props)
              if (typeof p.value === "number") own.set([s.name, s.fromType, p.name, p.unit].join("\u0001"), p.value);
        out.set(r.id, own);
      }
    return out;
  };
  const all = figures([...copies.of].flatMap(([id, others]) => [id, ...others]));
  const same = (a?: Map<string, number>, b?: Map<string, number>) =>
    a?.size === b?.size &&
    [...(a ?? [])].every(([k, v]) => {
      const w = b?.get(k);
      return w != null && Math.abs(v - w) <= 1e-9 * Math.max(Math.abs(v), Math.abs(w));
    });
  return [...copies.of].flatMap(([id, others]) => (others.every((c) => same(all.get(id), all.get(c))) ? [] : [id]));
}
