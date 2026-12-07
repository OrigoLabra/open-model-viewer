/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The table as text (CSV, the clipboard) and as an Excel workbook, as it is shown: grouped, merged, sorted.
import { shown } from "./figures.ts";
import { EMPTY, type Group, type Sort, tableLines, totals } from "./grouping.ts";
import { type Labels, unitLabel } from "./labels.ts";
import type { Cell, Col, Dataset } from "./tables.ts";
import { type SheetRow, xlsx } from "./xlsx.ts";

const plain = (v: Cell, c: Col, L: Labels) =>
  v == null || v === "" ? "" : typeof v === "number" ? shown(v, c.digits ?? 2).replace(".", L.decimal) : String(v);

/** A column's heading: its set (for a property column, and whose it is when not the element's), its name and its
 *  unit. */
export const heading = (c: Col, L: Labels) =>
  `${c.set && c.set !== "Attributes" ? `${c.set}${c.via ? ` (${L.via[c.via]})` : ""}: ` : ""}${c.label}${c.unit ? ` ${unitLabel(L, c.unit)}` : ""}`;

const groupValue = (v: string, L: Labels) => (v === EMPTY ? L.empty : v);

/** The table's items as text (identical items as one line with their count and sums; the grouped columns are in every
 *  line). `sep`: the language's CSV separator, or "\t" for the clipboard. */
export function delimited(ds: Dataset, keys: readonly string[], sort: Sort, sep: string, L: Labels): string {
  const q = (s: string) => (s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [ds.cols.map((c) => q(heading(c, L))).join(sep)];
  for (const l of tableLines(ds, keys, sort))
    if (l.item) lines.push(ds.cols.map((c) => q(plain(l.item[c.key], c, L))).join(sep));
  const t = totals(ds.rows, ds.cols);
  lines.push(
    ds.cols
      .map((c, i) => (i === 0 ? q(`${L.total} (${ds.rows.length})`) : c.key in t ? q(plain(t[c.key], c, L)) : ""))
      .join(sep),
  );
  return lines.join("\r\n");
}

/** A group's cells: its keys' values, the text or value every row shares, the sums. */
function groupCell(g: Group, c: Col, L: Labels): Cell {
  if (c.key in g.keys) return g.keys[c.key] === EMPTY ? L.empty : g.keys[c.key];
  if (c.num && !c.noSum) return g.sums[c.key] ?? null;
  return g.same[c.key] ?? null;
}

/** Excel workbook of the table as shown: groups as bold rows with their sums and Excel's own outline (fold with
 *  + / −), under them the items (identical items as one row with their count and sums). */
export function workbook(ds: Dataset, keys: readonly string[], sort: Sort, L: Labels): Uint8Array {
  const out: SheetRow[] = [];
  for (const l of tableLines(ds, keys, sort)) {
    if (l.group) {
      const g = l.group;
      out.push({
        cells: ds.cols.map((c) =>
          c.key === g.key ? `${groupValue(g.value, L)} (${g.rows.length})` : groupCell(g, c, L),
        ),
        bold: true,
        level: g.depth,
      });
    } else
      out.push({ cells: ds.cols.map((c) => (l.item[c.key] === "" ? null : (l.item[c.key] ?? null))), level: l.depth });
  }
  const t = totals(ds.rows, ds.cols);
  out.push({
    cells: ds.cols.map((c, i) => (i === 0 ? `${L.total} (${ds.rows.length})` : (t[c.key] ?? null))),
    bold: true,
  });
  return xlsx(
    ds.label || L.sheet,
    ds.cols.map((c) => heading(c, L)),
    out,
    { filter: !keys.length, digits: ds.cols.map((c) => c.digits) },
  );
}
