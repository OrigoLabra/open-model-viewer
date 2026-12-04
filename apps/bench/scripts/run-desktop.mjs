/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The desktop app's 3D view in its real webview (WKWebView on macOS, WebView2 on Windows), with models opened by the
// native engine. Builds the app with the `bench` feature (apps/desktop/src-tauri/src/bench.rs) under its own
// identifier, so its caches, settings and recent files are apart from the installed app's, then runs it once per
// model × quality × variant × repetition. The page measures itself (apps/web/src/bench.ts); this script adds the
// operating system's memory of the app and of its webview's processes (os-memory.mjs), and writes
// <out>/desktop-<date>.json and .md. Nothing in them names the machine, the user or a path outside the repository.
//
//   node scripts/run-desktop.mjs --models gen:mep:120000,_private [--variants default,webgl2,classic,lambert,no-aa,pr1]
//        [--quality medium,low] [--reps 2] [--turn 10] [--out results/desktop] [--no-build] [--private]
//
// Models: keys of models.local.json (git-ignored; a key starting with "_" is private: its path, name and size stay
// out of the results), paths to .ifc files, or gen:mep:<elements> for a model made by scripts/gen-ifc.mjs into
// <out>/models (never committed). Each model × quality starts with an empty geometry cache: its first run includes
// meshing ("cold"), the others replay the cache ("warm").
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopMemory } from "./os-memory.mjs";
import { gitIgnores, privateOutAllowed } from "./private-out.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(here, "../..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1];
};
const flag = (name) => process.argv.includes(`--${name}`);

/** The variants a run can ask for (ViewerVariant fields in packages/viewer/src/debug.ts). */
export const VARIANTS = {
  default: {},
  // WebGPURenderer held to WebGL 2 where WebGPU is there (WebView2); the same as default where it is not (macOS)
  webgl2: { renderer: "webgl2" },
  classic: { renderer: "classic" },
  lambert: { material: "lambert" },
  "no-aa": { antialias: false },
  pr1: { maxPixelRatio: 1 },
  "no-aa+pr1": { antialias: false, maxPixelRatio: 1 },
};
const IDENTIFIER = "io.github.origolabra.openmodelviewer.bench";
const win = process.platform === "win32";
/** The bench app's cache folder (Tauri's app_cache_dir): its geometry is cleared between models. */
const cacheDir = win
  ? join(process.env.LOCALAPPDATA ?? join(os.homedir(), "AppData", "Local"), IDENTIFIER)
  : process.platform === "darwin"
    ? join(os.homedir(), "Library", "Caches", IDENTIFIER)
    : join(process.env.XDG_CACHE_HOME ?? join(os.homedir(), ".cache"), IDENTIFIER);
const binary = join(root, "target", "release", win ? "open-model-viewer.exe" : "open-model-viewer");
const mem = desktopMemory();

const models = arg("models", "gen:mep:120000").split(",");
const variants = arg("variants", "default").split(",");
const qualities = arg("quality", "medium").split(",");
const reps = Number(arg("reps", "2"));
const turnSeconds = Number(arg("turn", "10"));
const isPrivate = flag("private");
const out = resolve(here, arg("out", "results/desktop"));
const date = new Date().toISOString().slice(0, 10);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
for (const v of variants)
  if (!VARIANTS[v]) throw new Error(`unknown variant ${v}: ${Object.keys(VARIANTS).join(", ")}`);

// ---- models ----

function resolveModel(spec) {
  const gen = /^gen:mep:(\d+)$/.exec(spec);
  if (gen) {
    const path = join(out, "models", `mep-${gen[1]}.ifc`);
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      execFileSync(process.execPath, [join(root, "scripts", "gen-ifc.mjs"), path, "--mep", gen[1]], {
        stdio: "inherit",
      });
    }
    return { key: `mep-${gen[1]}`, path, private: false };
  }
  if (spec.endsWith(".ifc")) return { key: basename(spec, ".ifc"), path: resolve(spec), private: isPrivate };
  const table = JSON.parse(readFileSync(join(here, "models.local.json"), "utf8"));
  if (!table[spec]) throw new Error(`no model ${spec} in models.local.json`);
  return { key: spec, path: resolve(here, table[spec]), private: isPrivate || spec.startsWith("_") };
}

// a private model's results never land where git would pick them up (docs/ or any tracked folder)
if (isPrivate || models.some((m) => m.startsWith("_"))) {
  if (!privateOutAllowed(out, root, gitIgnores(root)))
    throw new Error(`--out ${out}: a private model's results go outside the repository or to a git-ignored folder`);
}

// ---- one run ----

async function runOnce(model, quality, variant) {
  mem.begin();
  const options = { variant: VARIANTS[variant], turnSeconds, settleMs: 3000 };
  // the app's lines come through a file: a Windows release build is a GUI program whose stdout may go nowhere
  const logFile = join(out, `.run-${process.pid}.log`);
  rmSync(logFile, { force: true });
  const child = spawn(binary, [], {
    env: {
      ...process.env,
      OMV_BENCH: JSON.stringify(options),
      OMV_BENCH_MODEL: model.path,
      OMV_BENCH_QUALITY: quality,
      OMV_BENCH_LOG: logFile,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const run = { model: model.key, quality, variant, phases: {}, peakRss: {}, messages: [] };
  const pending = [];
  let read = 0;
  const onLine = (line) => {
    if (!line.startsWith("OMV_BENCH ")) return;
    const m = JSON.parse(line.slice(10));
    if (m.type === "phase") {
      const name = m.name;
      run.phases[name] = { t: m.t };
      pending.push(mem.detail(child.pid).then((d) => Object.assign(run.phases[name], d)));
      if (m.load) run.load = m.load;
      if (m.backend) run.backend = m.backend;
      if (m.gpu) run.gpu = m.gpu;
      if ("webgpuAdapter" in m) run.webgpuAdapter = m.webgpuAdapter;
    } else if (m.type === "result") run.result = m;
    else if (m.type === "error") run.error = m.message;
    else if (m.type === "ready") run.page = { userAgent: m.userAgent, dpr: m.dpr };
    else if (m.type === "start") run.webview = m.webview;
    if (m.type !== "phase") run.messages.push(m.type);
  };
  const drain = () => {
    if (!existsSync(logFile)) return;
    const text = readFileSync(logFile, "utf8");
    const end = text.lastIndexOf("\n") + 1;
    if (end <= read) return;
    for (const line of text.slice(read, end).split("\n")) if (line) onLine(line.trim());
    read = end;
  };
  let exited = false;
  const exit = new Promise((ok) =>
    child.on("exit", (code) => {
      exited = true;
      ok(code);
    }),
  );
  // resident memory, sampled one after another (on Windows a sample takes about a second)
  const sampler = (async () => {
    while (!exited) {
      const now = await mem.sample(child.pid).catch(() => ({}));
      for (const [k, v] of Object.entries(now)) run.peakRss[k] = Math.max(run.peakRss[k] ?? 0, v);
      await new Promise((r) => setTimeout(r, 250));
    }
  })();
  const reader = setInterval(drain, 100);
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d).slice(-4000);
  });
  const code = await exit;
  clearInterval(reader);
  drain();
  await sampler;
  await Promise.all(pending);
  rmSync(logFile, { force: true });
  run.exitCode = code;
  if (code !== 0 && !run.error) run.error = `exit ${code}: ${stderr.split("\n").slice(-5).join(" | ")}`;
  return run;
}

// ---- the report ----

const MB = (b) => (b == null ? "–" : `${Math.round(b / 1e6)} MB`);
const ms = (x) =>
  x == null || Number.isNaN(x) ? "–" : x >= 1000 ? `${(x / 1000).toFixed(1)} s` : `${x.toFixed(1)} ms`;
/** The OS's figures at the end of a run (after the frames were measured, before the app quits). */
const endMemory = (r) => r.phases.measured ?? {};

/** The platform facts every run records: OS, webview, the view's backend and the GPU it drew on. */
function platformLine(machine, r) {
  const gpu = r?.gpu;
  const adapter = r?.webgpuAdapter;
  return [
    `OS: ${machine.os}. CPU: ${machine.cpu}, ${Math.round(machine.memoryBytes / 2 ** 30)} GB.`,
    `Webview: ${machine.webview}. User agent: ${machine.userAgent || "?"}; device pixel ratio ${machine.dpr ?? "?"}.`,
    `GPU: ${gpu ? `${gpu.name || "?"} (${gpu.vendor || "?"}; ${gpu.kind}, guessed from the name)` : "?"}. ` +
      `WebGPU in the page: ${adapter ? `yes (${[adapter.vendor, adapter.architecture, adapter.description].filter(Boolean).join(", ") || "adapter without names"})` : "no"}.`,
  ].join("\n");
}

function markdown(runs, machine) {
  const gpuCols = runs.some((r) => endMemory(r).gpuDedicated);
  const rows = [
    "| Model | Quality | Variant | Run | Backend | First picture | All on screen | Turn: mean / p95 frame | Frame cost (GPU waited): mean / p95 | Draw calls | Triangles | JS arrays | Page process peak | GPU process peak | App peak |" +
      (gpuCols ? " GPU memory, dedicated / shared |" : ""),
    `|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|${gpuCols ? "---:|" : ""}`,
  ];
  const sum = (o) => (o ? Object.values(o).reduce((a, b) => a + b, 0) : null);
  for (const r of runs) {
    const x = r.result;
    const m = endMemory(r);
    const peak = m.peak ?? {};
    const gpu = gpuCols ? ` ${MB(sum(m.gpuDedicated))} / ${MB(sum(m.gpuShared))} |` : "";
    rows.push(
      `| ${r.model} | ${r.quality} | ${r.variant} | ${r.cold ? "cold" : "warm"} | ${r.backend ?? "–"} | ` +
        (x
          ? `${ms(x.load.firstPictureMs)} | ${ms(x.load.allOnScreenMs)} | ${ms(x.turn.meanMs)} / ${ms(x.turn.p95Ms)} | ` +
            `${ms(x.cost.meanMs)} / ${ms(x.cost.p95Ms)} | ${x.frame.drawCalls} | ${(x.frame.triangles / 1e6).toFixed(2)} M | ` +
            `${MB(x.stats.jsBytes.total)} | ${MB(peak.page)} | ${MB(peak.GPU)} | ${MB(peak.app)} |${gpu}`
          : `${r.error ?? "failed"} | | | | | | | | | |${gpuCols ? " |" : ""}`),
    );
  }
  return [
    `# Desktop 3D view benchmark ${date}`,
    "",
    platformLine(
      machine,
      runs.find((r) => r.gpu),
    ),
    "",
    `Memory peaks: ${mem.measure}, over each process's life. Page process: the webview's renderer (WebContent on ` +
      "macOS); GPU process: the webview's GPU process; app: the Rust app (native engine).",
    "",
    ...rows,
    "",
  ].join("\n");
}

/**
 * Keeps the display on while this script runs (a sleeping display hides the window, and a hidden webview gets no
 * animation frames): a power assertion that ends with this process, no setting changed. macOS: `caffeinate` (and a
 * moment of "user activity" to wake a display that already slept); Windows: SetThreadExecutionState from PowerShell.
 */
function keepDisplayOn() {
  const opts = { stdio: "ignore", detached: false };
  if (process.platform === "darwin") {
    spawn("caffeinate", ["-u", "-t", "2"], opts).unref();
    // it waits for this process: unref'd, or this process would wait for it
    spawn("caffeinate", ["-d", "-i", "-w", String(process.pid)], opts).unref();
  } else if (win) {
    const ps =
      'Add-Type -Name P -Namespace W -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint ' +
      "SetThreadExecutionState(uint f);'; [W.P]::SetThreadExecutionState(0x80000003) | Out-Null; " +
      `Wait-Process -Id ${process.pid}`;
    spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
      {
        ...opts,
        windowsHide: true,
      },
    ).unref();
  }
}

// ---- main ----

if (!flag("no-build")) {
  log("building the desktop app with the bench feature");
  // the identifier through a file: a JSON argument does not survive cmd.exe's quoting on Windows
  mkdirSync(out, { recursive: true });
  const conf = join(out, "tauri.bench.conf.json");
  writeFileSync(conf, JSON.stringify({ identifier: IDENTIFIER }));
  // pnpm is a .cmd on Windows, run through the shell there: quote what has spaces
  const q = (a) => (win && /\s/.test(a) ? `"${a}"` : a);
  execFileSync(
    "pnpm",
    [
      "--filter",
      "@open-model-viewer/desktop",
      "tauri",
      "build",
      "--no-bundle",
      "--features",
      "bench",
      "--config",
      conf,
    ].map(q),
    { cwd: root, stdio: "inherit", shell: win },
  );
}
if (!existsSync(binary)) throw new Error(`no app at ${binary}: build it first (drop --no-build)`);
mkdirSync(out, { recursive: true });
keepDisplayOn();
const runs = [];
try {
  for (const spec of models) {
    const model = resolveModel(spec);
    for (const quality of qualities) {
      // an empty cache: the first run meshes (the cache key does not know the quality)
      rmSync(join(cacheDir, "geometry"), { recursive: true, force: true });
      let first = true;
      for (const variant of variants) {
        for (let rep = 0; rep < reps; rep++) {
          log(`${model.private ? "(private)" : model.key} ${quality} ${variant} #${rep + 1}`);
          const r = await runOnce(model, quality, variant);
          r.cold = first;
          first = false;
          r.rep = rep;
          r.bytes = model.private ? Math.round(statSync(model.path).size / 1e8) * 1e8 : statSync(model.path).size;
          const x = r.result;
          const peak = endMemory(r).peak ?? {};
          log(
            x
              ? `  ${r.backend}: first ${ms(x.load.firstPictureMs)}, all ${ms(x.load.allOnScreenMs)}, turn ${ms(x.turn.meanMs)} (p95 ${ms(x.turn.p95Ms)}), cost ${ms(x.cost.meanMs)}, ${x.frame.drawCalls} calls, ${(x.frame.triangles / 1e6).toFixed(1)} M tris, JS ${MB(x.stats.jsBytes.total)}, page ${MB(peak.page)}, GPU process ${MB(peak.GPU)}`
              : `  FAILED ${r.error}`,
          );
          runs.push(r);
          if (!x) break;
        }
      }
    }
  }
} finally {
  // the bench app's own caches (geometry of the models it opened) never stay behind
  rmSync(join(cacheDir, "geometry"), { recursive: true, force: true });
}
const page = runs.find((r) => r.page)?.page ?? {};
const osName = {
  darwin: () => `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()}`,
  win32: () => `${os.version()} (${os.release()})`,
}[process.platform];
const machine = {
  platform: process.platform,
  os: osName ? osName() : `${os.type()} ${os.release()}`,
  cpu: os.cpus()[0]?.model?.trim() ?? "?",
  memoryBytes: os.totalmem(),
  webview: `${win ? "WebView2" : process.platform === "darwin" ? "WKWebView" : "WebKitGTK"} ${runs.find((r) => r.webview)?.webview ?? "?"}`,
  userAgent: page.userAgent,
  dpr: page.dpr,
  memoryMeasure: mem.measure,
};
const md = markdown(runs, machine);
const name = `desktop-${process.platform}-${date}`;
writeFileSync(join(out, `${name}.json`), JSON.stringify({ date, machine, runs }, null, 1));
writeFileSync(join(out, `${name}.md`), md);
console.log(`\n${md}`);
log(`wrote ${join(out, `${name}.json`)} and .md (send these two back)`);
