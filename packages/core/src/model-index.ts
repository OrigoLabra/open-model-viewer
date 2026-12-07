/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { ElementData, GroupData, ModelIndexData, Prop, PropSet, TreeNode, Via } from "./types.ts";

/** What another element says of an element, found along the relations from it (ModelIndex.inherited). */
export interface Inherited {
  /** The other element (a host: the pipe an insulation covers, the wall a door is in). */
  from: number;
  /** The relations from the element to it: ["covers"], ["fills"], ["covers", "aggregates"] … */
  via: Via[];
  /** Its sets as it has them (its own, its type's, its systems'), its attributes and relations left out. */
  sets: PropSet[];
}

const NONE: readonly Inherited[] = [];
/** How many elements' inherited sets are kept (the inspector's element, a few around it); a column looks the rest up. */
const KEEP = 256;

/**
 * Read access to a model's data (ModelIndexData) for the UI and the takeoff: by element, by class, its sets.
 * Engine-independent: whatever reads the model (IFClite in the browser, natively on the desktop) fills the same data.
 */
export class ModelIndex {
  readonly data: ModelIndexData;
  private byId = new Map<number, ElementData>();
  private byClass = new Map<string, number[]>();
  private parents = new Map<number, number>();
  /** The index's host references sorted by element (as the readers write them), looked up by binary search: no copy. */
  private hostRefs: readonly [number, Via, number][];
  private inheritedOf = new Map<number, readonly Inherited[]>();

  constructor(data: ModelIndexData) {
    if (data.version !== 1) throw new Error(`Unsupported model index version ${data.version}`);
    this.data = data;
    for (const e of data.elements) {
      this.byId.set(e.id, e);
      let a = this.byClass.get(e.cls);
      if (!a) this.byClass.set(e.cls, (a = []));
      a.push(e.id);
    }
    const walk = (n: TreeNode) => {
      for (const c of n.children) {
        this.parents.set(c.id, n.id);
        walk(c);
      }
    };
    walk(data.tree);
    const h = data.hosts ?? [];
    let sorted = true;
    for (let i = 1; i < h.length && sorted; i++) sorted = h[i - 1][0] <= h[i][0];
    this.hostRefs = sorted ? h : [...h].sort((a, b) => a[0] - b[0]);
  }

  get schema(): string {
    return this.data.schema;
  }

  get tree(): TreeNode {
    return this.data.tree;
  }

  get(id: number): ElementData | undefined {
    return this.byId.get(id);
  }

  has(id: number): boolean {
    return this.byId.has(id);
  }

  /** Every element (spatial containers included), in the model's order. */
  elements(): readonly ElementData[] {
    return this.data.elements;
  }

  /** The classes in the model with their elements' ids. */
  classes(): ReadonlyMap<string, number[]> {
    return this.byClass;
  }

  ofClass(cls: string): number[] {
    return this.byClass.get(cls) ?? [];
  }

  parent(id: number): number | undefined {
    return this.parents.get(id);
  }

  name(id: number): string {
    return this.byId.get(id)?.name ?? "";
  }

  /** Name, else long name, else the type's name. */
  label(id: number): string {
    const e = this.byId.get(id);
    return e ? e.name || e.longName || e.typeName : "";
  }

  cls(id: number): string {
    return this.byId.get(id)?.cls ?? "";
  }

  storeyOf(id: number): number | null {
    return this.byId.get(id)?.storey ?? null;
  }

  /** A storey's elevation in metres, or null. */
  elevation(id: number): number | null {
    return this.data.elevations[id] ?? null;
  }

  attributes(id: number): Prop[] {
    return this.byId.get(id)?.attrs ?? [];
  }

  /** Its property and quantity sets: own first, then its type's. */
  propertySets(id: number): PropSet[] {
    return (this.byId.get(id)?.psets ?? []).map((i) => this.data.sets[i]);
  }

  /** Everything the model says of an element as sets: attributes, type, material, classification, systems,
   *  relations, then its property and quantity sets. */
  allSets(id: number): PropSet[] {
    const e = this.byId.get(id);
    if (!e) return [];
    const attrs: PropSet = { name: "Attributes", kind: "attr", fromType: false, props: e.attrs };
    return [...(e.attrs.length ? [attrs] : []), ...e.sets.map((i) => this.data.sets[i])];
  }

  /** A system or group by its index (PropSet.groups). */
  group(i: number): GroupData | undefined {
    return this.data.groups?.[i];
  }

  /** The elements an element covers, fills (through its opening), is nested in or is a part of: [relation, host]. */
  hosts(id: number): readonly [Via, number][] {
    const h = this.hostRefs;
    let lo = 0;
    let hi = h.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (h[mid][0] < id) lo = mid + 1;
      else hi = mid;
    }
    const out: [Via, number][] = [];
    for (let i = lo; i < h.length && h[i][0] === id; i++) out.push([h[i][1], h[i][2]]);
    return out;
  }

  /**
   * What the element's hosts say of it, nearest first: the hosts, then their hosts, to any depth, each once (a loop
   * in a model ends where it meets an element already seen). Looked up from the hosts' own sets when asked, nothing
   * copied into the index; the last few elements' answers are kept. An element without a host costs a lookup.
   */
  inherited(id: number): readonly Inherited[] {
    const known = this.inheritedOf.get(id);
    if (known) return known;
    const first = this.hosts(id);
    if (!first.length) return NONE;
    const out: Inherited[] = [];
    const seen = new Set([id]);
    let level: [number, Via[]][] = [[id, []]];
    while (level.length) {
      const next: [number, Via[]][] = [];
      for (const [n, path] of level)
        for (const [v, h] of n === id ? first : this.hosts(n)) {
          if (seen.has(h) || !this.byId.has(h)) continue;
          seen.add(h);
          const via = [...path, v];
          next.push([h, via]);
          out.push({ from: h, via, sets: this.allSets(h).filter((s) => s.kind !== "attr" && s.kind !== "rel") });
        }
      level = next;
    }
    if (this.inheritedOf.size >= KEEP) this.inheritedOf.delete(this.inheritedOf.keys().next().value as number);
    this.inheritedOf.set(id, out);
    return out;
  }
}
