/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// From an open model (or several, merged) to the table as shown: the one path the app and the takeoff oracle
// (tools/takeoff-oracle) both take.
import { type ModelIndex, SPATIAL } from "@open-model-viewer/core";
import { type Copies, NO_COPIES } from "./copies.ts";
import { type Filters, filterRows } from "./filters.ts";
import type { Labels } from "./labels.ts";
import { type Dataset, elementsDataset, type Row, roomsDataset, viewOf } from "./tables.ts";

/** The elements table's elements: everything in the model's structure but the spatial structure itself; of copies of
 *  one part, the one that is counted. */
export const takeoffElements = (m: ModelIndex, copies: Copies = NO_COPIES): number[] =>
  m
    .elements()
    .filter((e) => !SPATIAL.has(e.cls) && !copies.counted.has(e.id))
    .map((e) => e.id);

/** The model's tables: rooms and elements. */
export const takeoffTables = (
  m: ModelIndex,
  L: Labels,
  copies: Copies = NO_COPIES,
  elements: readonly number[] = takeoffElements(m, copies),
): Dataset[] => [
  roomsDataset(
    m,
    L,
    m.ofClass("IfcSpace").filter((id) => !copies.counted.has(id)),
  ),
  elementsDataset(m, elements, L),
];

/** The keys of a grouping the table can group by now (a column it has, not a summed one). */
export const groupableKeys = (ds: Dataset, keys: readonly string[]): string[] =>
  keys.filter((k) => ds.cols.some((c) => c.key === k && c.groupable));

/** The table as shown: the chosen columns in their order (grouped columns always), the rows its filters keep (every
 *  column's filter, a hidden one's too), before grouping and merging. The same rows array when no filter is on. */
export function tableView(
  ds: Dataset,
  prefs: { order: string[]; hidden: string[] },
  keys: string[],
  filters?: Filters,
): Dataset {
  return { ...viewOf(ds, prefs.order, prefs.hidden, keys), rows: filterRows(ds.rows, ds.cols, filters) as Row[] };
}
