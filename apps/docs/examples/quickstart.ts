/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Quick start shown on the docs site: IFC bytes → model index → a table of walls → CSV.
// Checked by `pnpm typecheck` and run by apps/docs/test/quickstart.test.ts – edit both together.
// #region quickstart
import { ModelIndex } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { delimited, elementsDataset, LABELS, viewOf } from "@open-model-viewer/takeoff";

export async function wallsCsv(ifc: Uint8Array): Promise<string> {
  // 1. IFClite parses the file and the reader builds the model index.
  const model = new ModelIndex(await readIndex(ifc));

  // 2. A table of the walls with the model's quantities, labels in English.
  const L = LABELS.en;
  const walls = elementsDataset(model, model.ofClass("IfcWall"), L);

  // 3. Default columns, no grouping, model order → CSV.
  const view = viewOf(walls, [], walls.hidden ?? [], []);
  return delimited(view, [], { key: null, dir: 1 }, L.csvSep, L);
}
// #endregion quickstart
