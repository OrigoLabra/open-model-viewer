/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { readFileSync } from "node:fs";
import { expandIndex } from "@open-model-viewer/core";
import { describe, expect, it } from "vitest";
import { createNativeEngine, type NativeTile } from "../src/native-engine.ts";
import type { Ipc, OpenRequest } from "../src/types.ts";

const req: OpenRequest = {
  id: 1,
  path: "/models/big.ifc",
  name: "big.ifc",
  size: 2e9,
  source: "dialog",
  add: false,
};
const KEY = "0123456789abcdef0123456789abcdef";

/** A tile's bytes as far as this adapter cares (it does not read them): one byte, the tile's mark. */
const tileOf = (mark: number) => new Uint8Array([mark]).buffer;
const mark = (t: NativeTile) => new Uint8Array(t.buffer)[0];

/** A fake shell: `tiles` become ready one per status poll while meshing; `cached` replays them at once. */
function fakeShell(tiles: ArrayBuffer[], cached = false) {
  const shards = tiles;
  const calls: string[] = [];
  let ready = 0;
  let finish: (() => void) | null = null;
  const ipc: Ipc = {
    async invoke<T>(command: string, args?: Record<string, unknown>) {
      calls.push(args && "tile" in args ? `${command}#${args.tile}` : command);
      switch (command) {
        case "native_model_open":
          return { cacheKey: KEY, cached, size: 2e9 } as T;
        case "get_native_geometry_cache_manifest":
          return { shardCount: shards.length, totalMeshes: 0, originShift: [1, 2, 3] } as T;
        case "native_geometry_tile":
          return shards[Number(args?.tile)] as T;
        case "get_native_geometry_cache_stream_status":
          ready = Math.min(shards.length, ready + 1);
          if (ready === shards.length) finish?.();
          return {
            readyShardCount: ready,
            readyMeshes: ready,
            totalMeshes: shards.length,
            done: ready === shards.length,
            failed: false,
          } as T;
        case "get_geometry_streaming_from_path":
          return new Promise<T>((resolve) => (finish = () => resolve({ shardCount: shards.length } as T)));
        default:
          return undefined as T;
      }
    },
    async listen() {
      return () => {};
    },
  };
  return { ipc, calls };
}

const marks = (tiles: NativeTile[]) => tiles.map(mark);

describe("native engine adapter", () => {
  it("meshes by path and pulls each shard only when the consumer asks for it", async () => {
    const shell = fakeShell([tileOf(1), tileOf(2), tileOf(3)]);
    const model = await createNativeEngine(shell.ipc).open(req);
    expect(model.cached).toBe(false);
    const progress: number[] = [];
    const it = model.stream({ onProgress: (v) => progress.push(v) });
    const first = await it.next();
    expect(marks([first.value as NativeTile])).toEqual([1]);
    expect((first.value as NativeTile).index).toBe(0);
    // back-pressure: nothing beyond the first tile has been fetched while the consumer is busy
    expect(shell.calls.filter((c) => c.startsWith("native_geometry_tile"))).toEqual(["native_geometry_tile#0"]);
    const rest: NativeTile[] = [];
    for (let r = await it.next(); !r.done; r = await it.next()) rest.push(r.value);
    expect(marks(rest)).toEqual([2, 3]);
    expect(rest.map((t) => t.index)).toEqual([1, 2]);
    expect(shell.calls[1]).toBe("get_geometry_streaming_from_path");
    expect(progress.at(-1)).toBe(1);
    expect(model.cached).toBe(true);
    expect(shell.calls).not.toContain("native_cancel");
  });

  it("replays a cached model without meshing", async () => {
    const shell = fakeShell([tileOf(4), tileOf(5)], true);
    const model = await createNativeEngine(shell.ipc).open(req);
    const out: NativeTile[] = [];
    for await (const t of model.stream()) out.push(t);
    expect(marks(out)).toEqual([4, 5]);
    expect(out[1].origin).toEqual([1, 2, 3]);
    expect(shell.calls).not.toContain("get_geometry_streaming_from_path");
  });

  it("cancels the meshing in Rust when the consumer stops or aborts", async () => {
    const shell = fakeShell([tileOf(1), tileOf(2), tileOf(3)]);
    const model = await createNativeEngine(shell.ipc).open(req);
    const abort = new AbortController();
    const seen: number[] = [];
    await expect(
      (async () => {
        for await (const t of model.stream({ signal: abort.signal })) {
          seen.push(mark(t));
          abort.abort();
        }
      })(),
    ).rejects.toThrow(/Abort/);
    expect(seen).toEqual([1]);
    expect(shell.calls).toContain("native_cancel");
  });

  it("reads a tile again and asks Rust for a pick, by cache key", async () => {
    const shell = fakeShell([tileOf(8)], true);
    const seen: Array<[string, unknown]> = [];
    const ipc: Ipc = {
      ...shell.ipc,
      invoke: async <T>(c: string, a?: Record<string, unknown>) => {
        seen.push([c, a]);
        return (c === "native_pick" ? { candidate: 0, distance: 2 } : shell.ipc.invoke<T>(c, a)) as T;
      },
    };
    const model = await createNativeEngine(ipc).open(req);
    expect(new Uint8Array(await model.tile(0))[0]).toBe(8);
    const ray = { origin: [0, 0, 0], dir: [1, 0, 0] } as const;
    const candidates = [{ boxDistance: 1, parts: [[0, 3]] as [number, number][] }];
    expect(await model.pick({ origin: [0, 0, 0], dir: [1, 0, 0] }, candidates, 0.1)).toEqual({
      candidate: 0,
      distance: 2,
    });
    expect(seen.slice(1)).toEqual([
      ["native_geometry_tile", { cacheKey: KEY, tile: 0 }],
      ["native_pick", { cacheKey: KEY, ray, candidates, near: 0.1 }],
    ]);
  });

  it("asks Rust for properties, tree and storeys by cache key", async () => {
    const shell = fakeShell([]);
    const seen: Array<[string, unknown]> = [];
    const ipc: Ipc = {
      ...shell.ipc,
      invoke: async <T>(c: string, a?: Record<string, unknown>) => {
        seen.push([c, a]);
        return shell.ipc.invoke<T>(c, a);
      },
    };
    const model = await createNativeEngine(ipc).open(req);
    await model.properties(100);
    await model.tree();
    await model.storeys();
    await model.close();
    expect(seen.slice(1)).toEqual([
      ["native_properties", { cacheKey: KEY, expressId: 100 }],
      ["native_spatial_tree", { cacheKey: KEY }],
      ["native_storeys", { cacheKey: KEY }],
      ["native_model_close", { cacheKey: KEY }],
    ]);
  });

  it("reads the model index as raw bytes and expands it, with its progress polled meanwhile", async () => {
    const shell = fakeShell([]);
    const payload = JSON.parse(
      readFileSync(new URL("../../../test-models/native-index/omv-sample.json", import.meta.url), "utf8"),
    );
    let release: () => void = () => {};
    let polls = 0;
    const built = new Promise<void>((r) => (release = r));
    const ipc: Ipc = {
      ...shell.ipc,
      invoke: async <T>(c: string, a?: Record<string, unknown>) => {
        shell.calls.push(c);
        if (c === "native_model_index") {
          await built;
          return new TextEncoder().encode(JSON.stringify(payload)).buffer as T;
        }
        if (c === "native_index_status") {
          if (++polls === 2) release(); // finish once the page has seen some progress
          return 0.5 as T;
        }
        return shell.ipc.invoke<T>(c, a);
      },
    };
    const model = await createNativeEngine(ipc).open(req);
    const progress: number[] = [];
    expect(await model.index({ onProgress: (x) => progress.push(x) })).toEqual(expandIndex(payload));
    expect(progress).toContain(0.5);
    expect(progress.at(-1)).toBe(1);
  });

  it("stops the index build in Rust when aborted", async () => {
    const shell = fakeShell([]);
    const ipc: Ipc = {
      ...shell.ipc,
      invoke: async <T>(c: string, a?: Record<string, unknown>) => {
        shell.calls.push(c);
        if (c === "native_model_index") return new Promise<T>(() => {}); // never finishes by itself
        return shell.ipc.invoke<T>(c, a);
      },
    };
    const model = await createNativeEngine(ipc).open(req);
    const abort = new AbortController();
    const running = model.index({ signal: abort.signal });
    abort.abort();
    expect(shell.calls).toContain("native_cancel");
    await expect(Promise.race([running, new Promise((r) => setTimeout(() => r("pending"), 50))])).resolves.toBe(
      "pending",
    );
  });
});
