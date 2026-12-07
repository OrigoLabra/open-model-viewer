/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// How the tables treat figures: one rule each for a figure's float noise, for rounding and for when two figures are the
// same value, so that the table, its groups, its filters and the exports agree.

/** A figure without its float noise: 12 significant digits (0.1 + 0.2 is 0.3). */
export const clean = (v: number): number => Number(v.toPrecision(12));

/** Rounded to `digits` decimals, halves away from zero, as the decimal number it is: 1.45 → 1.5, as the table shows
 *  it. (`toFixed` rounds the binary number, a hair under 1.45, to 1.4.) */
export function round(v: number, digits: number): number {
  const a = Math.abs(v);
  if (!(a < 1e15)) return v;
  const [m, e = "0"] = String(a).split("e");
  const r = Number(`${Math.round(Number(`${m}e${Number(e) + digits}`))}e${-digits}`);
  return v < 0 ? -r : r;
}

/** A figure as shown, with a decimal point: `round` with all its decimals. */
export const shown = (v: number, digits: number): string => round(v, digits).toFixed(digits);

/** The value a cell groups, merges and is filtered by. Figures are the same value when they agree to 6 decimals (below
 *  1: to 6 significant digits): 0.9 m and 0.8999999999999999 m are the same size. */
export function valueKey(v: string | number | null | undefined): string {
  if (typeof v !== "number") return v ?? "";
  if (v === 0 || !Number.isFinite(v)) return String(v);
  const exp = Number(v.toExponential().split("e")[1]);
  return String(round(v, exp < 0 ? 5 - exp : 6));
}
