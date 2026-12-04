/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The contract every engine implements, and the result of one run.

export interface ModelInput {
  /** Short key of the model (ark, lvi …), also the prefix of its elements' keys. */
  key: string;
  bytes: Uint8Array;
}

/** An element's geometry as the engine produced it: triangles and its world box (metres, Y up). */
export interface ElementGeom {
  cls: string;
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
}

export interface LoadTimes {
  /** From the start of the load to the first frame that shows geometry. */
  firstTriangleMs: number;
  /** Reading the file into the engine's data model (where the engine has a separate step). */
  parseMs: number;
  /** Producing the meshes (or converting to the engine's format). */
  geometryMs: number;
  /** Until every model is on screen. */
  totalMs: number;
  perModel: { key: string; parseMs: number; geometryMs: number; totalMs: number }[];
}

export interface Engine {
  readonly id: "webifc" | "fragments" | "ifclite" | "ifclite-three";
  readonly label: string;
  /** Throws when the engine cannot run in this browser (e.g. no WebGPU). */
  init(host: HTMLElement): Promise<void>;
  /** Loads the models into one scene in shared coordinates. `frame` is called with every rendered frame. */
  load(models: ModelInput[], onFirstFrame: () => void): Promise<LoadTimes>;
  /** Per element (key "model:expressId"): class, triangles and box. Called after load. */
  elements(): Promise<Map<string, ElementGeom>>;
  /** Per model, its box in the scene's frame, where the engine's element boxes are in another frame. */
  modelBoxes?(): Record<string, { min: number[]; max: number[] }>;
  /** Reads the property and quantity sets of the given elements; returns the number of sets per element. */
  properties(keys: string[]): Promise<Map<string, number>>;
  /** The element under a point of the view (CSS pixels from its top-left), or null. */
  pick(x: number, y: number): Promise<string | null>;
  /** Camera to all models from the south-east and above (the same view for every engine). */
  fit(): Promise<void>;
  /** Turns the camera around the scene by an angle (radians) and draws a frame. */
  orbit(angle: number): void;
  /** Bytes of WASM memory the engine holds (main thread and workers where it reports them), or null. */
  wasmBytes(): number | null;
  /** Releases everything the models hold. */
  dispose(): Promise<void>;
  /** Notes on how the engine was run (settings that change the figures). */
  notes(): string[];
}

export interface MemorySample {
  /** performance.measureUserAgentSpecificMemory (all realms: page and workers), bytes, or null. */
  uaBytes: number | null;
  /** performance.memory.usedJSHeapSize (page only), bytes, or null. */
  heapBytes: number | null;
}

export interface RunResult {
  engine: Engine["id"];
  scenario: string;
  models: { key: string; bytes: number }[];
  ok: boolean;
  error?: string;
  webgpu: boolean;
  adapter?: Record<string, string> | null;
  /** Main-thread tasks over 50 ms while loading and while turning the camera. */
  longTasks?: {
    load: { count: number; totalMs: number; maxMs: number };
    orbit: { count: number; totalMs: number; maxMs: number };
  };
  userAgent: string;
  times?: LoadTimes;
  props?: { elements: number; allMs: number; oneMs: number; setsPerElement: number };
  pickMs?: number[];
  fps?: { frames: number; avgFps: number; p95FrameMs: number; seconds: number };
  memory?: {
    before: MemorySample;
    loaded: MemorySample;
    peakHeapBytes: number | null;
    disposed: MemorySample;
    wasmBytes: number | null;
    /** GPU buffers alive after loading, and their peak (all buffers the page made: geometry, uniforms, picking …). */
    gpuBytes: number;
    gpuPeakBytes: number;
  };
  quality?: {
    elementsWithGeometry: number;
    triangles: number;
    byClass: Record<string, { elements: number; triangles: number }>;
    /** Per model: the box of all its elements (to check how the federated models line up). */
    modelBoxes: Record<string, { min: number[]; max: number[] }>;
  };
  /** Per element, for comparing engines in the runner (only when asked: large). */
  elements?: Record<string, ElementGeom & { sets?: number }>;
  notes: string[];
}
