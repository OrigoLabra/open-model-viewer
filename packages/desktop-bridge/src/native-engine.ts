/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The native IFClite engine of the desktop shell (Rust: crates/native-engine, commands in
 * apps/desktop/src-tauri/src/native_engine.rs).
 *
 * The file is opened by path in Rust (mmapped, never sent through IPC). Its geometry is meshed into geometry tiles in
 * an on-disk cache – the GPU's layout (crates/tiles, read by `decodeTile` of @open-model-viewer/viewer), 12 bytes a
 * vertex – and this adapter pulls the tiles one at a time as raw bytes (an ArrayBuffer, no JSON), so the page decides
 * the pace and is never flooded. The page uploads a tile and lets its bytes go: a pick is answered by Rust from the
 * tiles on disk (`pick`), and a tile the page needs again is read again (`tile`). A second open of the same file
 * replays the cache without meshing. The full model index (what the tables need) is built in Rust after the geometry
 * and cached next to it; single elements' properties, the spatial tree and storeys can also be read on demand.
 *
 * Meshing and its progress keep the names and shapes of IFClite's host contract
 * (https://ifclite.dev/docs/guide/desktop/, its path and cache variant; its "shards" are our tiles). The tiles are
 * our own format, so IFClite's own JS does not read this cache, and IFClite's byte-based commands are not registered
 * (they pass the whole file through IPC or return all geometry at once).
 */
import type { ModelIndexData } from "@open-model-viewer/core";
import { expandInWorker } from "./model-index.ts";
import type { Ipc, OpenRequest, Unsubscribe } from "./types.ts";

/** IFClite host commands this shell registers (of the path and cache variant of IFClite's `NativeBridge`). */
export const IFCLITE_HOST_COMMANDS = [
  "get_geometry_streaming_from_path",
  "get_native_geometry_cache_manifest",
  "get_native_geometry_cache_stream_status",
] as const;

/**
 * IFClite host commands this shell deliberately does not register: they move whole files or models through IPC, or
 * read IFClite's packed shards (the cache holds our tiles instead).
 */
export const IFCLITE_UNSUPPORTED_COMMANDS = [
  "get_geometry",
  "get_geometry_from_path",
  "get_geometry_streaming",
  "get_native_geometry_cache_packed_shard",
] as const;

/** Events the host emits; payloads carry `jobId` (when the caller gave one) and `cacheKey`. */
export const IFCLITE_HOST_EVENTS = ["native-shard-ready"] as const;

export type IfcliteHostCommand = (typeof IFCLITE_HOST_COMMANDS)[number];
export type IfcliteHostEvent = (typeof IFCLITE_HOST_EVENTS)[number];

/** Our own commands next to IFClite's. */
export const NATIVE_COMMANDS = {
  open: "native_model_open",
  close: "native_model_close",
  cancel: "native_cancel",
  index: "native_model_index",
  indexStatus: "native_index_status",
  properties: "native_properties",
  tree: "native_spatial_tree",
  storeys: "native_storeys",
  clearCache: "native_clear_cache",
  tile: "native_geometry_tile",
  pick: "native_pick",
} as const;

/** One geometry tile of the cache: crates/tiles' format, as `decodeTile` of @open-model-viewer/viewer reads it. */
export interface NativeTile {
  /** Its number in the cache: `NativeModel.tile(index)` reads it again. */
  index: number;
  buffer: ArrayBuffer;
  /** The model's frame (`originShift`, metres, Y up): the tile's positions are relative to it. */
  origin: [number, number, number];
}

/** A ray in a model's frame (metres, Y up); `dir` need not be unit length, distances are in its lengths. */
export interface PickRay {
  origin: [number, number, number];
  dir: [number, number, number];
}

/** An element the ray may meet: how far along the ray its box starts, and its parts as [tile, part in that tile]. */
export interface PickCandidate {
  boxDistance: number;
  parts: [number, number][];
}

export interface PickHit {
  /** Its index in the candidates. */
  candidate: number;
  distance: number;
  /** The triangle's (unit; as it is wound, so either way). */
  normal: [number, number, number];
}

export interface StreamOptions {
  /** Stops the meshing in Rust; the half-made cache entry is removed. */
  signal?: AbortSignal;
  /** Share of the model delivered so far, 0–1 (an estimate while meshing). */
  onProgress?: (value: number) => void;
}

/** `PropSet` / `TreeNode` of packages/core. */
export interface NativeProp {
  name: string;
  value: string | number | boolean | null;
  unit?: string;
}
export interface NativePropSet {
  name: string;
  kind: "attr" | "type" | "pset" | "qto";
  fromType: boolean;
  props: NativeProp[];
}
export interface NativeTreeNode {
  id: number;
  type: string;
  name: string;
  children: NativeTreeNode[];
}
export interface NativeStorey {
  id: number;
  name: string;
  /** Metres. */
  elevation: number | null;
}

/** What `get_geometry_streaming_from_path` resolves with (IFClite's stats plus ours). */
export interface NativeStreamStats {
  totalMeshes: number;
  totalVertices: number;
  totalTriangles: number;
  parseTimeMs: number;
  geometryTimeMs: number;
  totalTimeMs: number;
  firstChunkReadyTimeMs: number;
  shardCount: number;
  bytes: number;
  /** The translation IFClite took off the model's coordinates (metres, Y up): line federated models up with it. */
  originShift: [number, number, number];
}

/** IFClite's `NativeGeometryCacheManifest` plus ours. */
export interface NativeManifest {
  version: number;
  totalMeshes: number;
  totalVertices: number;
  totalTriangles: number;
  shardCount: number;
  bytes: number;
  originShift: [number, number, number];
}

interface StreamStatus {
  readyShardCount: number;
  readyMeshes: number;
  /** The meshes the whole run makes (an estimate while meshing). */
  totalMeshes: number;
  done: boolean;
  failed: boolean;
  errorMessage?: string;
  /** Ours: the model's frame once known (before the first tile). */
  originShift?: [number, number, number];
}

/** A model opened by the native engine. */
export interface NativeModel {
  readonly cacheKey: string;
  /** Its geometry is in the cache: `stream()` replays it without meshing. */
  readonly cached: boolean;
  readonly size: number;
  /** The model's tiles, one at a time; the next is fetched only when the caller asks for it. */
  stream(opts?: StreamOptions): AsyncGenerator<NativeTile>;
  /** Tile `index` once more (the page let its bytes go, and needs them again). */
  tile(index: number): Promise<ArrayBuffer>;
  /**
   * The nearest triangle of the candidates the ray meets nearer than `near`, tried in Rust on the tiles on disk; the
   * candidates nearest box first (the search stops at a box farther than a hit).
   */
  pick(ray: PickRay, candidates: PickCandidate[], near: number): Promise<PickHit | null>;
  /**
   * The full model index, built in Rust or read from the cache. It comes in the compact format (`CompactIndex` of
   * packages/core) and is expanded in a worker (model-index.ts). Aborting the signal stops the build.
   */
  index(opts?: StreamOptions): Promise<ModelIndexData>;
  properties(expressId: number): Promise<NativePropSet[]>;
  tree(): Promise<NativeTreeNode | null>;
  storeys(): Promise<NativeStorey[]>;
  /** Unmaps the file in Rust (the cached geometry stays). */
  close(): Promise<void>;
}

export interface NativeEngine {
  open(request: OpenRequest): Promise<NativeModel>;
  /** Clears the geometry cache (models open now keep theirs); resolves with the bytes freed. */
  clearCache(): Promise<number>;
}

/** The model's frame, or IFC's own origin while it is not known. */
function frame(origin: [number, number, number] | undefined): [number, number, number] {
  return origin ? [origin[0], origin[1], origin[2]] : [0, 0, 0];
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

export function createNativeEngine(ipc: Ipc): NativeEngine {
  const tile = (cacheKey: string, index: number) =>
    ipc.invoke<ArrayBuffer>(NATIVE_COMMANDS.tile, { cacheKey, tile: index });

  async function* replay(cacheKey: string, opts: StreamOptions): AsyncGenerator<NativeTile> {
    const manifest = await ipc.invoke<NativeManifest | null>("get_native_geometry_cache_manifest", { cacheKey });
    if (!manifest) throw new Error("The geometry cache entry is gone; open the model again");
    const origin = frame(manifest.originShift);
    for (let i = 0; i < manifest.shardCount; i++) {
      if (opts.signal?.aborted) throw abortError();
      const buffer = await tile(cacheKey, i);
      opts.onProgress?.((i + 1) / manifest.shardCount);
      yield { index: i, buffer, origin };
    }
  }

  async function* mesh(path: string, cacheKey: string, opts: StreamOptions): AsyncGenerator<NativeTile> {
    const jobId = `omv-${cacheKey}-${Date.now()}`;
    let wake: (() => void) | null = null;
    const waitForShard = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    const unlisten: Unsubscribe = await ipc.listen("native-shard-ready", () => wake?.());
    let finished = false;
    let failure: unknown = null;
    const run = ipc
      .invoke<NativeStreamStats>("get_geometry_streaming_from_path", {
        path,
        cacheKey,
        preferPackedShards: true,
        jobId,
      })
      .catch((e) => {
        failure = e;
        return null;
      })
      .finally(() => {
        finished = true;
        wake?.();
      });
    const onAbort = () => void ipc.invoke(NATIVE_COMMANDS.cancel, { cacheKey }).catch(() => {});
    opts.signal?.addEventListener("abort", onAbort);
    try {
      let next = 0;
      let origin: [number, number, number] | undefined;
      for (;;) {
        if (opts.signal?.aborted) throw abortError();
        const status = await ipc.invoke<StreamStatus | null>("get_native_geometry_cache_stream_status", { cacheKey });
        if (status?.failed && !finished) throw new Error(status.errorMessage ?? "Meshing failed");
        origin ??= status?.originShift;
        const ready = status?.readyShardCount ?? 0;
        const total = status?.totalMeshes ?? 0;
        while (next < ready) {
          if (opts.signal?.aborted) throw abortError();
          const index = next++;
          const buffer = await tile(cacheKey, index);
          if (total > 0) opts.onProgress?.(Math.min(0.99, (status?.readyMeshes ?? 0) / total));
          yield { index, buffer, origin: frame(origin) }; // the next tile is fetched only when the consumer comes back
        }
        if (finished) {
          if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
          const stats = await run;
          if (stats && next < stats.shardCount) continue; // shards written after the last status read
          opts.onProgress?.(1);
          return;
        }
        await waitForShard(250);
      }
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
      unlisten();
      if (!finished) onAbort(); // the consumer stopped early: stop meshing too
    }
  }

  /** The model index: one IPC call with raw bytes back (no JSON inside JSON), its progress polled meanwhile. */
  async function modelIndex(cacheKey: string, opts: StreamOptions): Promise<ModelIndexData> {
    if (opts.signal?.aborted) throw abortError();
    const onAbort = () => void ipc.invoke(NATIVE_COMMANDS.cancel, { cacheKey }).catch(() => {});
    opts.signal?.addEventListener("abort", onAbort);
    let done = false;
    const poll = async () => {
      while (!done) {
        await new Promise((r) => setTimeout(r, 250));
        if (done) return;
        const p = await ipc.invoke<number | null>(NATIVE_COMMANDS.indexStatus, { cacheKey }).catch(() => null);
        if (p != null && !done) opts.onProgress?.(p);
      }
    };
    if (opts.onProgress) void poll();
    try {
      const bytes = await ipc.invoke<ArrayBuffer>(NATIVE_COMMANDS.index, { cacheKey });
      if (opts.signal?.aborted) throw abortError();
      const index = await expandInWorker(bytes, opts.signal);
      opts.onProgress?.(1);
      return index;
    } catch (e) {
      throw opts.signal?.aborted ? abortError() : e;
    } finally {
      done = true;
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    async open(request) {
      const opened = await ipc.invoke<{
        cacheKey: string;
        cached: boolean;
        size: number;
      }>(NATIVE_COMMANDS.open, {
        path: request.path,
      });
      const { cacheKey } = opened;
      let cached = opened.cached;
      return {
        cacheKey,
        get cached() {
          return cached;
        },
        size: opened.size,
        async *stream(opts = {}) {
          if (cached) yield* replay(cacheKey, opts);
          else {
            yield* mesh(request.path, cacheKey, opts);
            cached = true;
          }
        },
        tile: (index) => tile(cacheKey, index),
        pick: (ray, candidates, near) =>
          ipc.invoke<PickHit | null>(NATIVE_COMMANDS.pick, { cacheKey, ray, candidates, near }),
        index: (opts = {}) => modelIndex(cacheKey, opts),
        properties: (expressId) =>
          ipc.invoke<NativePropSet[]>(NATIVE_COMMANDS.properties, {
            cacheKey,
            expressId,
          }),
        tree: () => ipc.invoke<NativeTreeNode | null>(NATIVE_COMMANDS.tree, { cacheKey }),
        storeys: () => ipc.invoke<NativeStorey[]>(NATIVE_COMMANDS.storeys, { cacheKey }),
        close: () => ipc.invoke<void>(NATIVE_COMMANDS.close, { cacheKey }),
      };
    },
    clearCache: () => ipc.invoke<number>(NATIVE_COMMANDS.clearCache),
  };
}
