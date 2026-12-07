/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What the properties panel shows of one element: its sets and its hosts', narrowed by the search and the favourites,
// and which sets are open. Nothing here knows React, the store or the language: the caller gives the words.
import type { ModelIndex, Prop, PropSet, Value, Via } from "@open-model-viewer/core";
import { inspectorHosts, inspectorSets, propKey, type Scope } from "@open-model-viewer/takeoff";

/** The panel's words in the user's language. */
export interface Words {
  compare: (a: string, b: string) => number;
  /** A set's name as shown. */
  setName: (s: PropSet) => string;
  /** A property's value as shown, with its unit. */
  value: (v: Value, unit?: string) => string;
}

export interface PanelProp extends Prop {
  /** Its place in the set: stays the same when others are left out. */
  at: number;
  /** The favourite it would be: its set's name, its own name and whose set it is (propKey). */
  key: string;
}

export interface PanelSet {
  /** Its place in the element's sets: stays the same when others are left out. */
  at: number;
  set: PropSet;
  /** Its name as shown. */
  name: string;
  /** The set's name and whose it is: what its open or closed state is remembered by. */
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

/** Every set of an element in the panel's order, its attributes first. */
export function panelSets(m: ModelIndex, id: number, words: Words): PanelSets {
  let at = 0;
  const panel = (set: PropSet, host: boolean): PanelSet => {
    const via: Scope | undefined = host ? "host" : set.via ? "up" : undefined;
    // an element's own set and its type's of the same name are told apart when opened and closed, not as favourites
    // (a property moves between them from model to model)
    const whose = via ?? (set.fromType ? "type" : set.fromGroup ? "group" : "own");
    return {
      at: at++,
      set,
      name: words.setName(set),
      key: `${whose}:${set.name}`,
      open: !host,
      props: set.props.map((p, i) => ({ ...p, at: i, key: propKey(set.name, p.name, via) })),
    };
  };
  // the same name as in the tables' column catalog (allSets)
  const attrs: PropSet = { name: "Attributes", kind: "attr", fromType: false, props: m.attributes(id) };
  return {
    own: [attrs, ...inspectorSets(m, id, words.compare)].map((s) => panel(s, false)),
    hosts: inspectorHosts(m, id, words.compare).map((h) => ({
      from: h.from,
      via: h.via,
      sets: h.sets.map((s) => panel(s, true)),
    })),
  };
}

/** The sets shown, the element's own and its hosts' together. */
export const allSets = (p: PanelSets): PanelSet[] => [...p.own, ...p.hosts.flatMap((h) => h.sets)];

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
 * The sets with only the properties that match. A hit on a set's name keeps the whole set, a hit on a property's name
 * or value that property; with `favourites` only those properties, searched the same way. Sets left without
 * properties, and hosts without sets, are left out.
 */
export function narrow(
  p: PanelSets,
  { query = "", favourites }: { query?: string; favourites?: ReadonlySet<string> },
  words: Pick<Words, "value">,
): PanelSets {
  const q = searchText(query);
  if (!q && !favourites) return p;
  const keep = (sets: PanelSet[]) => {
    const out: PanelSet[] = [];
    for (const s of sets) {
      const whole = !q || fold(s.name).includes(q);
      const props = s.props.filter(
        (x) =>
          (!favourites || favourites.has(x.key)) &&
          (whole || fold(x.name).includes(q) || fold(words.value(x.value, x.unit)).includes(q)),
      );
      // a set whose name is searched for is found even when it is empty
      if (props.length || (q && whole && !favourites)) out.push({ ...s, props });
    }
    return out;
  };
  return {
    own: keep(p.own),
    hosts: p.hosts.map((h) => ({ ...h, sets: keep(h.sets) })).filter((h) => h.sets.length),
  };
}

/** The favourites with `key` added or, when it is one already, taken away. */
export const toggleFavourite = (favourites: readonly string[], key: string): string[] =>
  favourites.includes(key) ? favourites.filter((k) => k !== key) : [...favourites, key];

/** The sets the user has opened or closed, by PanelSet.key: only those that differ from how they are at first. */
export type OpenSets = Readonly<Record<string, boolean>>;

/** The view's own memory: in the favourites every set is open at first, whatever is closed among all the sets. */
const openKey = (s: PanelSet, favourites: boolean) => (favourites ? `favourites:${s.key}` : s.key);

export function isOpen(open: OpenSets, s: PanelSet, favourites = false): boolean {
  return open[openKey(s, favourites)] ?? (favourites || s.open);
}

/** `open` with the sets opened or closed. */
export function withOpen(open: OpenSets, sets: readonly PanelSet[], on: boolean, favourites = false): OpenSets {
  const out = { ...open };
  for (const s of sets) {
    const k = openKey(s, favourites);
    if (on === (favourites || s.open)) delete out[k];
    else out[k] = on;
  }
  return out;
}
