/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The app's tables against the oracle's: the app's own code from the model index to the table, the CSV file and the
// workbook, case by case. Nothing here calculates a figure.
import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import {
  expressIdOf,
  ModelIndex,
  type ModelIndexData,
  mergeIndexes,
  offsetIndex,
  slotOf,
} from "../../packages/core/src/index.ts";
import {
  type Agg,
  type CatalogSet,
  type ColFilter,
  catalogOf,
  type Dataset,
  delimited,
  EMPTY,
  findCopies,
  type Group,
  groupableKeys,
  groupTree,
  LABELS,
  membersOf,
  propKey,
  type Row,
  type Scope,
  setPropCols,
  tableLines,
  tableView,
  takeoffNotes,
  takeoffTables,
  totals,
  workbook,
} from "../../packages/takeoff/src/index.ts";

/** A column as the oracle names it: one of the table's own, or [scope, set, property]. */
type OracleCol = string | [Scope | "", string, string];
/** [column, figure, figure as shown]. */
type Figure = [OracleCol, number | null, string | null];

export interface OracleCase {
  why: string;
  keys: OracleCol[];
  props: [OracleCol, Agg][];
  filters: [OracleCol, ColFilter][];
  hidden: string[];
  n: number;
  members: string;
  cols: OracleCol[];
  summed: OracleCol[];
  totals: Figure[];
  /** [path, rows, their digest, sums]. */
  groups: [(string | null)[], number, string, Figure[]][];
  lines: number;
  linesHash: string;
  /** [path, cells as shown, cells]. */
  full?: [(string | null)[], string[], (string | number | null)[]][];
}

export interface OracleTable {
  ids: string[];
  /** The layers each is on, one by one. */
  layers: string[][];
  cols: Record<string, (string | number | null)[]>;
  props: [
    OracleCol,
    { num: boolean; unit: string | null; count: number; canSum: boolean; sum: boolean },
    (string | number | null)[],
  ][];
  cases: OracleCase[];
}

export type OracleResult = Record<"elements" | "rooms", OracleTable> & {
  /** What the user is told of the count: how many objects each is about. */
  notes: Record<string, number>;
};

export interface Report {
  /** Cases run per kind ("two columns", "filtered" …), and how many of them did not agree. */
  cases: Map<string, { run: number; failed: number }>;
  /** Single figures, sets of elements, cells and lists of lines compared. */
  compared: number;
  differences: string[];
  more: number;
}

const L = LABELS.en;
const KEEP = 40;
/** Figures agree when they differ by float noise only (each side keeps 12 digits). */
const near = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(1e-6, Math.abs(a), Math.abs(b));
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest();
const keyOf = (c: OracleCol) => (typeof c === "string" ? c : propKey(c[1], c[2], c[0] || undefined));
const MASK = (1n << 128n) - 1n;
const show = (x: unknown) => JSON.stringify(x);

/** The index of the open models, as the app merges them. */
export function federate(models: { name: string; data: ModelIndexData }[]): ModelIndex {
  return new ModelIndex(mergeIndexes(models.map((m, i) => ({ data: offsetIndex(m.data, i), label: m.name }))));
}

/** `boxOf`: where an element is in the world, as the app's engine meshes it (null: no geometry). */
export function compare(
  m: ModelIndex,
  names: string[],
  oracle: OracleResult,
  boxOf: (id: number) => readonly number[] | null = () => null,
): Report {
  const report: Report = { cases: new Map(), compared: 0, differences: [], more: 0 };
  let failed = false;
  let where = "";
  const differ = (what: string, ours: unknown, theirs: unknown) => {
    failed = true;
    if (report.differences.length < KEEP)
      report.differences.push(`${where}: ${what}: app ${show(ours)}, oracle ${show(theirs)}`);
    else report.more++;
  };
  const same = (what: string, ours: unknown, theirs: unknown) => {
    report.compared++;
    if (ours !== theirs) differ(what, ours, theirs);
  };
  const figure = (what: string, ours: unknown, theirs: unknown) => {
    report.compared++;
    if (ours == null && theirs == null) return;
    if (typeof ours === "number" && typeof theirs === "number" ? !near(ours, theirs) : ours !== theirs)
      differ(what, ours, theirs);
  };
  const testCase = (why: string, f: () => void) => {
    failed = false;
    f();
    const c = report.cases.get(why) ?? { run: 0, failed: 0 };
    c.run++;
    if (failed) c.failed++;
    report.cases.set(why, c);
  };

  // an element is its model, GlobalId and STEP id: GlobalIds alone may repeat
  const identity = new Map<number, string>();
  const hashes = new Map<number, bigint>();
  for (const e of m.elements()) {
    const guid = e.attrs.find((a) => a.name === "GlobalId")?.value ?? "";
    const id = `${names[slotOf(e.id)]}/${guid}/${expressIdOf(e.id)}`;
    identity.set(e.id, id);
    hashes.set(e.id, BigInt(`0x${sha(id).subarray(0, 16).toString("hex")}`));
  }
  const digest = (ids: Iterable<number>) => {
    let s = 0n;
    for (const id of ids) s += hashes.get(id) ?? 1n;
    return (s & MASK).toString(16).padStart(32, "0");
  };
  const digestRows = (rows: readonly Row[]) => digest(rows.map((r) => r.id));

  const copies = findCopies(m, boxOf);
  const tables = takeoffTables(m, L, copies);
  testCase("notes", () => {
    where = names.join("+");
    const ours = takeoffNotes(m, copies, tables, L).flatMap((n): [string, number][] => [
      [n.kind, n.count],
      ...(n.differ ? ([[`${n.kind} differ`, n.differ]] as [string, number][]) : []),
    ]);
    for (const [k, n] of ours) same(k, n, oracle.notes[k]);
    for (const k of Object.keys(oracle.notes)) if (!ours.some((x) => x[0] === k)) differ(k, undefined, oracle.notes[k]);
  });
  for (const id of ["elements", "rooms"] as const) {
    const ds = tables.find((d) => d.id === id) as Dataset;
    const want = oracle[id];
    let catalog: CatalogSet[] | undefined;
    const cat = () =>
      (catalog ??= catalogOf(
        m,
        ds.rows.map((r) => r.id),
      ));
    const at = `${names.join("+")} ${id}`;

    // ---- the rows: each element once, its cells, its properties
    const rowOf = new Map<string, Row>();
    testCase("rows and cells", () => {
      where = at;
      const ours = ds.rows.map((r) => identity.get(r.id) as string);
      for (const r of ds.rows) rowOf.set(identity.get(r.id) as string, r);
      same("rows", ours.length, want.ids.length);
      same("rows that are different elements", rowOf.size, want.ids.length);
      const theirs = new Set(want.ids);
      for (const x of ours) if (!theirs.has(x)) differ(`row ${x}`, "a row", "no row");
      for (const x of want.ids) if (!rowOf.has(x)) differ(`row ${x}`, "no row", "a row");
      const cols = ds.cols.map((c) => c.key);
      same("columns", cols.join(), want.ids.length ? Object.keys(want.cols).join() : "count");
      for (const [k, cells] of Object.entries(want.cols))
        cells.forEach((v, i) => {
          const r = rowOf.get(want.ids[i]);
          if (r) figure(`${want.ids[i]} ${k}`, r[k] === "" ? null : r[k], v);
        });
    });
    testCase("layers", () => {
      where = at;
      want.ids.forEach((x, i) => {
        const r = rowOf.get(x);
        if (r) same(`${x} layers`, show(m.get(r.id)?.layers ?? []), show(want.layers[i]));
      });
    });
    testCase("property columns", () => {
      where = at;
      const ours = new Map(cat().flatMap((s) => s.props.map((p) => [p.key, p] as const)));
      const theirs = new Set(want.props.map(([k]) => keyOf(k)));
      for (const k of ours.keys()) if (!theirs.has(k)) differ(`column ${decodeURIComponent(k)}`, "a column", "none");
      setPropCols(m, ds, [...theirs], {}, cat, L);
      for (const [k, p, cells] of want.props) {
        const c = ours.get(keyOf(k));
        const col = ds.cols.find((x) => x.key === keyOf(k));
        if (!c || !col) {
          differ(`column ${show(k)}`, "none", "a column");
          continue;
        }
        same(`${show(k)} is figures`, c.num, p.num);
        same(`${show(k)} unit`, col.unit ?? null, p.unit);
        same(`${show(k)} rows that have it`, c.count, p.count);
        same(`${show(k)} summed by default`, !!col.num && !col.noSum, p.sum);
        cells.forEach((v, i) => {
          const r = rowOf.get(want.ids[i]);
          if (r) figure(`${want.ids[i]} ${show(k)}`, r[keyOf(k)] === "" ? null : r[keyOf(k)], v);
        });
      }
      setPropCols(m, ds, [], {}, cat, L);
    });

    // ---- the cases
    for (const c of want.cases)
      testCase(c.why, () => {
        const keys = c.keys.map(keyOf);
        where = `${at} ${c.why} [${c.keys.map((k) => (typeof k === "string" ? k : k.join(":"))).join(" › ")}]${
          c.props.length ? ` ${c.props.map(([p, a]) => `${a} of ${(p as string[]).join(":")}`).join(", ")}` : ""
        }${c.filters.length ? ` filter ${show(c.filters)}` : ""}`;
        setPropCols(
          m,
          ds,
          c.props.map(([p]) => keyOf(p)),
          Object.fromEntries(c.props.map(([p, a]) => [keyOf(p), a])),
          cat,
          L,
        );
        same("grouping", groupableKeys(ds, keys).join(" "), keys.join(" "));
        const filters = Object.fromEntries(
          c.filters.map(([k, f]) => [keyOf(k), f.values ? { ...f, values: f.values.map((v) => v ?? EMPTY) } : f]),
        );
        // (a column chosen earlier keeps its place: here they are in the order the case names them)
        const order = [...ds.cols.filter((x) => !x.set).map((x) => x.key), ...c.props.map(([p]) => keyOf(p))];
        const view = tableView(ds, { order, hidden: c.hidden }, keys, filters);
        same("columns", view.cols.map((x) => x.key).join(" "), c.cols.map(keyOf).join(" "));
        const summed = view.cols.filter((x) => x.num && !x.noSum).map((x) => x.key);
        same("summed columns", summed.join(" "), c.summed.map(keyOf).join(" "));

        // every row kept, the total
        same("rows", view.rows.length, c.n);
        same("the rows' elements", digestRows(view.rows), c.members);
        const t = totals(view.rows, view.cols);
        for (const [k, v] of c.totals) figure(`total ${show(k)}`, t[keyOf(k)] ?? null, v);

        // every group: its elements, its count, its sums; each level's groups have every row once
        const ours = new Map<string, Group>();
        const walk = (gs: Group[], path: (string | null)[]) => {
          for (const g of gs) {
            const p = [...path, g.value === EMPTY ? null : g.value];
            ours.set(show(p), g);
            walk(g.children, p);
            if (g.children.length)
              same(
                `${show(p)} rows in its groups`,
                g.children.reduce((n, x) => n + x.rows.length, 0),
                g.rows.length,
              );
          }
        };
        const top = groupTree(view.rows, keys, view.cols);
        walk(top, []);
        if (keys.length)
          same(
            "rows in groups",
            top.reduce((n, g) => n + g.rows.length, 0),
            c.n,
          );
        same("groups", ours.size, c.groups.length);
        for (const [path, n, members, sums] of c.groups) {
          const p = show(path);
          const g = ours.get(p);
          if (!g) {
            differ(`group ${p}`, "none", `${n} rows`);
            continue;
          }
          same(`${p} rows`, g.rows.length, n);
          same(`${p} elements`, digestRows(g.rows), members);
          for (const [k, v] of sums) figure(`${p} ${show(k)}`, g.sums[keyOf(k)] ?? null, v);
        }

        // the lines (identical items as one) with their cells as the CSV file has them
        const csv = parseCsv(delimited(view, keys, { key: null, dir: 1 }, ",", L));
        const lines: string[] = [];
        const path: (string | null)[] = [];
        let i = 1;
        for (const l of tableLines(view, keys, { key: null, dir: 1 })) {
          if (l.group) {
            path.length = l.group.depth;
            path.push(l.group.value === EMPTY ? null : l.group.value);
          } else lines.push(show([path, digest(membersOf(l.item)), csv[i++]]));
        }
        same("lines", lines.length, c.lines);
        same("CSV lines", csv.length - 2, c.lines);
        const bytes = lines.map((l) => Buffer.from(l)).sort(Buffer.compare);
        same("the lines' elements and cells", sha(bytes.map(String).join("\n")).toString("hex"), c.linesHash);
        const last = csv[csv.length - 1];
        same("CSV total", last[0], `${L.total} (${c.n})`);
        for (const [k, , s] of c.totals) {
          const col = view.cols.findIndex((x) => x.key === keyOf(k));
          if (col > 0) same(`CSV total ${show(k)}`, last[col], s ?? "");
        }
        if (c.full) checkWorkbook(view, keys, c);
      });

    /** The workbook: its group rows, its items and its total row against the oracle's. */
    function checkWorkbook(view: Dataset, keys: string[], c: OracleCase): void {
      const rows = parseSheet(workbook(view, keys, { key: null, dir: 1 }, L));
      const groups = new Map(c.groups.map((g) => [show(g[0]), g]));
      const path: (string | null)[] = [];
      const items: [string, (string | number | null)[]][] = [];
      const colOf = (k: OracleCol) => view.cols.findIndex((x) => x.key === keyOf(k));
      const cell = (what: string, v: unknown, w: number | null) => {
        report.compared++;
        if (v == null && w == null) return;
        if (typeof v !== "number" || w == null || !near(v, w)) differ(what, v, w);
      };
      let headings = 0;
      for (const r of rows.slice(1, -1)) {
        if (!r.bold) {
          same("workbook item's level", r.level, keys.length);
          items.push([show(path), r.cells]);
          continue;
        }
        headings++;
        const label = String(r.cells[view.cols.findIndex((x) => x.key === keys[r.level])]);
        const [, value, n] = /^(.*) \((\d+)\)$/s.exec(label) ?? [];
        path.length = r.level;
        path.push(value === L.empty ? null : value);
        const g = groups.get(show(path));
        if (!g) {
          differ(`workbook group ${show(path)}`, label, "none");
          continue;
        }
        same(`workbook ${show(path)} rows`, Number(n), g[1]);
        for (const [k, v] of g[3]) cell(`workbook ${show(path)} ${show(k)}`, r.cells[colOf(k)], v);
      }
      same("workbook group rows", headings, c.groups.length);
      const order = (a: [string, (string | number | null)[]], b: typeof a) => {
        const text = (x: typeof a) => show([x[0], x[1].map((v) => (typeof v === "number" ? 0 : (v ?? null)))]);
        const [s, t] = [text(a), text(b)];
        if (s !== t) return s < t ? -1 : 1;
        for (let i = 0; i < a[1].length; i++) {
          const [x, y] = [a[1][i], b[1][i]];
          if (typeof x === "number" && typeof y === "number" && !near(x, y)) return x - y;
        }
        return 0;
      };
      items.sort(order);
      const theirs = (c.full ?? [])
        .map(([p, , raw]): [string, (string | number | null)[]] => [show(p), raw])
        .sort(order);
      same("workbook items", items.length, theirs.length);
      theirs.forEach(([p, raw], i) => {
        same(`workbook item ${i}'s group`, items[i]?.[0], p);
        raw.forEach((v, k) => {
          const o = items[i]?.[1][k] ?? null;
          if (typeof v === "number") cell(`workbook item ${i} ${view.cols[k].key}`, o, v);
          else same(`workbook item ${i} ${view.cols[k].key}`, o ?? "", v ?? "");
        });
      });
      const last = rows[rows.length - 1].cells;
      same("workbook total", last[0], `${L.total} (${c.n})`);
      for (const [k, v] of c.totals) if (colOf(k) > 0) cell(`workbook total ${show(k)}`, last[colOf(k)] ?? null, v);
    }
  }
  return report;
}

/** RFC 4180: quoted fields, "" inside them, CRLF between lines. */
function parseCsv(s: string): string[][] {
  const rows: string[][] = [[]];
  let i = 0;
  while (i <= s.length) {
    let field = "";
    if (s[i] === '"') {
      for (i++; i < s.length; i++) {
        if (s[i] !== '"') field += s[i];
        else if (s[i + 1] === '"') field += s[i++];
        else break;
      }
      i++;
    } else while (i < s.length && s[i] !== "," && !s.startsWith("\r\n", i)) field += s[i++];
    rows[rows.length - 1].push(field);
    if (s[i] === ",") i++;
    else if (s.startsWith("\r\n", i)) {
      rows.push([]);
      i += 2;
    } else break;
  }
  return rows;
}

interface SheetLine {
  level: number;
  bold: boolean;
  cells: (string | number | null)[];
}

const unescapeXml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[e as "amp"]);

function parseSheet(file: Uint8Array): SheetLine[] {
  const xml = strFromU8(unzipSync(file)["xl/worksheets/sheet1.xml"]);
  const styles = strFromU8(unzipSync(file)["xl/styles.xml"]);
  const fonts = [...(styles.match(/<cellXfs[\s\S]*<\/cellXfs>/)?.[0] ?? "").matchAll(/<xf [^>]*fontId="(\d+)"/g)];
  const out: SheetLine[] = [];
  for (const [, attrs, body] of xml.matchAll(/<row ([^>]*)>([\s\S]*?)<\/row>/g)) {
    const line: SheetLine = { level: Number(/outlineLevel="(\d+)"/.exec(attrs)?.[1] ?? 0), bold: false, cells: [] };
    for (const [, ref, rest, inner] of body.matchAll(/<c r="([A-Z]+)\d+"([^>]*)>([\s\S]*?)<\/c>/g)) {
      let col = 0;
      for (const ch of ref) col = col * 26 + ch.charCodeAt(0) - 64;
      const s = Number(/ s="(\d+)"/.exec(rest)?.[1] ?? 0);
      if (fonts[s]?.[1] === "1") line.bold = true;
      const t = /<t[^>]*>([\s\S]*)<\/t>/.exec(inner);
      line.cells[col - 1] = t ? unescapeXml(t[1]) : Number(/<v>([^<]*)<\/v>/.exec(inner)?.[1]);
    }
    out.push(line);
  }
  return out;
}
