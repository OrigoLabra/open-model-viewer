/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The benchmark page: window.__bench.run() loads models with one engine and measures it. The Playwright runner
// (scripts/run.mjs) calls it; the form on the page does the same by hand.
import { adapterInfo, gpu, heapSampler, installGpuCounter, longTasks, median, memory, orbitFps } from "./metrics.ts";
import type { Engine, RunResult } from "./types.ts";

export interface RunOptions {
  engine: Engine["id"];
  models: string[];
  /** Per-element figures in the result (for comparing engines). */
  detail?: boolean;
  fpsSeconds?: number;
}

interface ModelEntry {
  key: string;
  name: string;
  bytes: number;
}

declare global {
  interface Window {
    __bench: { models: () => Promise<ModelEntry[]>; run: (o: RunOptions) => Promise<RunResult> };
    /** Set by the runner: takes a screenshot of the view once the camera is fitted. */
    __shot?: (name: string) => Promise<void>;
    /** Set by the runner: marks a phase so it can note the browser's memory (OS) at that point. */
    __phase?: (name: string) => Promise<void>;
  }
}

const host = document.getElementById("view")!;
installGpuCounter();
const out = document.getElementById("out")!;

async function engineOf(id: Engine["id"]): Promise<Engine> {
  // separate chunks: each engine's bundle size can be read from the build
  if (id === "webifc") return new (await import("./engines/webifc.ts")).WebIfcEngine();
  if (id === "fragments") return new (await import("./engines/fragments.ts")).FragmentsEngine();
  if (id === "ifclite-three") return new (await import("./engines/ifclite-three.ts")).IfcLiteThreeEngine();
  return new (await import("./engines/ifclite.ts")).IfcLiteEngine();
}

const listModels = async (): Promise<ModelEntry[]> => (await fetch("models/index.json")).json();

/** Points across the middle of the view where picking is timed (CSS pixels). */
function pickPoints(): [number, number][] {
  const w = host.clientWidth;
  const h = host.clientHeight;
  const pts: [number, number][] = [];
  for (const fx of [0.35, 0.5, 0.65])
    for (const fy of [0.35, 0.5, 0.65]) pts.push([Math.round(w * fx), Math.round(h * fy)]);
  return pts;
}

async function run(o: RunOptions): Promise<RunResult> {
  const scenario = o.models.join("+");
  const all = await listModels();
  const r: RunResult = {
    engine: o.engine,
    scenario,
    ok: false,
    notes: [],
    webgpu: "gpu" in navigator,
    userAgent: navigator.userAgent,
    models: o.models.map((k) => ({ key: k, bytes: all.find((m) => m.key === k)?.bytes ?? 0 })),
  };
  let engine: Engine | null = null;
  try {
    const inputs = [];
    for (const key of o.models)
      inputs.push({ key, bytes: new Uint8Array(await (await fetch(`models/${key}.ifc`)).arrayBuffer()) });
    engine = await engineOf(o.engine);
    (window as unknown as { __engine: Engine }).__engine = engine; // for looking into a run from the console
    const before = await memory();
    await window.__phase?.("before");
    r.adapter = await adapterInfo();
    const sampler = heapSampler();
    const lt = longTasks();
    await engine.init(host);
    r.times = await engine.load(inputs, () => {});
    const gpuLoaded = gpu.live;
    const ltLoad = lt.take();
    const peakHeapBytes = sampler.stop();
    const loaded = await memory();
    await window.__phase?.("loaded");
    r.notes = engine.notes();

    const els = await engine.elements();
    const byClass: Record<string, { elements: number; triangles: number }> = {};
    const modelBoxes: Record<string, { min: number[]; max: number[] }> = {};
    let triangles = 0;
    for (const [k, g] of els) {
      const c = (byClass[g.cls.toUpperCase()] ??= { elements: 0, triangles: 0 });
      c.elements++;
      c.triangles += g.triangles;
      triangles += g.triangles;
      const mk = k.slice(0, k.indexOf(":"));
      const b = (modelBoxes[mk] ??= { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
      for (let a = 0; a < 3; a++) {
        b.min[a] = Math.min(b.min[a], g.min[a]);
        b.max[a] = Math.max(b.max[a], g.max[a]);
      }
    }
    r.quality = { elementsWithGeometry: els.size, triangles, byClass, modelBoxes: engine.modelBoxes?.() ?? modelBoxes };

    // properties: every element with geometry at once, then single elements as a panel would ask for them
    const keys = [...els.keys()];
    let t = performance.now();
    const sets = await engine.properties(keys);
    const allMs = performance.now() - t;
    const singles: number[] = [];
    for (let i = 0; i < Math.min(20, keys.length); i++) {
      const k = keys[Math.floor((i * keys.length) / 20)];
      t = performance.now();
      await engine.properties([k]);
      singles.push(performance.now() - t);
    }
    let setSum = 0;
    for (const v of sets.values()) setSum += v;
    r.props = {
      elements: sets.size,
      allMs,
      oneMs: median(singles),
      setsPerElement: sets.size ? setSum / sets.size : 0,
    };

    await engine.fit();
    await new Promise((ok) => setTimeout(ok, 300));
    await engine.fit();
    if (window.__shot) await window.__shot(`${o.engine}-${scenario}`);

    r.pickMs = [];
    let hits = 0;
    for (const [x, y] of pickPoints()) {
      t = performance.now();
      if (await engine.pick(x, y)) hits++;
      r.pickMs.push(performance.now() - t);
    }
    r.notes.push(`picking: ${hits}/${r.pickMs.length} points hit an element`);

    lt.take();
    r.fps = await orbitFps((a) => engine!.orbit(a), o.fpsSeconds ?? 10);
    r.longTasks = { load: ltLoad, orbit: lt.take() };
    const gpuBytes = gpuLoaded;
    const wasmBytes = engine.wasmBytes();

    if (o.detail) {
      r.elements = {};
      for (const [k, g] of els) r.elements[k] = { ...g, sets: sets.get(k) };
    }
    await engine.dispose();
    engine = null;
    inputs.length = 0;
    const disposed = await memory();
    await window.__phase?.("disposed");
    r.memory = { before, loaded, peakHeapBytes, disposed, wasmBytes, gpuBytes, gpuPeakBytes: gpu.peak };
    r.ok = true;
  } catch (err) {
    r.error = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
    try {
      await engine?.dispose();
    } catch {
      /* already failing */
    }
  }
  return r;
}

window.__bench = { models: listModels, run };

// the form, for running by hand
const sel = document.getElementById("engine") as HTMLSelectElement;
const box = document.getElementById("models")!;
void listModels().then((ms) => {
  box.innerHTML = "";
  for (const m of ms) {
    const l = document.createElement("label");
    l.innerHTML = `<input type="checkbox" value="${m.key}"> ${m.key} (${(m.bytes / 1e6).toFixed(1)} MB)`;
    box.append(l, " ");
  }
  if (!ms.length) box.textContent = "no models: copy models.example.json to models.local.json";
});
document.getElementById("run")!.onclick = async () => {
  const models = [...box.querySelectorAll<HTMLInputElement>("input:checked")].map((i) => i.value);
  if (!models.length) return;
  out.textContent = "running…";
  const r = await run({ engine: sel.value as Engine["id"], models });
  out.textContent = JSON.stringify(r, null, 2);
};
