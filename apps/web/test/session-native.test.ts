/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A natively opened model whose index fails or is cancelled stays in the 3D view: the geometry the user already sees is
// never removed for the properties' sake. The view and the native engine are stand-ins (no GPU, no Rust here); the
// session is the app's own.
import { readFileSync } from "node:fs";
import { expandIndex, type ModelIndexData } from "@open-model-viewer/core";
import type { NativeEngine, NativeModel, OpenRequest } from "@open-model-viewer/desktop-bridge";
import type { Viewer } from "@open-model-viewer/viewer";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
vi.stubEnv("DEV", false); // no window.omv: there is no window here

const { session } = await import("../src/session.ts");
const { setUi, ui } = await import("../src/store.ts");
// settings are saved a moment after they change: not here
vi.stubGlobal("window", { setTimeout: () => 0 });
const fi = JSON.parse(readFileSync(new URL("../src/locales/fi.json", import.meta.url), "utf8"));

const index = expandIndex(
  JSON.parse(readFileSync(new URL("../../../test-models/native-index/omv-sample.json", import.meta.url), "utf8")),
);

/** The 3D view as the session sees it: which models' meshes it holds. */
function fakeViewer() {
  const slots = new Set<number>();
  const v = {
    ready: Promise.resolve(),
    addTile: (slot: number) => slots.add(slot),
    removeModel: (slot: number) => slots.delete(slot),
    fit: async () => {},
    select: async () => {},
    setVisible: async () => {},
    setAside: () => {},
    leaveOut: () => {},
    ids: () => [],
    has: () => false,
    isVisible: () => true,
    onVisibility: () => {},
    onPick: () => {},
    section: { clear: () => {} },
    measure: {},
    setTool: () => {},
  };
  return { v: v as unknown as Viewer, slots };
}

/**
 * A native model whose geometry streams in tiles (one unless `shards` says), from the cache when `cached`; its index
 * is what `index` makes of the abort signal.
 */
function fakeEngine(
  index: (signal: AbortSignal) => Promise<ModelIndexData>,
  { cached = false, shards = 1, onShard = (_i: number) => {} } = {},
): NativeEngine {
  const model: NativeModel = {
    cacheKey: "k",
    cached,
    size: 1,
    async *stream() {
      for (let i = 0; i < shards; i++) {
        await new Promise((r) => setTimeout(r, 1));
        onShard(i);
        yield { index: i, buffer: new ArrayBuffer(64), origin: [0, 0, 0] };
      }
    },
    tile: async () => new ArrayBuffer(64),
    pick: async () => null,
    index: (opts) => index(opts?.signal as AbortSignal),
    tree: async () => null,
    storeys: async () => [],
    close: async () => {},
  };
  return { open: async () => model, clearCache: async () => 0 };
}

const req = (name: string): OpenRequest => ({ id: 1, path: `/m/${name}`, name, size: 1, source: "dialog", add: false });

/** Resolves when the status bar shows the properties being read (the geometry is all in the view). */
const whenIndexing = () =>
  vi.waitFor(() => {
    if (!ui().indexing) throw new Error("not indexing yet");
  });

describe("a natively opened model while its properties are read", () => {
  let view: ReturnType<typeof fakeViewer>;
  beforeEach(() => {
    setUi({ lang: "fi", toast: null });
    session.closeAll();
    view = fakeViewer();
    session.attach(view.v);
  });

  it("gets its tables when the index comes", async () => {
    await session.openNative(
      fakeEngine(async () => index),
      req("a.ifc"),
    );
    expect([...view.slots]).toEqual([0]);
    expect(session.openModels().map((m) => m.name)).toEqual(["a.ifc"]);
    expect(ui().model?.elements).toBeGreaterThan(0);
  });

  it("reads the index only once all of the geometry is in the view, also from the cache (the two never peak together)", async () => {
    const events: string[] = [];
    await session.openNative(
      fakeEngine(
        async () => {
          events.push("index");
          return index;
        },
        { cached: true, shards: 3, onShard: (i) => events.push(`shard ${i}`) },
      ),
      req("a.ifc"),
    );
    expect(events).toEqual(["shard 0", "shard 1", "shard 2", "index"]);
    expect(ui().model?.elements).toBeGreaterThan(0);
  });

  it("stays in the view, without properties and with a notice, when reading the index fails", async () => {
    await session.openNative(
      fakeEngine(async () => {
        throw new Error("index broke");
      }),
      req("b.ifc"),
    );
    expect([...view.slots]).toEqual([0]);
    expect(session.openModels().map((m) => m.name)).toEqual(["b.ifc"]);
    expect(ui().model?.elements).toBe(0);
    expect(ui().toast?.text).toBe(
      fi.file.noProperties.replace("{{name}}", "b.ifc").replace("{{message}}", "index broke"),
    );
    // it is closed like any other model
    session.closeModel(session.openModels()[0].slot);
    expect(view.slots.size).toBe(0);
  });

  it("stays in the view when the user cancels the properties in the status bar", async () => {
    const opening = session.openNative(
      fakeEngine(
        (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
          ),
      ),
      req("c.ifc"),
    );
    await whenIndexing();
    ui().indexing?.cancel?.();
    await opening;
    expect([...view.slots]).toEqual([0]);
    expect(session.openModels().map((m) => m.name)).toEqual(["c.ifc"]);
    expect(ui().toast?.text).toBe(fi.file.noPropertiesCancelled.replace("{{name}}", "c.ifc"));
  });

  it("is removed when another model replaces it while its properties are read", async () => {
    const first = session.openNative(
      fakeEngine(
        (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
          ),
      ),
      req("d.ifc"),
    );
    await whenIndexing();
    await session.openNative(
      fakeEngine(async () => index),
      req("e.ifc"),
    );
    await first;
    expect(session.openModels().map((m) => m.name)).toEqual(["e.ifc"]);
    expect(view.slots.size).toBe(1);
  });
});
