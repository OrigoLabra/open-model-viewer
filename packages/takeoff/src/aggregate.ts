/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The user's value/sum choices as they are kept on the device: a small versioned record by set and property name, so
// a choice applies in every model with the same property and the record can be read by later versions.
import { type Agg, parsePropKey, propKey } from "./tables.ts";

export const AGGREGATE_VERSION = 1;

/** A property column of figures as a value or summed, as the user chose. */
export interface AggregateChoice {
  set: string;
  property: string;
  as: Agg;
}

/** The kept form: `{ "version": 1, "columns": [{ "set", "property", "as" }] }`. */
export interface StoredAggregate {
  version: typeof AGGREGATE_VERSION;
  columns: AggregateChoice[];
}

/** The choices (propKey → value/sum) in their kept form, sorted by set and property. */
export function storeAggregate(choices: Readonly<Record<string, Agg>>): StoredAggregate {
  const columns: AggregateChoice[] = [];
  for (const [k, as] of Object.entries(choices)) {
    const p = parsePropKey(k);
    if (p && !p.via && (as === "sum" || as === "value")) columns.push({ set: p.set, property: p.prop, as });
  }
  columns.sort((a, b) => a.set.localeCompare(b.set) || a.property.localeCompare(b.property));
  return { version: AGGREGATE_VERSION, columns };
}

/** The choices from their kept form. Anything else (nothing kept, a later version, a broken entry) gives no choice
 *  for it: the columns are then values or summed by default. */
export function loadAggregate(raw: unknown): Record<string, Agg> {
  const out: Record<string, Agg> = {};
  if (typeof raw !== "object" || raw == null) return out;
  const r = raw as { version?: unknown; columns?: unknown };
  if (r.version !== AGGREGATE_VERSION || !Array.isArray(r.columns)) return out;
  for (const c of r.columns as Partial<AggregateChoice>[]) {
    if (typeof c?.set !== "string" || typeof c.property !== "string" || !c.set || !c.property) continue;
    if (c.as === "sum" || c.as === "value") out[propKey(c.set, c.property)] = c.as;
  }
  return out;
}

/** The groupings (dataset id → keys) once column `key` is a value or summed: a summed column does not group, so it
 *  leaves every grouping; made a value again it is not put back (the user groups by it again). */
export function groupingAfter(
  grouping: Readonly<Record<string, readonly string[]>>,
  key: string,
  as: Agg,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(grouping).map(([id, keys]) => [id, as === "sum" ? keys.filter((k) => k !== key) : [...keys]]),
  );
}
