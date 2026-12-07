/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What must hold for any model, whatever reads it: every element once, as many elements as the STEP text has
// instances, groups that add up to the total, exports with the table's sums, views and merges that neither lose nor
// double a row, a column for every property. Returns the violations as text (none: an empty list).
import { type ModelIndex, SPATIAL, type TreeNode } from "@open-model-viewer/core";
import { strFromU8, unzipSync } from "fflate";
import {
  type Agg,
  type CatalogProp,
  type Col,
  catalogOf,
  type Dataset,
  delimited,
  EMPTY,
  elementsDataset,
  type Filters,
  fillProp,
  filterDataset,
  type Group,
  groupTree,
  LABELS,
  type Labels,
  membersOf,
  propCol,
  type Row,
  roomsDataset,
  sums,
  tableLines,
  viewOf,
  workbook,
} from "../../src/index.ts";
import { checkGroupings } from "./groupings.ts";
import { stepCounts } from "./summary.ts";

export interface InvariantOptions {
  /** The model's STEP text: element counts are checked against it. */
  step?: string;
  /** Classes (upper case) whose every instance belongs in the spatial tree. */
  placed?: (type: string) => boolean;
  /** Groupings to check (default: a few typical ones). */
  groupings?: string[][];
}

const L: Labels = LABELS.fi;
const NO_SORT = { key: null, dir: 1 } as const;
/** Two sums of the same figures in a different order differ by float noise only. */
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

export function checkInvariants(m: ModelIndex, opts: InvariantOptions = {}): string[] {
  const out: string[] = [];
  const bad = (s: string) => out.length < 200 && out.push(s);

  // ---- every element once: in the index, in the tree, and the two the same ----
  const ids = new Set<number>();
  for (const e of m.elements()) {
    if (ids.has(e.id)) bad(`element #${e.id} is in the index twice`);
    ids.add(e.id);
  }
  const inTree = new Set<number>();
  const walk = (n: TreeNode) => {
    for (const c of n.children) {
      if (inTree.has(c.id)) bad(`#${c.id} is in the tree twice`);
      inTree.add(c.id);
      walk(c);
    }
  };
  walk(m.tree);
  for (const id of ids) if (!inTree.has(id)) bad(`element #${id} is not in the tree`);
  for (const id of inTree) if (!ids.has(id)) bad(`tree node #${id} has no element`);
  for (const e of m.elements())
    for (const i of [...e.sets, ...e.psets]) if (!m.data.sets[i]) bad(`element #${e.id} refers to a missing set ${i}`);
  // ---- no duplicates: a set, system or group the model relates to an element twice is the element's once ----
  const twice = (xs: readonly unknown[]) => xs.find((x, i) => xs.indexOf(x) !== i);
  for (const e of m.elements()) {
    for (const [what, xs] of [
      ["set", e.sets],
      ["property set", e.psets],
      ["system", e.systems],
      ["system type", e.systemTypes],
    ] as const) {
      const d = twice(xs);
      if (d !== undefined) bad(`element #${e.id} has ${what} ${JSON.stringify(d)} twice`);
    }
    for (const i of e.psets) if (!e.sets.includes(i)) bad(`element #${e.id}: property set ${i} not among its sets`);
  }
  if (out.length) return out; // the tables would read a broken index

  // ---- as many elements per class as the STEP text has instances ----
  if (opts.step) {
    const counts = stepCounts(opts.step);
    const byClass = new Map<string, number>();
    for (const e of m.elements()) byClass.set(e.cls.toUpperCase(), (byClass.get(e.cls.toUpperCase()) ?? 0) + 1);
    const classes = new Set(byClass.keys());
    for (const t of Object.keys(counts)) if (opts.placed?.(t)) classes.add(t);
    for (const c of classes)
      if ((byClass.get(c) ?? 0) !== (counts[c] ?? 0))
        bad(`${c}: ${byClass.get(c) ?? 0} elements, ${counts[c] ?? 0} instances in the STEP text`);
  }

  // ---- the tables ----
  const building = m
    .elements()
    .filter((e) => !SPATIAL.has(e.cls))
    .map((e) => e.id);
  const items = elementsDataset(m, building, L);
  const rooms = roomsDataset(m, L);
  if (items.rows.length !== building.length)
    bad(`elements table: ${items.rows.length} rows, ${building.length} elements`);
  if (new Set(items.rows.map((r) => r.id)).size !== items.rows.length) bad("elements table has a row twice");
  if (rooms.rows.length !== m.ofClass("IfcSpace").length) bad("rooms table: not one row per space");

  // a filter by class gives exactly that class's rows
  for (const [cls, of] of m.classes()) {
    if (SPATIAL.has(cls)) continue;
    const ds = elementsDataset(m, of, L);
    if (ds.rows.length !== of.length || ds.rows.some((r, i) => r.id !== of[i]))
      bad(`elements of ${cls}: ${ds.rows.length} rows, ${of.length} elements`);
  }

  for (const ds of [items, rooms]) checkGroupings(ds, bad);
  for (const ds of [items, rooms]) checkTable(ds, opts.groupings, bad);
  for (const ds of [items, rooms]) checkFilters(ds, opts.groupings, bad);

  // ---- the user's choice: the model's figures (FI_Geometria's Pituus, a diameter …) summed, or values grouped by:
  // the same sums in groups, merged rows, the total and the exports; a value where all rows share it ----
  for (const agg of ["sum", "value"] as const) {
    const { ds, keys } = withFigureColumns(m, building, agg);
    if (!keys.length) continue;
    const groupings = agg === "value" ? [[keys[0]], ["cls", keys[0]], ["storey", ...keys.slice(0, 2)]] : undefined;
    if (agg === "value") checkGroupings(ds, bad);
    checkTable({ ...ds, id: `elements with ${keys.length} property figures as ${agg}` }, groupings, bad);
  }

  // ---- a column for every property, filled for every element that has a value ----
  checkColumns(m, building, bad);
  return out;
}

/** The elements table with the model's figure properties as columns (a sample of them in a large model). */
function withFigureColumns(m: ModelIndex, ids: number[], agg: Agg): { ds: Dataset; keys: string[] } {
  const ds = elementsDataset(m, ids, L);
  // the element's own figures (what others say of it is never summed: display coverage checks that)
  const figures = catalogOf(m, ids)
    .filter((s) => !s.via)
    .flatMap((s) => s.props.filter((p) => p.num).map((p) => ({ set: s.name, p })));
  const every = Math.max(1, Math.ceil(figures.length / 12));
  const keys: string[] = [];
  for (let i = 0; i < figures.length; i += every) {
    const c = propCol(figures[i].set, figures[i].p, agg);
    fillProp(m, ds.rows, c, L);
    ds.cols.push(c);
    keys.push(c.key);
  }
  return { ds, keys };
}

/** Groups, merges, views and exports of one table add up to the table's own total. */
type Bad = (s: string) => void;

function checkTable(ds: Dataset, groupings: string[][] | undefined, bad: Bad): void {
  const name = ds.id;
  const n = ds.rows.length;
  const total = sums(ds.rows, ds.cols);
  if (ds.cols.some((c) => c.key === "count") && n && total.count !== n)
    bad(`${name}: count sums to ${total.count}, ${n} rows`);
  const groupable = ds.cols.filter((c) => c.groupable).map((c) => c.key);
  const sets = (groupings ?? [["cls"], ["storey"], ["systemType", "system"], ["storey", "cls", "type"], ["name"]])
    .map((k) => k.filter((x) => groupable.includes(x)))
    .filter((k) => k.length);
  for (const keys of [[], ...sets]) {
    const where = `${name} grouped by [${keys.join(", ")}]`;
    // groups: each row in exactly one leaf; a group's sums are its children's and its rows'
    const tree = groupTree(ds.rows, keys, ds.cols);
    const leafRows: number[] = [];
    const visit = (g: Group) => {
      const s = sums(g.rows, ds.cols);
      for (const [k, v] of Object.entries(g.sums))
        if (!(v == null ? s[k] == null : s[k] != null && close(v, s[k] as number))) bad(`${where}: ${g.path} ${k}`);
      // a value column: the group shows the value all its rows share, else nothing
      for (const c of ds.cols)
        if (c.num && c.noSum && g.same[c.key] !== shared(g.rows, c.key))
          bad(`${where}: ${g.path} ${c.key} shows ${g.same[c.key]}, its rows share ${shared(g.rows, c.key)}`);
      if (g.children.length) {
        const kids = g.children.reduce((a, c) => a + c.rows.length, 0);
        if (kids !== g.rows.length) bad(`${where}: ${g.path} has ${g.rows.length} rows, its groups ${kids}`);
        for (const [k, v] of Object.entries(g.sums)) {
          const sub = g.children.reduce((a, c) => a + (c.sums[k] ?? 0), 0);
          if (v != null && !close(v, sub)) bad(`${where}: ${g.path} ${k} ${v} ≠ its groups' ${sub}`);
        }
        g.children.forEach(visit);
      } else for (const r of g.rows) leafRows.push(r.id);
    };
    tree.forEach(visit);
    if (keys.length) {
      if (leafRows.length !== n || new Set(leafRows).size !== n)
        bad(`${where}: groups hold ${leafRows.length} rows of ${n}`);
      for (const [k, v] of Object.entries(total)) {
        const g = tree.reduce((a, t) => a + (t.sums[k] ?? 0), 0);
        if (v != null && !close(v, g)) bad(`${where}: ${k} total ${v} ≠ groups ${g}`);
      }
    }
    // the table's lines: merged items stand for every row once
    for (const hidden of [[], ...(ds.merge ?? []).map((k) => [k])]) {
      const view = viewOf(ds, [], hidden, keys);
      const members: number[] = [];
      const lineSums: Record<string, number> = {};
      for (const l of tableLines(view, keys, NO_SORT)) {
        if (!l.item) continue;
        members.push(...membersOf(l.item));
        for (const c of view.cols)
          if (c.num && !c.noSum && typeof l.item[c.key] === "number")
            lineSums[c.key] = (lineSums[c.key] ?? 0) + (l.item[c.key] as number);
      }
      const vw = `${where}${hidden.length ? `, ${hidden[0]} hidden` : ""}`;
      if (members.length !== n || new Set(members).size !== n)
        bad(`${vw}: the lines stand for ${members.length} of ${n} rows`);
      for (const [k, v] of Object.entries(total))
        if (v != null && !close(v, lineSums[k] ?? 0)) bad(`${vw}: lines' ${k} ${lineSums[k]} ≠ total ${v}`);
    }
    checkCsv(ds, keys, total, where, bad);
    checkXlsx(ds, keys, total, where, bad);
  }
}

/** Filters made from the table's own columns (nothing named): its most common value, the upper half of a figure, the
 *  empty cells of a column that has some, and these together. */
export function sampleFilters(ds: Dataset): Filters[] {
  const out: Filters[] = [];
  const text = ds.cols.filter((c) => !c.num && c.groupable);
  const counts = (k: string) => {
    const by = new Map<string, number>();
    for (const r of ds.rows) {
      const v = r[k] == null || r[k] === "" ? EMPTY : String(r[k]);
      by.set(v, (by.get(v) ?? 0) + 1);
    }
    return [...by].sort((a, b) => b[1] - a[1]);
  };
  const common = text.map((c) => ({ c, by: counts(c.key) })).find((x) => x.by.length > 1);
  const value: Filters | null = common ? { [common.c.key]: { values: [common.by[0][0]] } } : null;
  const fig = ds.cols.find((c) => c.num && !c.noSum && c.key !== "count");
  let range: Filters | null = null;
  if (fig) {
    const vs = ds.rows
      .map((r) => r[fig.key])
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    if (vs.length) range = { [fig.key]: { min: vs[Math.floor(vs.length / 2)] } };
  }
  const gaps = text.find((c) => ds.rows.some((r) => r[c.key] == null || r[c.key] === ""));
  const empty: Filters | null = gaps ? { [gaps.key]: { empty: "empty" } } : null;
  const filled: Filters | null = gaps ? { [gaps.key]: { empty: "filled" } } : null;
  for (const f of [value, range, empty, filled]) if (f) out.push(f);
  if (value && range) out.push({ ...value, ...range });
  if (common && common.by.length > 2) out.push({ [common.c.key]: { values: [common.by[1][0], common.by[2][0]] } });
  out.push({ [ds.cols[0].key]: { values: ["\u0001 no such value"] } });
  return out;
}

/** Filtered: exactly the rows the filters keep (counted here apart from the filter code), and the filtered table's
 *  groups, merges and exports add up to its total as the whole table's do. */
function checkFilters(ds: Dataset, groupings: string[][] | undefined, bad: Bad): void {
  for (const f of sampleFilters(ds)) {
    const where = `${ds.id} filtered by ${JSON.stringify(f).replace(/\\u0000/g, "")}`;
    const keep = (r: Dataset["rows"][number]) =>
      Object.entries(f).every(([k, x]) => {
        const v = r[k];
        const empty = v == null || v === "";
        if (x.empty === "empty") return empty;
        if (x.empty === "filled" && empty) return false;
        if (x.values?.length && !x.values.includes(empty ? EMPTY : String(v))) return false;
        if (x.min != null || x.max != null) {
          if (typeof v !== "number") return false;
          const s = asShown(v, ds.cols.find((c) => c.key === k)?.digits ?? 2);
          if ((x.min != null && s < x.min) || (x.max != null && s > x.max)) return false;
        }
        return true;
      });
    const want = ds.rows.filter(keep);
    const got = filterDataset(ds, f);
    if (got.rows.length !== want.length || got.rows.some((r, i) => r !== want[i]))
      bad(`${where}: ${got.rows.length} rows, ${want.length} pass the filter`);
    // the filtered total is the sum of the filtered rows
    const t = sums(got.rows, ds.cols);
    for (const c of ds.cols) {
      if (!c.num || c.noSum) continue;
      let s: number | null = null;
      for (const r of want) if (typeof r[c.key] === "number") s = (s ?? 0) + (r[c.key] as number);
      const v = t[c.key];
      if (!(v == null ? s == null : s != null && close(v, s))) bad(`${where}: total ${c.key} ${v} ≠ its rows' ${s}`);
    }
    checkTable({ ...got, id: where }, groupings, bad);
  }
}

/** The number every row has in a column, else null (counted independently of the takeoff). */
function shared(rows: readonly Row[], key: string): number | null {
  const vs = new Set(rows.map((r) => r[key]));
  const [v] = vs;
  return vs.size === 1 && typeof v === "number" ? v : null;
}

/** A figure as the table shows it: its column's decimals, below 1 at least three significant digits. */
const asShown = (v: number, digits: number) => {
  const small = { maximumSignificantDigits: 3, roundingPriority: "morePrecision" };
  return Number(
    new Intl.NumberFormat("en", {
      maximumFractionDigits: digits,
      useGrouping: false,
      ...(Math.abs(v) < 1 && Math.abs(v) >= 1e-12 ? small : {}),
    }).format(v),
  );
};

/** The CSV's total line is the table's total; its lines add up to it (within their rounding). */
function checkCsv(ds: Dataset, keys: string[], total: Record<string, number | null>, where: string, bad: Bad): void {
  const sep = ";";
  const lines = delimited(ds, keys, NO_SORT, sep, L).split("\r\n");
  const parse = (s: string) => (s === "" ? null : Number(s.replace(L.decimal, ".")));
  const body = lines.slice(1, -1).map((l) => splitCsv(l, sep));
  const last = splitCsv(lines[lines.length - 1], sep);
  if (last[0] !== `${L.total} (${ds.rows.length})`) bad(`${where}: CSV total line "${last[0]}"`);
  ds.cols.forEach((c, i) => {
    if (c.num && c.noSum && i > 0) {
      const v = shared(ds.rows, c.key);
      const want = v == null ? null : asShown(v, c.digits ?? 2);
      if (parse(last[i]) !== want) bad(`${where}: CSV total ${c.key} ${last[i]} ≠ the rows' shared value ${v}`);
    }
    if (!c.num || c.noSum || i === 0) return;
    const t = total[c.key];
    const shown = parse(last[i]);
    const want = t == null ? null : asShown(t, c.digits ?? 2);
    if (shown !== want) bad(`${where}: CSV total ${c.key} ${shown} ≠ ${want}`);
    const sum = body.reduce((a, r) => a + (parse(r[i]) ?? 0), 0);
    // each line is rounded to the column's digits
    const tol = body.length * 0.5 * 10 ** -(c.digits ?? 2) + 1e-9;
    if (t != null && Math.abs(sum - t) > tol) bad(`${where}: CSV lines' ${c.key} ${sum} ≠ total ${t}`);
  });
}
function splitCsv(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** The workbook's total row is the table's total; its item rows and its top groups add up to it. */
function checkXlsx(ds: Dataset, keys: string[], total: Record<string, number | null>, where: string, bad: Bad): void {
  const xml = strFromU8(unzipSync(workbook(ds, keys, NO_SORT, L))["xl/worksheets/sheet1.xml"]);
  const rows = [...xml.matchAll(/<row r="(\d+)"( outlineLevel="(\d+)")?>(.*?)<\/row>/g)].map((m) => ({
    level: Number(m[3] ?? 0),
    cells: new Map(
      [
        ...m[4].matchAll(
          /<c r="([A-Z]+)\d+"( t="inlineStr")?(?: s="(\d+)")?>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g,
        ),
      ].map((c) => [c[1], { bold: c[3] === "1" || Number(c[3]) >= 17, num: c[4] != null ? Number(c[4]) : null }]),
    ),
  }));
  const col = (i: number) => {
    let s = "";
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const body = rows.slice(1, -1);
  const last = rows[rows.length - 1];
  const boldRow = (r: (typeof rows)[number]) => [...r.cells.values()].some((c) => c.bold);
  const r12 = (v: number) => Number(v.toPrecision(12));
  ds.cols.forEach((c: Col, i) => {
    if (c.num && c.noSum && i > 0) {
      const v = shared(ds.rows, c.key);
      const shown = last?.cells.get(col(i))?.num ?? null;
      if ((v == null ? null : r12(v)) !== shown) bad(`${where}: workbook total ${c.key} ${shown} ≠ shared value ${v}`);
    }
    if (!c.num || c.noSum || i === 0) return;
    const t = total[c.key];
    const shown = last?.cells.get(col(i))?.num ?? null;
    if ((t == null ? null : r12(t)) !== shown) bad(`${where}: workbook total ${c.key} ${shown} ≠ ${t}`);
    const items = body.filter((r) => !boldRow(r)).reduce((a, r) => a + (r.cells.get(col(i))?.num ?? 0), 0);
    const tol = body.length * 1e-6 + 1e-9;
    if (t != null && Math.abs(items - t) > tol) bad(`${where}: workbook items' ${c.key} ${items} ≠ total ${t}`);
    if (keys.length) {
      const top = body
        .filter((r) => boldRow(r) && r.level === 0)
        .reduce((a, r) => a + (r.cells.get(col(i))?.num ?? 0), 0);
      if (t != null && Math.abs(top - t) > tol) bad(`${where}: workbook groups' ${c.key} ${top} ≠ total ${t}`);
    }
  });
}

/** Every property an element has is a column, and the column holds its value (its own sets; the hosts' and the
 *  systems above's: display coverage). */
function checkColumns(m: ModelIndex, ids: number[], bad: Bad): void {
  const cols = new Map<string, { set: string; prop: CatalogProp }>();
  for (const s of catalogOf(m, ids))
    if (!s.via) for (const p of s.props) cols.set(`${s.name}\u0001${p.name}`, { set: s.name, prop: p });
  // independently: per element each set name and property once, and whether any set of that name gives it a value
  const has = new Map<string, number>();
  const filled = new Map<string, number>();
  for (const id of ids) {
    const seen = new Set<string>();
    const val = new Set<string>();
    for (const s of m.allSets(id))
      for (const p of s.props) {
        if (!p.name || s.via) continue;
        const k = `${s.name}\u0001${p.name}`;
        if (!seen.has(k)) has.set(k, (has.get(k) ?? 0) + 1);
        seen.add(k);
        if (p.value != null && p.value !== "" && !val.has(k)) {
          val.add(k);
          filled.set(k, (filled.get(k) ?? 0) + 1);
        }
      }
  }
  for (const [k, n] of has) {
    const c = cols.get(k);
    const label = k.replace("\u0001", " › ");
    if (!c) bad(`no column for ${label} (${n} elements have it)`);
    else if (c.prop.count !== n) bad(`column ${label}: the catalog counts ${c.prop.count} elements, ${n} have it`);
  }
  // fill the columns (a sample of them in a large model) and count the values
  const ds = elementsDataset(m, ids, L);
  const all = [...cols.values()];
  const every = Math.max(1, Math.floor(all.length / 300));
  for (let i = 0; i < all.length; i += every) {
    const col = propCol(all[i].set, all[i].prop);
    fillProp(m, ds.rows, col, L);
    const got = ds.rows.filter((r) => r[col.key] != null).length;
    const want = filled.get(`${all[i].set}\u0001${col.label}`) ?? 0;
    // a figure column leaves out a value that is not a number
    if (col.num ? got > want : got !== want)
      bad(`column ${all[i].set} › ${col.label}: ${got} values, ${want} elements have one`);
  }
}
