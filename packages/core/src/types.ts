/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A property's value as the model gives it: text, a number (converted to SI units), yes/no, or nothing. */
export type Value = string | number | boolean | null;

export interface Prop {
  name: string;
  value: Value;
  /** The figure's unit: "m", "m²", "m³", "pcs", "kg", "s", or any other SI unit ("m³/s", "Pa", "°C") – set where the
   *  model states what the figure is in. */
  unit?: string;
}

/**
 * What a set is:
 * - attr: the element's own attributes
 * - type: its type object
 * - material, class: associated material and classification
 * - system, group: the systems and groups it is assigned to
 * - rel: other relations (coverings)
 * - pset, qto: property and quantity sets
 */
export type SetKind = "attr" | "type" | "material" | "class" | "system" | "group" | "rel" | "pset" | "qto";

/**
 * A relation along which an element takes what another object says, from the element towards that object:
 * - covers: a covering (insulation, cladding) → the element it covers
 * - fills: a door or window → the element its opening is in (a wall, a roof)
 * - nests: a part → the element it is nested in
 * - aggregates: a part → its assembly (a stair, a curtain wall), not the spatial structure
 * - group: a system or group → the system or group it is assigned to in turn
 */
export type Via = "covers" | "fills" | "nests" | "aggregates" | "group";
export const VIAS: readonly Via[] = ["covers", "fills", "nests", "aggregates", "group"];

export interface PropSet {
  name: string;
  kind: SetKind;
  /** Inherited from the element's type object. */
  fromType: boolean;
  /** A set of a system or group the element is in (e.g. FI_Järjestelmä), not of the element itself. */
  fromGroup?: boolean;
  props: Prop[];
  /** A set of an object further away than the element's own systems and groups: the relations from those to it
   *  (["group"]: a system or group its system or group is in). Never one of the element's own sets. */
  via?: Via[];
  /** The systems or groups a System or Group set is of: indexes into ModelIndexData.groups. */
  groups?: number[];
}

/** A system or group of the model. */
export interface GroupData {
  name: string;
  /** Its long name, else its description. */
  code: string;
  /** Its predefined type, else its own (ObjectType); "" where the model does not define one. */
  type: string;
  /** The systems and groups it is in in turn: indexes into ModelIndexData.groups. A malformed model can have a loop. */
  in: number[];
}

/** A node of the spatial tree (project → site → building → storey → elements). */
export interface TreeNode {
  id: number;
  /** IFC class in schema spelling: IfcWall. */
  type: string;
  name: string;
  children: TreeNode[];
}

/** One element of the model with everything the viewer and the takeoff need, in a form that can be cached. */
export interface ElementData {
  id: number;
  /** IFC class in schema spelling: IfcWall. */
  cls: string;
  name: string;
  longName: string;
  objectType: string;
  /** The name of its type object (IfcWallType …), or "". */
  typeName: string;
  /** Its storey (express id), or null. */
  storey: number | null;
  /** Its own attributes (GlobalId, Name, Tag …). */
  attrs: Prop[];
  /** Indexes into ModelIndexData.sets: type, material, classification, systems, relations, then its psets/qtos. */
  sets: number[];
  /** Indexes into ModelIndexData.sets: only its property and quantity sets (own first, then its type's). */
  psets: number[];
  /** The names of the systems it is assigned to. */
  systems: string[];
  /** The types of those systems (FI_Järjestelmä "Järjestelmätyyppi", PredefinedType …). */
  systemTypes: string[];
  /** The names of the presentation layers it is on, each once, in order; left out when there are none. */
  layers?: string[];
}

/**
 * The model's data as one plain, serialisable object: every set is stored once and elements refer to sets by index,
 * so a property set shared by thousands of elements (a type's) costs memory once. Produced by an engine (IFClite:
 * @open-model-viewer/engine-ifclite).
 */
export interface ModelIndexData {
  version: 1;
  /** IFC2X3, IFC4, IFC4X3 … */
  schema: string;
  tree: TreeNode;
  sets: PropSet[];
  elements: ElementData[];
  /** Storey express id → elevation in metres (for ordering storeys). */
  elevations: Record<number, number>;
  /** The elements' hosts as references only: [element, relation, host], by element, relation and host. What a host
   *  says is looked up when needed (ModelIndex.inherited), not copied to the element. */
  hosts?: [number, Via, number][];
  /** What the file's header says; an index cached before it was read has none. */
  header?: FileHeader;
  /** The systems and groups elements are in, and those these are in, each once (PropSet.groups). */
  groups?: GroupData[];
}

/** Who made the file, with what and when, as the IFC file's header states it ("" where it states nothing). */
export interface FileHeader {
  author: string;
  organization: string;
  /** The application that wrote the file (originating_system). */
  application: string;
  /** time_stamp: ISO 8601 when well formed. */
  time: string;
}
