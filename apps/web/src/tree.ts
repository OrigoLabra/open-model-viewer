/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The structure tree in seven ways: the location hierarchy, or by storey, class and type, material, system type, layer or
// model. Above the groups one row stands for everything in the tree.
// Nodes are built when their parent is first opened (large models have tens of thousands of elements) and each node's
// elements are collected once, when first needed. A search narrows what the nodes are built from, not the nodes.
import { FEDERATION_ROOT, type ModelIndex, SPATIAL, slotOf, type TreeNode } from "@open-model-viewer/core";
import { classLabel, compareText, type Labels } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import { elevationText } from "./format.ts";
import type { SessionRow } from "./session.ts";
import type { TreeMode } from "./store.ts";

export interface TNode {
  key: string;
  label: string;
  /** A storey's elevation, right after its name. */
  elevation?: string;
  /** Small text after the label: the IFC class, or nothing. */
  sub?: string;
  /** Shown as a count badge (groups). */
  count?: number;
  /** An element or spatial container: selecting it selects this one (and its inspector shows it). */
  id?: number;
  /** Its elements: itself and everything under it. */
  ids: () => number[];
  kids: (() => TNode[]) | null;
  /** Open before the user folds or unfolds it. */
  open0: boolean;
}

/** The key of the top row. */
export const TOP = "all";

/** The one row above these, for everything in them: named after the model, or for all the models. */
function top(m: ModelIndex, t: TFunction, under: TNode[], of?: { count: number; ids?: readonly number[] }): TNode[] {
  if (!under.length) return [];
  const name = m.tree.id === FEDERATION_ROOT ? t("tree.allModels") : m.tree.name || t("common.unnamed");
  return [
    {
      key: TOP,
      label: name,
      count: of?.count,
      ids: once(() => (of?.ids ? [...of.ids] : [...new Set(under.flatMap((n) => n.ids()))])),
      kids: () => under,
      open0: true,
    },
  ];
}

export interface Tree {
  roots: TNode[];
  /**
   * The rows that match, with the rows above them: elements by their name or type, groups and containers by their name
   * or class, letter case ignored. A row stands for what is left under it.
   * - A class, type, material, system or layer that matches, or an element with parts, comes whole and folded.
   * - A place (model, building, storey, space …) does so only when nothing in it matches: its name must not hide the
   *   matches in it.
   */
  find: (text: string) => TNode[];
}

/** An open model as the tree shows it: its file's name, and every element it has. */
export interface TreeModel {
  slot: number;
  name: string;
  ids: () => number[];
}

const once = <T>(f: () => T): (() => T) => {
  let v: T | undefined;
  let done = false;
  return () => {
    if (!done) {
      v = f();
      done = true;
    }
    return v as T;
  };
};

/** A storey as the tree by storey shows it, and as the section cuts at it. */
export interface Storey {
  /** Its name; "" for the elements without a storey. */
  key: string;
  ids: number[];
  /** In metres; null when the storeys of this name are at different elevations, or none is given. */
  elevation: number | null;
}

/** The elements the grouped trees list: not the spatial containers, the spaces where asked for. */
export function treeElements(m: ModelIndex, spaces: boolean): number[] {
  const listed = (cls: string) => !SPATIAL.has(cls) || (spaces && cls === "IfcSpace");
  return m
    .elements()
    .filter((e) => listed(e.cls))
    .map((e) => e.id);
}

const cm = (metres: number) => Math.round(metres * 100);

/** These elements by storey, from the top down: storeys of the same name are one, over the models too. Last those
 *  without a storey. */
export function byStorey(m: ModelIndex, ids: Iterable<number>): Storey[] {
  // at: the place in the order, from the first storey of the name
  const out = new Map<string, Storey & { at: number }>();
  const keys = new Map<number, string>();
  for (const id of ids) {
    const st = m.storeyOf(id);
    let key = st == null ? "" : keys.get(st);
    const seen = key != null;
    if (st != null && key == null) keys.set(st, (key = m.name(st) || m.get(st)?.longName || `#${st}`));
    key ??= "";
    const elevation = st == null ? null : m.elevation(st);
    let s = out.get(key);
    if (!s) out.set(key, (s = { key, ids: [], elevation, at: elevation ?? 0 }));
    // another storey of the name: at the same centimetre, or none is told
    else if (!seen && (elevation == null || s.elevation == null || cm(elevation) !== cm(s.elevation)))
      s.elevation = null;
    s.ids.push(id);
  }
  return [...out.values()]
    .sort((a, b) => +!a.key - +!b.key || b.at - a.at || compareText(a.key, b.key))
    .map(({ at: _, ...s }) => s);
}

/**
 * The materials of each set of the index that gives some: their names, as the reader writes several of them into one
 * value ("Concrete / Wool").
 */
function materialSets(m: ModelIndex): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const [i, set] of m.data.sets.entries()) {
    if (set.kind !== "material") continue;
    const value = set.props.find((p) => p.name === "Material")?.value;
    const names = String(value ?? "")
      .split(" / ")
      .map((x) => x.trim())
      .filter(Boolean);
    if (names.length) out.set(i, [...new Set(names)]);
  }
  return out;
}

/** Why the tree cannot be grouped so (a locale key): the open models have nothing for it. */
export type NoMode = `tree.off.${"storey" | "type" | "material" | "system" | "layer" | "model"}`;
export function noMode(m: ModelIndex, mode: TreeMode, models: number): NoMode | null {
  const some = (ok: (id: number) => unknown, spaces = false) => treeElements(m, spaces).some(ok);
  switch (mode) {
    case "spatial":
      return null;
    case "storey":
      return some((id) => m.storeyOf(id) != null, true) ? null : "tree.off.storey";
    case "type":
      return some(() => true, true) ? null : "tree.off.type";
    case "material": {
      const sets = materialSets(m);
      return sets.size && some((id) => m.get(id)?.sets.some((i) => sets.has(i))) ? null : "tree.off.material";
    }
    case "system":
      return some((id) => m.get(id)?.systemTypes.length) ? null : "tree.off.system";
    case "layer":
      return some((id) => m.get(id)?.layers?.length) ? null : "tree.off.layer";
    case "model":
      return models > 1 ? null : "tree.off.model";
  }
}

function below(n: TreeNode, out: number[] = []): number[] {
  out.push(n.id);
  for (const c of n.children) below(c, out);
  return out;
}

/** Above this many matching elements their groups stay folded: a list of thousands is no answer, and it is slow. */
const OPEN_HITS = 1000;

interface Query {
  /** Whether a text matches. */
  test: (s: string) => boolean;
  /** Whether an element matches: its name, or its type. */
  element: (id: number) => boolean;
  /** An element's type where that is why it matches: shown on its row. */
  why: (id: number) => string | undefined;
}

const typeName = (m: ModelIndex, id: number) => {
  const e = m.get(id);
  return e?.typeName || e?.objectType || "";
};

/** A GlobalId as IFC writes it: 22 characters of its own base 64. */
const GUID = /^[0-9A-Za-z_$]{22}$/;

function query(m: ModelIndex, text: string): Query {
  const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "iu");
  const test = (s: string) => re.test(s);
  const type = (id: number) => typeName(m, id);
  // a GlobalId pasted in finds its element, letter case as it is (in a GlobalId "a" and "A" are not the same)
  const guid = GUID.test(text) ? text : null;
  const isGuid = (id: number) => guid != null && m.get(id)?.attrs.find((a) => a.name === "GlobalId")?.value === guid;
  return {
    test,
    element: (id) => test(m.name(id)) || test(type(id)) || isGuid(id),
    why: (id) => {
      if (test(m.name(id))) return undefined;
      return guid != null && !test(type(id)) && isGuid(id) ? guid : type(id);
    },
  };
}

export function buildTree(m: ModelIndex, mode: TreeMode, t: TFunction, L: Labels, models: readonly TreeModel[]): Tree {
  return mode === "spatial" ? spatialTree(m, t, L) : groupedTree(m, mode, t, L, models);
}

/** What a search left of the location hierarchy. */
interface Found {
  q: Query;
  /** The nodes that have only some of their children left. */
  cut: Set<TreeNode>;
  /** The elements that match one by one, not with their class or with what they are part of. */
  hits: number;
}

function spatialTree(m: ModelIndex, t: TFunction, L: Labels): Tree {
  // several models: each model's project, named after its file, under the row of them all
  const several = m.tree.id === FEDERATION_ROOT;
  const roots = several ? m.tree.children : [m.tree];
  const build = (ns: TreeNode[], found?: Found) => {
    const nodes = ns.map((n) => spatialNode(n, 0, { m, t, L, found }));
    return several ? top(m, t, nodes) : nodes;
  };
  const clsHit = (q: Query, cls: string) => q.test(classLabel(L, cls)) || q.test(cls);
  const narrow = (n: TreeNode, f: Found): TreeNode | null => {
    const place = SPATIAL.has(n.type);
    const hit = place ? f.q.test(n.name) || clsHit(f.q, n.type) : f.q.element(n.id);
    if (hit && !place) {
      f.hits++;
      return n;
    }
    const children = n.children.flatMap((c) =>
      !SPATIAL.has(c.type) && clsHit(f.q, c.type) ? c : (narrow(c, f) ?? []),
    );
    if (!children.length) return hit ? n : null;
    const cut = { ...n, children };
    f.cut.add(cut);
    return cut;
  };
  return {
    roots: build(roots),
    find: (text) => {
      const found: Found = { q: query(m, text), cut: new Set(), hits: 0 };
      return build(
        roots.flatMap((n) => narrow(n, found) ?? []),
        found,
      );
    },
  };
}

function spatialNode(
  n: TreeNode,
  depth: number,
  ctx: { m: ModelIndex; t: TFunction; L: Labels; found?: Found },
): TNode {
  const { m, t, L, found } = ctx;
  const key = `n:${n.id}`;
  const cut = found?.cut.has(n);
  const kids = n.children.length
    ? once(() => {
        const out: TNode[] = [];
        const rest: TreeNode[] = [];
        for (const c of n.children) SPATIAL.has(c.type) ? out.push(spatialNode(c, depth + 1, ctx)) : rest.push(c);
        // the elements of a container by class: a group per class, its elements when the group opens
        const byCls = new Map<string, TreeNode[]>();
        for (const c of rest) {
          let a = byCls.get(c.type);
          if (!a) byCls.set(c.type, (a = []));
          a.push(c);
        }
        const groups = [...byCls]
          .map(([cls, items]) => ({ cls, items, label: classLabel(L, cls) }))
          .sort((a, b) => compareText(a.label, b.label));
        for (const { cls, items, label } of groups) {
          const some = !!found && !!cut && !found.q.test(label) && !found.q.test(cls);
          out.push({
            key: `${key}:${cls}`,
            label,
            sub: label !== cls ? cls : undefined,
            count: items.length,
            ids: once(() => items.flatMap((c) => below(c))),
            open0: some && found.hits <= OPEN_HITS,
            kids: once(() =>
              [...items]
                .sort((a, b) => compareText(a.name, b.name))
                .map((c) =>
                  c.children.length
                    ? spatialNode(c, depth + 2, ctx)
                    : leaf(`e:${c.id}`, c.id, c.name, t, some ? found.q.why(c.id) : undefined),
                ),
            ),
          });
        }
        return out;
      })
    : null;
  const elevation = n.type === "IfcBuildingStorey" ? m.elevation(n.id) : null;
  return {
    key,
    id: n.id,
    label: n.name || t("common.unnamed"),
    elevation: elevation != null ? elevationText(elevation, L) : undefined,
    sub: n.type.replace(/^Ifc/, ""),
    ids: once(() => below(n)),
    kids,
    open0: found ? !!cut : depth < 4 && n.type !== "IfcSpace" && SPATIAL.has(n.type),
  };
}

const leaf = (key: string, id: number, name: string, t: TFunction, sub = ""): TNode => ({
  key,
  id,
  label: name || t("common.unnamed"),
  sub: sub === name ? undefined : sub || undefined,
  ids: () => [id],
  kids: null,
  open0: false,
});

/** A group of a grouped tree: its name, and the elements of its groups by their name. */
interface TopGroup {
  key: string;
  label: string;
  elevation?: string;
  sub: Map<string, number[]>;
  ids: () => number[];
}

/** Two levels of groups over the model's elements, the elements under the second. */
function groupedTree(
  m: ModelIndex,
  mode: Exclude<TreeMode, "spatial">,
  t: TFunction,
  L: Labels,
  models: readonly TreeModel[],
): Tree {
  const ids = treeElements(m, mode === "storey" || mode === "type" || mode === "model");
  const cls = (id: number) => classLabel(L, m.cls(id));
  const storeys = new Map(
    (mode === "storey" ? byStorey(m, ids) : []).map((s) => [s.key || t("tree.noStorey"), s] as const),
  );
  const storeyOf = new Map([...storeys].flatMap(([k, s]) => s.ids.map((id) => [id, k] as const)));
  const materials = mode === "material" ? materialSets(m) : new Map<number, string[]>();
  // the groups an element is in (several systems, materials or layers: a row in each), the group in each, and the name
  // of the group of those in none
  const or = (xs: string[], none: string) => (xs.length ? [...new Set(xs)] : [none]);
  const none = { material: "tree.noMaterial", system: "tree.noSystem", layer: "tree.noLayer" } as const;
  const empty = mode in none ? t(none[mode as keyof typeof none]) : "";
  const tops: Record<typeof mode, (id: number) => string[]> = {
    storey: (id) => [storeyOf.get(id) ?? ""],
    type: (id) => [cls(id)],
    material: (id) =>
      or(
        (m.get(id)?.sets ?? []).flatMap((i) => materials.get(i) ?? []),
        empty,
      ),
    system: (id) => or(m.get(id)?.systemTypes ?? [], empty),
    layer: (id) => or(m.get(id)?.layers ?? [], empty),
    model: (id) => [String(slotOf(id))],
  };
  const second = mode === "type" ? (id: number) => typeName(m, id) || t("tree.noType") : cls;
  const tree = new Map<string, Map<string, number[]>>();
  // by model the top groups are the open models by their slot (two files may have the same name), in their order
  const bySlot = new Map(mode === "model" ? models.map((x) => [String(x.slot), x]) : []);
  for (const slot of bySlot.keys()) tree.set(slot, new Map());
  const place = [...storeys.keys(), ...bySlot.keys()];
  for (const id of ids) {
    const b = second(id);
    for (const a of tops[mode](id)) {
      let sub = tree.get(a);
      if (!sub) tree.set(a, (sub = new Map()));
      let list = sub.get(b);
      if (!list) sub.set(b, (list = []));
      list.push(id);
    }
  }
  // the models and the storeys in their own order, the empty group last
  const order = (x: string, y: string) =>
    place.indexOf(x) - place.indexOf(y) || (x === empty ? 1 : y === empty ? -1 : 0) || compareText(x, y);
  const groups: TopGroup[] = [...tree]
    .sort((a, b) => order(a[0], b[0]))
    .map(([key, sub]) => {
      const model = bySlot.get(key);
      const at = storeys.get(key)?.elevation;
      return {
        key,
        label: model?.name ?? key,
        elevation: at != null ? elevationText(at, L) : undefined,
        sub,
        ids: model?.ids ?? (() => [...sub.values()].flat()),
      };
    });
  const name = (id: number) => m.name(id) || m.get(id)?.typeName || "";
  const node = (g: TopGroup, open0: boolean, open: (b: string) => boolean, q?: Query): TNode => ({
    key: `g:${g.key}`,
    label: g.label,
    elevation: g.elevation,
    count: [...g.sub.values()].reduce((s, x) => s + x.length, 0),
    ids: once(g.ids),
    open0,
    kids: g.sub.size
      ? once(() =>
          [...g.sub]
            .sort((x, y) => compareText(x[0], y[0]))
            .map(([b, items]) => ({
              key: `g:${g.key}\u0001${b}`,
              label: b,
              count: items.length,
              ids: () => items,
              open0: open(b),
              kids: once(() =>
                [...items]
                  .sort((x, y) => compareText(name(x), name(y)))
                  // an element of several systems, materials or layers has a row in each
                  .map((id) =>
                    leaf(`g:${g.key}\u0001${b}\u0001${id}`, id, name(id), t, q && !q.test(b) ? q.why(id) : undefined),
                  ),
              ),
            })),
        )
      : null,
  });
  return {
    roots: top(
      m,
      t,
      groups.map((g) => node(g, groups.length <= 6, () => false)),
      // a model's row stands for more than its listed elements
      { count: ids.length, ids: mode === "model" ? undefined : ids },
    ),
    find: (text) => {
      const q = query(m, text);
      let hits = 0;
      const found: { g: TopGroup; whole: boolean }[] = [];
      for (const g of groups) {
        const hit = q.test(g.label);
        const sub = new Map<string, number[]>();
        if (!hit || place.length)
          for (const [b, items] of g.sub) {
            const whole = q.test(b);
            const left = whole ? items : items.filter(q.element);
            if (left.length) sub.set(b, left);
            if (!whole) hits += left.length;
          }
        if (sub.size) found.push({ g: { ...g, sub, ids: () => [...sub.values()].flat() }, whole: false });
        else if (hit) found.push({ g, whole: true });
      }
      const nodes = found.map(({ g, whole }) =>
        whole ? node(g, false, () => false) : node(g, true, (b) => hits <= OPEN_HITS && !q.test(b), q),
      );
      // an element in several groups once
      const listed = new Set(found.flatMap(({ g }) => [...g.sub.values()].flat()));
      return top(m, t, nodes, { count: listed.size });
    },
  };
}

export interface TRow {
  node: TNode;
  depth: number;
  open: boolean;
}

/** The rows shown: every node whose parents are open. `toggled`: nodes the user opened or folded. */
export function flatten(roots: TNode[], toggled: ReadonlySet<string>): TRow[] {
  const out: TRow[] = [];
  const walk = (ns: TNode[], depth: number) => {
    for (const node of ns) {
      const open = !!node.kids && node.open0 !== toggled.has(node.key);
      out.push({ node, depth, open });
      if (open && node.kids) walk(node.kids(), depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}

/** A row of the tree as the selection sees it. */
export const treePick = ({ node, depth, open }: TRow): SessionRow => ({
  key: node.key,
  depth,
  open,
  own: node.id != null ? [node.id] : [],
  ids: node.ids,
  alone: node.kids ? { title: node.label } : undefined,
});
