/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What the properties panel shows of one element: what it is in three short groups, its quantity sets and its property
// sets, each a view of its own; the search over them; which sets are open. Nothing here knows React, the store or the
// language: the caller gives the words.
import {
  expressIdOf,
  type ModelIndex,
  type Prop,
  type PropSet,
  SPATIAL,
  type Value,
  type Via,
} from "@open-model-viewer/core";
import { inspectorHosts, inspectorSets } from "@open-model-viewer/takeoff";

/** The panel's views, in their order. */
export const VIEWS = ["info", "quantities", "properties"] as const;
export type View = (typeof VIEWS)[number];

/** The info view's groups, in their order: what the element is, where it is, what it belongs to. */
export const GROUPS = ["what", "where", "belongs"] as const;
export type Group = (typeof GROUPS)[number];

/** The panel's words in the user's language. */
export interface Words {
  compare: (a: string, b: string) => number;
  /** A set's name as shown. */
  setName: (s: Pick<PropSet, "name" | "kind">) => string;
  /** A property's value as shown, with its unit. */
  value: (v: Value, unit?: string) => string;
  /** An IFC class as shown. */
  className: (cls: string) => string;
  /** One site, building, storey … by its IFC class. */
  place: (cls: string) => string;
  /** An info group's name. */
  group: (g: Group) => string;
  /** The names of the rows that are not the model's own properties. */
  cls: string;
  code: string;
  type: string;
  id: string;
  model: string;
  layers: string;
  /** A system or group without a name. */
  unnamed: string;
}

/** A row's name and value, and for a system or group in others their names from the top down (its value last). */
interface Row extends Prop {
  above?: string[];
}

export interface PanelProp extends Row {
  /** Its place in the set: stays the same when others are left out. */
  at: number;
}

/** Whose set it is when it is not the element's (or its host's) own: its type's, its systems' or groups', or that of
 *  the systems and groups those are in. */
export type Mark = "type" | "system" | "up";

export interface PanelSet {
  /** Its place in the element's sets: stays the same when others are left out. */
  at: number;
  view: View;
  /** Its name as shown. */
  name: string;
  mark?: Mark;
  /** Its view, its name and whose it is: what its open or closed state is remembered by. */
  key: string;
  /** Open until the user closes it. */
  open: boolean;
  props: PanelProp[];
}

/** An element's sets as the panel lists them: the element's own, then each host's. */
export interface PanelSets {
  own: PanelSet[];
  hosts: { from: number; via: Via[]; sets: PanelSet[] }[];
}

const filled = (p: Prop) => p.value != null && p.value !== "";

/** Names in the language's order: those beginning with a number first, by the number (2 before 10). */
export function nameOrder(locale: string): (a: string, b: string) => number {
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const rank = (s: string) => (/^\s*\d/.test(s) ? 0 : 1);
  return (a, b) => rank(a) - rank(b) || compare(a, b);
}

/** How many ways up a system or group is shown with: a group in many that are in many has no end of them. */
const MAX_WAYS = 20;

/** The ways from the top down to a system or group: those it is in. One that is in several has a way through each. */
function waysDown(m: ModelIndex, group: number): number[][] {
  const out: number[][] = [];
  const climb = (way: number[]) => {
    if (out.length >= MAX_WAYS) return;
    // a loop in a malformed model ends where it meets itself
    const up = (m.group(way[0])?.in ?? []).filter((g) => !way.includes(g));
    if (!up.length) out.push(way.slice(0, -1));
    for (const g of up) climb([g, ...way]);
  };
  climb([group]);
  return out;
}

/** A row for each of a set's systems or groups, with what it is in; its code and type, where they say more. */
function groupRows(m: ModelIndex, s: PropSet, words: Words): Row[] {
  const label = words.setName(s);
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const i of s.groups ?? []) {
    const g = m.group(i);
    if (!g) continue;
    const value = g.name || words.unnamed;
    const said = (text: string) => text === "" || fold(g.name).includes(fold(text));
    const more: Row[] = [];
    if (!said(g.code)) more.push({ name: `${label} · ${words.code}`, value: g.code });
    if (!said(g.type) && g.type !== g.code) more.push({ name: `${label} · ${words.type}`, value: g.type });
    const own: Row[] = waysDown(m, i).map((way) => {
      const above = way.map((x) => m.group(x)?.name ?? "").filter((n) => n !== "");
      return above.length ? { name: label, value, above } : { name: label, value };
    });
    // alike in every way: once
    const fresh = own.filter((r) => {
      const key = JSON.stringify([r, more]);
      return !seen.has(key) && seen.add(key);
    });
    if (fresh.length) rows.push(...fresh, ...more);
  }
  return rows;
}

/** What an element is and what it belongs to, from its layers and its sets that are neither properties nor quantities. */
function infoProps(
  m: ModelIndex,
  sets: readonly PropSet[],
  words: Words,
  layers: readonly string[] = [],
): { name: Prop[]; what: Prop[]; belongs: Row[] } {
  const name: Prop[] = [];
  const type: Prop[] = [];
  const attrs: Prop[] = [];
  const typeMore: Prop[] = [];
  const belongs: Row[] = [];
  const more: Prop[] = [];
  for (const kind of ["attr", "type", "material", "class", "system", "group", "rel"])
    for (const s of sets) {
      if (s.kind !== kind) continue;
      // an index read before the groups were in it has their names only, as the set's properties
      if (s.groups && m.data.groups) {
        belongs.push(...groupRows(m, s, words));
        continue;
      }
      for (const p of s.props) {
        if (kind === "attr") (p.name === "Name" || p.name === "LongName" ? name : attrs).push(p);
        else if (kind === "rel") more.push(p);
        else {
          // the type's name is the type, the material's the material; the rest says whose it is
          const main = p.name === "Name" || p.name === s.name;
          const label = words.setName(s);
          const named = { ...p, name: main ? label : `${label} · ${p.name}` };
          if (kind === "type") (main ? type : typeMore).push(named);
          else (main || kind === "class" ? belongs : more).push(named);
        }
      }
    }
  belongs.push({ name: words.layers, value: layers.join(" / ") });
  return { name, what: [...type, ...attrs, ...typeMore], belongs: [...belongs, ...more] };
}

/** Where an element is: its model's file, and the site, building, storey and space the model has it in. */
function whereProps(m: ModelIndex, id: number, words: Words, file: string | undefined): Prop[] {
  const places: Prop[] = [];
  for (let p = m.parent(id); p != null; p = m.parent(p)) {
    const cls = m.cls(p);
    if (SPATIAL.has(cls) && cls !== "IfcProject") places.unshift({ name: words.place(cls), value: m.label(p) });
  }
  return [{ name: words.model, value: file ?? null }, ...places];
}

const MARKS: readonly (Mark | undefined)[] = [undefined, "type", "system", "up"];
const markOf = (s: PropSet): Mark | undefined =>
  s.via ? "up" : s.fromGroup ? "system" : s.fromType ? "type" : undefined;

/** Everything the panel has of an element: what it is, then its quantity and property sets, its own before its type's,
 *  its systems' and those above. `file`: the name of its model's file. */
export function panelSets(m: ModelIndex, id: number, words: Words, file?: string): PanelSets {
  let at = 0;
  const place = (props: readonly Row[]): PanelProp[] => props.map((p, i) => ({ ...p, at: i }));
  const info = (groups: Partial<Record<Group, Row[]>>, host: boolean): PanelSet[] =>
    GROUPS.flatMap((g) => {
      const props = place((groups[g] ?? []).filter(filled));
      if (!props.length) return [];
      return [
        { at: at++, view: "info", name: words.group(g), key: `info:${host ? "host:" : ""}${g}`, open: !host, props },
      ];
    });
  const split = (sets: readonly PropSet[], host: boolean): PanelSet[] => {
    const of = (kind: PropSet["kind"], view: View) =>
      MARKS.flatMap((mark) =>
        sets
          .filter((s) => s.kind === kind && markOf(s) === mark)
          // by name; those of the systems and groups above stay nearest first
          .sort((a, b) => (mark === "up" ? 0 : words.compare(a.name, b.name)))
          .map((s) => ({
            at: at++,
            view,
            name: words.setName(s),
            mark,
            key: `${view}:${host ? "host" : (mark ?? "own")}:${s.name}`,
            open: !host,
            props: place(s.props).sort((a, b) => words.compare(a.name, b.name)),
          })),
      );
    return [...of("qto", "quantities"), ...of("pset", "properties")];
  };

  const attrs: PropSet = { name: "Attributes", kind: "attr", fromType: false, props: m.attributes(id) };
  const sets = inspectorSets(m, id, words.compare);
  const { name, what, belongs } = infoProps(m, [attrs, ...sets], words, m.get(id)?.layers);
  const cls: Prop = { name: words.cls, value: words.className(m.cls(id)) };
  const ifcId: Prop = { name: words.id, value: `#${expressIdOf(id)}` };
  const groups = { what: [...name, cls, ...what, ifcId], where: whereProps(m, id, words, file), belongs };
  return {
    own: [...info(groups, false), ...split(sets, false)],
    hosts: inspectorHosts(m, id, words.compare).map((h) => ({
      from: h.from,
      via: h.via,
      sets: [...info(infoProps(m, h.sets, words), true), ...split(h.sets, true)],
    })),
  };
}

/** The sets shown, the element's own and its hosts' together. */
export const allSets = (p: PanelSets): PanelSet[] => [...p.own, ...p.hosts.flatMap((h) => h.sets)];

/** The sets `keep` leaves something of; hosts without any are left out. */
const filtered = (p: PanelSets, keep: (s: PanelSet) => PanelSet | null): PanelSets => {
  const of = (sets: PanelSet[]) => sets.map(keep).filter((s) => s != null);
  return {
    own: of(p.own),
    hosts: p.hosts.map((h) => ({ ...h, sets: of(h.sets) })).filter((h) => h.sets.length),
  };
};

/** The sets of one view. */
export function inView(p: PanelSets, view: View): PanelSets {
  const out = filtered(p, (s) => (s.view === view ? s : null));
  // what an element is tells its hosts too, also one that says nothing more
  if (view === "info") out.hosts = p.hosts.map((h) => ({ ...h, sets: h.sets.filter((s) => s.view === "info") }));
  return out;
}

/** Text as the search compares it: case, the kind of space or minus and a figure's digit groups do not matter. */
const fold = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/−/g, "-")
    .replace(/\s+/g, " ")
    .replace(/(\d) (?=\d)/g, "$1");

/** The search text as it is compared; "" when nothing is searched. */
export const searchText = (query: string) => fold(query.trim());

/**
 * The sets of every view with only the properties that match. A hit on a set's name keeps the whole set, a hit on a
 * property's name or value that property.
 */
export function search(p: PanelSets, query: string, words: Pick<Words, "value">): PanelSets {
  const q = searchText(query);
  if (!q) return p;
  return filtered(p, (s) => {
    // the info groups are not sets of the model: their rows are looked for, not their names
    if (s.view !== "info" && fold(s.name).includes(q)) return s;
    const props = s.props.filter((x) =>
      [x.name, words.value(x.value, x.unit), ...(x.above ?? [])].some((text) => fold(text).includes(q)),
    );
    return props.length ? { ...s, props } : null;
  });
}

/** The sets the user has opened or closed, by their keys, and `view:*` for all of a view's sets, those of elements not
 *  seen yet too. Only what differs from how it is otherwise. */
export type OpenSets = Readonly<Record<string, boolean>>;

/** Whether a set is open when the user has not opened or closed it itself. */
const otherwise = (open: OpenSets, s: PanelSet): boolean => open[`${s.view}:*`] ?? s.open;

export const isOpen = (open: OpenSets, s: PanelSet): boolean => open[s.key] ?? otherwise(open, s);

/** `open` with one set opened or closed. */
export function withOpen(open: OpenSets, s: PanelSet, on: boolean): OpenSets {
  const { [s.key]: _, ...out } = open;
  return on === otherwise(open, s) ? out : { ...out, [s.key]: on };
}

/** `open` with all the sets of a view opened or closed, also those of the elements to come. */
export const withAllOpen = (open: OpenSets, view: View, on: boolean): OpenSets => ({
  ...Object.fromEntries(Object.entries(open).filter(([k]) => !k.startsWith(`${view}:`))),
  [`${view}:*`]: on,
});
