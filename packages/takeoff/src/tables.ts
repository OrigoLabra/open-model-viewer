/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The model's tables: rooms and building elements, and columns taken from the model's own properties.
import type { Inherited, ModelIndex, PropSet } from "@open-model-viewer/core";
import { clean } from "./figures.ts";
import { classLabel, type Labels, unitLabel } from "./labels.ts";

export interface Col {
  key: string;
  label: string;
  num?: boolean;
  unit?: string;
  digits?: number;
  /** A figure that does not add up (height, U-value). */
  noSum?: boolean;
  groupable?: boolean;
  /** A column taken from the model's properties: the name of its set (Pset_WallCommon, Qto_…, Material …). */
  set?: string;
  /** A property column of figures summed unless the user chose otherwise (a quantity set's). */
  sumByDefault?: boolean;
  /** A property column of what others say of the element, not of the element: its hosts' or the systems and groups
   *  above its own. Never summed (a covering's row would add its pipe's length). */
  via?: Scope;
  /** A property column of what only the element's systems and groups say. Never summed either. */
  ofGroup?: boolean;
}

/**
 * Whose sets a property column reads: the element's own (none), its hosts' – the elements it covers, fills, is nested
 * in or a part of, nearest first – (host), or those of the systems and groups its systems and groups are in (up).
 */
export type Scope = "host" | "up";

export type Cell = string | number | null;
export type Row = { id: number } & Record<string, Cell>;

export interface Dataset {
  id: string;
  label: string;
  cols: Col[];
  rows: Row[];
  /** The rows' default order. */
  order: string[];
  /** Columns that make two rows the same item (a product): such rows are shown as one with their count and sums.
   *  Without it every row is its own (rooms). */
  merge?: string[];
  /** Columns hidden until shown (they repeat another one in most models). */
  hidden?: string[];
}

/** A column with no value in this model is left out (an MEP model has no areas, an architectural one no systems). */
const withValues = (cols: Col[], rows: Row[]) =>
  cols.filter((c) => c.key === "count" || rows.some((r) => r[c.key] != null && r[c.key] !== ""));

/** An element's quantity: of its own sets, only when they have none of its type's (IFC: the type's value holds for
 *  every occurrence that does not give its own). Only a figure the model states in the column's unit: a bare number
 *  called Length may be in anything. */
function pick(sets: PropSet[], names: string[], unit: string, preferSet: RegExp): number | null {
  for (const fromType of [false, true]) {
    const some = sets.filter((s) => s.fromType === fromType);
    // quantity sets before property sets (some tools write areas as properties), the standard ones first
    const order = (["qto", "pset"] as const).flatMap((kind) => {
      const sets = some.filter((s) => s.kind === kind);
      return [...sets.filter((s) => preferSet.test(s.name)), ...sets.filter((s) => !preferSet.test(s.name))];
    });
    for (const n of names) {
      const lower = n.toLowerCase();
      for (const s of order) {
        const p = s.props.find((q) => q.name.toLowerCase() === lower && q.unit === unit);
        if (p && typeof p.value === "number" && Number.isFinite(p.value)) return clean(p.value);
      }
    }
  }
  return null;
}

function text(sets: PropSet[], names: string[]): string {
  for (const s of sets)
    for (const p of s.props) if (names.includes(p.name) && p.value != null && p.value !== "") return String(p.value);
  return "";
}

const storeyName = (m: ModelIndex, id: number) => {
  const st = m.storeyOf(id);
  return st != null ? m.get(st)?.name || m.get(st)?.longName || "" : "";
};

export function roomsDataset(m: ModelIndex, L: Labels, ids: Iterable<number> = m.ofClass("IfcSpace")): Dataset {
  const rows: Row[] = [];
  for (const id of ids) {
    const e = m.get(id);
    if (!e) continue;
    const sets = m.propertySets(id);
    const perimeter = pick(sets, ["GrossPerimeter", "NetPerimeter", "Perimeter"], "m", /^Qto_Space/i);
    const height = pick(sets, ["Height", "FinishCeilingHeight", "NetHeight"], "m", /^Qto_Space/i);
    let walls = pick(sets, ["NetWallArea", "GrossWallArea", "WallArea"], "m²", /^Qto_Space/i);
    let note = "";
    if (walls == null && perimeter != null && height != null) {
      walls = clean(perimeter * height);
      note = L.wallsComputed;
    }
    rows.push({
      id,
      storey: storeyName(m, id),
      name: e.name,
      longName: e.longName !== e.name ? e.longName : "",
      finish: text(sets, ["Finish", "Pintakäsittely"]),
      count: 1,
      floor: pick(sets, ["NetFloorArea", "GrossFloorArea", "Area", "NetArea"], "m²", /^Qto_Space/i),
      walls,
      perimeter,
      height,
      note,
    });
  }
  const c = L.cols;
  return {
    id: "rooms",
    label: L.rooms,
    order: ["storey", "name"],
    cols: withValues(
      [
        { key: "storey", label: c.storey, groupable: true },
        { key: "name", label: c.name, groupable: true },
        { key: "longName", label: c.longName, groupable: true },
        { key: "finish", label: c.finish, groupable: true },
        { key: "count", label: c.count, num: true, unit: "pcs", digits: 0 },
        { key: "floor", label: c.floor, num: true, unit: "m²", digits: 1 },
        { key: "walls", label: c.walls, num: true, unit: "m²", digits: 1 },
        { key: "perimeter", label: c.perimeter, num: true, unit: "m", digits: 1 },
        { key: "height", label: c.height, num: true, unit: "m", digits: 2, noSum: true },
        { key: "note", label: c.note, groupable: false },
      ],
      rows,
    ),
    rows,
  };
}

export function elementsDataset(m: ModelIndex, ids: Iterable<number>, L: Labels): Dataset {
  const rows: Row[] = [];
  for (const id of ids) {
    const e = m.get(id);
    if (!e) continue;
    const sets = m.propertySets(id);
    const isOpening = e.cls === "IfcDoor" || e.cls === "IfcWindow";
    rows.push({
      id,
      cls: classLabel(L, e.cls),
      ifc: e.cls,
      storey: storeyName(m, id),
      name: e.name,
      type: text(sets, ["WallType"]) || e.objectType || e.typeName,
      system: e.systems.join(" / "),
      systemType: e.systemTypes.join(" / "),
      // all its layers as one value: an element is in one group, its figures counted once
      layers: (e.layers ?? []).join(" / "),
      count: 1,
      // IFC quantities first, then the Finnish ones (FI_Geometria: Pituus …) of models without Qto_*BaseQuantities
      length: isOpening ? null : pick(sets, ["Length", "Pituus"], "m", /BaseQuantities$/),
      area: pick(
        sets,
        [
          "NetSideArea",
          "NetArea",
          "NetFloorArea",
          "Area",
          "GrossSideArea",
          "GrossArea",
          "GrossFloorArea",
          "Pinta-ala",
          "Ala",
        ],
        "m²",
        /BaseQuantities$/,
      ),
      volume: pick(sets, ["NetVolume", "GrossVolume", "Tilavuus"], "m³", /BaseQuantities$/),
    });
  }
  const c = L.cols;
  return {
    id: "elements",
    label: L.elements,
    order: ["cls", "storey", "type", "name"],
    merge: ["cls", "ifc", "storey", "type", "systemType", "system", "layers"],
    // the IFC class repeats Class, the name mostly the type (and merged rows have none); layers would split the rows
    hidden: ["ifc", "name", "layers"],
    cols: withValues(
      [
        { key: "cls", label: c.cls, groupable: true },
        { key: "storey", label: c.storey, groupable: true },
        { key: "type", label: c.type, groupable: true },
        { key: "systemType", label: c.systemType, groupable: true },
        { key: "system", label: c.system, groupable: true },
        { key: "layers", label: c.layers, groupable: true },
        { key: "name", label: c.name, groupable: true },
        { key: "ifc", label: c.ifc, groupable: true },
        { key: "count", label: c.count, num: true, unit: "pcs", digits: 0 },
        { key: "length", label: c.length, num: true, unit: "m", digits: 1 },
        { key: "area", label: c.area, num: true, unit: "m²", digits: 1 },
        { key: "volume", label: c.volume, num: true, unit: "m³", digits: 2 },
      ],
      rows,
    ),
    rows,
  };
}

/** Sets in the inspector's order: type, material, classification, systems (with their sets), groups, relations as
 *  the model gives them; then quantity sets, own property sets and the type's property sets, each by name
 *  (`compare`); last the sets of the systems and groups above the element's own, nearest first. */
function inspectorOrder(sets: PropSet[], compare: (a: string, b: string) => number): PropSet[] {
  const rank = (s: PropSet) =>
    s.via ? 4 : s.kind === "qto" ? 1 : s.kind === "pset" && !s.fromGroup ? (s.fromType ? 3 : 2) : 0;
  const by = (s: PropSet) => rank(s) > 0 && rank(s) < 4;
  return sets
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || (by(a.s) ? compare(a.s.name, b.s.name) : a.i - b.i))
    .map((x) => x.s);
}

/** An element's sets as the inspector shows them below its attributes (inspectorOrder). Every set of the element,
 *  nothing left out. */
export function inspectorSets(m: ModelIndex, id: number, compare: (a: string, b: string) => number): PropSet[] {
  return inspectorOrder(
    m.allSets(id).filter((s) => s.kind !== "attr"),
    compare,
  );
}

/** What the element's hosts say, as the inspector shows it after the element's own sets: each host nearest first,
 *  with the relations to it and its sets in the inspector's order. */
export function inspectorHosts(m: ModelIndex, id: number, compare: (a: string, b: string) => number): Inherited[] {
  return m.inherited(id).map((x) => ({ ...x, sets: inspectorOrder(x.sets, compare) }));
}

// ---------- columns from the model's properties ----------
export interface CatalogProp {
  key: string;
  name: string;
  count: number;
  /** The unit of its figures. */
  unit?: string;
  /** Figures, all with the same unit (or none). In several units it is text: they do not add up. */
  num: boolean;
  /** Summed unless the user chooses otherwise. */
  sum: boolean;
  /** Only the elements' systems and groups have it. */
  ofGroup?: boolean;
}
export interface CatalogSet {
  /** Tells a set apart from one of the same name further away (its hosts', the systems' above): name or scope:name. */
  key: string;
  name: string;
  /** Whose set it is: the element's own (none), its hosts', or the systems and groups above its own. */
  via?: Scope;
  kind: PropSet["kind"];
  fromType: boolean;
  fromGroup: boolean;
  /** How many of the rows' elements have the set. */
  count: number;
  props: CatalogProp[];
}

/** A property column's key: safe in attributes and group paths (no / or =). A column of the hosts' or the systems
 *  above's set ends in its scope. */
export const propKey = (set: string, prop: string, via?: Scope) =>
  `p:${encodeURIComponent(set)}|${encodeURIComponent(prop)}${via ? `|${via}` : ""}`;

/** The sets a column of a scope reads for an element, nearest first (the element's own, then its type's, then its
 *  systems' and groups'). */
function* scopeSets(m: ModelIndex, id: number, via?: Scope): Generator<PropSet> {
  if (via === "host") for (const x of m.inherited(id)) yield* [...x.sets].sort(nearer);
  else
    yield* m
      .allSets(id)
      .filter((s) => !s.via === !via)
      .sort(nearer);
}
// where a quantity set and a property set have the same name, the quantities count: the order of the two in a file
// means nothing
const rankOf = (s: PropSet) => (s.fromGroup ? 4 : s.fromType ? 2 : 0) + (s.kind === "pset" ? 1 : 0);
const nearer = (a: PropSet, b: PropSet) => rankOf(a) - rankOf(b);

const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every set and property the elements have (own, from the type, material, classification, attributes), with how
 *  many of them have it. Quantities add up; other figures (U-value, thickness) do not. */
export function catalogOf(m: ModelIndex, ids: Iterable<number>): CatalogSet[] {
  type Entry = {
    name: string;
    via?: Scope;
    kind: PropSet["kind"];
    fromType: boolean;
    fromGroup: boolean;
    count: number;
    props: Map<
      string,
      { count: number; units: Set<string | undefined>; num: boolean; text: boolean; own: boolean; qto: boolean }
    >;
  };
  const sets = new Map<string, Entry>();
  const SCOPES = [undefined, "up", "host"] as const;
  for (const id of ids) {
    const seen = new Set<string>();
    const seenProps = new Set<string>();
    for (const via of SCOPES)
      for (const s of scopeSets(m, id, via)) {
        const key = via ? `${via}:${s.name}` : s.name;
        let e = sets.get(key);
        if (!e)
          sets.set(
            key,
            (e = {
              name: s.name,
              via,
              kind: s.kind,
              fromType: s.fromType,
              fromGroup: !!s.fromGroup,
              count: 0,
              props: new Map(),
            }),
          );
        if (!s.fromType) e.fromType = false;
        // an own set and the type's set of the same name are one set of the element: counted once, with the
        // properties of both (a property only the type's set has is a column too)
        if (!seen.has(key)) e.count++;
        seen.add(key);
        for (const p of s.props) {
          if (!p.name) continue;
          let q = e.props.get(p.name);
          if (!q)
            e.props.set(p.name, (q = { count: 0, units: new Set(), num: false, text: false, own: false, qto: false }));
          if (!s.fromGroup) q.own = true;
          // a quantity set and a property set can have the same name
          if (s.kind === "qto" && !s.fromGroup) q.qto = true;
          if (typeof p.value === "number") {
            q.num = true;
            q.units.add(p.unit);
          } else if (p.value != null && p.value !== "") q.text = true;
          const k = `${key}\u0001${p.name}`;
          if (seenProps.has(k)) continue;
          seenProps.add(k);
          q.count++;
        }
      }
  }
  // attributes, type, material, classification, systems (with their sets) as the model gives them; then the
  // quantity sets and the property sets by name
  const HEAD = ["attr", "type", "material", "class", "system", "group", "rel"];
  // then the sets of the systems above, then the hosts'
  const rank = (e: { kind: PropSet["kind"]; fromGroup: boolean; via?: Scope }) =>
    e.via === "up"
      ? 3
      : e.via === "host"
        ? 4
        : e.fromGroup || !["qto", "pset"].includes(e.kind)
          ? 0
          : e.kind === "qto"
            ? 1
            : 2;
  const head = (e: { kind: PropSet["kind"]; fromGroup: boolean }) => HEAD.indexOf(e.fromGroup ? "system" : e.kind);
  return [...sets]
    .map(([key, e], i) => ({
      i,
      x: {
        key,
        name: e.name,
        ...(e.via ? { via: e.via } : {}),
        kind: e.kind,
        fromType: e.fromType,
        fromGroup: e.fromGroup,
        count: e.count,
        props: [...e.props]
          .map(([n, q]) => {
            const num = q.num && !q.text && q.units.size === 1;
            return {
              key: propKey(e.name, n, e.via),
              name: n,
              count: q.count,
              unit: num ? [...q.units][0] : undefined,
              num,
              sum: num && !e.via && q.qto,
              ...(q.own ? {} : { ofGroup: true }),
            };
          })
          .sort((a, b) => coll.compare(a.name, b.name)),
      },
    }))
    .sort(
      (a, b) =>
        rank(a.x) - rank(b.x) ||
        (rank(a.x) === 1 || rank(a.x) === 2
          ? coll.compare(a.x.name, b.x.name)
          : rank(a.x) === 0
            ? head(a.x) - head(b.x) || a.i - b.i
            : a.i - b.i),
    )
    .map(({ x }) => x);
}

/** The set, property and scope of a property column's key (null for the table's own columns). */
export function parsePropKey(key: string): { set: string; prop: string; via?: Scope } | null {
  if (!key.startsWith("p:")) return null;
  const [set, prop, via, ...rest] = key.slice(2).split("|");
  if (prop == null || rest.length || (via != null && via !== "host" && via !== "up")) return null;
  try {
    return { set: decodeURIComponent(set), prop: decodeURIComponent(prop), ...(via ? { via } : {}) };
  } catch {
    return null;
  }
}

/**
 * What a figure column is: a `value` (a size, a level, a diameter) tells items apart – groupable, a merge key, and a
 * group or the total shows it where all its rows have the same one; a `sum` (a length, an area) adds up in groups,
 * merged rows and the total. Quantity sets are summed and everything else a value unless the user chose otherwise.
 * How many items there are is the Count column's, not a figure column's.
 */
export type Agg = "value" | "sum";

const DIGITS: Record<string, number> = { m: 3, "m²": 2, "m³": 3, pcs: 0 }; // m: a 22 mm diameter is 0.022
/** A column for a property of the model; `agg` is the user's choice for a figure column (else the set's default). */
export function propCol(set: string, p: CatalogProp, agg?: Agg, via?: Scope): Col {
  const mine = p.num && !via && !p.ofGroup;
  const sum = mine && (agg ? agg === "sum" : p.sum);
  return {
    key: p.key,
    label: p.name,
    set,
    num: p.num,
    unit: p.unit,
    digits: p.unit ? (DIGITS[p.unit] ?? 2) : 2,
    noSum: p.num && !sum,
    groupable: !sum,
    ...(mine ? { sumByDefault: p.sum } : {}),
    ...(p.ofGroup ? { ofGroup: true } : {}),
    ...(via ? { via } : {}),
  };
}

/** A property column of figures: the user can have it as a value or summed. */
export const canSum = (c: Col): boolean => !!c.set && !!c.num && !c.via && !c.ofGroup;
/** Whether a column is a value or summed now. */
export const aggOf = (c: Col): Agg => (c.num && !c.noSum ? "sum" : "value");

/** Fills a property column's values into the rows (an own value before the type's, a nearer host's before a farther
 *  one's; yes/no as text). */
export function fillProp(m: ModelIndex, rows: Row[], c: Col, L: Labels): void {
  for (const r of rows) {
    let v: Cell = null;
    for (const s of scopeSets(m, r.id, c.via)) {
      if (s.name !== c.set) continue;
      const p = s.props.find((x) => x.name === c.label);
      if (!p || p.value == null || p.value === "") continue;
      v =
        typeof p.value === "boolean"
          ? p.value
            ? L.yes
            : L.no
          : c.num
            ? typeof p.value === "number"
              ? clean(p.value)
              : null
            : typeof p.value === "number"
              ? `${clean(p.value)}${p.unit ? ` ${unitLabel(L, p.unit)}` : ""}`
              : p.value;
      break;
    }
    r[c.key] = v;
  }
}

/**
 * The chosen property columns in the dataset, filled with their values, as values or summed as the user chose (a
 * property this model lacks is skipped; the choice stays for the next model). Columns of properties no longer chosen
 * are dropped; a column whose value/sum changed is made again.
 */
export function setPropCols(
  m: ModelIndex,
  ds: Dataset,
  want: readonly string[],
  aggregate: Readonly<Record<string, Agg>>,
  catalog: () => CatalogSet[],
  L: Labels,
): void {
  const props = new Map<string, { set: string; p: CatalogProp; via?: Scope }>();
  const find = (k: string) => {
    if (!props.size)
      for (const s of catalog()) for (const p of s.props) props.set(p.key, { set: s.name, p, via: s.via });
    return props.get(k);
  };
  // a column whose value/sum changed is made again in its place (its values stay)
  ds.cols = ds.cols
    .filter((c) => !c.set || want.includes(c.key))
    .map((c) => {
      if (!canSum(c) || aggOf(c) === (aggregate[c.key] ?? (c.sumByDefault ? "sum" : "value"))) return c;
      const x = find(c.key);
      return x ? propCol(x.set, x.p, aggregate[c.key], x.via) : c;
    });
  for (const k of want) {
    if (ds.cols.some((c) => c.key === k)) continue;
    const x = find(k);
    if (!x) continue;
    const c = propCol(x.set, x.p, aggregate[k], x.via);
    fillProp(m, ds.rows, c, L);
    ds.cols.push(c);
  }
}

/** The dataset as the table shows it: the chosen columns in the chosen order (grouped columns always: they are the
 *  headings). Identical items are merged by the shown merge columns only – hiding Storey sums every storey's same
 *  product into one row, as in an information takeoff. */
export function viewOf(ds: Dataset, order: string[], hidden: string[], keys: string[]): Dataset {
  const byKey = new Map(ds.cols.map((c) => [c.key, c]));
  const keysInOrder = [
    ...order.filter((k) => byKey.has(k)),
    ...ds.cols.map((c) => c.key).filter((k) => !order.includes(k)),
  ];
  const cols = keysInOrder
    .map((k) => byKey.get(k) as Col)
    .filter((c) => !hidden.includes(c.key) || keys.includes(c.key));
  // shown property columns that do not add up also tell items apart (fire rating, material …)
  const props = cols.filter((c) => c.set && !(c.num && !c.noSum)).map((c) => c.key);
  return { ...ds, cols, merge: ds.merge && [...ds.merge.filter((k) => cols.some((c) => c.key === k)), ...props] };
}
