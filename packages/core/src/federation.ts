/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Several models open together: every model gets a slot, and an element's id across models is
// slot × ID_STRIDE + its express id. Slot 0 keeps the express ids as they are, so one open model looks exactly as
// before. The models' indexes are merged into one ModelIndexData that the panels and the takeoff use unchanged.
import type { ModelIndexData, TreeNode } from "./types.ts";

/** Room for express ids up to 2^28 (about 268 million, far above the largest IFC files) per model. */
export const ID_STRIDE = 2 ** 28;

export const globalId = (slot: number, expressId: number): number => slot * ID_STRIDE + expressId;
export const slotOf = (id: number): number => Math.floor(id / ID_STRIDE);
export const expressIdOf = (id: number): number => id % ID_STRIDE;

/** The id of the merged tree's root when more than one model is open (not an element of any model). */
export const FEDERATION_ROOT = -1;

/** A model's index with every id moved to its slot. */
export function offsetIndex(data: ModelIndexData, slot: number): ModelIndexData {
  if (slot === 0) return data;
  const o = slot * ID_STRIDE;
  const tree = (n: TreeNode): TreeNode => ({ ...n, id: n.id + o, children: n.children.map(tree) });
  const elevations: Record<number, number> = {};
  for (const [k, v] of Object.entries(data.elevations)) elevations[Number(k) + o] = v;
  return {
    ...data,
    tree: tree(data.tree),
    elements: data.elements.map((e) => ({ ...e, id: e.id + o, storey: e.storey == null ? null : e.storey + o })),
    elevations,
    ...(data.hosts ? { hosts: data.hosts.map(([e, v, h]) => [e + o, v, h + o] as [number, typeof v, number]) } : {}),
  };
}

export interface FederatedPart {
  /** The model's index with its ids already in its slot (offsetIndex). */
  data: ModelIndexData;
  /** Shown as the model's top node in the tree (its file name). */
  label: string;
}

/**
 * One index of all open models. One model: its own index. Several: a root (id FEDERATION_ROOT) with each model's
 * project under it, named after its file; the sets are concatenated and the elements' set indexes moved to match.
 */
export function mergeIndexes(parts: readonly FederatedPart[]): ModelIndexData {
  if (parts.length === 1) return parts[0].data;
  const sets: ModelIndexData["sets"] = [];
  const elements: ModelIndexData["elements"] = [];
  const elevations: ModelIndexData["elevations"] = {};
  const children: TreeNode[] = [];
  const hosts: NonNullable<ModelIndexData["hosts"]> = [];
  const groups: NonNullable<ModelIndexData["groups"]> = [];
  const schemas = new Set<string>();
  for (const { data, label } of parts) {
    const base = sets.length;
    const first = groups.length;
    const moved = (of: number[]) => of.map((i) => i + first);
    for (const s of data.sets) sets.push(first && s.groups ? { ...s, groups: moved(s.groups) } : s);
    for (const g of data.groups ?? []) groups.push(first ? { ...g, in: moved(g.in) } : g);
    for (const e of data.elements)
      elements.push(base ? { ...e, sets: e.sets.map((i) => i + base), psets: e.psets.map((i) => i + base) } : e);
    Object.assign(elevations, data.elevations);
    for (const h of data.hosts ?? []) hosts.push(h);
    children.push({ ...data.tree, name: label || data.tree.name });
    schemas.add(data.schema);
  }
  return {
    version: 1,
    schema: [...schemas].join(" + "),
    tree: { id: FEDERATION_ROOT, type: "IfcProject", name: "", children },
    sets,
    elements,
    elevations,
    hosts,
    groups,
  };
}
