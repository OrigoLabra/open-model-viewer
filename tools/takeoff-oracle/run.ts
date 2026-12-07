/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// pnpm test:oracle: the takeoff tables calculated by the app and, independently, by the oracle (oracle.py, on
// IfcOpenShell), compared case by case: every model alone, in pairs and all together, through the web reader and the
// desktop app's. The public test models always; your own (local-models.ts) when there are any, and then a run where
// everything agrees writes attestation.json, which `pnpm release:check` asks for.
//
//   pnpm test:oracle              public test models and your own
//   pnpm test:oracle --public     public test models only (CI)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  expandIndex,
  expressIdOf,
  type ModelIndexData,
  SPATIAL,
  slotOf,
  type TreeNode,
} from "../../packages/core/src/index.ts";
import { readIndex } from "../../packages/engine-ifclite/src/reader.ts";
import { type Box, Boxes } from "../../packages/engine-ifclite/test/boxes.ts";
import { LABELS } from "../../packages/takeoff/src/index.ts";
import { attest, sourcesHash } from "./attestation.ts";
import { compare, federate, type OracleResult, type Report } from "./compare.ts";
import { type LocalModel, localDir, localModels, ROOT } from "./local-models.ts";
import { lock } from "./lock.ts";

const HERE = join(ROOT, "tools/takeoff-oracle");
const PUBLIC = join(ROOT, "test-models");
const publicOnly = process.argv.includes("--public");
const publicModels: LocalModel[] = [
  "omv-sample",
  "omv-index-features",
  "omv-index-ifc2x3",
  "omv-layers",
  "omv-synthetic",
  "omv-units",
  "omv-units-feet",
  "omv-unplaced",
  "omv-copies-a",
  "omv-copies-b",
].map((name) => ({ name, path: join(PUBLIC, `${name}.ifc`) }));

const READERS = ["web", "desktop"] as const;
type Reader = (typeof READERS)[number];

/** Each model alone, each pair, all together. */
function subsets(names: string[]): string[][] {
  const out = names.map((n) => [n]);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) out.push([names[i], names[j]]);
  if (names.length > 2) out.push(names);
  return out;
}

async function webIndex(m: LocalModel): Promise<ModelIndexData> {
  return readIndex(new Uint8Array(readFileSync(m.path)));
}

/** The desktop engine's index: of a public model the committed one (the crate's tests keep it current). */
function desktopIndex(m: LocalModel, out: string): ModelIndexData {
  let file = join(PUBLIC, "native-index", `${m.name}.json`);
  if (!publicModels.includes(m)) {
    file = join(out, `${m.name}.native.json`);
    const run = ["run", "--quiet", "--release", "--locked", "-p", "omv-native-engine", "--example", "model_index"];
    execFileSync("cargo", [...run, "--", m.path, file], { cwd: ROOT, stdio: ["ignore", "inherit", "pipe"] });
  }
  return expandIndex(JSON.parse(readFileSync(file, "utf8")));
}

/** The boxes of the elements whose GlobalId more than one in these models has, and of what is under them: model → express
 *  id → box. Of models without such elements nothing is meshed. */
async function boxesOf(
  models: LocalModel[],
  index: Map<string, ModelIndexData>,
): Promise<Map<string, Map<number, Box>>> {
  const guidOf = (e: ModelIndexData["elements"][number]) => e.attrs.find((a) => a.name === "GlobalId")?.value;
  const times = new Map<unknown, number>();
  for (const d of index.values())
    for (const e of d.elements) {
      const g = guidOf(e);
      if (g && (!SPATIAL.has(e.cls) || e.cls === "IfcSpace")) times.set(g, (times.get(g) ?? 0) + 1);
    }
  const boxes = new Boxes();
  const out = new Map<string, Map<number, Box>>();
  for (const m of models) {
    const d = index.get(m.name) as ModelIndexData;
    const wanted = new Set(d.elements.filter((e) => (times.get(guidOf(e)) ?? 0) > 1).map((e) => e.id));
    if (!wanted.size) continue;
    const walk = (n: TreeNode, within: boolean) => {
      const is = within || wanted.has(n.id);
      if (is) wanted.add(n.id);
      for (const c of n.children) walk(c, is);
    };
    walk(d.tree, false);
    out.set(m.name, await boxes.of(new Uint8Array(readFileSync(m.path)), (id) => wanted.has(id)));
  }
  return out;
}

interface Result {
  set: string;
  reader: Reader;
  report: Report;
}

/** Runs the oracle and the app on every set of the models. */
async function run(models: LocalModel[], sets: string[][], out: string): Promise<Result[]> {
  mkdirSync(out, { recursive: true });
  const job = join(out, "job.json");
  writeFileSync(
    job,
    JSON.stringify({
      out,
      models: Object.fromEntries(models.map((m) => [m.name, m.path])),
      sets,
      classes: LABELS.en.classes,
    }),
  );
  execFileSync("uv", ["run", "--quiet", "--locked", "--project", HERE, "python", "-I", join(HERE, "oracle.py"), job], {
    stdio: "inherit",
  });
  const index = new Map<string, Record<Reader, ModelIndexData>>();
  for (const m of models) index.set(m.name, { web: await webIndex(m), desktop: desktopIndex(m, out) });
  const boxes = await boxesOf(models, new Map([...index].map(([name, d]) => [name, d.web])));
  const results: Result[] = [];
  sets.forEach((names, i) => {
    const file = join(out, `expected-${i}.json`);
    const expected = JSON.parse(readFileSync(file, "utf8")) as OracleResult;
    for (const reader of READERS) {
      const parts = names.map((name) => ({ name, data: (index.get(name) as Record<Reader, ModelIndexData>)[reader] }));
      const boxOf = (id: number) => boxes.get(names[slotOf(id)])?.get(expressIdOf(id)) ?? null;
      const report = compare(federate(parts), names, expected, boxOf);
      results.push({ set: names.join(" + "), reader, report });
      console.log(
        `  ${total(report).failed || report.differences.length ? "FAIL" : "ok  "} ${names.join(" + ")} (${reader})`,
      );
    }
  });
  return results;
}

const total = (r: Report) =>
  [...r.cases.values()].reduce((a, c) => ({ run: a.run + c.run, failed: a.failed + c.failed }), { run: 0, failed: 0 });

type Fault = [string, (d: ModelIndexData) => void];

/** The comparison must notice a fault: each of these is put into the app's side of a run that agrees. */
function faults(): Fault[] {
  const part = (d: ModelIndexData) => d.elements.findIndex((e) => !SPATIAL.has(e.cls) && e.storey != null);
  return [
    [
      "a unit: lengths left in millimetres",
      (d) => {
        for (const s of d.sets) for (const p of s.props) if (p.unit === "m") p.value = Number(p.value) * 1000;
      },
    ],
    [
      "a unit: one length without its unit",
      (d) => {
        const p = d.sets
          .filter((s) => s.kind === "qto")
          .flatMap((s) => s.props)
          .find((x) => x.unit === "m");
        if (p) delete p.unit;
      },
    ],
    ["one row twice", (d) => d.elements.push({ ...d.elements[part(d)] })],
    ["one element dropped", (d) => d.elements.splice(part(d), 1)],
    [
      "one element on another storey",
      (d) => {
        d.elements[part(d)].storey = null;
      },
    ],
    [
      "one element's figure off by a millimetre",
      (d) => {
        const p = d.sets
          .filter((s) => s.kind === "qto")
          .flatMap((s) => s.props)
          .find((x) => x.unit === "m");
        if (p) p.value = Number(p.value) + 0.001;
      },
    ],
  ];
}

/** Faults of the layers, in a model that has some. */
function layerFaults(): Fault[] {
  const several = (d: ModelIndexData) => d.elements.find((e) => !SPATIAL.has(e.cls) && (e.layers?.length ?? 0) > 1);
  return [
    [
      "one element off its layers",
      (d) => {
        delete several(d)?.layers;
      },
    ],
    ["one element off one of its layers", (d) => several(d)?.layers?.pop()],
    ["one element's layers in another order", (d) => several(d)?.layers?.reverse()],
    [
      "one layer named as two",
      (d) => {
        const e = d.elements.find((x) => x.layers?.[0].includes(" / "));
        if (e) e.layers = e.layers?.[0].split(" / ");
      },
    ],
  ];
}

function notices(data: ModelIndexData, name: string, expected: OracleResult, list: Fault[]) {
  const run: Fault[] = [[`none in ${name} (the run agrees)`, () => {}], ...list];
  return run.map(([fault, put], i) => {
    const d = JSON.parse(JSON.stringify(data)) as ModelIndexData;
    put(d);
    const failed = compare(federate([{ name, data: d }]), [name], expected).differences.length > 0;
    return { fault, noticed: i === 0 ? !failed : failed };
  });
}

function print(results: Result[]): void {
  const kinds = [...new Set(results.flatMap((r) => [...r.report.cases.keys()]))];
  const sets = [...new Set(results.map((r) => r.set))];
  const w = Math.max(...sets.map((s) => s.length), 10);
  for (const s of sets) {
    console.log(`\n${s}`);
    for (const k of kinds) {
      const cols = READERS.map((reader) => {
        const c = results.find((r) => r.set === s && r.reader === reader)?.report.cases.get(k);
        return c ? `${c.run - c.failed}/${c.run} ${c.failed ? "FAIL" : "pass"}` : "–";
      });
      if (cols.some((c) => c !== "–"))
        console.log(`  ${k.padEnd(Math.max(26, w))} ${cols.map((c) => c.padEnd(16)).join("")}`);
    }
  }
}

const t0 = Date.now();
const own = publicOnly ? [] : localModels();
const missing = own.filter((m) => !existsSync(m.path));
const mine = own.filter((m) => existsSync(m.path));
// (the public models' results are in a folder of the run's own)
if (mine.length)
  try {
    lock(join(localDir(), "oracle"), ROOT);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
const sources = sourcesHash();
const all: Result[] = [];
console.log(`Public test models (${READERS.join(", ")})`);
const pubOut = join(tmpdir(), `omv-oracle-${process.pid}`);
all.push(...(await run(publicModels, subsets(publicModels.map((m) => m.name)), pubOut)));

console.log("\nFaults put in on purpose");
const self: { fault: string; noticed: boolean }[] = [];
for (const [name, list] of [
  ["omv-synthetic", faults()],
  ["omv-layers", layerFaults()],
] as const) {
  const model = publicModels.find((m) => m.name === name) as LocalModel;
  const at = subsets(publicModels.map((m) => m.name)).findIndex((s) => s.length === 1 && s[0] === name);
  const expected = JSON.parse(readFileSync(join(pubOut, `expected-${at}.json`), "utf8")) as OracleResult;
  self.push(...notices(await webIndex(model), name, expected, list));
}
// copies are found by where they are: without the boxes the beam that is in the model twice is two rows
{
  const name = "omv-copies-a";
  const model = publicModels.find((m) => m.name === name) as LocalModel;
  const at = subsets(publicModels.map((m) => m.name)).findIndex((s) => s.length === 1 && s[0] === name);
  const expected = JSON.parse(readFileSync(join(pubOut, `expected-${at}.json`), "utf8")) as OracleResult;
  const r = compare(federate([{ name, data: await webIndex(model) }]), [name], expected);
  self.push({ fault: "one part counted twice", noticed: r.differences.length > 0 });
}
for (const f of self) console.log(`  ${f.noticed ? "ok  " : "FAIL"} ${f.fault}`);
rmSync(pubOut, { recursive: true, force: true });

if (mine.length) {
  console.log(`\nYour own models (${READERS.join(", ")})`);
  all.push(...(await run(mine, subsets(mine.map((m) => m.name)), join(localDir(), "oracle"))));
}

print(all);
const cases = all.reduce((a, r) => a + total(r.report).run, 0);
const bad = all.reduce((a, r) => a + total(r.report).failed, 0);
const compared = all.reduce((a, r) => a + r.report.compared, 0);
const blind = self.filter((f) => !f.noticed);
for (const r of all)
  if (r.report.differences.length)
    console.log(
      `\n${r.set} (${r.reader}):\n  ${r.report.differences.join("\n  ")}${r.report.more ? `\n  … and ${r.report.more} more` : ""}`,
    );
for (const m of missing) console.log(`\nNot found: ${m.name} (${m.path})`);
const seconds = Math.round((Date.now() - t0) / 1000);
console.log(
  `\n${cases - bad} of ${cases} cases agree, ${compared} comparisons, ${self.length - blind.length} of ${self.length} fault tests pass (${seconds} s)`,
);
const ok = !bad && !blind.length && !missing.length;
if (ok && mine.length && sources !== sourcesHash()) {
  console.log("The sources changed during the run: the attestation is not renewed.");
} else if (ok && mine.length) {
  const sha256 = (m: LocalModel) => createHash("sha256").update(readFileSync(m.path)).digest("hex");
  attest(mine.length);
  // which models, and how many comparisons: for you only
  const run = {
    date: new Date().toISOString(),
    sources,
    models: mine.map((m) => [m.name, sha256(m)]),
    cases,
    compared,
  };
  writeFileSync(join(localDir(), "oracle/attested.json"), `${JSON.stringify(run, null, 2)}\n`);
  console.log("Written: tools/takeoff-oracle/attestation.json (commit it with the change)");
} else if (!publicOnly && !mine.length) {
  console.log("No models of your own (.local/golden.json): the attestation is not renewed.");
}
process.exit(ok ? 0 : 1);
