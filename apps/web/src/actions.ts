/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What the program does when it is asked in words: arguments in, a short text out. Each does what the buttons do,
// through the session, so it shows on the screen and the figures are the table's own: nothing is calculated here.
// An AI assistant calls these (mcp.ts); nothing here knows who does. The arguments are described in crates/mcp/tools.json.
import {
  aggOf,
  type Col,
  type ColFilter,
  classLabel,
  type Dataset,
  fillProp,
  filterKind,
  filterRows,
  type Group,
  heading,
  LABELS,
  type Labels,
  propCol,
  type Row,
  shown,
  tableLines,
  totals,
  valueCounts,
} from "@open-model-viewer/takeoff";
import { valueText } from "./format.ts";
import { setName, t } from "./i18n/index.ts";
import { notesOf, noteText } from "./notes.ts";
import { SPACE, session } from "./session.ts";
import { setUi, type TableScope, ui } from "./store.ts";
import { tableFile } from "./table-file.ts";

/** What the actions need of the program around the page. */
export interface Shell {
  /** The window on the screen, the open models with their geometry (the program can run without a window). */
  reveal(): Promise<void>;
  /** Waits until the model asked for is open; its error if it is not. */
  open(args: Args): Promise<void>;
  /** Saves a file in Downloads, never over another one; its path. */
  save(name: string, data: Uint8Array): Promise<string>;
}

export type Args = Record<string, unknown>;
export type Action = (args: Args) => Promise<string>;

/** It cannot be done: the message says why, and what can. */
export class Refused extends Error {}

const MAX_GROUPS = 50;
// an element of a Finnish building services model has some 70: its own, its type's, its system's and its groups'
const MAX_PROPERTIES = 120;
const MAX_VALUES = 8;
const MAX_NAMES = 60;
const MAX_TEXT = 160;

// ---------- words ----------

const labels = (): Labels => LABELS[ui().lang];
const fold = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/** A text of the model as one short line: it is data, and must not look like anything else. */
function line(s: string): string {
  const one = s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return one.length > MAX_TEXT ? `${one.slice(0, MAX_TEXT)}…` : one;
}

const list = (names: readonly string[], max = MAX_NAMES) =>
  names.slice(0, max).map(line).join(", ") + (names.length > max ? ` … (${names.length})` : "");

const strings = (x: unknown): string[] =>
  (Array.isArray(x) ? x : x == null ? [] : [x]).map((v) => String(v).trim()).filter(Boolean);

const distinct = (rows: readonly Row[], key: string): string[] => valueCounts(rows, key).values.map((v) => v.value);

/** The first number in a name: the 2 of "2. krs" and of "Level 02", the −1 of "Level -1". */
const numberIn = (s: string): number | null => {
  const n = s.match(/(?:(?<!\w)-)?\d+/);
  return n ? Number(n[0]) : null;
};

/** The ones of `have` that are meant: of exactly that name, or (`byNumber`) with the same number, or with the text in
 *  their name. `names`: what each is called. */
function match(
  what: string,
  asked: string,
  have: readonly string[],
  names: (x: string) => string[] = (x) => [x],
  byNumber = false,
): string[] {
  const a = fold(asked);
  const called = (ok: (name: string) => boolean) => have.filter((x) => names(x).some((n) => ok(fold(n))));
  const n = byNumber ? numberIn(a) : null;
  for (const hit of [
    called((x) => x === a),
    n == null ? [] : have.filter((x) => numberIn(x) === n),
    n == null ? called((x) => x.includes(a)) : [],
  ])
    if (hit.length) return hit;
  throw new Refused(`No ${what} "${line(asked)}" in the model. It has: ${list(have) || "none"}`);
}

// ---------- which elements ----------

const ROOMS = new Set(["ifcspace", "space", "spaces", "room", "rooms", "tila", "tilat", "huone", "huoneet"]);

function needModel(): void {
  if (session.index) return;
  throw new Refused(ui().progress ? "The model is still opening." : "No model is open. Use open_model.");
}

function dataset(id: string): Dataset {
  const d = session.datasets.find((x) => x.id === id);
  if (!d) throw new Refused("No model is open. Use open_model.");
  return d;
}

/** The table the question is about. */
function tableOf(a: Args): Dataset {
  needModel();
  const classes = strings(a.classes);
  const rooms = a.table === "rooms" || (classes.length > 0 && classes.every((c) => ROOMS.has(fold(c))));
  return dataset(rooms ? "rooms" : "elements");
}

/** A column by its name in either language, or a property of the model as one. */
function column(d: Dataset, asked: string): Col {
  const a = fold(asked);
  const is = (...names: (string | undefined)[]) => names.some((n) => n != null && fold(n) === a);
  const own = d.cols.find((c) => !c.set && is(c.key, c.label, LABELS.fi.cols[c.key], LABELS.en.cols[c.key]));
  if (own) return own;
  const all = session.catalog(d).flatMap((s) => s.props.map((p) => ({ s, p })));
  // the element's own before its hosts', then the one most elements have
  const best = (xs: typeof all) => xs.sort((x, y) => +!!x.s.via - +!!y.s.via || y.p.count - x.p.count)[0];
  const hit =
    best(
      all.filter(({ s, p }) =>
        is(p.name, `${s.name}: ${p.name}`, `${s.name}.${p.name}`, p.name === s.name ? setName(s) : undefined),
      ),
    ) ?? best(all.filter(({ p }) => fold(p.name).includes(a)));
  if (!hit)
    throw new Refused(
      `No column or property "${line(asked)}". Columns: ${list(d.cols.filter((c) => !c.set).map((c) => c.label))}. ` +
        "Find a property's name with properties(search).",
    );
  return d.cols.find((c) => c.key === hit.p.key) ?? propCol(hit.s.name, hit.p, ui().aggregate[hit.p.key], hit.s.via);
}

interface Narrowed {
  filters: Record<string, ColFilter>;
  /** The filters' property columns (the table may not have them, but the rows have their values). */
  props: Col[];
}

/** The table's filters for `classes`, `storeys` and `where`. */
function narrow(d: Dataset, a: Args): Narrowed {
  const L = labels();
  const out: Narrowed = { filters: {}, props: [] };
  const add = (c: Col, f: ColFilter) => {
    out.filters[c.key] = { ...out.filters[c.key], ...f };
  };
  const own = (key: string) => d.cols.find((c) => c.key === key);

  const classes = d.id === "rooms" ? [] : strings(a.classes);
  const cls = own("cls");
  if (classes.length && cls) {
    const names = (x: string) => [x, x.replace(/^Ifc/, ""), classLabel(LABELS.fi, x), classLabel(LABELS.en, x)];
    const hit = classes.flatMap((c) => match("kind of element", c, distinct(d.rows, "ifc"), names));
    add(cls, { values: [...new Set(hit.map((x) => classLabel(L, x)))] });
  }

  const storeys = strings(a.storeys);
  if (storeys.length) {
    const have = distinct(d.rows, "storey");
    const hit = storeys.flatMap((s) => match("storey", s, have, undefined, true));
    const c = own("storey");
    if (c) add(c, { values: [...new Set(hit)] });
  }

  for (const w of (Array.isArray(a.where) ? a.where : a.where ? [a.where] : []) as Args[]) {
    const values = strings(w.values);
    const bound = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
    const [min, max] = [bound(w.min), bound(w.max)];
    if (!w.property) {
      if (values.length) add(...withText(d, values));
      continue;
    }
    const c = column(d, String(w.property));
    if (c.set) out.props.push(c);
    if (!d.cols.includes(c)) fillProp(session.index as NonNullable<typeof session.index>, d.rows, c, L);
    const have = distinct(d.rows, c.key);
    if (values.length) {
      const names = (x: string) =>
        x === L.yes ? [x, "yes", "true", "kyllä"] : x === L.no ? [x, "no", "false", "ei"] : [x];
      add(c, { values: [...new Set(values.flatMap((v) => match(c.label, v, have, names)))] });
    }
    if (min == null && max == null) {
      if (!values.length) throw new Refused(`Say which values of "${line(c.label)}" are meant: values, min or max.`);
      continue;
    }
    if (!c.num) throw new Refused(`"${line(c.label)}" is not a figure: use values. It has: ${list(have)}`);
    if (filterKind(c) === "range") add(c, { min, max });
    else {
      // a figure kept as a value is filtered by its values, as in the app
      const hit = have.filter((v) => Number(v) >= (min ?? -Infinity) && Number(v) <= (max ?? Infinity));
      if (!hit.length) throw new Refused(`No "${line(c.label)}" in that range. It has: ${list(have)}`);
      add(c, { values: hit });
    }
  }
  return out;
}

/** The text column with the most elements that have one of the texts, and its values that do. */
function withText(d: Dataset, texts: string[]): [Col, ColFilter] {
  const asked = texts.map(fold);
  let best: { col: Col; values: string[]; n: number } | null = null;
  for (const col of d.cols) {
    if (col.num || col.set || !col.groupable || ["cls", "ifc", "storey"].includes(col.key)) continue;
    const hits = valueCounts(d.rows, col.key).values.filter((v) => asked.some((x) => fold(v.value).includes(x)));
    const n = hits.reduce((sum, v) => sum + v.count, 0);
    if (n > (best?.n ?? 0)) best = { col, values: hits.map((v) => v.value), n };
  }
  if (!best)
    throw new Refused(
      `Nothing has ${texts.map((x) => `"${line(x)}"`).join(" or ")} in its type, system or name. ` +
        "Look for it with properties(search).",
    );
  return [best.col, { values: best.values }];
}

/** Something of the model is hidden (the spaces, switched off, are not). */
function someHidden(): boolean {
  const v = session.viewer;
  return !!v?.ids().some((id) => !v.isVisible(id) && session.index?.cls(id) !== SPACE);
}

/** Which elements are meant when the question does not say: what is shown, or, narrowed by the question, all of them. */
function scopeOf(a: Args, d: Dataset): TableScope {
  const said = a.scope === "all" || a.scope === "visible" || a.scope === "selected" ? a.scope : null;
  if (said === "selected" && !ui().selection.ids.length)
    throw new Refused("Nothing is selected in the app. Ask the user to click the elements they mean.");
  if (said && said !== "visible") return said;
  const narrowed = [a.classes, a.storeys, a.where].some((x) => strings(x).length > 0);
  // without a window, or with the spaces switched off, there is nothing to see: all of them
  const seen = someHidden() && (d.id !== "rooms" || ui().spaces);
  return seen && (said === "visible" || !narrowed) ? "visible" : "all";
}

/** The rows of the elements meant. */
function rowsMeant(a: Args): { d: Dataset; rows: readonly Row[] } {
  let d = tableOf(a);
  const scope = scopeOf(a, d);
  const ids = scope === "all" ? null : scope === "visible" ? session.visibleIds() : new Set(ui().selection.ids);
  // a row is there when a copy of its part is
  const meant = (r: Row) => !ids || session.withCopies([r.id]).some((id) => ids.has(id));
  // a room that is selected
  if (scope === "selected" && !d.rows.some(meant)) d = dataset("rooms");
  const { filters, props } = narrow(d, a);
  const rows = filterRows(d.rows.filter(meant), [...d.cols, ...props], filters);
  if (!rows.length) throw new Refused("No element of the model is all of that.");
  return { d, rows };
}

const count = (d: Dataset, n: number) =>
  t(d.id === "rooms" ? "assistant.rooms" : "assistant.elements", { n, all: d.rows.length });

/** What the rows are, in a few words: their classes and storeys when they are not all of the table's. */
function describe(d: Dataset, rows: readonly Row[]): string[] {
  return ["cls", "storey"].flatMap((key) => {
    const some = distinct(rows, key);
    if (!some.length || some.length === distinct(d.rows, key).length) return [];
    return [list(key === "cls" ? some.map((x) => x.toLowerCase()) : some, 4)];
  });
}

/** The rows' elements with their copies, and what they are made of: a stair is shown and selected as its flights. */
function withParts(rows: readonly Row[]): number[] {
  const ids = new Set(session.withCopies(rows.map((r) => r.id)));
  const m = session.index;
  for (const id of session.viewer?.ids() ?? [])
    for (let p = m?.parent(id); p != null && !ids.has(id); p = m?.parent(p)) if (ids.has(p)) ids.add(id);
  return [...ids];
}

// ---------- the table ----------

/** What the table's figures are counted from: the first line of every answer with figures. */
function counted(d: Dataset): string {
  const v = session.view(d);
  const scope = { all: "assistant.whole", visible: "assistant.visible", selected: "assistant.selected" } as const;
  const others = Object.entries(session.filtersOf(d)).flatMap(([key, f]) => {
    const c = d.cols.find((x) => x.key === key);
    if (!c || key === "cls" || key === "storey") return [];
    const range = [f.min, f.max].some((x) => x != null) ? `${f.min ?? ""}–${f.max ?? ""}` : null;
    return [`${line(c.label)}: ${f.values?.length ? list(f.values, 4) : (range ?? f.empty ?? "")}`];
  });
  const n = count(d, v.rows.length);
  return `${t(scope[ui().scope])}: ${[...describe(d, v.rows), ...others, n].join(", ")}`;
}

/** The last lines of every answer with figures: how many of the table's elements have no figure, by column, and what
 *  is to be told of how they were counted. */
function remarks(d: Dataset, cols: readonly Col[]): string[] {
  const { rows } = session.view(d);
  const out = cols.flatMap((c) => {
    const n = c.num && c.key !== "count" ? rows.filter((r) => typeof r[c.key] !== "number").length : 0;
    return n ? [t("assistant.missing", { column: heading(c, labels()), n, all: rows.length })] : [];
  });
  // a room's wall area that is not the model's own
  const own = valueCounts(rows, "note").values.map((v) => `${v.value} (${v.count})`);
  return [...out, ...own, ...notesOf(d).map(noteText)];
}

/** The figures' columns with something in them, and those asked for. */
const figures = (d: Dataset, asked: readonly string[] = []): Col[] => {
  const { rows } = session.view(d);
  const keys = session.keysOf(d);
  return d.cols.filter(
    (c) =>
      !keys.includes(c.key) &&
      (asked.includes(c.key) || (!c.set && aggOf(c) === "sum")) &&
      rows.some((r) => r[c.key] != null && r[c.key] !== ""),
  );
};

function report(d: Dataset, asked: readonly string[]): string {
  const v = session.view(d);
  if (!v.rows.length) return `${counted(d)}\n${t(`table.empty.${session.whyEmpty(d)}`)}`;
  const L = labels();
  const keys = session.keysOf(d);
  const cols = figures(d, asked);
  const cell = (c: Col, x: string | number | null | undefined, rows: readonly Row[]) =>
    typeof x === "number"
      ? shown(x, c.digits ?? 2).replace(".", L.decimal)
      : x || (rows.some((r) => r[c.key] != null && r[c.key] !== "") ? t("assistant.varies") : "–");
  const groupCell = (g: Group, c: Col) => cell(c, aggOf(c) === "sum" ? g.sums[c.key] : g.same[c.key], g.rows);
  // the table's own lines, the innermost groups of them
  const groups = keys.length
    ? tableLines({ ...v, cols: d.cols }, keys, ui().sort, (g) => g.children.length > 0).flatMap((l) =>
        l.group && !l.group.children.length ? [l.group] : [],
      )
    : [];
  const total = totals(v.rows, d.cols);
  const row = (cells: string[]) => cells.map(line).join(" | ");
  const label = (key: string) => d.cols.find((c) => c.key === key)?.label ?? key;
  return [
    counted(d),
    row([...(keys.length ? keys.map(label) : [""]), ...cols.map((c) => heading(c, L))]),
    ...groups
      .slice(0, MAX_GROUPS)
      .map((g) =>
        row([
          ...keys.map((k) => (g.keys[k].startsWith("\u0000") ? L.empty : g.keys[k])),
          ...cols.map((c) => groupCell(g, c)),
        ]),
      ),
    ...(groups.length > MAX_GROUPS
      ? [`… ${groups.length - MAX_GROUPS} more lines, all in the app's table; the total counts them too.`]
      : []),
    row([L.total, ...keys.slice(1).map(() => ""), ...cols.map((c) => cell(c, total[c.key], v.rows))]),
    ...remarks(d, cols),
  ].join("\n");
}

/** Property columns the last question brought into the table: the next one takes them away again. */
let brought: string[] = [];

async function quantities(a: Args, shell: Shell): Promise<string> {
  await placed(shell);
  const d = tableOf(a);
  // everything that can be wrong, before anything on the screen changes
  const scope = scopeOf(a, d);
  const { filters, props } = narrow(d, a);
  const by = strings(a.group_by).map((x) => column(d, x));
  const more = strings(a.columns).map((x) => column(d, x));
  for (const c of by) if (!c.groupable && !c.set) throw new Refused(`The table cannot be grouped by ${c.label}.`);

  setUi({ tab: d.id, data: true, sort: { key: null, dir: 1 } });
  // a figure that is summed groups when it is kept as a value
  for (const c of by) if (c.set && aggOf(c) === "sum") session.setAgg(c.key, "value");
  const had = session.prefsOf(d).props.filter((k) => !brought.includes(k));
  const want = [...new Set([...props, ...by, ...more].filter((c) => c.set).map((c) => c.key))];
  brought = want.filter((k) => !had.includes(k));
  session.setPrefs(d, (p) => ({
    ...p,
    props: [...had, ...brought],
    hidden: p.hidden.filter((k) => !more.some((c) => c.key === k)),
  }));
  session.setKeys(
    d,
    by.map((c) => c.key),
  );
  session.clearFilters(d);
  for (const [key, f] of Object.entries(filters)) session.setFilter(d, key, f);
  session.setScope(scope);
  // the figures of the answer are in the table and its file too, also those whose columns are hidden
  const told = figures(d).map((c) => c.key);
  if (session.prefsOf(d).hidden.some((k) => told.includes(k)))
    session.setPrefs(d, (p) => ({ ...p, hidden: p.hidden.filter((k) => !told.includes(k)) }));
  // a filter the table does not use would make the figures those of something else
  if (session.filterCount(d) !== Object.keys(filters).length) throw new Error("The table could not be filtered so.");
  return report(
    d,
    more.map((c) => c.key),
  );
}

// ---------- the 3D view ----------

/** The window on the screen, the models with their geometry. */
async function onScreen(shell: Shell): Promise<void> {
  await shell.reveal();
  if (ui().tooLarge) throw new Refused(await overview());
}

/** Parts with a GlobalId in common are counted once when they are in the same place. Without a window the models have
 *  no geometry to tell it: then they get it, or the figures would not be the table's. */
async function placed(shell: Shell): Promise<void> {
  if (session.copies.unsure.length && !session.viewer?.ids().length) await onScreen(shell);
}

async function show(a: Args, shell: Shell): Promise<string> {
  needModel();
  await onScreen(shell);
  if (a.action === "everything") {
    session.select({ ids: [] });
    session.showAll();
    session.fit();
    return "Everything is shown, uncut and solid.";
  }
  if (a.action === "cut") return cut(a);
  const { d, rows } = rowsMeant(a);
  const ids = withParts(rows);
  const v = session.viewer;
  const seen = ids.filter((id) => v?.has(id));
  if (!seen.length) throw new Refused("These have no geometry in the model: there is nothing to show.");
  const what = [...describe(d, rows), count(d, rows.length)].join(", ");
  switch (a.action) {
    case "only":
      session.select({ ids: seen });
      await session.isolate();
      session.select({ ids: [] }, false);
      session.fit(seen);
      return `Now only these are shown: ${what}.`;
    case "add":
      session.show(seen, true);
      session.fit();
      return `Now also these are shown: ${what}.`;
    case "hide":
      session.select({ ids: [] }, false);
      session.show(seen, false);
      return `Hidden: ${what}.`;
    case "select":
      session.select({ ids: seen });
      session.fit(seen);
      return `Selected: ${what}.`;
    case "fade_others":
      session.select({ ids: seen });
      session.othersSeeThrough(true);
      session.fit(seen);
      return `The rest is see-through, these are not: ${what}.`;
    default:
      throw new Refused("action is one of: only, add, hide, select, fade_others, cut, everything.");
  }
}

/** Cuts the model open above a storey's floor. */
function cut(a: Args): string {
  const levels = session.levels();
  const asked = strings(a.storeys);
  const names = levels.map((l) => l.key);
  if (!names.length) throw new Refused("No storey of the model has anything to cut.");
  if (asked.length !== 1) throw new Refused(`Give one storey to cut at. The model has: ${list(names)}`);
  const [key, ...more] = match("storey", asked[0], names, undefined, true);
  if (more.length) throw new Refused(`Which of these storeys: ${list([key, ...more])}?`);
  const level = levels.find((l) => l.key === key);
  if (level) session.cutAbove(level.cut);
  session.fit();
  return `Cut open above the floor of ${line(key)}. "everything" takes the cut away.`;
}

// ---------- what the model says ----------

async function properties(a: Args, shell: Shell): Promise<string> {
  await placed(shell);
  const { d, rows } = rowsMeant(a);
  const m = session.index as NonNullable<typeof session.index>;
  const L = labels();
  const asked = strings(a.search).map(fold);
  // the same set is many elements': its lines are made once
  const lines = new Map<object, [name: string, value: string][]>();
  const found = new Map<string, Map<string, number>>();
  // the set each property is of, to say which sets a long answer leaves out
  const setOf = new Map<string, string>();
  for (const r of rows) {
    const seen = new Set<string>();
    // an own value before the type's, the type's before the system's
    const sets = m.allSets(r.id).sort((x, y) => +!!x.fromGroup - +!!y.fromGroup || +x.fromType - +y.fromType);
    for (const s of sets) {
      const key = s.kind === "attr" ? s.props : s;
      let own = lines.get(key);
      if (!own) {
        own = s.props.flatMap((p) => {
          if (p.value == null || p.value === "") return [];
          const name = p.name === s.name ? setName(s) : `${setName(s)}: ${p.name}`;
          const value = valueText(p.value, L, p.unit);
          const text = fold(`${s.name} ${name} ${value}`);
          return asked.length && !asked.some((x) => text.includes(x)) ? [] : [[name, value] as [string, string]];
        });
        lines.set(key, own);
      }
      for (const [name, value] of own) {
        if (seen.has(name)) continue;
        seen.add(name);
        let values = found.get(name);
        if (!values) {
          found.set(name, (values = new Map()));
          setOf.set(name, setName(s));
        }
        values.set(value, (values.get(value) ?? 0) + 1);
      }
    }
  }
  const out = [[...describe(d, rows), count(d, rows.length)].join(", ")];
  if (!found.size) out.push(asked.length ? `No property or value has ${list(asked)}.` : "No properties.");
  for (const [name, values] of [...found].slice(0, MAX_PROPERTIES)) {
    const most = [...values].sort((x, y) => y[1] - x[1]);
    const shownValues = most.slice(0, MAX_VALUES).map(([x, n]) => (rows.length > 1 ? `${line(x)} (${n})` : line(x)));
    if (most.length > MAX_VALUES) shownValues.push(`… ${most.length} values`);
    out.push(`${line(name)} = ${shownValues.join(", ")}`);
  }
  if (found.size > MAX_PROPERTIES) {
    // which sets are left out, so that one asked for by its name is not taken for missing
    const left = new Map<string, number>();
    for (const name of [...found.keys()].slice(MAX_PROPERTIES)) {
      const set = setOf.get(name) ?? "";
      left.set(set, (left.get(set) ?? 0) + 1);
    }
    const sets = list([...left].map(([set, n]) => `${line(set)} (${n})`));
    out.push(`… ${found.size - MAX_PROPERTIES} more properties, of ${sets}: narrow with search.`);
  }
  return out.join("\n");
}

async function overview(): Promise<string> {
  const { progress, indexing, tooLarge, selection, cuts, seeThrough } = ui();
  if (tooLarge) return `The app is asking the user on the screen whether to open ${line(tooLarge.name)}: it is large.`;
  const opening = progress ?? indexing;
  const wait = opening ? ["A model is still opening."] : [];
  if (!session.index) return wait[0] ?? "No model is open. Use open_model.";
  const counts = (d: Dataset, key: string) => {
    const { values } = valueCounts(d.rows, key);
    return list(values.map((v) => `${v.value} (${v.count})`));
  };
  const [rooms, d] = [dataset("rooms"), dataset("elements")];
  const storeys = session.storeys.filter((s) => s.key).map((s) => s.key);
  const on = [];
  const v = session.viewer;
  const all = v?.ids().filter((id) => session.index?.cls(id) !== SPACE) ?? [];
  if (someHidden()) on.push(`${session.visibleOf(all)} of ${all.length} elements shown in 3D`);
  if (cuts) on.push("cut open");
  if (seeThrough !== "none") on.push("partly see-through");
  return [
    ...wait,
    `Open: ${list(session.openModels().map((x) => x.name))}; ${d.rows.length} elements, ${rooms.rows.length} rooms`,
    `Storeys from the top: ${list(storeys) || "none"}`,
    `Kinds of element: ${counts(d, "cls") || "none"}`,
    `Columns of the table: ${list(d.cols.map((c) => c.label))}`,
    ...(rooms.rows.length ? [`Columns of the rooms: ${list(rooms.cols.map((c) => c.label))}`] : []),
    `On the screen: ${on.join(", ") || "everything"}`,
    `Selected: ${selectedText(selection.ids)}`,
    `Table: ${counted(session.dataset() ?? d)}`,
  ].join("\n");
}

function selectedText(ids: readonly number[]): string {
  const m = session.index;
  if (!m || !ids.length) return "nothing";
  const one = (id: number) => {
    const e = m.get(id);
    return e ? [classLabel(labels(), e.cls), e.name, e.typeName].filter(Boolean).map(line).join(" · ") : "?";
  };
  return `${ids.length} (${ids.slice(0, 3).map(one).join("; ")}${ids.length > 3 ? "; …" : ""})`;
}

// ---------- files ----------

async function openModel(a: Args, shell: Shell): Promise<string> {
  await shell.open(a);
  await placed(shell);
  return overview();
}

async function exportTable(a: Args, shell: Shell): Promise<string> {
  needModel();
  await placed(shell);
  const d = session.dataset();
  if (!d) throw new Refused("There is no table.");
  if (a.format !== "xlsx" && a.format !== "csv") throw new Refused('format is "xlsx" or "csv".');
  const { name, data } = tableFile(d, a.format);
  const path = await shell.save(name, data);
  return [counted(d), `Saved: ${path}`, ...remarks(d, figures(d))].join("\n");
}

/** The actions by the names they are asked for with. */
export const createActions = (shell: Shell): Record<string, Action> => ({
  open_model: (a) => openModel(a, shell),
  model_overview: overview,
  show: (a) => show(a, shell),
  quantities: (a) => quantities(a, shell),
  properties: (a) => properties(a, shell),
  export_table: (a) => exportTable(a, shell),
});
