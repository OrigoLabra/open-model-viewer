/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The structure tree in five ways: the location hierarchy, or by storey, by type, by system type or by model. Nodes are
// built when their parent is first opened (large models have tens of thousands of elements) and each node's elements are
// collected once, when first needed.
import { FEDERATION_ROOT, type ModelIndex, SPATIAL, slotOf, type TreeNode } from "@open-model-viewer/core";
import { classLabel, compareText, type Labels } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import type { SessionRow } from "./session.ts";
import type { TreeMode } from "./store.ts";

export interface TNode {
  key: string;
  label: string;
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

/** A storey as the tree by storey and the storeys menu show it. */
export interface Storey {
  /** Its name; "" for the elements without a storey. */
  key: string;
  ids: number[];
}

/** The elements the grouped trees list: not the spatial containers, the spaces where asked for. */
export function treeElements(m: ModelIndex, spaces: boolean): number[] {
  const listed = (cls: string) => !SPATIAL.has(cls) || (spaces && cls === "IfcSpace");
  return m
    .elements()
    .filter((e) => listed(e.cls))
    .map((e) => e.id);
}

/** These elements by storey, from the top down: storeys of the same name are one, over the models too. Last those
 *  without a storey. */
export function byStorey(m: ModelIndex, ids: Iterable<number>): Storey[] {
  const out = new Map<string, Storey & { elevation: number }>();
  const keys = new Map<number, string>();
  for (const id of ids) {
    const st = m.storeyOf(id);
    let key = st == null ? "" : keys.get(st);
    if (st != null && key == null) keys.set(st, (key = m.name(st) || m.get(st)?.longName || `#${st}`));
    key ??= "";
    let s = out.get(key);
    if (!s) out.set(key, (s = { key, ids: [], elevation: (st != null && m.elevation(st)) || 0 }));
    s.ids.push(id);
  }
  return [...out.values()]
    .sort((a, b) => +!a.key - +!b.key || b.elevation - a.elevation || compareText(a.key, b.key))
    .map(({ key, ids }) => ({ key, ids }));
}

function below(n: TreeNode, out: number[] = []): number[] {
  out.push(n.id);
  for (const c of n.children) below(c, out);
  return out;
}

export function buildTree(
  m: ModelIndex,
  mode: TreeMode,
  t: TFunction,
  L: Labels,
  models: readonly TreeModel[],
): TNode[] {
  if (mode !== "spatial") return groupedTree(m, mode, t, L, models);
  // several models: each model's project at the top, named after its file
  const roots = m.tree.id === FEDERATION_ROOT ? m.tree.children : [m.tree];
  return roots.map((n) => spatialNode(n, 0, t, L));
}

function spatialNode(n: TreeNode, depth: number, t: TFunction, L: Labels): TNode {
  const key = `n:${n.id}`;
  const kids = n.children.length
    ? once(() => {
        const out: TNode[] = [];
        const rest: TreeNode[] = [];
        for (const c of n.children) SPATIAL.has(c.type) ? out.push(spatialNode(c, depth + 1, t, L)) : rest.push(c);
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
          out.push({
            key: `${key}:${cls}`,
            label,
            sub: label !== cls ? cls : undefined,
            count: items.length,
            ids: once(() => items.flatMap((c) => below(c))),
            open0: false,
            kids: once(() =>
              [...items]
                .sort((a, b) => compareText(a.name, b.name))
                .map((c) => (c.children.length ? spatialNode(c, depth + 2, t, L) : leaf(`e:${c.id}`, c.id, c.name, t))),
            ),
          });
        }
        return out;
      })
    : null;
  return {
    key,
    id: n.id,
    label: n.name || t("common.unnamed"),
    sub: n.type.replace(/^Ifc/, ""),
    ids: once(() => below(n)),
    kids,
    open0: depth < 4 && n.type !== "IfcSpace" && SPATIAL.has(n.type),
  };
}

const leaf = (key: string, id: number, name: string, t: TFunction): TNode => ({
  key,
  id,
  label: name || t("common.unnamed"),
  ids: () => [id],
  kids: null,
  open0: false,
});

/** Two levels of groups over the model's elements, the elements under the second. */
function groupedTree(
  m: ModelIndex,
  mode: Exclude<TreeMode, "spatial">,
  t: TFunction,
  L: Labels,
  models: readonly TreeModel[],
): TNode[] {
  const ids = treeElements(m, mode === "storey" || mode === "model");
  const cls = (id: number) => classLabel(L, m.cls(id));
  const storeys = mode === "storey" ? byStorey(m, ids) : [];
  const storeyOf = new Map(storeys.flatMap((s) => s.ids.map((id) => [id, s.key || t("tree.noStorey")] as const)));
  const typeOf = (id: number) => {
    const e = m.get(id);
    return e?.typeName || e?.objectType || t("tree.noType");
  };
  const [first, second, empty]: [(id: number) => string[], (id: number) => string, string] =
    mode === "storey"
      ? [(id) => [storeyOf.get(id) ?? ""], cls, ""]
      : mode === "type"
        ? [(id) => [cls(id)], typeOf, ""]
        : mode === "model"
          ? [(id) => [String(slotOf(id))], cls, ""]
          : [
              (id) => {
                const s = m.get(id)?.systemTypes ?? [];
                return s.length ? s : [t("tree.noSystem")];
              },
              cls,
              t("tree.noSystem"),
            ];
  const tree = new Map<string, Map<string, number[]>>();
  // by model the top groups are the open models by their slot (two files may have the same name), in their order
  const bySlot = new Map(mode === "model" ? models.map((x) => [String(x.slot), x]) : []);
  for (const slot of bySlot.keys()) tree.set(slot, new Map());
  const place = mode === "storey" ? storeys.map((s) => s.key || t("tree.noStorey")) : [...bySlot.keys()];
  for (const id of ids) {
    const b = second(id);
    for (const a of first(id)) {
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
  const tops = [...tree].sort((a, b) => order(a[0], b[0]));
  const name = (id: number) => m.name(id) || m.get(id)?.typeName || "";
  return tops.map(([a, sub]) => {
    const model = bySlot.get(a);
    const all = once(() => model?.ids() ?? [...sub.values()].flat());
    return {
      key: `g:${a}`,
      label: model?.name ?? a,
      count: [...sub.values()].reduce((s, x) => s + x.length, 0),
      ids: all,
      open0: tops.length <= 6,
      kids: sub.size
        ? once(() =>
            [...sub]
              .sort((x, y) => compareText(x[0], y[0]))
              .map(([b, items]) => ({
                key: `g:${a}\u0001${b}`,
                label: b,
                count: items.length,
                ids: () => items,
                open0: false,
                kids: once(() =>
                  [...items]
                    .sort((x, y) => compareText(name(x), name(y)))
                    // an element of several systems has a row in each
                    .map((id) => leaf(`g:${a}\u0001${b}\u0001${id}`, id, name(id), t)),
                ),
              })),
          )
        : null,
    };
  });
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
