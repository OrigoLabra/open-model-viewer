/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The model's tables: rooms and building elements, and columns taken from the model's own properties.
import type { ModelIndex, PropSet } from "@open-model-viewer/core";
import { classLabel, type Labels } from "./labels.ts";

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
}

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

function pick(sets: PropSet[], names: string[], preferSet?: RegExp): number | null {
  // the standard set first, then any quantity set, then property sets (some tools write areas as properties)
  const order = [
    ...sets.filter((s) => preferSet?.test(s.name)),
    ...sets.filter((s) => s.kind === "qto"),
    ...sets.filter((s) => s.kind === "pset"),
  ];
  for (const n of names) {
    const lower = n.toLowerCase();
    for (const s of order) {
      const p = s.props.find((q) => q.name.toLowerCase() === lower);
      if (p && typeof p.value === "number" && Number.isFinite(p.value)) return p.value;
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

export function roomsDataset(m: ModelIndex, L: Labels): Dataset {
  const rows: Row[] = [];
  for (const id of m.ofClass("IfcSpace")) {
    const e = m.get(id);
    if (!e) continue;
    const sets = m.propertySets(id);
    const perimeter = pick(sets, ["GrossPerimeter", "NetPerimeter", "Perimeter"], /^Qto_Space/i);
    const height = pick(sets, ["Height", "FinishCeilingHeight", "NetHeight"], /^Qto_Space/i);
    let walls = pick(sets, ["NetWallArea", "GrossWallArea", "WallArea"], /^Qto_Space/i);
    let note = "";
    if (walls == null && perimeter != null && height != null) {
      walls = perimeter * height;
      note = L.wallsComputed;
    }
    rows.push({
      id,
      storey: storeyName(m, id),
      name: e.name,
      longName: e.longName !== e.name ? e.longName : "",
      finish: text(sets, ["Finish", "Pintakäsittely"]),
      count: 1,
      floor: pick(sets, ["NetFloorArea", "GrossFloorArea", "Area", "NetArea"], /^Qto_Space/i),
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
      count: 1,
      // IFC quantities first, then the Finnish ones (FI_Geometria: Pituus …) of models without Qto_*BaseQuantities
      length: isOpening ? null : pick(sets, ["Length", "Pituus"], /BaseQuantities$/),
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
        /BaseQuantities$/,
      ),
      volume: pick(sets, ["NetVolume", "GrossVolume", "Tilavuus"], /BaseQuantities$/),
    });
  }
  const c = L.cols;
  return {
    id: "elements",
    label: L.elements,
    order: ["cls", "storey", "type", "name"],
    merge: ["cls", "ifc", "storey", "type", "systemType", "system"],
    // the IFC class repeats Class, the name mostly the type (and merged rows have none)
    hidden: ["ifc", "name"],
    cols: withValues(
      [
        { key: "cls", label: c.cls, groupable: true },
        { key: "storey", label: c.storey, groupable: true },
        { key: "type", label: c.type, groupable: true },
        { key: "systemType", label: c.systemType, groupable: true },
        { key: "system", label: c.system, groupable: true },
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

/** An element's sets as the inspector shows them below its attributes: type, material, classification, systems
 *  (with their sets), groups, relations as the model gives them; then quantity sets, own property sets and the type's
 *  property sets, each by name (`compare`). Every set of the element, nothing left out. */
export function inspectorSets(m: ModelIndex, id: number, compare: (a: string, b: string) => number): PropSet[] {
  const rank = (s: PropSet) => (s.kind === "qto" ? 1 : s.kind === "pset" && !s.fromGroup ? (s.fromType ? 3 : 2) : 0);
  return m
    .allSets(id)
    .filter((s) => s.kind !== "attr")
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || (rank(a.s) ? compare(a.s.name, b.s.name) : a.i - b.i))
    .map((x) => x.s);
}

// ---------- columns from the model's properties ----------
export interface CatalogProp {
  key: string;
  name: string;
  count: number;
  unit?: string;
  num: boolean;
  sum: boolean;
}
export interface CatalogSet {
  name: string;
  kind: PropSet["kind"];
  fromType: boolean;
  fromGroup: boolean;
  /** How many of the rows' elements have the set. */
  count: number;
  props: CatalogProp[];
}

/** A property column's key: safe in attributes and group paths (no / or =). */
export const propKey = (set: string, prop: string) => `p:${encodeURIComponent(set)}|${encodeURIComponent(prop)}`;

const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every set and property the elements have (own, from the type, material, classification, attributes), with how
 *  many of them have it. Quantities add up; other figures (U-value, thickness) do not. */
export function catalogOf(m: ModelIndex, ids: Iterable<number>): CatalogSet[] {
  type Entry = {
    kind: PropSet["kind"];
    fromType: boolean;
    fromGroup: boolean;
    count: number;
    props: Map<string, { count: number; unit?: string; num: boolean; text: boolean }>;
  };
  const sets = new Map<string, Entry>();
  for (const id of ids) {
    const seen = new Set<string>();
    const seenProps = new Set<string>();
    for (const s of m.allSets(id)) {
      let e = sets.get(s.name);
      if (!e)
        sets.set(
          s.name,
          (e = { kind: s.kind, fromType: s.fromType, fromGroup: !!s.fromGroup, count: 0, props: new Map() }),
        );
      if (!s.fromType) e.fromType = false;
      // an own set and the type's set of the same name are one set of the element: counted once, with the
      // properties of both (a property only the type's set has is a column too)
      if (!seen.has(s.name)) e.count++;
      seen.add(s.name);
      for (const p of s.props) {
        if (!p.name) continue;
        let q = e.props.get(p.name);
        if (!q) e.props.set(p.name, (q = { count: 0, unit: p.unit, num: false, text: false }));
        if (typeof p.value === "number") q.num = true;
        else if (p.value != null && p.value !== "") q.text = true;
        const k = `${s.name}\u0001${p.name}`;
        if (seenProps.has(k)) continue;
        seenProps.add(k);
        q.count++;
      }
    }
  }
  // attributes, type, material, classification, systems (with their sets) as the model gives them; then the
  // quantity sets and the property sets by name
  const HEAD = ["attr", "type", "material", "class", "system", "group", "rel"];
  const rank = (e: { kind: PropSet["kind"]; fromGroup: boolean }) =>
    e.fromGroup || !["qto", "pset"].includes(e.kind) ? 0 : e.kind === "qto" ? 1 : 2;
  const head = (e: { kind: PropSet["kind"]; fromGroup: boolean }) => HEAD.indexOf(e.fromGroup ? "system" : e.kind);
  return [...sets]
    .map(([name, e], i) => ({
      i,
      x: {
        name,
        kind: e.kind,
        fromType: e.fromType,
        fromGroup: e.fromGroup,
        count: e.count,
        props: [...e.props]
          .map(([n, q]) => ({
            key: propKey(name, n),
            name: n,
            count: q.count,
            unit: q.unit,
            num: q.num && !q.text,
            sum: e.kind === "qto" && q.num && !q.text,
          }))
          .sort((a, b) => coll.compare(a.name, b.name)),
      },
    }))
    .sort(
      (a, b) =>
        rank(a.x) - rank(b.x) || (rank(a.x) ? coll.compare(a.x.name, b.x.name) : head(a.x) - head(b.x) || a.i - b.i),
    )
    .map(({ x }) => x);
}

/** The set and property of a property column's key (null for the table's own columns). */
export function parsePropKey(key: string): { set: string; prop: string } | null {
  if (!key.startsWith("p:")) return null;
  const i = key.indexOf("|");
  if (i < 0) return null;
  try {
    return { set: decodeURIComponent(key.slice(2, i)), prop: decodeURIComponent(key.slice(i + 1)) };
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
export function propCol(set: string, p: CatalogProp, agg?: Agg): Col {
  const sum = p.num && (agg ? agg === "sum" : p.sum);
  return {
    key: p.key,
    label: p.name,
    set,
    num: p.num,
    unit: p.unit,
    digits: p.unit ? (DIGITS[p.unit] ?? 2) : 2,
    noSum: p.num && !sum,
    groupable: !sum,
    ...(p.num ? { sumByDefault: p.sum } : {}),
  };
}

/** A property column of figures: the user can have it as a value or summed. */
export const canSum = (c: Col): boolean => !!c.set && !!c.num;
/** Whether a column is a value or summed now. */
export const aggOf = (c: Col): Agg => (c.num && !c.noSum ? "sum" : "value");

/** Fills a property column's values into the rows (an own value before the type's; yes/no as text). */
export function fillProp(m: ModelIndex, rows: Row[], c: Col, L: Labels): void {
  for (const r of rows) {
    let v: Cell = null;
    for (const s of m.allSets(r.id)) {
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
              ? p.value
              : null
            : String(p.value);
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
  const props = new Map<string, { set: string; p: CatalogProp }>();
  const find = (k: string) => {
    if (!props.size) for (const s of catalog()) for (const p of s.props) props.set(p.key, { set: s.name, p });
    return props.get(k);
  };
  // a column whose value/sum changed is made again in its place (its values stay)
  ds.cols = ds.cols
    .filter((c) => !c.set || want.includes(c.key))
    .map((c) => {
      if (!canSum(c) || aggOf(c) === (aggregate[c.key] ?? (c.sumByDefault ? "sum" : "value"))) return c;
      const x = find(c.key);
      return x ? propCol(x.set, x.p, aggregate[c.key]) : c;
    });
  for (const k of want) {
    if (ds.cols.some((c) => c.key === k)) continue;
    const x = find(k);
    if (!x) continue;
    const c = propCol(x.set, x.p, aggregate[k]);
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
