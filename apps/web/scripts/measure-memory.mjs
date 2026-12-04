/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Peak memory while opening a model: starts Chromium, opens ?model=<path> on a running preview server and samples the
// resident memory of the whole browser process tree (page, workers, GPU) every 100 ms. The cache is empty in each run.
// Usage: node scripts/measure-memory.mjs <path/to/x.ifc[,y.ifc …] | models/x.ifc> [base url, default http://localhost:5192]
// BENCH='{"variant":{…}}' also runs the 3D view's benchmark (src/bench.ts, as the desktop app's run-desktop.mjs does)
// after the model is in and prints its result: the same page measured in Chrome, for comparison with the webview.
// A path to a file on disk is opened like the user does (the file input: the browser reads it from disk); a path under
// public/ that does not exist on disk as given is opened with ?model=.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";

const [model, base = "http://localhost:5192"] = process.argv.slice(2);
if (!model) {
  console.error("usage: node scripts/measure-memory.mjs <models/x.ifc> [base url]");
  process.exit(1);
}

/** Resident memory (MB) of a process and all its descendants, in all and by Chromium process type. */
function treeRss(root) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,command="], { encoding: "utf8", maxBuffer: 1 << 24 })
    .trim()
    .split("\n")
    .map((l) => {
      const [pid, ppid, rss, ...cmd] = l.trim().split(/\s+/);
      const type = /--type=([a-z-]+)/.exec(cmd.join(" "))?.[1] ?? "browser";
      return { pid: +pid, ppid: +ppid, rss: +rss / 1024, type };
    });
  const kids = new Map();
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
  const by = { total: 0 };
  const stack = rows.filter((r) => r.pid === root);
  while (stack.length) {
    const r = stack.pop();
    by.total += r.rss;
    by[r.type] = (by[r.type] ?? 0) + r.rss;
    stack.push(...(kids.get(r.pid) ?? []));
  }
  return by;
}
const peakOf = (a, b) =>
  Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, Math.round(Math.max(a[k] ?? 0, b[k] ?? 0))]));

// HEADED=1: a visible window on the real GPU with WebGPU (as docs/benchmark measured); else headless
const headed = !!process.env.HEADED;
const server = await chromium.launchServer({ headless: !headed, args: headed ? ["--enable-unsafe-webgpu"] : [] });
const pid = server.process().pid;
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage();
const logs = [];
let t0 = Date.now();
const timeline = [];
page.on("console", (m) => {
  if (m.text().startsWith("open-model-viewer")) logs.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m.text()}`);
});
const bench = process.env.BENCH;
const query = bench ? `?omvBench=${encodeURIComponent(bench)}` : "";
await page.goto(`${base}/${query}`);
await page.waitForTimeout(1500);
const idle = treeRss(pid);
let peak = idle;
let peakTotal = idle.total;
const timer = setInterval(() => {
  const now = treeRss(pid);
  peak = peakOf(peak, now); // each type's own peak
  peakTotal = Math.max(peakTotal, now.total);
  timeline.push(`${((Date.now() - t0) / 1000).toFixed(1)}:${Math.round(now.total)}`);
}, 100);
t0 = Date.now();
// several files separated by commas open together (federation)
const files = model.split(",");
if (files.every((f) => existsSync(f))) await page.getByTestId("file-input").setInputFiles(files);
else await page.goto(`${base}/${query ? `${query}&` : "?"}model=${encodeURIComponent(model)}`);
await page
  .getByTestId("progress")
  .waitFor({ state: "visible", timeout: 30_000 })
  .catch(() => {});
await page.getByTestId("progress").waitFor({ state: "detached", timeout: 15 * 60_000 });
const secs = (Date.now() - t0) / 1000;
let benchResult = null;
if (bench) {
  // the page's own measurement of its view: wait for its result
  for (let done = false; !done; ) {
    await page.waitForTimeout(500);
    for (const m of await page.evaluate(() => window.__omvBench?.take() ?? [])) {
      if (m.type === "result") benchResult = m;
      if (m.type === "done" || m.type === "error") done = true;
      if (m.type === "error") console.error(m.message);
    }
  }
}
await page.waitForTimeout(2000);
clearInterval(timer);
const after = treeRss(pid);
console.log(
  JSON.stringify({
    model,
    seconds: +secs.toFixed(1),
    idleMB: Math.round(idle.total),
    peakMB: Math.round(peakTotal),
    peakOverIdleMB: Math.round(peakTotal - idle.total),
    afterMB: Math.round(after.total),
    peakByType: peak,
    logs,
    bench: benchResult,
  }),
);
if (process.env.TIMELINE) console.log(timeline.filter((_, i) => i % 5 === 0).join(" "));
await browser.close();
await server.close();
