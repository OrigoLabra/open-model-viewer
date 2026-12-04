/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { ElementData, ModelIndexData, Prop, PropSet, TreeNode } from "./types.ts";

/**
 * Read access to a model's data (ModelIndexData) for the UI and the takeoff: by element, by class, its sets.
 * Engine-independent: whatever reads the model (IFClite in the browser, natively on the desktop) fills the same data.
 */
export class ModelIndex {
  readonly data: ModelIndexData;
  private byId = new Map<number, ElementData>();
  private byClass = new Map<string, number[]>();
  private parents = new Map<number, number>();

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
}
