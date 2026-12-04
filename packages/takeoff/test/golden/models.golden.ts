/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Golden runs on your own models (pnpm test:golden). Nothing of them is in the repository: the models' paths come
// from OMV_GOLDEN_MODELS or .local/golden.json, and the golden files live in .local/golden (both ignored by git).
//
// Per model: the reader's and the takeoff's summary must equal <name>.golden.json field by field (the first run
// writes it; OMV_GOLDEN_UPDATE=1 rewrites it), the invariants must hold, the display must show the whole index (every
// set and property in the Columns menu and the inspector, the columns' values the index's), and every
// <name>.<engine>.index.json in the golden folder – a model index another engine wrote (the desktop's native one, as
// ModelIndexData or in its compact wire format) – must read to the same summary and be shown whole too.
// Without models the suite is skipped. One model is in memory at a time.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expandIndex, isCompactIndex, ModelIndex, type ModelIndexData } from "@open-model-viewer/core";
import { isPlacedProductType, readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { displayCoverage } from "./coverage.ts";
import { inputFromIndex } from "./from-index.ts";
import { checkInvariants } from "./invariants.ts";
import { diff, elementRecords, type GoldenSummary, summarize } from "./summary.ts";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const DIR = resolve(ROOT, process.env.OMV_GOLDEN_DIR ?? ".local/golden");
const UPDATE = process.env.OMV_GOLDEN_UPDATE === "1";

interface Model {
  name: string;
  path: string;
}

/** "name=path" or a bare path per line (or separated by ";"); else .local/golden.json: {"models": {name: path}}. */
function models(): Model[] {
  const name = (p: string) =>
    basename(p)
      .replace(/\.ifc$/i, "")
      .replace(/[^\w.-]+/g, "_");
  const env = process.env.OMV_GOLDEN_MODELS;
  if (env)
    return env
      .split(/[\n;]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf("=");
        return i > 0 ? { name: s.slice(0, i), path: s.slice(i + 1) } : { name: name(s), path: s };
      });
  const cfg = join(ROOT, ".local/golden.json");
  if (!existsSync(cfg)) return [];
  const m = JSON.parse(readFileSync(cfg, "utf8")).models ?? {};
  const list: [string, string][] = Array.isArray(m) ? m.map((p: string) => [name(p), p]) : Object.entries(m);
  return list.map(([n, p]) => ({ name: n, path: isAbsolute(p) ? p : resolve(ROOT, p) }));
}

const json = (x: unknown) => `${JSON.stringify(x, null, 1)}\n`;

/** The fields that differ, and for a differing element hash the first elements that differ and how. */
function explain(name: string, ours: GoldenSummary, golden: GoldenSummary, records: Map<string, unknown>): string[] {
  const out = diff(golden, ours).map((d) => `golden ≠ ours: ${d}`);
  const file = join(DIR, `${name}.golden.records.jsonl`);
  if (ours.elementsSha256 !== golden.elementsSha256 && existsSync(file)) {
    const want = new Map<string, unknown>(
      readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
    let n = 0;
    for (const k of new Set([...want.keys(), ...records.keys()])) {
      const d = diff(want.get(k), records.get(k));
      if (!d.length) continue;
      if (n++ >= 20) break;
      out.push(`element ${k}:`, ...d.slice(0, 10).map((x) => `  ${x}`));
    }
  }
  return out;
}

const list = models();

describe.skipIf(!list.length)("golden models", () => {
  for (const model of list)
    describe(model.name, () => {
      let text = "";
      let m: ModelIndex | undefined;
      const missing = !existsSync(model.path);

      beforeAll(async () => {
        if (missing) return;
        mkdirSync(DIR, { recursive: true });
        const bytes = new Uint8Array(readFileSync(model.path));
        text = new TextDecoder("latin1").decode(bytes);
        m = new ModelIndex(await readIndex(bytes));
      });
      afterAll(() => {
        m = undefined;
        text = "";
      });

      it.skipIf(missing)("reads like its golden summary", () => {
        const input = inputFromIndex(m as ModelIndex);
        const ours = summarize(input, text, isPlacedProductType);
        const records = elementRecords(input);
        writeFileSync(join(DIR, `${model.name}.ours.json`), json(ours));
        writeFileSync(
          join(DIR, `${model.name}.ours.records.jsonl`),
          [...records].map((r) => JSON.stringify(r)).join("\n"),
        );
        const file = join(DIR, `${model.name}.golden.json`);
        if (UPDATE || !existsSync(file)) {
          writeFileSync(file, json(ours));
          writeFileSync(
            join(DIR, `${model.name}.golden.records.jsonl`),
            [...records].map((r) => JSON.stringify(r)).join("\n"),
          );
          console.info(`${model.name}: golden summary written to ${file}`);
          return;
        }
        const golden = JSON.parse(readFileSync(file, "utf8")) as GoldenSummary;
        expect(explain(model.name, ours, golden, records)).toEqual([]);
      });

      it.skipIf(missing)("holds the invariants", () => {
        expect(checkInvariants(m as ModelIndex, { step: text, placed: isPlacedProductType })).toEqual([]);
      });

      it.skipIf(missing)("shows every set and property (Columns menu, inspector, columns)", () => {
        expect(displayCoverage(m as ModelIndex)).toEqual([]);
      });

      // model indexes other engines wrote of the same model: <name>.<engine>.index.json
      const dumps = existsSync(DIR)
        ? readdirSync(DIR).filter((f) => f.startsWith(`${model.name}.`) && f.endsWith(".index.json"))
        : [];
      for (const dump of dumps)
        it.skipIf(missing)(`${dump} reads like the golden summary`, () => {
          const raw = JSON.parse(readFileSync(join(DIR, dump), "utf8"));
          const data: ModelIndexData = isCompactIndex(raw) ? expandIndex(raw) : raw;
          const other = new ModelIndex(data);
          const input = inputFromIndex(other);
          const theirs = summarize(input, text, isPlacedProductType);
          const engine = dump.slice(model.name.length + 1, -".index.json".length);
          writeFileSync(join(DIR, `${model.name}.${engine}.json`), json(theirs));
          const golden = JSON.parse(readFileSync(join(DIR, `${model.name}.golden.json`), "utf8")) as GoldenSummary;
          expect(explain(model.name, theirs, golden, elementRecords(input))).toEqual([]);
          expect(checkInvariants(other, { step: text, placed: isPlacedProductType })).toEqual([]);
          expect(displayCoverage(other)).toEqual([]);
        });
    });
});

it.skipIf(list.length > 0)("no golden models: set OMV_GOLDEN_MODELS or write .local/golden.json", () => {});
