/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { execFileSync } from "node:child_process";

// ---- OS memory: the resident size of the whole browser (all its processes: page, GPU, workers' hosts) ----

export function processTable() {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,command="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  }).split("\n");
  return rows
    .filter(Boolean)
    .map((l) => {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      return m && { pid: +m[1], ppid: +m[2], rss: +m[3] * 1024, cmd: m[4] };
    })
    .filter(Boolean);
}

/** Resident bytes of the browser launched with the marker, and of its processes by kind. */
export function browserRss(marker) {
  const t = processTable();
  const root = t.find((p) => p.cmd.includes(marker) && !p.cmd.includes("--type="));
  if (!root) return null;
  const kids = new Map();
  for (const p of t) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)).push(p);
  const out = { total: 0, renderer: 0, gpu: 0, other: 0 };
  const walk = (p) => {
    out.total += p.rss;
    if (p.cmd.includes("--type=renderer")) out.renderer += p.rss;
    else if (p.cmd.includes("--type=gpu-process")) out.gpu += p.rss;
    else out.other += p.rss;
    for (const k of kids.get(p.pid) ?? []) walk(k);
  };
  walk(root);
  return out;
}

// ---- macOS: the desktop app's webview (WKWebView runs the page and its GPU work in WebKit's own processes) ----

const WEBKIT = /com\.apple\.WebKit\.(WebContent|GPU|Networking)/;
/** The kinds a desktop run reports on every platform: the page's process, the GPU process, the app, the rest. */
const WEBKIT_KIND = { WebContent: "page", GPU: "GPU", Networking: "other" };

/** WebKit's helper processes now: pid → "page" | "GPU" | "other". They are launchd's children, not the app's, so an
 *  app's own are told apart by appearing after it starts (see `newWebkit`). */
export function webkitProcesses(table = processTable()) {
  const out = new Map();
  for (const p of table) {
    const m = WEBKIT.exec(p.cmd);
    if (m) out.set(p.pid, WEBKIT_KIND[m[1]]);
  }
  return out;
}

/** The WebKit processes that were not there `before` (a Map from `webkitProcesses`). */
export function newWebkit(before, now = webkitProcesses()) {
  return new Map([...now].filter(([pid]) => !before.has(pid)));
}

/** Resident bytes of the given processes now, by kind (`kinds`: pid → kind), from `ps`. */
export function rssByKind(kinds, table = processTable()) {
  const out = {};
  for (const p of table) {
    const k = kinds.get(p.pid);
    if (k) out[k] = (out[k] ?? 0) + p.rss;
  }
  return out;
}

/**
 * macOS physical footprint (what Activity Monitor shows as Memory: resident plus compressed plus the GPU's IOKit
 * allocations, which `ps` misses) of the given processes, now and its lifetime peak, by pid. Takes a few seconds.
 */
export async function footprints(pids) {
  if (!pids.length) return {};
  const { execFile } = await import("node:child_process");
  const text = await new Promise((ok) =>
    execFile(
      "footprint",
      ["-f", "bytes", "--noCategories", ...pids.flatMap((p) => ["-p", String(p)])],
      { maxBuffer: 1 << 24 },
      (_e, stdout) => ok(stdout ?? ""),
    ),
  );
  return parseFootprint(text);
}

/** `footprint -f bytes --noCategories` output → pid → { now, peak } in bytes. */
export function parseFootprint(text) {
  const out = {};
  let pid = null;
  for (const line of text.split("\n")) {
    const head = /\[(\d+)\]:/.exec(line);
    if (head) pid = Number(head[1]);
    const v = /^\s*phys_footprint(_peak)?:\s*(\d+)\s*B/.exec(line);
    if (v && pid != null) {
      out[pid] ??= { now: 0, peak: 0 };
      out[pid][v[1] ? "peak" : "now"] = Number(v[2]);
    }
  }
  return out;
}

// ---- Windows: the desktop app's webview (WebView2: msedgewebview2.exe processes under the app) ----

const PS = ["-NoProfile", "-NonInteractive", "-Command"];

async function powershell(command) {
  const { execFile } = await import("node:child_process");
  return new Promise((ok) =>
    execFile("powershell.exe", [...PS, command], { maxBuffer: 1 << 26, windowsHide: true }, (_e, stdout) =>
      ok(stdout ?? ""),
    ),
  );
}

/** Every process with its parent, command line and memory (Win32_Process; no admin rights needed for one's own). */
export async function winProcessTable() {
  return parseWinProcesses(
    await powershell(
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize," +
        "PeakWorkingSetSize,PageFileUsage,PeakPageFileUsage | ConvertTo-Json -Compress",
    ),
  );
}

/** Win32_Process as JSON → rows in bytes (Win32_Process gives the working set in bytes, its peak and the private
 *  commit in KB). */
export function parseWinProcesses(text) {
  let rows;
  try {
    rows = JSON.parse(text || "[]");
  } catch {
    return [];
  }
  return (Array.isArray(rows) ? rows : [rows]).map((r) => ({
    pid: Number(r.ProcessId),
    ppid: Number(r.ParentProcessId),
    name: String(r.Name ?? ""),
    cmd: String(r.CommandLine ?? ""),
    rss: Number(r.WorkingSetSize ?? 0),
    rssPeak: Number(r.PeakWorkingSetSize ?? 0) * 1024,
    private: Number(r.PageFileUsage ?? 0) * 1024,
    privatePeak: Number(r.PeakPageFileUsage ?? 0) * 1024,
  }));
}

/** The app and every process under it (WebView2's browser, page, GPU and helper processes), pid → kind. */
export function appTree(table, appPid) {
  const kids = new Map();
  for (const p of table) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)).push(p);
  const out = new Map([[appPid, "app"]]);
  const walk = (pid) => {
    for (const k of kids.get(pid) ?? []) {
      if (out.has(k.pid)) continue;
      out.set(
        k.pid,
        k.cmd.includes("--type=renderer") ? "page" : k.cmd.includes("--type=gpu-process") ? "GPU" : "other",
      );
      walk(k.pid);
    }
  };
  walk(appPid);
  return out;
}

/** GPU memory by process from Windows' GPU counters (dedicated: the card's own memory; shared: system memory the GPU
 *  maps). The WMI class name is the same in every Windows language, unlike Get-Counter's paths. */
export async function winGpuMemory() {
  return parseGpuMemory(
    await powershell(
      "Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | " +
        "Select-Object Name,DedicatedUsage,SharedUsage | ConvertTo-Json -Compress",
    ),
  );
}

/** The counters' rows ("pid_1234_luid_0x…_phys_0") → pid → { dedicated, shared } in bytes, summed over adapters. */
export function parseGpuMemory(text) {
  let rows;
  try {
    rows = JSON.parse(text || "[]");
  } catch {
    return {};
  }
  const out = {};
  for (const r of Array.isArray(rows) ? rows : [rows]) {
    const m = /^pid_(\d+)_/.exec(String(r?.Name ?? ""));
    if (!m) continue;
    const o = (out[m[1]] ??= { dedicated: 0, shared: 0 });
    o.dedicated += Number(r.DedicatedUsage ?? 0);
    o.shared += Number(r.SharedUsage ?? 0);
  }
  return out;
}

// ---- both: the desktop app's memory by kind ----

const add = (o, k, v) => {
  if (v != null) o[k] = (o[k] ?? 0) + v;
};

/**
 * The memory of a desktop app and its webview's processes, by kind ("app", "page", "GPU", "other"), the same way on
 * macOS and Windows as far as the OS allows. `begin()` before the app starts; `sample(appPid)` often (resident bytes
 * now; it also finds the processes); `detail(appPid)` at a phase: macOS's footprint now and at peak (it includes the
 * GPU's allocations), or Windows' working set now and at peak, private commit at peak and GPU memory now.
 */
export function desktopMemory(platform = process.platform) {
  if (platform === "darwin") {
    let before = new Map();
    let kinds = new Map();
    return {
      measure: "footprint (resident + compressed + GPU allocations)",
      begin() {
        before = webkitProcesses();
      },
      async sample(appPid) {
        const table = processTable();
        // the app's WebKit processes: those that appeared since it started (no other app should start a web view
        // meanwhile)
        kinds = newWebkit(before, webkitProcesses(table));
        kinds.set(appPid, "app");
        return rssByKind(kinds, table);
      },
      async detail() {
        const f = await footprints([...kinds.keys()]);
        const now = {};
        const peak = {};
        for (const [pid, kind] of kinds) {
          add(now, kind, f[pid]?.now);
          add(peak, kind, f[pid]?.peak);
        }
        return { now, peak };
      },
    };
  }
  if (platform === "win32") {
    let kinds = new Map();
    let table = [];
    return {
      measure: "working set (GPU memory apart)",
      begin() {},
      async sample(appPid) {
        table = await winProcessTable();
        kinds = appTree(table, appPid);
        const out = {};
        for (const p of table) if (kinds.has(p.pid)) add(out, kinds.get(p.pid), p.rss);
        return out;
      },
      async detail(appPid) {
        const [t, gpu] = await Promise.all([winProcessTable(), winGpuMemory()]);
        table = t;
        kinds = appTree(table, appPid);
        const now = {};
        const peak = {};
        const privatePeak = {};
        const gpuDedicated = {};
        const gpuShared = {};
        for (const p of table) {
          const k = kinds.get(p.pid);
          if (!k) continue;
          add(now, k, p.rss);
          add(peak, k, p.rssPeak);
          add(privatePeak, k, p.privatePeak);
          add(gpuDedicated, k, gpu[p.pid]?.dedicated);
          add(gpuShared, k, gpu[p.pid]?.shared);
        }
        return { now, peak, privatePeak, gpuDedicated, gpuShared };
      },
    };
  }
  // elsewhere: no figures from the OS (the page's own numbers still come)
  return {
    measure: "none",
    begin() {},
    async sample() {
      return {};
    },
    async detail() {
      return {};
    },
  };
}
