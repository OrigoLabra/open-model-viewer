/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The tree by model: the open models by file, their classes, their elements.
import { readFileSync } from "node:fs";
import { expandIndex, globalId, ModelIndex, mergeIndexes, offsetIndex } from "@open-model-viewer/core";
import { LABELS } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { buildTree, flatten, type TreeModel } from "../src/tree.ts";

const sample = expandIndex(
  JSON.parse(readFileSync(new URL("../../../test-models/native-index/omv-sample.json", import.meta.url), "utf8")),
);
const t = ((k: string) => k) as unknown as TFunction;

/** The tree by model of models of these names, every one the sample (one named "empty…" has no index). */
function tree(...names: string[]) {
  const parts = names.map((label, slot) => ({
    label,
    data: offsetIndex(label.startsWith("empty") ? { ...sample, elements: [] } : sample, slot),
  }));
  const models: TreeModel[] = names.map((name, slot) => ({ slot, name, ids: () => [globalId(slot, 999)] }));
  return buildTree(new ModelIndex(mergeIndexes(parts)), "model", t, LABELS.en, models);
}

describe("the tree by model", () => {
  it("is model › class › elements, the models by their file in the order opened, also one alone", () => {
    const rows = (roots: ReturnType<typeof tree>) => flatten(roots, new Set()).map((r) => [r.depth, r.node.label]);
    const classes = [
      [1, "Pipes"],
      [1, "Spaces"],
      [1, "Walls"],
    ];
    expect(rows(tree("b.ifc", "a.ifc"))).toEqual([[0, "b.ifc"], ...classes, [0, "a.ifc"], ...classes]);
    expect(rows(tree("only.ifc"))).toEqual([[0, "only.ifc"], ...classes]);
    const walls = tree("b.ifc", "a.ifc")[1].kids?.()[2];
    expect(walls?.count).toBe(2);
    expect(walls?.kids?.().map((n) => n.label)).toEqual(["Wall 1", "Wall 2"]);
    expect(walls?.ids().every((id) => Math.floor(id / globalId(1, 0)) === 1)).toBe(true);
  });

  it("keeps two files of the same name apart", () => {
    const [a, b] = tree("same.ifc", "same.ifc");
    expect([a.label, b.label]).toEqual(["same.ifc", "same.ifc"]);
    expect(a.key).not.toBe(b.key);
  });

  it("a model's row stands for everything the model has, also without its properties", () => {
    const [empty, full] = tree("empty.ifc", "a.ifc");
    expect([empty.label, empty.count, empty.kids]).toEqual(["empty.ifc", 0, null]);
    expect(empty.ids()).toEqual([globalId(0, 999)]);
    expect(full.ids()).toEqual([globalId(1, 999)]);
  });
});
