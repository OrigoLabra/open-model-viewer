/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Measures IFClite's own viewer application (apps/viewer of github.com/LTplus-AG/ifc-lite, built locally from a
// pinned tag, analytics off: no PostHog key in the build) the way a user uses it: the files picked in its file input,
// the camera turned by dragging the mouse. The app's own load tracer (?perfTrace=1) gives its milestones.
// Every request to anywhere but the local server is blocked and listed: the models never leave this machine.
//
//   node scripts/run-viewer.mjs --url http://localhost:4173/ [--scenarios ark,ark+lvi+sahko] [--reps 3]
//                               [--drag 10] [--out <dir>] [--private]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { browserRss } from "./os-memory.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1];
};
const url = arg("url", "http://localhost:4173/");
const scenarios = arg("scenarios", "ark,ark+lvi+sahko").split(",");
const reps = Number(arg("reps", "3"));
const dragSeconds = Number(arg("drag", "10"));
const outDir = resolve(here, arg("out", "../../docs/benchmark"));
const isPrivate = process.argv.includes("--private");
const timeoutMs = Number(arg("timeout", "900000"));
const date = new Date().toISOString().slice(0, 10);
const table = JSON.parse(readFileSync(join(here, "models.local.json"), "utf8"));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Runs in the page before the app starts: GPU buffer counter, long tasks, tracing on. */
const INIT = () => {
  globalThis.__IFC_LITE_PERF_TRACE = 1;
  const gpu = (globalThis.__omvGpu = { live: 0, peak: 0 });
  const sizes = new WeakMap();
  const set = (b, n) => {
    gpu.live += n - (sizes.get(b) ?? 0);
    sizes.set(b, n);
    if (gpu.live > gpu.peak) gpu.peak = gpu.live;
  };
  const drop = (b) => {
    const n = sizes.get(b);
    if (n) {
      gpu.live -= n;
      sizes.delete(b);
    }
  };
  if (globalThis.GPUDevice) {
    const create = GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer = function (d) {
      const b = create.call(this, d);
      set(b, d.size);
      return b;
    };
    const destroy = GPUBuffer.prototype.destroy;
    GPUBuffer.prototype.destroy = function () {
      drop(this);
      return destroy.call(this);
    };
  }
  const lt = (globalThis.__omvLong = []);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) lt.push([e.startTime, e.duration]);
  }).observe({ type: "longtask", buffered: true });
};

async function runOnce(scenario, rep) {
  const keys = scenario.split("+");
  const marker = `--omv-viewer=${process.pid}-${scenario}-${rep}`.replace(/\+/g, "_");
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: [
      "--js-flags=--expose-gc",
      "--enable-precise-memory-info",
      "--enable-blink-features=ForceEagerMeasureMemory",
      "--enable-unsafe-webgpu",
      "--window-size=1320,900",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      marker,
    ],
  });
  // a fresh profile per run: no model cache (IndexedDB / OPFS) survives it
  const context = await browser.newContext({ viewport: { width: 1300, height: 860 } });
  const blocked = new Set();
  const origin = new URL(url).origin;
  await context.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith("data:") || u.startsWith("blob:")) return route.continue();
    blocked.add(new URL(u).origin);
    return route.abort();
  });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

  const os = { peak: 0, peakGpu: 0, phases: {} };
  const sample = () => {
    const r = browserRss(marker);
    if (r) {
      os.peak = Math.max(os.peak, r.total);
      os.peakGpu = Math.max(os.peakGpu, r.gpu);
    }
    return r;
  };
  const timer = setInterval(sample, 200);
  const result = { engine: "ifclite-app", scenario, rep, ok: false, models: keys.map((k) => ({ key: k })), notes: [] };
  try {
    await page.goto(`${url}?perfTrace=1`);
    await page.waitForSelector('input[type="file"]', { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(1500); // the app settles (lazy chunks) before the file is picked
    result.adapter = await page.evaluate(async () => {
      const a = await navigator.gpu?.requestAdapter();
      return a
        ? {
            vendor: a.info.vendor,
            architecture: a.info.architecture,
            device: a.info.device,
            description: a.info.description,
          }
        : null;
    });
    result.userAgent = await page.evaluate(() => navigator.userAgent);
    const mem = () =>
      page.evaluate(async () => {
        globalThis.gc?.();
        const ua =
          crossOriginIsolated && performance.measureUserAgentSpecificMemory
            ? (await performance.measureUserAgentSpecificMemory()).bytes
            : null;
        return { uaBytes: ua, heapBytes: performance.memory?.usedJSHeapSize ?? null };
      });
    const before = await mem();
    os.phases.before = sample();
    await page.evaluate(() => {
      globalThis.__omvLong.length = 0;
    });
    const t0 = Date.now();
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(keys.map((k) => resolve(here, table[k])));
    // done when every load's root span has ended and its geometry stream is complete
    const done = await page
      .waitForFunction(
        (n) => {
          const api = globalThis.__IFC_LITE_LOAD_TRACE__;
          const loads = api?.loads?.() ?? [];
          if (loads.length < n) return false;
          const ended = loads
            .slice(-n)
            .every(
              (l) => l.end !== null && l.spans.some((s) => s.name === "geometry.streamComplete" && s.end !== null),
            );
          const failed = loads.some((l) => l.attrs?.error === true || l.spans.some((s) => s.name === "parser.failed"));
          return failed ? "failed" : ended ? "ok" : false;
        },
        keys.length,
        { timeout: timeoutMs, polling: 250 },
      )
      .then((h) => h.jsonValue());
    const wall = Date.now() - t0;
    if (done === "failed") throw new Error("the app reported a failed load");
    await page.waitForTimeout(500);
    // milestones from the app's own trace, relative to the first load's start
    result.trace = await page.evaluate((n) => {
      const loads = globalThis.__IFC_LITE_LOAD_TRACE__.loads().slice(-n);
      const t0 = loads[0].start;
      const span = (l, name) => l.spans.find((s) => s.name === name);
      const at = (name) => {
        let v = null;
        for (const l of loads) {
          const s = span(l, name);
          if (s) v = Math.max(v ?? 0, (s.end ?? s.start) - t0);
        }
        return v;
      };
      const firstAt = (name) => {
        let v = null;
        for (const l of loads) {
          const s = span(l, name);
          // the span runs from the load's start to the first frame with geometry: its end is the milestone
          if (s) v = Math.min(v ?? Infinity, (s.end ?? s.start) - t0);
        }
        return v;
      };
      return {
        loads: loads.length,
        loadPath: loads.map((l) => l.attrs?.loadPath),
        firstVisibleMs: firstAt("geometry.firstVisible"),
        parserCompleteMs: at("parser.complete"),
        streamCompleteMs: at("geometry.streamComplete"),
        endMs: Math.max(...loads.map((l) => l.end - t0)),
        mainThread: loads.map((l) => l.mainThread ?? null),
        spanNames: [...new Set(loads.flatMap((l) => l.spans.map((s) => s.name)))].slice(0, 80),
      };
    }, keys.length);
    result.times = { wallMs: wall, firstTriangleMs: result.trace.firstVisibleMs, totalMs: result.trace.endMs };
    const longLoad = await page.evaluate(() => globalThis.__omvLong.splice(0));
    const loaded = await mem();
    os.phases.loaded = sample();
    const gpuLoaded = await page.evaluate(() => ({ ...globalThis.__omvGpu }));

    // the camera turned by dragging across the view, as a user does it
    const box = await page.locator("canvas").first().boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.evaluate(() => {
      globalThis.__omvFrames = [];
      let last = performance.now();
      const tick = (t) => {
        globalThis.__omvFrames.push(t - last);
        last = t;
        if (!globalThis.__omvStop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    const end = Date.now() + dragSeconds * 1000;
    let i = 0;
    while (Date.now() < end) {
      i++;
      await page.mouse.move(cx + Math.sin(i / 30) * box.width * 0.3, cy + Math.sin(i / 47) * box.height * 0.1);
      await page.waitForTimeout(8);
    }
    await page.mouse.up();
    const frames = await page.evaluate(() => {
      globalThis.__omvStop = true;
      return globalThis.__omvFrames.slice(1);
    });
    const longOrbit = await page.evaluate(() => globalThis.__omvLong.splice(0));
    const sorted = [...frames].sort((a, b) => a - b);
    const total = frames.reduce((a, b) => a + b, 0) / 1000;
    result.fps = {
      frames: frames.length,
      avgFps: frames.length / total,
      p95FrameMs: sorted[Math.floor(0.95 * sorted.length)],
      seconds: total,
    };
    const lt = (xs) => ({
      count: xs.length,
      totalMs: xs.reduce((a, [, d]) => a + d, 0),
      maxMs: xs.reduce((a, [, d]) => Math.max(a, d), 0),
    });
    result.longTasks = { load: lt(longLoad), orbit: lt(longOrbit) };
    result.memory = {
      before,
      loaded,
      peakHeapBytes: null,
      disposed: { uaBytes: null, heapBytes: null },
      wasmBytes: null,
      gpuBytes: gpuLoaded.live,
      gpuPeakBytes: gpuLoaded.peak,
    };
    if (rep === 0 && !isPrivate) {
      mkdirSync(join(outDir, date), { recursive: true });
      await page.screenshot({ path: join(outDir, date, `ifclite-app-${scenario.replace(/\+/g, "_")}.png`) });
    }
    result.ok = true;
  } catch (e) {
    result.error = e.message.split("\n")[0];
  }
  clearInterval(timer);
  result.os = os;
  result.blockedOrigins = [...blocked];
  result.consoleErrors = errors.slice(0, 10);
  await context.close();
  await browser.close();
  return result;
}

const runs = [];
for (const scenario of scenarios) {
  for (let rep = 0; rep < reps; rep++) {
    log(`ifclite-app ${isPrivate ? "(private)" : scenario} #${rep + 1}`);
    const r = await runOnce(scenario, rep);
    log(
      r.ok
        ? `  first ${Math.round(r.times.firstTriangleMs)} ms, all ${Math.round(r.times.totalMs)} ms, ${r.fps.avgFps.toFixed(1)} fps, peak ${(r.os.peak / 1e6).toFixed(0)} MB, long tasks ${r.longTasks.load.count}/${r.longTasks.orbit.count}, blocked ${r.blockedOrigins.join(" ") || "none"}`
        : `  FAILED ${r.error}`,
    );
    runs.push(r);
    if (!r.ok) break;
  }
}
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `${date}-ifclite-app${isPrivate ? "-private" : ""}.json`);
writeFileSync(file, JSON.stringify({ date, url, runs }, null, 1));
log(`wrote ${file}`);
