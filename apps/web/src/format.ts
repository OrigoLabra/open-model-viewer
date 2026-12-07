/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import type { Value } from "@open-model-viewer/core";
import { decimals, type Labels, unitLabel } from "@open-model-viewer/takeoff";

const fmts = new Map<string, Intl.NumberFormat>();
function nf(locale: string, min: number, max: number): Intl.NumberFormat {
  const k = `${locale}|${min}|${max}`;
  let f = fmts.get(k);
  if (!f) fmts.set(k, (f = new Intl.NumberFormat(locale, { minimumFractionDigits: min, maximumFractionDigits: max })));
  return f;
}

/** A figure with its column's decimals (table cells, sums), a small one with as many as it needs. */
export function fixed(v: number, digits: number, L: Labels): string {
  const d = decimals(v, digits);
  return nf(L.locale, d, d).format(v);
}

/** A property's figure: as many decimals as its size needs. */
export function figure(v: number, L: Labels): string {
  const a = Math.abs(v);
  return nf(L.locale, 0, a >= 100 ? 1 : a >= 1 ? 2 : decimals(v, 0)).format(v);
}

export function valueText(v: Value, L: Labels, unit?: string): string {
  if (v == null || v === "") return "–";
  if (typeof v === "boolean") return v ? L.yes : L.no;
  if (typeof v === "number") return `${figure(v, L)}${unit ? ` ${unitLabel(L, unit)}` : ""}`;
  return String(v);
}

/** A measured length, to the millimetre. */
export function lengthText(metres: number, L: Labels): string {
  return `${nf(L.locale, 3, 3).format(metres)}\u00a0m`;
}

/** A storey's elevation as on drawings: +3,00 m, ±0,00 m, −2,50 m. */
export function elevationText(v: number, L: Labels): string {
  const cm = Math.round(v * 100) / 100;
  return `${cm === 0 ? "±" : cm > 0 ? "+" : "−"}${fixed(Math.abs(cm), 2, L)}\u00a0m`;
}
