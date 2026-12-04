/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The 3D view's benchmark, loaded only with ?omvBench=<options JSON> (main.tsx): no UI, nothing changes without the
// flag. It waits for the first model the page opens (in the desktop app the runner passes it on the command line),
// times it to the first picture and to everything on screen, then turns the camera and measures every frame.
// Messages queue in window.__omvBench; the desktop app's `bench` build drains them (apps/desktop/src-tauri/src/
// bench.rs) and apps/bench/scripts/run-desktop.mjs turns them into numbers with the OS's memory figures.
import { type Viewer, variantLabel } from "@open-model-viewer/viewer";
import { frameStats, type ParsedOptions, parseBenchOptions } from "./bench-options.ts";
import { viewerDebug } from "./debug.ts";
import { session } from "./session.ts";

type Message = { type: string; t: number } & Record<string, unknown>;

declare global {
  interface Window {
    /** The benchmark's outbox: `take()` empties it. */
    __omvBench?: { take: () => Message[] };
  }
}

const outbox: Message[] = [];
const emit = (type: string, data: Record<string, unknown> = {}) => outbox.push({ type, t: performance.now(), ...data });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The page's settings, in one place. */
const NO_FRAMES_MS = 10_000;
/** The next animation frame; an error when none comes (a hidden or covered window gets none: keep it in view). */
const frame = () =>
  new Promise<number>((ok, fail) => {
    const t = setTimeout(
      () =>
        fail(
          new Error(
            `no animation frame for ${NO_FRAMES_MS / 1000} s (page ${document.visibilityState}): the window must stay ` +
              "visible on screen while it is measured",
          ),
        ),
      NO_FRAMES_MS,
    );
    requestAnimationFrame((now) => {
      clearTimeout(t);
      ok(now);
    });
  });

/** Sets the view's variant (before the view is made) and starts the measurement. */
export async function install(raw: string | null): Promise<void> {
  const opts = parseBenchOptions(raw);
  const variant = opts.variant;
  viewerDebug.current = {
    variant,
    classicRenderer:
      variant.renderer === "classic" ? (await import("@open-model-viewer/viewer/classic")).classicRenderer : undefined,
  };
  window.__omvBench = { take: () => outbox.splice(0) };
  emit("ready", {
    variant: variantLabel(variant),
    userAgent: navigator.userAgent,
    dpr: devicePixelRatio,
    visibility: document.visibilityState,
  });
  // a hidden page gets no frames and slow timers: its numbers would mean nothing
  document.addEventListener("visibilitychange", () => emit("visibility", { state: document.visibilityState }));
  // WebKit's stack leaves the message out
  run(opts).catch((e) =>
    emit("error", { message: e instanceof Error ? `${e.message}${e.stack ? `\n${e.stack}` : ""}` : String(e) }),
  );
}

/** What the page offers apart from the view: WebGPU's adapter by its names, if there is one. */
async function webgpuAdapter(): Promise<Record<string, string> | null> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ info?: Record<string, string> } | null> } }).gpu;
  if (!gpu) return null;
  try {
    const a = await gpu.requestAdapter();
    if (!a) return null;
    const i = a.info ?? {};
    return {
      vendor: i.vendor ?? "",
      architecture: i.architecture ?? "",
      device: i.device ?? "",
      description: i.description ?? "",
    };
  } catch {
    return null;
  }
}

/** Resolves with the view once the session has one. */
async function viewer(): Promise<Viewer> {
  for (;;) {
    if (session.viewer) return session.viewer;
    await wait(50);
  }
}

async function run(o: ParsedOptions): Promise<void> {
  let v = await viewer();
  await v.ready;
  // the first open the page makes, by any route
  let t0 = 0;
  let firstFrame = 0;
  let lastAdd = 0;
  let lastAddFrame = 0;
  let frames = 0;
  let latest: Promise<unknown> = Promise.resolve();
  let via = "";
  const started = new Promise<void>((ok) => {
    const s = session as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (const name of ["openNative", "openLazy", "openFile", "openUrl"]) {
      const orig = s[name].bind(session);
      s[name] = (...a: unknown[]) => {
        const first = !t0;
        if (first) t0 = performance.now();
        const p = orig(...a);
        // a later open replaces (aborts) an earlier one: the load is done when the latest has settled
        latest = p;
        if (first) {
          via = name;
          emit("open", { via: name });
          ok();
        }
        return p;
      };
    }
  });
  // the page may make its view anew (the view's component mounted again), so every view is followed, by its class
  const tick = (view: Viewer) => () => {
    const now = performance.now();
    if (!t0) return;
    frames++;
    if (!firstFrame && view.stats().triangles > 0) firstFrame = now;
    if (lastAdd > lastAddFrame) lastAddFrame = now;
  };
  const proto = Object.getPrototypeOf(v) as Viewer;
  const add = proto.addMeshes;
  proto.addMeshes = function (this: Viewer, slot, meshes) {
    add.call(this, slot, meshes);
    lastAdd = performance.now();
    this.onRender ??= tick(this);
  };
  v.onRender = tick(v);
  const platform = { backend: v.backend, gpu: v.gpuInfo(), webgpuAdapter: await webgpuAdapter() };
  emit("phase", { name: "empty", ...platform });
  await wait(o.settleMs);
  // the desktop bench build opens its model on this (in a browser, open one now)
  emit("open-model");
  await started;
  for (let p = latest; ; p = latest) {
    await p.catch(() => {});
    if (p === latest) break;
  }
  proto.addMeshes = add;
  v = await viewer();
  // everything on screen: the first frame after the last batch went in
  while (lastAdd > lastAddFrame) await frame();
  const loadedAt = performance.now();
  v.onRender = null;
  platform.backend = v.backend;
  if (!firstFrame) {
    const st = v.stats();
    throw new Error(
      `the model drew nothing (did it open? ${via}, ${Math.round(performance.now() - t0)} ms): ${frames} frames, last batch ${lastAdd ? "in" : "never"}, ` +
        `${st.elements} elements and ${st.triangles} triangles in the view`,
    );
  }
  const load = {
    firstPictureMs: firstFrame - t0,
    allOnScreenMs: lastAddFrame - t0,
    /** Until the open finished (the model index read too). */
    openedMs: loadedAt - t0,
    framesWhileLoading: frames,
  };
  emit("phase", { name: "loaded", load, stats: v.debugStats() });
  await wait(o.settleMs);

  await v.fit();
  for (let i = 0; i < 3; i++) await frame();
  const still = [];
  for (let i = 0; i < 3; i++) still.push(await v.measureFrame());
  emit("phase", { name: "fitted", stats: v.debugStats() });

  // the camera turning at the display's pace, as a user sees it: the view's own loop draws each step
  const step = (2 * Math.PI) / (Math.max(o.turnSeconds, 0.1) * 60);
  const deltas: number[] = [];
  emit("phase", { name: "turn" });
  let last = await frame();
  const end = last + o.turnSeconds * 1000;
  while (last < end) {
    v.orbit(step);
    const now = await frame();
    deltas.push(now - last);
    last = now;
  }
  const turnStats = v.debugStats();
  emit("phase", { name: "turned" });

  // each frame's own cost: drawn and waited for, one at a time
  const cost: number[] = [];
  const costEnd = performance.now() + o.costSeconds * 1000;
  for (let i = 0; i < o.costFrames && performance.now() < costEnd; i++) {
    v.orbit(step);
    cost.push((await v.measureFrame()).ms);
  }
  // the runner reads each process's lifetime peak here, before the app quits
  emit("phase", { name: "measured" });
  await wait(o.settleMs);
  emit("result", {
    ...platform,
    variant: variantLabel(o.variant),
    load,
    still: still.map((f) => f.ms),
    frame: { drawCalls: still[0]?.drawCalls ?? 0, triangles: still[0]?.triangles ?? 0 },
    turn: frameStats(deltas),
    cost: frameStats(cost),
    stats: turnStats,
  });
  emit("done");
}
