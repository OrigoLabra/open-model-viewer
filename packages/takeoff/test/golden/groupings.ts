/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// However a table is grouped, its groups hold exactly the table's rows: none left out, none twice, none of another table,
// and a row without a value is in the empty group. Every column that can be grouped by, alone, with each other one under
// it, and all of them one under another.
import { type Dataset, EMPTY, type Group, groupTree, type Row } from "../../src/index.ts";

/** A table with more columns than this is not grouped by every pair of them. */
const PAIRS = 12;

/** The groupings to check of a table. */
export function groupingsOf(ds: Dataset): string[][] {
  const keys = ds.cols.filter((c) => c.groupable).map((c) => c.key);
  const pairs = keys.length <= PAIRS ? keys.flatMap((a) => keys.filter((b) => b !== a).map((b) => [a, b])) : [];
  return [...keys.map((k) => [k]), ...pairs, ...(keys.length > 2 ? [keys, [...keys].reverse()] : [])];
}

/** The lowest groups of a grouping: those that list rows. */
export const leaves = (groups: readonly Group[]): Group[] =>
  groups.flatMap((g) => (g.children.length ? leaves(g.children) : [g]));

/** `group`: what groups (the takeoff's own, unless a test checks that this catches a broken one). */
export function checkGroupings(ds: Dataset, bad: (s: string) => void, group = groupTree): void {
  const all = new Set<Row>(ds.rows);
  const ids = new Set(ds.rows.map((r) => r.id));
  if (ids.size !== ds.rows.length) bad(`${ds.id}: an element has two rows`);
  for (const keys of groupingsOf(ds)) {
    const where = `${ds.id} grouped by [${keys.join(", ")}]`;
    const seen = new Set<Row>();
    for (const g of leaves(group(ds.rows, keys, []))) {
      if (Object.keys(g.keys).length !== keys.length) bad(`${where}: ${g.path} is not grouped to the end`);
      for (const r of g.rows) {
        if (seen.has(r)) bad(`${where}: #${r.id} twice`);
        seen.add(r);
        if (!all.has(r)) bad(`${where}: #${r.id} is not of the table`);
        for (const k of keys) {
          const v = r[k];
          const empty = v == null || v === "";
          if (empty !== (g.keys[k] === EMPTY)) bad(`${where}: #${r.id}, ${k} ${JSON.stringify(v)}, is in ${g.path}`);
        }
      }
    }
    for (const r of ds.rows) if (!seen.has(r)) bad(`${where}: #${r.id} is in no group`);
  }
}
