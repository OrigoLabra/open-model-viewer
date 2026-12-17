/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Geometry with IFClite: its Rust/WASM kernel meshes the model in a pool of workers (one streaming worker where the
// page is not cross-origin isolated) and the meshes arrive in batches while the rest is still being made.
// The WASM is bundled with the app and served from its own origin.
//
// Instancing is on: a batch's repeated geometry comes once (IFClite's "IFNS" shards), with each occurrence's place, and
// the view draws it instanced. Shards are in IFC's frame (Z up, relative to the same offset as the meshes) and are
// turned here into the meshes' frame (Y up). A small file (IFClite meshes it all at once) has no shards.
//
// Openings are left out: IFClite meshes each one as a translucent box (its overlay colour), yet an opening is a void
// cut out of its host, not anything built, and the index has no row for it. Repeated geometry does not tell its
// class, so an opening drawn instanced is left out by the app, which knows what the index has.
import { decodeInstancedShard, GeometryProcessor, type MeshData } from "@ifc-lite/geometry";

/** The classes of voids (IfcFeatureElementSubtraction and below, every schema), upper case. */
const VOIDS = new Set([
  "IFCFEATUREELEMENTSUBTRACTION",
  "IFCOPENINGELEMENT",
  "IFCOPENINGSTANDARDCASE",
  "IFCVOIDINGFEATURE",
  "IFCEDGEFEATURE",
  "IFCCHAMFEREDGEFEATURE",
  "IFCROUNDEDEDGEFEATURE",
]);

/** Whether a class is a void another element is cut by (an opening): drawn by no one. */
export const isVoidClass = (type: string | undefined): boolean => !!type && VOIDS.has(type.toUpperCase());

/** One mesh of an element, in metres, Y up: world position = origin + position. */
export interface GeometryMesh {
  expressId: number;
  /** IFC class as IFClite gives it. */
  ifcType?: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** RGBA, 0–1. */
  color: [number, number, number, number];
  origin?: [number, number, number];
}

/**
 * A geometry repeated in a batch (metres, Y up): its triangles once, and its occurrences. A template point is
 * origin + position; an occurrence's point is its transform applied to that.
 */
export interface GeometryInstanced {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  origin: [number, number, number];
  occurrences: {
    expressId: number;
    /** RGBA, 0–1. */
    color: [number, number, number, number];
    /** Row-major 3 × 4. */
    transform: Float32Array;
  }[];
}

/** A batch of a model's geometry: plain meshes, and repeated geometry with its occurrences. */
export interface GeometryBatch {
  meshes: GeometryMesh[];
  instanced: GeometryInstanced[];
}

export interface StreamOptions {
  /** Stops the meshing (IFClite's workers are terminated). */
  signal?: AbortSignal;
  /** Share of the model meshed so far, 0–1 (an estimate). */
  onProgress?: (value: number) => void;
}

type Offset = { x: number; y: number; z: number };

/**
 * Streams models' geometry. Models streamed by one instance share one frame: the first model's offset from IFC's far
 * away world coordinates is used for every later one, so federated models line up. reset() starts a new frame.
 */
export class GeometryStreamer {
  private processor: GeometryProcessor | null = null;
  private ready: Promise<GeometryProcessor> | null = null;
  private shared: Offset | undefined;
  private first = true;

  private init(): Promise<GeometryProcessor> {
    this.ready ??= (async () => {
      // preferNative: false — inside the desktop shell IFClite would otherwise send the bytes to native commands the
      // shell does not register (get_geometry…); large files take the desktop's own native path instead
      // (createNativeEngine in packages/desktop-bridge).
      const p = new GeometryProcessor({ enableInstancing: true, preferNative: false });
      await p.init();
      this.processor = p;
      return p;
    })();
    return this.ready;
  }

  /** The model's geometry, a batch at a time. */
  async *stream(bytes: Uint8Array, opts: StreamOptions = {}): AsyncGenerator<GeometryBatch> {
    const p = await this.init();
    const first = this.first;
    this.first = false;
    let total = 0;
    let origin: [number, number, number] | undefined;
    for await (const ev of p.processAdaptive(bytes, { sharedRtcOffset: this.shared, signal: opts.signal })) {
      if (opts.signal?.aborted) return;
      if (ev.type === "start") total = ev.totalEstimate;
      else if (ev.type === "rtcOffset") {
        if (first) this.shared = ev.hasRtc ? ev.rtcOffset : { x: 0, y: 0, z: 0 };
        // the frame the positions are relative to (IFC Z up → Y up), as the native engine's originShift: models of
        // both engines line up in one view
        const r = ev.hasRtc ? ev.rtcOffset : { x: 0, y: 0, z: 0 };
        origin = [r.x, r.z, -r.y];
      } else if (ev.type === "batch") {
        if (total > 0) opts.onProgress?.(Math.min(1, ev.totalSoFar / total));
        const meshes = (ev.meshes as (MeshData & { origin?: [number, number, number] })[]).filter(
          (m) => !isVoidClass(m.ifcType),
        );
        if (origin) for (const m of meshes) m.origin ??= origin;
        const instanced = (ev.instancedShards ?? []).flatMap(fromShard);
        if (meshes.length || instanced.length) yield { meshes, instanced };
      }
    }
    opts.onProgress?.(1);
  }

  /** The next model starts a new frame (call when every model was closed). */
  reset(): void {
    this.shared = undefined;
    this.first = true;
  }

  dispose(): void {
    this.processor?.dispose();
    this.processor = null;
    this.ready = null;
    this.reset();
  }
}

/** IFC's frame (Z up) to the meshes' (Y up): (x, y, z) → (x, z, −y). */
function yUp(src: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = src[i];
    out[i + 1] = src[i + 2];
    out[i + 2] = -src[i + 1];
  }
  return out;
}

/**
 * An IFNS shard's templates with their occurrences, in the meshes' frame. With C the change of frame, an occurrence's
 * row-major transform (A, t) of Z-up points becomes (C A C⁻¹, C t) of Y-up ones.
 */
export function fromShard(shard: ArrayBuffer): GeometryInstanced[] {
  const s = decodeInstancedShard(shard);
  const out: GeometryInstanced[] = s.templates.map((t) => ({
    positions: yUp(t.positions),
    normals: yUp(t.normals),
    indices: t.indices,
    origin: [t.origin[0], t.origin[2], -t.origin[1]],
    occurrences: [],
  }));
  for (const i of s.instances) {
    const m = i.transform;
    // rows of C A C⁻¹: C picks rows (0, 2, −1), C⁻¹ = Cᵀ picks columns the same way
    const row = (r: number, sign: number) => [
      m[r * 4] * sign,
      m[r * 4 + 2] * sign,
      -m[r * 4 + 1] * sign,
      m[r * 4 + 3] * sign,
    ];
    const transform = new Float32Array([...row(0, 1), ...row(2, 1), ...row(1, -1)]);
    out[i.templateIndex]?.occurrences.push({ expressId: i.entityId, color: i.color, transform });
  }
  return out.filter((t) => t.occurrences.length);
}
