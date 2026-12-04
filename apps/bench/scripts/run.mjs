/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Runs the benchmark: builds the page, serves it, and drives Google Chrome (headed: a real GPU and WebGPU) through
// every engine × scenario, a fresh browser per run. Writes the raw runs, the medians and the comparison to
// <out>/<date>.json and the report to <out>/<date>.md, screenshots to <out>/<date>/.
//
//   node scripts/run.mjs [--engines webifc,fragments,ifclite] [--scenarios sample,ark,lvi,sahko,ark+lvi+sahko]
//                        [--reps 3] [--fps 10] [--out ../../docs/benchmark] [--no-build]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { browserRss } from "./os-memory.mjs";
import { report } from "./report.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1];
};
const engines = arg("engines", "webifc,fragments,ifclite").split(",");
const scenarios = arg("scenarios", "sample,ark,lvi,sahko,ark+lvi+sahko").split(",");
const reps = Number(arg("reps", "3"));
// --private: a model that must leave no trace (no screenshots, no per-element data, no file list in the results)
const isPrivate = process.argv.includes("--private");
// --no-webgpu: navigator.gpu removed before the page starts (a browser without WebGPU);
// --no-gpu: also no GPU at all (Chrome's software WebGL, SwiftShader)
const noGpu = process.argv.includes("--no-gpu");
const noWebGpu = noGpu || process.argv.includes("--no-webgpu");
const fpsSeconds = Number(arg("fps", "10"));
const outDir = resolve(here, arg("out", "../../docs/benchmark"));
const date = new Date().toISOString().slice(0, 10);
const shotDir = join(outDir, date);
const PORT = 5198;
const BASE = `http://localhost:${PORT}/`;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- the page's download size: every file the run fetched except the models, raw and gzipped ----

function bundleOf(urls) {
  let raw = 0;
  let gz = 0;
  const files = [];
  for (const u of urls) {
    const p = new URL(u).pathname;
    if (p.startsWith("/models/")) continue;
    const f = join(here, "dist", p === "/" ? "index.html" : p);
    if (!existsSync(f) || !statSync(f).isFile()) continue;
    const buf = readFileSync(f);
    const z = gzipSync(buf).length;
    raw += buf.length;
    gz += z;
    files.push({ path: p, bytes: buf.length, gzip: z });
  }
  return { raw, gzip: gz, files: files.sort((a, b) => b.bytes - a.bytes) };
}

// ---- one run ----

async function runOnce(engine, scenario, rep) {
  const marker = `--omv-bench=${process.pid}-${engine}-${scenario}-${rep}`.replace(/\+/g, "_");
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: [
      "--js-flags=--expose-gc",
      "--enable-precise-memory-info",
      // measureUserAgentSpecificMemory() measures at once instead of waiting for the next garbage collection
      "--enable-blink-features=ForceEagerMeasureMemory",
      ...(noGpu ? ["--disable-gpu", "--enable-unsafe-swiftshader"] : ["--enable-unsafe-webgpu"]),
      "--window-size=1320,900",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      marker,
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1300, height: 860 } });
  if (noWebGpu) await page.addInitScript(() => delete Navigator.prototype.gpu);
  const urls = new Set();
  page.on("request", (r) => urls.add(r.url()));
  const consoleErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 300)));

  // memory of the whole browser, every 200 ms, and at the page's phases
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
  await page.exposeFunction("__phase", async (name) => {
    os.phases[name] = sample();
  });
  if (rep === 0 && !isPrivate) {
    mkdirSync(shotDir, { recursive: true });
    await page.exposeFunction("__shot", async (name) => {
      await page.locator("#view").screenshot({ path: join(shotDir, `${name.replace(/\+/g, "_")}.png`) });
    });
  }
  await page.goto(BASE);
  await page.waitForFunction(() => window.__bench);
  let result;
  try {
    result = await page.evaluate((o) => window.__bench.run(o), {
      engine,
      models: scenario.split("+"),
      detail: rep === 0 && !isPrivate,
      fpsSeconds,
    });
  } catch (e) {
    result = { engine, scenario, ok: false, error: `page crashed: ${e.message}`, notes: [] };
  }
  clearInterval(timer);
  result.os = os;
  result.consoleErrors = consoleErrors.slice(0, 20);
  if (rep === 0 && !isPrivate) result.bundle = bundleOf(urls);
  await browser.close();
  return result;
}

// ---- main ----

async function waitFor(url, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no server at ${url}`);
}

if (!process.argv.includes("--no-build")) {
  log("building");
  execFileSync("node", ["scripts/vendor.mjs"], { cwd: here, stdio: "inherit" });
  execFileSync("npx", ["vite", "build"], { cwd: here, stdio: "inherit" });
}
const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], {
  cwd: here,
  stdio: "ignore",
});
try {
  await waitFor(BASE);
  const available = await (await fetch(`${BASE}models/index.json`)).json();
  const have = new Set(available.map((m) => m.key));
  const runs = [];
  for (const scenario of scenarios) {
    const missing = scenario.split("+").filter((k) => !have.has(k) && !k.startsWith("_"));
    if (missing.length) {
      log(`skip ${scenario}: no model ${missing.join(", ")} in models.local.json`);
      continue;
    }
    for (const engine of engines) {
      for (let rep = 0; rep < reps; rep++) {
        log(`${engine} ${scenario} #${rep + 1}`);
        const r = await runOnce(engine, scenario, rep);
        r.rep = rep;
        log(
          r.ok
            ? `  first ${r.times.firstTriangleMs.toFixed(0)} ms, total ${r.times.totalMs.toFixed(0)} ms, ${r.quality.elementsWithGeometry} elements, ${r.fps.avgFps.toFixed(1)} fps, peak ${(r.os.peak / 1e6).toFixed(0)} MB`
            : `  FAILED ${r.error?.split("\n")[0]}`,
        );
        runs.push(r);
        // a failure repeats: no need to wait for it three times
        if (!r.ok) break;
      }
    }
  }
  mkdirSync(outDir, { recursive: true });
  const machine = {
    cpu: execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], { encoding: "utf8" }).trim(),
    memoryBytes: Number(execFileSync("sysctl", ["-n", "hw.memsize"], { encoding: "utf8" }).trim()),
    os: execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
    chrome: runs.find((r) => r.userAgent)?.userAgent ?? "",
    models: available,
  };
  machine.gpuMode = noGpu ? "no GPU (software WebGL)" : noWebGpu ? "WebGPU removed" : "GPU + WebGPU";
  const data = report({ date, machine, runs, reps, fpsSeconds });
  // per-element detail stays out of the committed JSON: it is large and only feeds the comparison
  for (const r of data.runs) delete r.elements;
  writeFileSync(join(outDir, `${date}.md`), data.markdown);
  delete data.markdown;
  writeFileSync(join(outDir, `${date}.json`), JSON.stringify(data, null, 1));
  log(`wrote ${join(outDir, `${date}.md`)}`);
} finally {
  server.kill();
}
