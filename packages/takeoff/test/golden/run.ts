/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The golden summary of one of your own models, written where you say (keep it in .local/golden: never committed).
// Plain Node runs it (no build step):
//
//   node packages/takeoff/test/golden/run.ts <model.ifc> <out>                   → <out>.ours.json (+ records, rows)
//   node packages/takeoff/test/golden/run.ts <model.ifc> <out> --index <i.json> --label native
//                                         → the summary of a model index another engine wrote: <out>.native.json
//   node packages/takeoff/test/golden/run.ts --diff <a.json> <b.json>            → the fields that differ
import { readFileSync, writeFileSync } from "node:fs";
import { ModelIndex, type ModelIndexData } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { isPlaced } from "./classes.ts";
import { inputFromIndex } from "./from-index.ts";
import { diff, elementRecords, summarize } from "./summary.ts";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
if (args[0] === "--diff") {
  const [a, b] = args.slice(1).map((f) => JSON.parse(readFileSync(f, "utf8")));
  const d = diff(a, b);
  console.log(d.length ? d.join("\n") : "no differences");
  process.exit(d.length ? 1 : 0);
}
const index = opt("--index");
const label = opt("--label") ?? (index ? "index" : "ours");
const [file, out] = args;
if (!file || !out) {
  console.error("usage: run.ts <model.ifc> <out> [--index <index.json> --label <name>] | --diff <a.json> <b.json>");
  process.exit(2);
}
const t0 = performance.now();
const bytes = new Uint8Array(readFileSync(file));
const data: ModelIndexData = index ? JSON.parse(readFileSync(index, "utf8")) : await readIndex(bytes);
const input = inputFromIndex(new ModelIndex(data));
const summary = summarize(input, new TextDecoder("latin1").decode(bytes), isPlaced);
writeFileSync(`${out}.${label}.json`, `${JSON.stringify(summary, null, 1)}\n`);
writeFileSync(`${out}.${label}.records.jsonl`, [...elementRecords(input)].map((r) => JSON.stringify(r)).join("\n"));
writeFileSync(`${out}.${label}.rows.json`, JSON.stringify({ rooms: input.rooms, items: input.items }));
const secs = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`${file}: ${summary.nodes} nodes, ${summary.elements} elements, ${secs} s → ${out}.${label}.json`);
