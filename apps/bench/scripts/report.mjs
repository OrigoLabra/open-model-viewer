/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// From the raw runs: medians per engine × scenario, the comparison of the engines' models (missing elements, boxes,
// property sets, how federated models line up) and the Markdown report.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = {
  webifc: "web-ifc + three.js",
  fragments: "Fragments",
  ifclite: "IFClite",
  "ifclite-three": "IFClite + three.js",
};

const median = (xs) => {
  const s = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const ms = (x) => (x == null ? "–" : x >= 10_000 ? `${(x / 1000).toFixed(1)} s` : `${Math.round(x)} ms`);
const mb = (x) => (x == null ? "–" : `${Math.round(x / 1e6)} MB`);
const num = (x, d = 0) =>
  x == null ? "–" : x.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (x) => (x == null ? "–" : `${(x * 100).toFixed(1)} %`);

function summarize(runs) {
  const ok = runs.filter((r) => r.ok);
  const first = runs.find((r) => r.rep === 0) ?? runs[0];
  const sub = (a, b) => (a == null || b == null ? null : a - b);
  if (!ok.length) return { ok: false, error: first?.error?.split("\n")[0] ?? "failed", runs: runs.length };
  const q = ok.find((r) => r.rep === 0)?.quality ?? ok[0].quality;
  return {
    ok: true,
    runs: ok.length,
    firstTriangleMs: median(ok.map((r) => r.times.firstTriangleMs)),
    parseMs: median(ok.map((r) => r.times.parseMs)),
    geometryMs: median(ok.map((r) => r.times.geometryMs)),
    totalMs: median(ok.map((r) => r.times.totalMs)),
    propsAllMs: median(ok.map((r) => r.props.allMs)),
    propsOneMs: median(ok.map((r) => r.props.oneMs)),
    setsPerElement: q && ok[0].props.setsPerElement,
    pickMs: median(ok.flatMap((r) => r.pickMs)),
    avgFps: median(ok.map((r) => r.fps.avgFps)),
    p95FrameMs: median(ok.map((r) => r.fps.p95FrameMs)),
    osPeak: median(ok.map((r) => r.os?.peak)),
    osPeakGpu: median(ok.map((r) => r.os?.peakGpu)),
    osLoaded: median(ok.map((r) => sub(r.os?.phases?.loaded?.total, r.os?.phases?.before?.total))),
    osAfterDispose: median(ok.map((r) => sub(r.os?.phases?.disposed?.total, r.os?.phases?.before?.total))),
    jsLoaded: median(ok.map((r) => sub(r.memory.loaded.uaBytes, r.memory.before.uaBytes))),
    jsAfterDispose: median(ok.map((r) => sub(r.memory.disposed.uaBytes, r.memory.before.uaBytes))),
    heapPeak: median(ok.map((r) => sub(r.memory.peakHeapBytes, r.memory.before.heapBytes))),
    wasmBytes: median(ok.map((r) => r.memory.wasmBytes)),
    longLoadMs: median(ok.map((r) => r.longTasks?.load.totalMs)),
    longLoadMax: median(ok.map((r) => r.longTasks?.load.maxMs)),
    longOrbit: median(ok.map((r) => r.longTasks?.orbit.count)),
    gpuBytes: median(ok.map((r) => r.memory.gpuBytes)),
    gpuPeakBytes: median(ok.map((r) => r.memory.gpuPeakBytes)),
    elements: q.elementsWithGeometry,
    triangles: q.triangles,
    bundle: first?.bundle ? { raw: first.bundle.raw, gzip: first.bundle.gzip } : null,
  };
}

const size = (g) => [0, 1, 2].map((a) => g.max[a] - g.min[a]);
const center = (b) => [0, 1, 2].map((a) => (b.min[a] + b.max[a]) / 2);

/** How the engines' models of one scenario differ (from the first run of each, which carries every element). */
function compare(scenario, detailed) {
  const engines = Object.keys(detailed);
  const union = new Map();
  for (const e of engines)
    for (const [k, g] of Object.entries(detailed[e].elements)) if (!union.has(k)) union.set(k, g.cls.toUpperCase());
  const missing = {};
  for (const e of engines) {
    const own = detailed[e].elements;
    const byClass = {};
    let n = 0;
    for (const [k, cls] of union)
      if (!own[k]) {
        n++;
        byClass[cls] = (byClass[cls] ?? 0) + 1;
      }
    missing[e] = {
      count: n,
      byClass: Object.fromEntries(
        Object.entries(byClass)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8),
      ),
    };
  }
  const pairs = [];
  for (let i = 0; i < engines.length; i++)
    for (let j = i + 1; j < engines.length; j++) {
      const a = detailed[engines[i]].elements;
      const b = detailed[engines[j]].elements;
      let common = 0;
      let boxSame = 0;
      let setsBoth = 0;
      let setsSame = 0;
      let triA = 0;
      let triB = 0;
      for (const k of Object.keys(a)) {
        const gb = b[k];
        if (!gb) continue;
        common++;
        triA += a[k].triangles;
        triB += gb.triangles;
        const sa = size(a[k]);
        const sb = size(gb);
        // the same size within 1 cm or 1 % on every axis (the scenes' origins differ, so sizes, not positions)
        if (sa.every((v, x) => Math.abs(v - sb[x]) <= Math.max(0.01, 0.01 * Math.max(v, sb[x])))) boxSame++;
        if (a[k].sets != null && gb.sets != null) {
          setsBoth++;
          if (a[k].sets === gb.sets) setsSame++;
        }
      }
      pairs.push({
        a: engines[i],
        b: engines[j],
        common,
        boxSame: common ? boxSame / common : null,
        setsSame: setsBoth ? setsSame / setsBoth : null,
        triangleRatio: triA ? triB / triA : null,
      });
    }
  // federated: each engine places the scene's origin elsewhere, but within one engine every model must move by
  // the same amount. Per pair and model: the median shift of the elements' centres from engine a to engine b;
  // a model whose shift differs from the first model's is placed differently by the two engines.
  const keys = scenario.split("+");
  let alignment = null;
  if (keys.length > 1) {
    alignment = [];
    for (const p of pairs) {
      const a = detailed[p.a].elements;
      const b = detailed[p.b].elements;
      const shift = {};
      for (const k of keys) {
        const d = [[], [], []];
        for (const [id, ga] of Object.entries(a)) {
          if (!id.startsWith(`${k}:`) || !b[id]) continue;
          const ca = center(ga);
          const cb = center(b[id]);
          for (let x = 0; x < 3; x++) d[x].push(cb[x] - ca[x]);
        }
        shift[k] = d[0].length ? d.map(median) : null;
      }
      const s0 = shift[keys[0]];
      const off = Object.fromEntries(
        keys.slice(1).map((k) => [k, s0 && shift[k] ? Math.hypot(...shift[k].map((v, x) => v - s0[x])) : null]),
      );
      alignment.push({ a: p.a, b: p.b, off });
    }
  }
  return { scenario, union: union.size, missing, pairs, alignment };
}

function markdown({ date, machine, summary, comparisons, reps, fpsSeconds, runs }) {
  const L = [];
  const scenarios = [...new Set(Object.keys(summary).map((k) => k.split("|")[1]))];
  const engines = [...new Set(Object.keys(summary).map((k) => k.split("|")[0]))];
  const modelName = (k) => machine.models.find((m) => m.key === k);
  L.push(`# Engine benchmark ${date}`, "");
  L.push(
    "web-ifc 0.0.81 + three.js (one mesh per geometry), That Open Fragments 3.6.1 and IFClite (parser 11.4, geometry 9.1, WebGPU renderer 8.0) in Google Chrome, one engine per fresh browser.",
    "",
  );
  L.push(
    `Machine: ${machine.cpu}, ${Math.round(machine.memoryBytes / 2 ** 30)} GB, macOS ${machine.os}. ${machine.chrome.match(/Chrome\/[\d.]+/)?.[0] ?? ""}. View 1280 × 720, pixel ratio 1.`,
    "",
  );
  const ad = runs.find((r) => r.adapter)?.adapter;
  if (ad)
    L.push(
      `WebGPU adapter: ${[ad.vendor, ad.architecture, ad.device, ad.description].filter(Boolean).join(", ")}.`,
      "",
    );
  L.push(
    `Medians of ${reps} runs. Frame rate: the camera turned around the models for ${fpsSeconds} s, a frame drawn on every animation frame.`,
    "",
  );
  L.push("| Model | File | Size |", "|---|---|---:|");
  for (const k of new Set(scenarios.flatMap((s) => s.split("+")))) {
    const m = modelName(k);
    L.push(`| ${k} | ${m?.name ?? "?"} | ${m ? (m.bytes / 1e6).toFixed(1) + " MB" : "?"} |`);
  }
  L.push("");
  const rec = resolve(dirname(fileURLToPath(import.meta.url)), "../../../docs/benchmark", `${date}-suositus.md`);
  if (existsSync(rec)) L.push(readFileSync(rec, "utf8").trim(), "");

  for (const s of scenarios) {
    L.push(`## ${s}`, "");
    L.push(
      "| | " + engines.map((e) => LABEL[e]).join(" | ") + " |",
      "|---|" + engines.map(() => "---:").join("|") + "|",
    );
    const row = (label, f) =>
      L.push(
        `| ${label} | ` +
          engines
            .map((e) => {
              const x = summary[`${e}|${s}`];
              return !x ? "–" : x.ok ? f(x) : label === "First triangle" ? `failed: ${x.error.slice(0, 60)}` : "–";
            })
            .join(" | ") +
          " |",
      );
    row("First triangle", (x) => ms(x.firstTriangleMs));
    row("Parse ¹", (x) => ms(x.parseMs));
    row("Geometry ¹", (x) => ms(x.geometryMs));
    row("Everything on screen", (x) => ms(x.totalMs));
    row("Property sets, all elements", (x) => ms(x.propsAllMs));
    row("Property sets, one element", (x) => `${num(x.propsOneMs, 2)} ms`);
    row("Pick (median of 9 points)", (x) => `${num(x.pickMs, 1)} ms`);
    row("Frame rate while turning", (x) => `${num(x.avgFps, 1)} fps`);
    row("Frame time, 95th percentile", (x) => `${num(x.p95FrameMs, 1)} ms`);
    row("Main thread blocked while loading (tasks > 50 ms: total / longest)", (x) =>
      x.longLoadMs == null ? "–" : `${ms(x.longLoadMs)} / ${ms(x.longLoadMax)}`,
    );
    row("Long tasks while turning", (x) => num(x.longOrbit));
    row("Browser memory, peak (OS) ²", (x) => mb(x.osPeak));
    row("… GPU process peak", (x) => mb(x.osPeakGpu));
    row("Browser memory, loaded − before ²", (x) => mb(x.osLoaded));
    row("Browser memory, disposed − before ²", (x) => mb(x.osAfterDispose));
    row("JS + WASM, loaded − before ³", (x) => mb(x.jsLoaded));
    row("JS + WASM, disposed − before ³", (x) => mb(x.jsAfterDispose));
    row("Page heap peak − before", (x) => mb(x.heapPeak));
    row("WASM memory ⁴", (x) => mb(x.wasmBytes));
    row("GPU buffers after loading ⁵", (x) => mb(x.gpuBytes));
    row("GPU buffers, peak ⁵", (x) => mb(x.gpuPeakBytes));
    row("Elements with geometry", (x) => num(x.elements));
    row("Triangles", (x) => num(x.triangles));
    row("Property sets per element", (x) => num(x.setsPerElement, 2));
    row("Download (raw / gzip) ⁶", (x) => (x.bundle ? `${mb(x.bundle.raw)} / ${mb(x.bundle.gzip)}` : "–"));
    L.push("");
    const c = comparisons[s];
    if (c) {
      L.push(`Elements with geometry in any engine: ${num(c.union)}.`, "");
      L.push("| Missing vs. the others | Count | Classes (most first) |", "|---|---:|---|");
      for (const [e, m] of Object.entries(c.missing)) {
        L.push(
          `| ${LABEL[e]} | ${num(m.count)} | ${
            Object.entries(m.byClass)
              .map(([k, n]) => `${k} ${n}`)
              .join(", ") || "–"
          } |`,
        );
      }
      L.push("");
      L.push(
        "| Pair | Common elements | Same box size ⁷ | Same number of property sets | Triangles b / a |",
        "|---|---:|---:|---:|---:|",
      );
      for (const p of c.pairs)
        L.push(
          `| ${LABEL[p.a]} (a) – ${LABEL[p.b]} (b) | ${num(p.common)} | ${pct(p.boxSame)} | ${pct(p.setsSame)} | ${num(p.triangleRatio, 2)} |`,
        );
      L.push("");
      if (c.alignment?.length) {
        const ks = Object.keys(c.alignment[0].off);
        L.push(
          `Federated models: how differently two engines place each model relative to the first (${s.split("+")[0]}), from the elements' centres. 0 m = the two engines line the models up the same way.`,
          "",
        );
        L.push("| Pair | " + ks.join(" | ") + " |", "|---|" + ks.map(() => "---:").join("|") + "|");
        for (const p of c.alignment)
          L.push(
            `| ${LABEL[p.a]} – ${LABEL[p.b]} | ` +
              ks.map((k) => (p.off[k] == null ? "–" : `${p.off[k].toFixed(3)} m`)).join(" | ") +
              " |",
          );
        L.push("");
      }
    }
    const shots = engines
      .filter((e) => summary[`${e}|${s}`]?.ok)
      .map((e) => `![${LABEL[e]}](${date}/${e}-${s.replace(/\+/g, "_")}.png)`);
    if (shots.length) L.push("Same camera in every engine:", "", shots.join(" "), "");
  }

  const notes = new Map();
  for (const r of runs)
    for (const n of r.notes ?? [])
      if (!n.startsWith("picking")) (notes.get(r.engine) ?? notes.set(r.engine, new Set()).get(r.engine)).add(n);
  L.push("## How each engine was run", "");
  for (const [e, ns] of notes) {
    L.push(`**${LABEL[e]}**`, "");
    for (const n of ns) L.push(`- ${n}`);
    L.push("");
  }
  L.push("## Notes", "");
  L.push(
    "1. Parse and geometry mean different steps per engine. web-ifc: opening the model / making the meshes. Fragments: converting IFC → .frag (web-ifc inside, parse and geometry together) / loading the .frag until the view's tiles are in. IFClite: the data model (parseColumnar) and the geometry run at the same time; the geometry time is the whole streaming.",
  );
  L.push(
    '2. Resident memory of every Chrome process of the run (browser, page, GPU, utilities) from `ps`, sampled every 200 ms. The model files (fetched before the timing starts) are in the "before" figure.',
  );
  L.push(
    "3. `performance.measureUserAgentSpecificMemory()`: the page's and its workers' JS heaps and WASM memories, after a garbage collection.",
  );
  L.push(
    "4. web-ifc: the WASM heap of the page. IFClite: the largest heap each geometry worker reported. Fragments: web-ifc runs in the conversion worker and does not report it.",
  );
  L.push(
    "5. Every GPU buffer the page made and had not freed (WebGL `bufferData`, WebGPU `createBuffer`, counted by wrapping them): geometry, indices, uniforms, picking. Textures and render targets not counted.",
  );
  L.push("6. Every file the page fetched except the models (HTML, JS, workers, WASM), from the production build.");
  L.push(
    "7. Element boxes compared by size (each engine moves the scene's origin differently): within 1 cm or 1 % on every axis.",
  );
  L.push("");
  const failed = runs.filter((r) => !r.ok);
  if (failed.length) {
    L.push("## Failures", "");
    for (const r of failed) L.push(`- ${LABEL[r.engine]} ${r.scenario}: ${(r.error ?? "").split("\n")[0]}`);
    L.push("");
  }
  return L.join("\n");
}

export function report({ date, machine, runs, reps, fpsSeconds }) {
  const groups = new Map();
  for (const r of runs) {
    const k = `${r.engine}|${r.scenario}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(r);
  }
  const summary = Object.fromEntries([...groups].map(([k, rs]) => [k, summarize(rs)]));
  const comparisons = {};
  for (const s of new Set(runs.map((r) => r.scenario))) {
    const detailed = {};
    for (const r of runs)
      if (r.scenario === s && r.ok && r.elements)
        detailed[r.engine] = { elements: r.elements, modelBoxes: r.quality.modelBoxes };
    if (Object.keys(detailed).length > 1) comparisons[s] = compare(s, detailed);
  }
  const data = { date, machine, reps, fpsSeconds, summary, comparisons, runs };
  return { ...data, markdown: markdown(data) };
}

// `node scripts/report.mjs <date>.json`: the report again from saved runs (after editing the recommendation)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = resolve(process.argv[2]);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  const { writeFileSync } = await import("node:fs");
  const out = report(saved);
  out.comparisons = saved.comparisons; // per-element detail is not saved: keep the comparison made at run time
  writeFileSync(file.replace(/\.json$/, ".md"), markdown({ ...out, comparisons: saved.comparisons }));
  console.log(`wrote ${file.replace(/\.json$/, ".md")}`);
}
