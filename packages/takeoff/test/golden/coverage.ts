/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The display path's coverage of a model index: what the reader read must reach the screen. For every element the
// app shows (the tables' rows, the inspector's elements):
// - the Columns menu (catalogOf) offers every set and property it has, and counts it there once per element;
// - the inspector shows every set and every property of it (systems' and groups' sets included), and after them
//   every host's (ModelIndex.inherited) with its sets;
// - a chosen column (propCol + fillProp) holds the index's value: the first set of that name with a value, of the
//   element's own sets (then its type's, its systems'), of the systems above its own (via), or of its hosts nearest first.
// What others say of an element (its hosts', the systems above's) is always a set and a column of its own, never
// mixed with the element's.
// Returns the problems found (empty when the display shows the index whole). Used by the unit tests on the
// synthetic and the native test models and by the golden runs on your own models.
import { type Inherited, type ModelIndex, type PropSet, SPATIAL } from "@open-model-viewer/core";
import {
  type CatalogSet,
  elementsDataset,
  LABELS,
  propCol,
  type Row,
  catalogOf as realCatalogOf,
  fillProp as realFillProp,
  inspectorHosts as realInspectorHosts,
  inspectorSets as realInspectorSets,
  roomsDataset,
  type Scope,
  unitLabel,
} from "../../src/index.ts";

/** The display functions under test (the real ones unless a test hands in broken ones to see the check fail). */
export interface DisplayPath {
  catalogOf: typeof realCatalogOf;
  fillProp: typeof realFillProp;
  inspectorSets: typeof realInspectorSets;
  inspectorHosts: typeof realInspectorHosts;
}

const REAL: DisplayPath = {
  catalogOf: realCatalogOf,
  fillProp: realFillProp,
  inspectorSets: realInspectorSets,
  inspectorHosts: realInspectorHosts,
};
const L = LABELS.fi;
const MAX = 20;
const empty = (v: unknown) => v == null || v === "";
const key = (set: string, prop: string) => `${set}\u0001${prop}`;
const show = (k: string) => k.replace("\u0001", " / ");
const near = (s: PropSet) =>
  ["own", "own pset", "type", "type pset", "group", "group pset"].indexOf(
    `${s.fromGroup ? "group" : s.fromType ? "type" : "own"}${s.kind === "pset" ? " pset" : ""}`,
  );
/** The sets an element has in each scope, nearest first: its own (before its type's, before its systems'), the
 *  systems above's, its hosts'. */
const scopes = (m: ModelIndex, id: number): [Scope | undefined, PropSet[]][] => [
  [
    undefined,
    m
      .allSets(id)
      .filter((s) => !s.via)
      .sort((a, b) => near(a) - near(b)),
  ],
  ["up", m.allSets(id).filter((s) => s.via)],
  ["host", m.inherited(id).flatMap((x) => [...x.sets].sort((a, b) => near(a) - near(b)))],
];
const scoped = (via: Scope | undefined, name: string) => (via ? `${via}:${name}` : name);

export function displayCoverage(m: ModelIndex, path: Partial<DisplayPath> = {}): string[] {
  const f = { ...REAL, ...path };
  const out: string[] = [];
  const report = (s: string) => {
    if (out.length < MAX) out.push(s);
    else if (out.length === MAX) out.push("…");
  };

  // the tables as the app builds them: rooms, and the elements (not the spatial containers)
  const elementIds = m
    .elements()
    .filter((e) => !SPATIAL.has(e.cls))
    .map((e) => e.id);
  for (const ds of [roomsDataset(m, L), elementsDataset(m, elementIds, L)]) {
    const rows = ds.rows;
    const catalog = f.catalogOf(
      m,
      rows.map((r) => r.id),
    );
    const bySet = new Map<string, CatalogSet>(catalog.map((s) => [s.key, s]));
    // per (set, property): the elements that have it, per set the elements that have it
    const want = new Map<string, number>();
    const wantSet = new Map<string, number>();
    for (const r of rows) {
      const seen = new Set<string>();
      for (const [via, sets] of scopes(m, r.id))
        for (const s of sets) {
          const n = scoped(via, s.name);
          if (!seen.has(n)) wantSet.set(n, (wantSet.get(n) ?? 0) + 1);
          seen.add(n);
          for (const p of s.props) {
            // a property without a name cannot be a column (the inspector still shows it)
            if (!p.name || seen.has(key(n, p.name))) continue;
            seen.add(key(n, p.name));
            want.set(key(n, p.name), (want.get(key(n, p.name)) ?? 0) + 1);
          }
        }
    }
    for (const [name, n] of wantSet) {
      const c = bySet.get(name);
      if (!c) report(`${ds.id}: the Columns menu lacks the set ${name} (${n} elements have it)`);
      else if (c.count !== n)
        report(`${ds.id}: the Columns menu counts ${name} on ${c.count} elements, the index ${n}`);
    }
    for (const [k, n] of want) {
      const [set, prop] = k.split("\u0001");
      const p = bySet.get(set)?.props.find((x) => x.name === prop);
      if (!p) report(`${ds.id}: the Columns menu lacks ${show(k)} (${n} elements have it)`);
      else if (p.count !== n)
        report(`${ds.id}: the Columns menu counts ${show(k)} on ${p.count} elements, the index ${n}`);
    }
    for (const s of catalog) {
      if (s.key !== scoped(s.via, s.name)) report(`${ds.id}: the Columns menu's set ${s.key} is ${s.name} (${s.via})`);
      for (const p of s.props) {
        if (!want.has(key(s.key, p.name)))
          report(`${ds.id}: the Columns menu offers ${s.key} / ${p.name}, no element has it`);
        // what others say never adds up in the element's rows
        const asSum = propCol(s.name, p, "sum", s.via);
        if (s.via && (p.sum || (asSum.num && !asSum.noSum)))
          report(`${ds.id}: the column ${s.key} / ${p.name} would be summed`);
      }
    }

    // every column of the menu, chosen: its values against the index
    const filled: Row[] = rows.map((r) => ({ id: r.id }) as Row);
    for (const s of catalog)
      for (const p of s.props) {
        const c = propCol(s.name, p, undefined, s.via);
        f.fillProp(m, filled, c, L);
        for (const r of filled) {
          let v: unknown = null;
          let unit: string | undefined;
          for (const x of scopes(m, r.id).find(([via]) => via === s.via)?.[1] ?? []) {
            if (x.name !== s.name) continue;
            const q = x.props.find((y) => y.name === p.name && !empty(y.value));
            if (q) {
              v = typeof q.value === "number" ? Number(q.value.toPrecision(12)) : q.value;
              unit = q.unit;
              break;
            }
          }
          const expected =
            v == null
              ? null
              : typeof v === "boolean"
                ? v
                  ? L.yes
                  : L.no
                : c.num
                  ? v
                  : typeof v === "number" && unit
                    ? `${v} ${unitLabel(L, unit)}`
                    : String(v as string | number);
          if (r[c.key] !== expected)
            report(
              `${ds.id}: #${r.id} column ${s.key} / ${p.name} shows ${JSON.stringify(r[c.key])}, the index ${JSON.stringify(expected)}`,
            );
        }
      }
  }

  // the inspector: every element's attributes (Basics) and every one of its sets with every property
  for (const e of m.elements()) {
    const shown = f.inspectorSets(m, e.id, (a, b) => a.localeCompare(b));
    const all = m.allSets(e.id).filter((s) => s.kind !== "attr");
    const count = (sets: PropSet[]) => {
      const c = new Map<PropSet, number>();
      for (const s of sets) c.set(s, (c.get(s) ?? 0) + 1);
      return c;
    };
    const a = count(all);
    const b = count(shown);
    for (const [s, n] of a)
      if ((b.get(s) ?? 0) !== n)
        report(
          `inspector: #${e.id} ${e.cls} shows the set ${s.name}${s.fromGroup ? " (system)" : ""} ${b.get(s) ?? 0}× of ${n}`,
        );
    for (const [s] of b) if (!a.has(s)) report(`inspector: #${e.id} shows a set ${s.name} the element does not have`);
    // its hosts, nearest first, each with every set it has
    const hosts: readonly Inherited[] = m.inherited(e.id);
    const shownHosts = f.inspectorHosts(m, e.id, (x, y) => x.localeCompare(y));
    const same = (x: PropSet[], y: PropSet[]) => {
      const cx = count(x);
      const cy = count(y);
      return cx.size === cy.size && [...cx].every(([s, n]) => cy.get(s) === n);
    };
    if (
      hosts.length !== shownHosts.length ||
      hosts.some(
        (h, i) =>
          h.from !== shownHosts[i].from ||
          h.via.join() !== shownHosts[i].via.join() ||
          !same(h.sets, shownHosts[i].sets),
      )
    )
      report(
        `inspector: #${e.id} shows the hosts ${shownHosts.map((h) => `#${h.from}`).join(",")} of ${hosts.map((h) => `#${h.from}`).join(",")}`,
      );
  }
  return out;
}
