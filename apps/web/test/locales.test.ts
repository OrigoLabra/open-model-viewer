/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Every language has every key, and no value is empty: a missing translation is a failing test, not a blank button.
import { describe, expect, it } from "vitest";
import en from "../src/locales/en.json";
import fi from "../src/locales/fi.json";

type Tree = { [k: string]: string | Tree };
function flat(t: Tree, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(t)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else flat(v, key, out);
  }
  return out;
}

const LOCALES: Record<string, Tree> = { en, fi };

describe("locales", () => {
  const base = flat(en);
  for (const [lang, data] of Object.entries(LOCALES)) {
    const keys = flat(data);
    it(`${lang} has exactly the English keys`, () => {
      expect(Object.keys(keys).sort()).toEqual(Object.keys(base).sort());
    });
    it(`${lang} has no empty values`, () => {
      expect(Object.entries(keys).filter(([, v]) => !v.trim())).toEqual([]);
    });
    it(`${lang} uses the same placeholders as English`, () => {
      const ph = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();
      for (const [k, v] of Object.entries(keys)) expect(ph(v), k).toEqual(ph(base[k]));
    });
  }
});
