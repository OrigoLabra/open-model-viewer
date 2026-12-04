/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What this project's pipeline makes of a model, as a GoldenInput: the model index (as the IFClite reader or any
// other engine fills it) and the takeoff's tables over it, the same way the app builds them.
import { type ModelIndex, SPATIAL, type TreeNode } from "@open-model-viewer/core";
import { elementsDataset, LABELS, roomsDataset } from "../../src/index.ts";
import type { GoldenElement, GoldenInput } from "./summary.ts";

export function inputFromIndex(m: ModelIndex): GoldenInput {
  const elements: GoldenElement[] = [];
  const walk = (n: TreeNode) => {
    for (const c of n.children) {
      const e = m.get(c.id);
      const sets = m.allSets(c.id);
      elements.push({
        id: c.id,
        cls: e?.cls ?? c.type,
        globalId: String(e?.attrs.find((a) => a.name === "GlobalId")?.value ?? ""),
        name: e?.name ?? "",
        storey: e?.storey ?? null,
        systems: e?.systems ?? [],
        systemTypes: e?.systemTypes ?? [],
        sets,
      });
      walk(c);
    }
  };
  walk(m.tree);
  // the elements table over every building element, as the app builds it
  const ids = m
    .elements()
    .filter((e) => !SPATIAL.has(e.cls))
    .map((e) => e.id);
  return {
    schema: m.schema,
    tree: m.tree,
    elements,
    elevations: m.data.elevations,
    rooms: roomsDataset(m, LABELS.fi).rows,
    items: elementsDataset(m, ids, LABELS.fi).rows,
  };
}
