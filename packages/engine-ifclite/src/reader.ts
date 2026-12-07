/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Reads an IFC model's properties with IFClite's parser into a ModelIndexData: attributes, type, material,
// classification, systems and groups, coverings, property and quantity sets (own and from the type), the spatial tree.
// Quantities and measures are converted to m, m², m³ and kg where the model states their unit. Every set is stored once.
//
// IFClite's columnar store indexes every entity by id and type and decodes an entity's attributes on demand
// (EntityExtractor); attribute names come from IFClite's schema tables. Entity references are plain numbers, typed
// values are [TYPE, value] pairs, enumerations are ".VALUE." (unwrapped here).
import {
  EntityExtractor,
  type EntityRef,
  getAttributeNamesForSchema,
  getAttributeTypeForSchema,
  getInheritanceChainAcrossSchemas,
  type IfcDataStore,
  IfcParser,
  isKnownType,
  normalizeIfcTypeName,
} from "@ifc-lite/parser";
import {
  decodeIfc,
  type ElementData,
  ifcClassName,
  type ModelIndexData,
  type Prop,
  type PropSet,
  SPATIAL,
  type TreeNode,
  type Value,
  type Via,
} from "@open-model-viewer/core";

type Raw = unknown;
type Line = Record<string, Raw>;

const TYPED = /^IFC[A-Z0-9_]+$/;
const isTyped = (x: Raw): x is [string, Raw] =>
  Array.isArray(x) && x.length === 2 && typeof x[0] === "string" && TYPED.test(x[0]);

/** A value as text, number or yes/no: typed values unwrapped, IFC text escapes decoded. */
function val(x: Raw): Value {
  if (x == null) return null;
  if (typeof x === "string") return x === "*" ? null : decodeIfc(x);
  if (typeof x === "number" || typeof x === "boolean") return x;
  if (isTyped(x)) {
    // IfcBoolean / IfcLogical come as .T. / .F. (/ .U.)
    if (x[0] === "IFCBOOLEAN" || x[0] === "IFCLOGICAL") {
      const v = String(x[1]).replace(/\./g, "");
      return v === "T" ? true : v === "F" ? false : null;
    }
    const v = x[1];
    if (typeof v !== "string" || TEXT_TYPES.has(x[0])) return val(v);
    return /^\.[A-Z0-9_]+\.$/.test(v) ? v.slice(1, -1) : val(v);
  }
  return null;
}
const text = (x: Raw) => {
  const v = val(x);
  return v == null ? "" : String(v);
};
const ref = (x: Raw): number | null => (typeof x === "number" ? x : null);
const refs = (x: Raw): number[] => (Array.isArray(x) ? x : []).filter((v): v is number => typeof v === "number");
const list = (x: Raw): Raw[] => (Array.isArray(x) && !isTyped(x) ? x : []);

/** SI prefixes as powers of ten. */
const PREFIX: Record<string, number> = {
  EXA: 18,
  PETA: 15,
  TERA: 12,
  GIGA: 9,
  MEGA: 6,
  KILO: 3,
  HECTO: 2,
  DECA: 1,
  DECI: -1,
  CENTI: -2,
  MILLI: -3,
  MICRO: -6,
  NANO: -9,
  PICO: -12,
  FEMTO: -15,
  ATTO: -18,
};
/** The unit types converted (time only labelled): the SI unit's name in IFC, our unit, the power its prefix is raised
 *  to and the SI unit's own power of ten (a gram is 10⁻³ kg). */
const UNIT_TYPES: Record<string, { si: string; unit: string; power: number; base: number }> = {
  LENGTHUNIT: { si: "METRE", unit: "m", power: 1, base: 0 },
  AREAUNIT: { si: "SQUARE_METRE", unit: "m²", power: 2, base: 0 },
  VOLUMEUNIT: { si: "CUBIC_METRE", unit: "m³", power: 3, base: 0 },
  MASSUNIT: { si: "GRAM", unit: "kg", power: 1, base: -3 },
  TIMEUNIT: { si: "SECOND", unit: "s", power: 1, base: 0 },
};
/** A unit the model states: one of it is `factor` × 10^`exp` of `unit`. */
interface Scale {
  type: string;
  factor: number;
  exp: number;
}
/** A quantity's value attribute → its unit type ("" for a count in pcs, null for a bare number). */
const QTO_TYPE: Record<string, string | null> = {
  AreaValue: "AREAUNIT",
  LengthValue: "LENGTHUNIT",
  VolumeValue: "VOLUMEUNIT",
  CountValue: "",
  WeightValue: "MASSUNIT",
  TimeValue: "TIMEUNIT",
  NumberValue: null,
};
/** The measure types converted like the quantities → their unit type. */
export const MEASURE: Record<string, string> = {
  IFCLENGTHMEASURE: "LENGTHUNIT",
  IFCPOSITIVELENGTHMEASURE: "LENGTHUNIT",
  IFCNONNEGATIVELENGTHMEASURE: "LENGTHUNIT",
  IFCAREAMEASURE: "AREAUNIT",
  IFCVOLUMEMEASURE: "VOLUMEUNIT",
};
/** Texts are texts, even one that looks like an enumeration (".A."). */
const TEXT_TYPES: ReadonlySet<string> = new Set(["IFCLABEL", "IFCTEXT", "IFCIDENTIFIER"]);
const SYSTEM_TYPE_PROPS = ["järjestelmätyyppi", "systemtype", "system type"];
/** What a direct attribute holds, by its declared type: a reference (left out), a yes/no, a measure. */
type AttrKind = { ref: boolean; select: boolean; bool: boolean; measure?: string };

const NO_SKIP: ReadonlySet<string> = new Set();
/** The type set has its name and class first; its GlobalId is not the element's. */
const TYPE_SKIP: ReadonlySet<string> = new Set(["GlobalId", "Name"]);

/** Builds the index of a parsed IFClite store. */
export class IfcLiteReader {
  /** The project's units by type; a type it does not state (or states as something unknown) is not here. */
  private units = new Map<string, Scale>();
  private extractor: EntityExtractor;
  private schema: string;
  private names = new Map<string, string[]>();
  private attrKinds = new Map<string, AttrKind>();
  private classNames = new Map<string, string>();
  private defs = new Map<number, { id: number; fromType: boolean }[]>();
  private typeOf = new Map<number, number>();
  private materialOf = new Map<number, number>();
  private classOf = new Map<number, number[]>();
  private groupsOf = new Map<number, number[]>();
  private coveringsOf = new Map<number, number[]>();
  private coveredBy = new Map<number, number>();
  /** [element, relation, host] candidates; read() keeps those whose two ends are elements of the index. */
  private hostLinks: [number, Via, number][] = [];
  private psetCache = new Map<number, PropSet | null>();
  private systemTypeCache = new Map<number, string>();
  /** Shared sets by a key of what they are: stored once in the index. */
  private sets: PropSet[] = [];
  private setIndex = new Map<string, number>();

  private store: IfcDataStore;

  // no parameter property: plain Node runs this file as it is (the golden script)
  constructor(store: IfcDataStore) {
    this.store = store;
    this.extractor = new EntityExtractor(store.source);
    this.schema = String(store.schemaVersion ?? "IFC4");
  }

  read(): ModelIndexData {
    this.readUnits();
    this.indexRelations();
    const parents = new Map<number, number>();
    const tree = this.spatialTree(parents);
    const elements: ElementData[] = [];
    const elevations: Record<number, number> = {};
    const walk = (n: TreeNode) => {
      if (n.type !== "IfcProject") elements.push(this.element(n.id, n.type, parents));
      if (n.type === "IfcBuildingStorey") {
        const v = val(this.line(n.id)?.Elevation);
        if (typeof v === "number") elevations[n.id] = this.metric(v, "LENGTHUNIT")[0];
      }
      for (const c of n.children) walk(c);
    };
    walk(tree);
    return {
      version: 1,
      schema: this.schema,
      tree,
      sets: this.sets,
      elements,
      elevations,
      hosts: this.hosts(elements),
    };
  }

  private entity(id: number): EntityRef | undefined {
    return this.store.entityIndex.byId.get(id) ?? this.store.deferredEntityIndex?.get(id);
  }

  /** The entity's upper-case type (IFCWALL), or "". */
  private typeOfEntity(id: number): string {
    return this.entity(id)?.type?.toUpperCase() ?? "";
  }

  /** The entity's attributes by name (enumerations unwrapped), or null. */
  private line(id: number): Line | null {
    const r = this.entity(id);
    if (!r) return null;
    const e = this.extractor.extractEntity(r);
    if (!e) return null;
    const type = r.type.toUpperCase();
    let names = this.names.get(type);
    if (!names) this.names.set(type, (names = getAttributeNamesForSchema(type, this.schema)));
    const enums = new Set((e as { enumAttrIndices?: number[] }).enumAttrIndices ?? []);
    const out: Line = {};
    e.attributes.forEach((v, i) => {
      const name = names[i] ?? `#${i}`;
      out[name] = enums.has(i) && typeof v === "string" ? v.replace(/^\.|\.$/g, "") : v === "*" ? null : v;
    });
    return out;
  }

  private ids(type: string): number[] {
    return this.store.entityIndex.byType.get(type) ?? [];
  }

  /** Schema spelling (IfcAirToAirHeatRecovery) from IFClite's schema tables; a class they do not know (a vendor
   *  extension) by our word list. */
  private className(id: number): string {
    const upper = this.typeOfEntity(id);
    let c = this.classNames.get(upper);
    if (c == null) {
      const n = normalizeIfcTypeName(upper);
      this.classNames.set(upper, (c = /[a-z]/.test(n) ? n : ifcClassName(upper)));
    }
    return c;
  }

  private name(id: number): string {
    return text(this.line(id)?.Name);
  }

  /** A figure of a unit type in our unit, with it: converted by the unit its property states (`own`), else the
   *  project's. A unit the model does not state is never guessed: the figure as it is, without a unit. */
  private metric(v: number, type: string | null, own?: Raw): [number, string | undefined] {
    let s: Scale | null | undefined;
    const u = ref(own);
    if (u != null) {
      s = this.unitScale(u);
      // a property's own unit also says what a bare number is; a time's only where it is a time already
      if (s && (type ? s.type !== type : s.type === "TIMEUNIT")) s = null;
    } else s = type ? this.units.get(type) : null;
    if (!s || (s.type === "TIMEUNIT" && (s.factor !== 1 || s.exp !== 0))) return [v, undefined];
    // divided by 1000, not multiplied by 0.001: 102 mm is 0.102 m, not 0.10200000000000001
    const x = v * s.factor;
    return [s.exp < 0 ? x / Number(`1e${-s.exp}`) : x * Number(`1e${s.exp}`), UNIT_TYPES[s.type].unit];
  }

  /** What a unit entity is in SI units: an IfcSIUnit with its prefix, an IfcConversionBasedUnit (feet, inches …) by
   *  its conversion factor; null for any other. */
  private unitScale(id: number, depth = 0): Scale | null {
    const l = this.line(id);
    const type = text(l?.UnitType);
    const t = UNIT_TYPES[type];
    if (!l || !t || depth > 4) return null;
    const kind = this.typeOfEntity(id);
    if (kind === "IFCSIUNIT") {
      if (val(l.Name) !== t.si) return null;
      const prefix = val(l.Prefix);
      const e = prefix == null || prefix === "" ? 0 : PREFIX[String(prefix)];
      return e == null ? null : { type, factor: 1, exp: e * t.power + t.base };
    }
    if (!kind.startsWith("IFCCONVERSIONBASEDUNIT")) return null;
    const m = ref(l.ConversionFactor);
    const ml = m != null ? this.line(m) : null;
    const factor = val(ml?.ValueComponent);
    const base = ref(ml?.UnitComponent);
    const s = base != null ? this.unitScale(base, depth + 1) : null;
    if (typeof factor !== "number" || s?.type !== type) return null;
    return { type, factor: factor * s.factor, exp: s.exp };
  }

  private readUnits(): void {
    const [proj] = this.ids("IFCPROJECT");
    const ua = proj != null ? ref(this.line(proj)?.UnitsInContext) : null;
    if (ua == null) return;
    for (const u of refs(this.line(ua)?.Units)) {
      const s = this.unitScale(u);
      if (s) this.units.set(s.type, s);
    }
  }

  private indexRelations(): void {
    // the same entity related twice (two relationships naming one set, system or classification) counts once
    const push = <K, V>(m: Map<K, V[]>, k: K, v: V, same: (a: V) => boolean = (a) => a === v) => {
      let a = m.get(k);
      if (!a) m.set(k, (a = []));
      if (!a.some(same)) a.push(v);
    };
    for (const r of this.ids("IFCRELDEFINESBYPROPERTIES")) {
      const l = this.line(r);
      // IFC4: one set, or a list of them (IfcPropertySetDefinitionSet)
      const d = l?.RelatingPropertyDefinition;
      const defs = typeof d === "number" ? [d] : refs(d);
      for (const o of refs(l?.RelatedObjects))
        for (const def of defs) push(this.defs, o, { id: def, fromType: false }, (d) => d.id === def);
    }
    for (const r of this.ids("IFCRELDEFINESBYTYPE")) {
      const l = this.line(r);
      const t = ref(l?.RelatingType);
      if (t == null) continue;
      const sets = refs(this.line(t)?.HasPropertySets);
      for (const o of refs(l?.RelatedObjects)) {
        this.typeOf.set(o, t);
        // a set the element has as its own too is its own (once)
        for (const s of sets) push(this.defs, o, { id: s, fromType: true }, (d) => d.id === s);
      }
    }
    for (const r of this.ids("IFCRELASSOCIATESMATERIAL")) {
      const l = this.line(r);
      const mat = ref(l?.RelatingMaterial);
      if (mat != null) for (const o of refs(l?.RelatedObjects)) this.materialOf.set(o, mat);
    }
    for (const r of this.ids("IFCRELASSIGNSTOGROUP")) {
      const l = this.line(r);
      const g = ref(l?.RelatingGroup);
      if (g != null) for (const o of refs(l?.RelatedObjects)) push(this.groupsOf, o, g);
    }
    for (const r of this.ids("IFCRELCOVERSBLDGELEMENTS")) {
      const l = this.line(r);
      const host = ref(l?.RelatingBuildingElement);
      if (host == null) continue;
      for (const c of refs(l?.RelatedCoverings)) {
        push(this.coveringsOf, host, c);
        this.coveredBy.set(c, host);
      }
    }
    // hosts: a door or window fills an opening, the opening voids its host; nested and aggregated parts
    const openingHost = new Map<number, number>();
    for (const r of this.ids("IFCRELVOIDSELEMENT")) {
      const l = this.line(r);
      const host = ref(l?.RelatingBuildingElement);
      const o = ref(l?.RelatedOpeningElement);
      if (host != null && o != null && !openingHost.has(o)) openingHost.set(o, host);
    }
    for (const r of this.ids("IFCRELFILLSELEMENT")) {
      const l = this.line(r);
      const host = openingHost.get(ref(l?.RelatingOpeningElement) ?? -1);
      const e = ref(l?.RelatedBuildingElement);
      if (host != null && e != null) this.hostLinks.push([e, "fills", host]);
    }
    for (const [host, cs] of this.coveringsOf) for (const c of cs) this.hostLinks.push([c, "covers", host]);
    for (const [rel, via] of [
      ["IFCRELNESTS", "nests"],
      ["IFCRELAGGREGATES", "aggregates"],
    ] as const)
      for (const r of this.ids(rel)) {
        const l = this.line(r);
        const whole = ref(l?.RelatingObject);
        if (whole != null) for (const part of refs(l?.RelatedObjects)) this.hostLinks.push([part, via, whole]);
      }
    for (const r of this.ids("IFCRELASSOCIATESCLASSIFICATION")) {
      const l = this.line(r);
      const c = ref(l?.RelatingClassification);
      if (c != null) for (const o of refs(l?.RelatedObjects)) push(this.classOf, o, c);
    }
  }

  private spatialTree(parents: Map<number, number>): TreeNode {
    const [proj] = this.ids("IFCPROJECT");
    if (proj == null) throw new Error("The file has no IfcProject");
    const children = new Map<number, number[]>();
    const add = (p: number, c: number) => {
      if (parents.has(c)) return; // first parent wins (a malformed model can aggregate one element twice)
      parents.set(c, p);
      let a = children.get(p);
      if (!a) children.set(p, (a = []));
      a.push(c);
    };
    for (const r of this.ids("IFCRELAGGREGATES")) {
      const l = this.line(r);
      const p = ref(l?.RelatingObject);
      if (p != null) for (const c of refs(l?.RelatedObjects)) add(p, c);
    }
    for (const r of this.ids("IFCRELCONTAINEDINSPATIALSTRUCTURE")) {
      const l = this.line(r);
      const p = ref(l?.RelatingStructure);
      if (p != null) for (const c of refs(l?.RelatedElements)) add(p, c);
    }
    const seen = new Set<number>();
    const node = (id: number): TreeNode => {
      seen.add(id);
      const l = this.line(id);
      return {
        id,
        type: this.className(id),
        name: text(l?.Name) || text(l?.LongName),
        children: (children.get(id) ?? []).filter((c) => !seen.has(c) && this.entity(c)).map(node),
      };
    };
    return node(proj);
  }

  private element(id: number, cls: string, parents: Map<number, number>): ElementData {
    const l = this.line(id);
    let storey: number | null = null;
    for (let cur: number | undefined = parents.get(id), i = 0; cur != null && i < 50; cur = parents.get(cur), i++) {
      if (this.typeOfEntity(cur) === "IFCBUILDINGSTOREY") {
        storey = cur;
        break;
      }
    }
    if (cls === "IfcBuildingStorey") storey = id;
    const t = this.typeOf.get(id);
    const groups = this.groupsOf.get(id) ?? [];
    const systems = groups.filter((g) => this.isSystem(g));
    const own: number[] = [];
    // type, material, classification, systems (and their own sets), other groups (and theirs), relations
    if (t != null) own.push(this.shared(`type:${t}`, () => this.typeSet(t)));
    const mat = this.materialOf.get(id) ?? (t != null ? this.materialOf.get(t) : undefined);
    if (mat != null) {
      const fromType = !this.materialOf.has(id);
      own.push(
        this.shared(`mat:${mat}:${fromType}`, () => ({
          name: "Material",
          kind: "material",
          fromType,
          props: this.material(mat),
        })),
      );
    }
    const cls2 = [...(this.classOf.get(id) ?? []), ...(t != null ? (this.classOf.get(t) ?? []) : [])];
    if (cls2.length) {
      const fromType = !this.classOf.has(id);
      own.push(
        this.shared(`cls:${cls2.join(",")}:${fromType}`, () => ({
          name: "Classification",
          kind: "class",
          fromType,
          props: this.classification(cls2),
        })),
      );
    }
    for (const [kind, gs] of [
      ["system", systems],
      ["group", groups.filter((g) => !this.isSystem(g))],
    ] as const) {
      if (!gs.length) continue;
      own.push(this.shared(`${kind}:${gs.join(",")}`, () => this.groupSet(kind, gs)));
      // a set a system and a group of the element both have is the element's once
      for (const i of this.groupSets(gs)) if (!own.includes(i)) own.push(i);
    }
    // the sets of the systems and groups those are in, marked as theirs
    for (const i of this.ancestorSets(groups)) if (!own.includes(i)) own.push(i);
    const covers = this.coveringsOf.get(id);
    const host = this.coveredBy.get(id);
    if (covers?.length || host != null) {
      const props: Prop[] = [
        {
          name: "Coverings",
          value: covers?.length ? [...new Set(covers.map((c) => this.name(c) || this.typeName(c)))].join(" / ") : null,
        },
        { name: "Covers", value: host != null ? this.name(host) || this.className(host) : null },
      ].filter((p) => p.value != null && p.value !== "");
      own.push(this.add({ name: "Relations", kind: "rel", fromType: false, props }));
    }
    const psets: number[] = [];
    for (const d of this.defs.get(id) ?? []) {
      const ps = this.readSet(d.id);
      if (ps) psets.push(this.shared(`set:${d.id}:${d.fromType}`, () => ({ ...ps, fromType: d.fromType })));
    }
    return {
      id,
      cls,
      name: text(l?.Name),
      longName: text(l?.LongName),
      objectType: text(l?.ObjectType),
      typeName: this.typeName(id),
      storey,
      attrs: this.attributes(id, l, NO_SKIP),
      sets: [...own.filter((i) => this.sets[i].props.length), ...psets],
      psets,
      systems: [...new Set(systems.map((g) => this.name(g) || `#${g}`))],
      systemTypes: [...new Set(systems.map((g) => this.systemType(g)))],
    };
  }

  private add(s: PropSet): number {
    this.sets.push(s);
    return this.sets.length - 1;
  }

  private shared(key: string, make: () => PropSet): number {
    let i = this.setIndex.get(key);
    if (i == null) this.setIndex.set(key, (i = this.add(make())));
    return i;
  }

  private typeName(id: number): string {
    const t = this.typeOf.get(id);
    return t != null ? this.name(t) : "";
  }

  private isSystem(g: number): boolean {
    return /SYSTEM$/.test(this.typeOfEntity(g));
  }

  /** Every direct attribute of an entity that holds a value, in schema order and named as in the schema: text,
   *  numbers (lengths, areas, volumes converted), enumerations, yes/no, lists of values. References to other entities
   *  (placement, representation, owner history, its sets) are left out. */
  private attributes(id: number, l: Line | null, skip: ReadonlySet<string>): Prop[] {
    const out: Prop[] = [];
    if (!l) return out;
    const type = this.typeOfEntity(id);
    for (const [name, raw] of Object.entries(l)) {
      if (raw == null || name.startsWith("#") || skip.has(name)) continue;
      const k = this.attrKind(type, name);
      if (k.ref) continue;
      let v: Value;
      if (Array.isArray(raw) && !isTyped(raw)) {
        if (k.select && raw.some((x) => typeof x === "number")) continue; // references through a select
        v = raw
          .map(val)
          .filter((x) => x != null && x !== "")
          .join(", ");
      } else if (typeof raw === "number" && k.select) continue;
      else if (k.bool && typeof raw === "string") {
        const b = raw.replace(/\./g, "");
        v = b === "T" ? true : b === "F" ? false : null;
      } else v = val(raw);
      if (v == null || v === "") continue;
      if (typeof v === "number" && k.measure) {
        const [value, unit] = this.metric(v, k.measure);
        out.push({ name, value, ...(unit ? { unit } : {}) });
      } else out.push({ name, value: v });
    }
    return out;
  }

  private attrKind(type: string, name: string): AttrKind {
    const key = `${type}.${name}`;
    let k = this.attrKinds.get(key);
    if (!k) {
      const t = getAttributeTypeForSchema(type, name, this.schema) ?? "";
      k = {
        ref: t !== "" && isKnownType(t),
        select: /Select$/i.test(t),
        bool: /^(IfcBoolean|IfcLogical|BOOLEAN|LOGICAL)$/i.test(t),
        measure: MEASURE[t.toUpperCase()],
      };
      this.attrKinds.set(key, k);
    }
    return k;
  }

  /** The host links whose element and host are both elements of the index (not its spatial structure), each once,
   *  by element, relation and host. */
  private hosts(elements: ElementData[]): [number, Via, number][] {
    const isElement = new Set(elements.filter((e) => !SPATIAL.has(e.cls)).map((e) => e.id));
    const order: Via[] = ["covers", "fills", "nests", "aggregates"];
    const seen = new Set<string>();
    return this.hostLinks
      .filter(([e, v, h]) => {
        const k = `${e}:${v}:${h}`;
        if (e === h || !isElement.has(e) || !isElement.has(h) || seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => a[0] - b[0] || order.indexOf(a[1]) - order.indexOf(b[1]) || a[2] - b[2]);
  }

  /** The systems and groups the given ones are assigned to in turn, nearest first, to any depth, each once (not the
   *  given ones): [group, steps from the given ones]. */
  private ancestors(gs: number[]): [number, number][] {
    const seen = new Set(gs);
    const out: [number, number][] = [];
    let level = gs;
    for (let d = 1; level.length; d++) {
      const next: number[] = [];
      for (const g of level)
        for (const a of this.groupsOf.get(g) ?? []) {
          if (seen.has(a)) continue;
          seen.add(a);
          next.push(a);
          out.push([a, d]);
        }
      level = next;
    }
    return out;
  }

  /** The sets of the systems and groups an element's systems and groups are in, each marked with the way there
   *  (["group"], ["group", "group"] …): theirs, not the element's, so each stays a set of its own. */
  private ancestorSets(gs: number[]): number[] {
    const out: number[] = [];
    for (const [a, d] of this.ancestors(gs))
      for (const def of this.defs.get(a) ?? []) {
        const ps = this.readSet(def.id);
        if (!ps) continue;
        const i = this.shared(`up:${d}:${def.id}`, () => ({
          ...ps,
          fromType: false,
          fromGroup: true,
          via: Array<Via>(d).fill("group"),
        }));
        if (!out.includes(i)) out.push(i);
      }
    return out;
  }

  private typeSet(t: number): PropSet {
    const tl = this.line(t);
    return {
      name: "Type",
      kind: "type",
      fromType: true,
      // its name and class, then every direct attribute it gives (PredefinedType, OperationType, ElementType …)
      props: [
        { name: "Name", value: this.name(t) || null },
        { name: "IFC class", value: this.className(t) },
        ...this.attributes(t, tl, TYPE_SKIP),
      ].filter((p) => p.value !== null && p.value !== ""),
    };
  }

  /** The own sets of the systems (or groups) an element is in: one set per name, in the order the systems give them.
   *  A set only one of them has is that set; sets of one name from several systems are one, each property's distinct
   *  non-empty values joined " / " (one value stays as it is, with its unit). */
  private groupSets(gs: number[]): number[] {
    const byName = new Map<string, number[]>();
    for (const g of gs)
      for (const d of this.defs.get(g) ?? []) {
        const ps = this.readSet(d.id);
        if (!ps) continue;
        const k = `${ps.kind}:${ps.name}`;
        const ids = byName.get(k);
        if (!ids) byName.set(k, [d.id]);
        else if (!ids.includes(d.id)) ids.push(d.id);
      }
    return [...byName.values()].map((ids) =>
      this.shared(`grp:${ids.join(",")}`, () => {
        const sets = ids.map((id) => this.readSet(id) as PropSet);
        if (sets.length === 1) return { ...sets[0], fromGroup: true };
        // property names in the order of first appearance, each with its values in the systems' order
        const cols = new Map<string, Prop[]>();
        for (const s of sets)
          for (const p of s.props) {
            const c = cols.get(p.name);
            if (c) c.push(p);
            else cols.set(p.name, [p]);
          }
        const props: Prop[] = [];
        for (const [name, ps] of cols) {
          const distinct: Prop[] = [];
          for (const p of ps)
            if (p.value != null && p.value !== "" && !distinct.some((x) => String(x.value) === String(p.value)))
              distinct.push(p);
          props.push(
            distinct.length === 0
              ? { name, value: null }
              : distinct.length === 1
                ? distinct[0]
                : { name, value: distinct.map((p) => String(p.value)).join(" / ") },
          );
        }
        return { name: sets[0].name, kind: sets[0].kind, fromType: false, props, fromGroup: true };
      }),
    );
  }

  private groupSet(kind: "system" | "group", gs: number[]): PropSet {
    const join = (f: (g: number) => Value) =>
      [...new Set(gs.map(f).filter((v) => v !== null && v !== ""))].join(" / ") || null;
    return {
      name: kind === "system" ? "System" : "Group",
      kind,
      fromType: false,
      props: [
        { name: "Name", value: join((g) => this.name(g)) },
        { name: "Code", value: join((g) => val(this.line(g)?.LongName) ?? val(this.line(g)?.Description)) },
        { name: "Type", value: join((g) => val(this.line(g)?.PredefinedType) ?? val(this.line(g)?.ObjectType)) },
        { name: "IFC class", value: join((g) => this.className(g)) },
        // the systems and groups each is in in turn, nearest first
        {
          name: "Part of",
          value: join(
            (g) =>
              this.ancestors([g])
                .map(([a]) => this.name(a))
                .filter((n) => n !== "")
                .join(" › ") || null,
          ),
        },
      ].filter((p) => p.value !== null && p.value !== ""),
    };
  }

  /** The type of a system: FI_Järjestelmä's "Järjestelmätyyppi" (Tuloilma …), else its PredefinedType or
   *  ObjectType, else its name without a code in brackets. */
  private systemType(g: number): string {
    let t = this.systemTypeCache.get(g);
    if (t != null) return t;
    const bare = (n: string) =>
      n
        .replace(/^\d+\s+/, "")
        .trim()
        .toLowerCase(); // "04 Järjestelmätyyppi"
    for (const d of this.defs.get(g) ?? []) {
      const p = this.readSet(d.id)?.props.find((x) => SYSTEM_TYPE_PROPS.includes(bare(x.name)));
      if (p?.value != null && p.value !== "") {
        t = String(p.value);
        break;
      }
    }
    if (!t) {
      const l = this.line(g);
      const pre = val(l?.PredefinedType) as string | null;
      t =
        (pre && !/^(NOTDEFINED|USERDEFINED)$/.test(pre) ? pre : text(l?.ObjectType)) ||
        this.name(g).replace(/\s*\([^)]*\)\s*$/, "") ||
        `#${g}`;
    }
    this.systemTypeCache.set(g, t);
    return t;
  }

  /** IfcMaterial, layer set (usage), constituent set, profile set (usage) or list: names, and layers with thickness. */
  private material(id: number): Prop[] {
    const l = this.line(id);
    const kind = this.typeOfEntity(id);
    const nameOf = (r: Raw) => (typeof r === "number" ? text(this.line(r)?.Name) : "");
    let names: string[] = [];
    const props: Prop[] = [];
    const layers = (ls: Line | null) => {
      const items = refs(ls?.MaterialLayers).map((x) => this.line(x));
      names = items.map((x) => nameOf(x?.Material) || text(x?.Name));
      const thick = items.map((x) => this.metric((val(x?.LayerThickness) as number) ?? 0, "LENGTHUNIT"));
      if (val(ls?.LayerSetName)) props.push({ name: "Layer set", value: val(ls?.LayerSetName) });
      if (items.length) {
        props.push({
          name: "Layers",
          value: thick
            .map(([t, unit], i) => `${names[i] || "?"} ${unit ? `${Math.round(t * 1000)} mm` : t}`)
            .join(" / "),
        });
        const unit = thick[0][1];
        props.push({ name: "Thickness", value: thick.reduce((a, [t]) => a + t, 0), ...(unit ? { unit } : {}) });
      }
    };
    const set = (r: Raw) => (typeof r === "number" ? this.line(r) : null);
    if (kind === "IFCMATERIALLAYERSETUSAGE") layers(set(l?.ForLayerSet));
    else if (kind === "IFCMATERIALLAYERSET") layers(l);
    else if (kind === "IFCMATERIALLIST") names = refs(l?.Materials).map(nameOf);
    else if (kind === "IFCMATERIALCONSTITUENTSET")
      names = refs(l?.MaterialConstituents).map((x) => nameOf(this.line(x)?.Material));
    else if (kind === "IFCMATERIALPROFILESETUSAGE" || kind === "IFCMATERIALPROFILESET") {
      const ps = kind === "IFCMATERIALPROFILESET" ? l : set(l?.ForProfileSet);
      names = refs(ps?.MaterialProfiles).map((x) => nameOf(this.line(x)?.Material));
    } else names = [text(l?.Name)];
    const value = [...new Set(names.filter(Boolean))].join(" / ") || null;
    return [{ name: "Material", value }, ...props].filter((p) => p.value !== null && p.value !== "");
  }

  /** Classification references per system (IfcClassification): its code and name, e.g. Talo 2000: 1231 Ulkoseinät. */
  private classification(ids: number[]): Prop[] {
    const out = new Map<string, string>();
    for (const id of ids) {
      const l = this.line(id);
      const code = text(l?.Identification) || text(l?.ItemReference);
      const name = text(l?.Name);
      let src = ref(l?.ReferencedSource);
      let system = "";
      for (let guard = 0; src != null && guard < 10; guard++) {
        const sl = this.line(src);
        if (this.typeOfEntity(src) === "IFCCLASSIFICATION") {
          system = text(sl?.Name);
          break;
        }
        src = ref(sl?.ReferencedSource);
      }
      const v = [code, name].filter(Boolean).join(" ");
      const key = system || "Classification";
      if (v && !out.has(key)) out.set(key, v);
    }
    return [...out].map(([name, value]) => ({ name, value }));
  }

  /** A value, a figure converted where the model states its unit (its property's own, else the project's for its
   *  measure type). */
  private measure(x: Raw, own: Raw): [Value, string | undefined] {
    const v = val(x);
    if (typeof v !== "number") return [v, undefined];
    return this.metric(v, (isTyped(x) && MEASURE[x[0]]) || null, own);
  }

  private readSet(id: number): PropSet | null {
    const cached = this.psetCache.get(id);
    if (cached !== undefined) return cached;
    const l = this.line(id);
    let ps: PropSet | null = null;
    if (this.typeOfEntity(id) === "IFCELEMENTQUANTITY") {
      const props: Prop[] = [];
      const take = (items: number[], prefix: string) => {
        for (const q of items) {
          const ql = this.line(q);
          if (ql?.HasQuantities) {
            take(refs(ql.HasQuantities), `${prefix}${text(ql.Name)}.`); // IfcPhysicalComplexQuantity
            continue;
          }
          const key = Object.keys(QTO_TYPE).find((k) => ql?.[k] != null);
          if (!key || !ql) continue;
          const type = QTO_TYPE[key];
          const v = Number(val(ql[key]));
          const [value, unit] = type ? this.metric(v, type, ql.Unit) : [v, type === "" ? "pcs" : undefined];
          props.push({ name: prefix + text(ql.Name), value, ...(unit ? { unit } : {}) });
        }
      };
      take(refs(l?.Quantities), "");
      ps = { name: text(l?.Name) || "Quantities", kind: "qto", fromType: false, props };
    } else if (l?.HasProperties) {
      const props: Prop[] = [];
      const take = (items: number[], prefix: string) => {
        for (const p of items) {
          const pl = this.line(p);
          if (!pl) continue;
          const name = prefix + text(pl.Name);
          if (pl.HasProperties) {
            take(refs(pl.HasProperties), `${name}.`); // IfcComplexProperty
            continue;
          }
          const kind = this.typeOfEntity(p);
          let v: Value = null;
          let unit: string | undefined;
          if (kind === "IFCPROPERTYSINGLEVALUE") [v, unit] = this.measure(pl.NominalValue, pl.Unit);
          else if (kind === "IFCPROPERTYENUMERATEDVALUE") v = list(pl.EnumerationValues).map(val).join(", ");
          else if (kind === "IFCPROPERTYLISTVALUE") v = list(pl.ListValues).map(val).join(", ");
          else if (kind === "IFCPROPERTYBOUNDEDVALUE") {
            // "min – max" (the set point if given)
            const [lo, u1] = this.measure(pl.LowerBoundValue, pl.Unit);
            const [hi, u2] = this.measure(pl.UpperBoundValue, pl.Unit);
            const [sp, u3] = this.measure(pl.SetPointValue, pl.Unit);
            unit = u1 ?? u2 ?? u3;
            v = sp ?? [lo, hi].filter((x) => x != null).join(" – ");
          } else if (kind === "IFCPROPERTYTABLEVALUE") {
            const defined = list(pl.DefinedValues);
            v = list(pl.DefiningValues)
              .map((e, i) => `${val(e)}: ${val(defined[i])}`)
              .join(", ");
          } else if (kind === "IFCPROPERTYREFERENCEVALUE") {
            const r = ref(pl.PropertyReference);
            v = r != null ? `#${r}` : null;
          }
          props.push({ name, value: v, ...(unit ? { unit } : {}) });
        }
      };
      take(refs(l.HasProperties), "");
      ps = { name: text(l.Name) || "Properties", kind: "pset", fromType: false, props };
    }
    this.psetCache.set(id, ps);
    return ps;
  }
}

/** A class whose instances belong in the spatial tree: building elements and the spatial structure. Not openings
 *  (they void an element) nor virtual elements (space boundaries). For checking that a reader left nothing out. */
export function isPlacedProductType(type: string): boolean {
  const chain = getInheritanceChainAcrossSchemas(type.toUpperCase());
  return (
    chain.includes("IfcSpatialStructureElement") ||
    (chain.includes("IfcElement") && !chain.includes("IfcFeatureElement") && !chain.includes("IfcVirtualElement"))
  );
}

/** Parses IFC bytes with IFClite's columnar parser. */
export async function parseStore(bytes: Uint8Array): Promise<IfcDataStore> {
  const buf =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : (bytes.slice().buffer as ArrayBuffer);
  return new IfcParser().parseColumnar(buf);
}

/** Parses IFC bytes and reads the model index (the parsed store is dropped afterwards). */
export async function readIndex(bytes: Uint8Array): Promise<ModelIndexData> {
  return new IfcLiteReader(await parseStore(bytes)).read();
}
