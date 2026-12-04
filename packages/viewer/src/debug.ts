/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Measuring the view: the drawing variants a benchmark can ask for, and what a frame and the view's arrays cost. None
// of this is used in normal drawing: a Viewer without `debug` options draws exactly as it always does.

/** A drawing variant (benchmarks only; see apps/bench/README.md, "The desktop app's 3D view"). */
export interface ViewerVariant {
  /** "webgpu": three's WebGPURenderer (on WebGL 2 where WebGPU is missing; the default); "webgl2": WebGPURenderer
   *  held to its WebGL 2 backend (`forceWebGL`) even where WebGPU is there; "classic": THREE.WebGLRenderer (classic
   *  materials, colours not decoded from sRGB, normals and colours kept in the page; it draws no geometry tiles). */
  renderer: "webgpu" | "webgl2" | "classic";
  /** The models' material: MeshStandardMaterial (default) or the cheaper MeshLambertMaterial. */
  material: "standard" | "lambert";
  /** Multisampled antialiasing (default on). */
  antialias: boolean;
  /** The largest device pixel ratio drawn at (default 2). */
  maxPixelRatio: number;
}

export const DEFAULT_VARIANT: ViewerVariant = {
  renderer: "webgpu",
  material: "standard",
  antialias: true,
  maxPixelRatio: 2,
};

/** A variant from loose input (a benchmark's JSON); unknown or invalid fields keep the default, so it never throws. */
export function parseVariant(input: unknown): ViewerVariant {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const v = { ...DEFAULT_VARIANT };
  if (o.renderer === "webgpu" || o.renderer === "webgl2" || o.renderer === "classic") v.renderer = o.renderer;
  if (o.material === "standard" || o.material === "lambert") v.material = o.material;
  if (typeof o.antialias === "boolean") v.antialias = o.antialias;
  const pr = Number(o.maxPixelRatio);
  if (o.maxPixelRatio != null && Number.isFinite(pr) && pr > 0) v.maxPixelRatio = pr;
  return v;
}

/** A short label of a variant: what differs from the default ("default" when nothing does). */
export function variantLabel(v: ViewerVariant): string {
  const parts: string[] = [];
  if (v.renderer !== DEFAULT_VARIANT.renderer) parts.push(v.renderer);
  if (v.material !== DEFAULT_VARIANT.material) parts.push(v.material);
  if (v.antialias !== DEFAULT_VARIANT.antialias) parts.push(v.antialias ? "aa" : "no-aa");
  if (v.maxPixelRatio !== DEFAULT_VARIANT.maxPixelRatio) parts.push(`pr${v.maxPixelRatio}`);
  return parts.join("+") || "default";
}

/** Draw calls and triangles of the last frame, from either renderer's `info.render`. */
export function frameCounts(render: unknown): { drawCalls: number; triangles: number } {
  const r = (render ?? {}) as { drawCalls?: number; calls?: number; triangles?: number };
  return { drawCalls: r.drawCalls ?? r.calls ?? 0, triangles: r.triangles ?? 0 };
}

/** What the view keeps in JS for its meshes (merged, and repeated geometries drawn instanced). */
export interface ChunkBytes {
  positions: number;
  normals: number;
  colors: number;
  indices: number;
  /** Original indexes kept for meshes with hidden elements. */
  hiddenCopies: number;
  /** Instanced meshes' per-occurrence matrices and colours. */
  instances: number;
  total: number;
}

/** The arrays one mesh holds (any may be missing; an array shared by several meshes counts once). */
export interface HeldArrays {
  positions?: ArrayBufferView | null;
  normals?: ArrayBufferView | null;
  colors?: ArrayBufferView | null;
  indices?: ArrayBufferView | null;
  hidden?: ArrayBufferView | null;
  instances?: ArrayBufferView | null;
}

export function chunkBytes(chunks: Iterable<HeldArrays>): ChunkBytes {
  const seen = new Set<ArrayBufferLike>();
  const size = (a?: ArrayBufferView | null) => {
    if (!a || seen.has(a.buffer)) return 0;
    seen.add(a.buffer);
    return a.buffer.byteLength;
  };
  const out: ChunkBytes = {
    positions: 0,
    normals: 0,
    colors: 0,
    indices: 0,
    hiddenCopies: 0,
    instances: 0,
    total: 0,
  };
  for (const c of chunks) {
    out.positions += size(c.positions);
    out.normals += size(c.normals);
    out.colors += size(c.colors);
    out.indices += size(c.indices);
    out.hiddenCopies += size(c.hidden);
    out.instances += size(c.instances);
  }
  out.total = out.positions + out.normals + out.colors + out.indices + out.hiddenCopies + out.instances;
  return out;
}

/** The GPU as the page sees it: names from the WebGPU adapter or WebGL's unmasked renderer (empty if hidden). */
export interface GpuInfo {
  vendor: string;
  /** WebGPU: the adapter's description or device; WebGL: the unmasked renderer string (ANGLE's on Windows). */
  name: string;
  architecture: string;
  /** Integrated or discrete, guessed from the names (no web API tells); "unknown" when they do not say. */
  kind: "integrated" | "discrete" | "unknown";
}

const DISCRETE = /nvidia|geforce|quadro|rtx|radeon\s*(rx|pro|vii)|\barc\s*a\d|firepro/i;
const INTEGRATED =
  /intel.*(uhd|iris|hd graphics|graphics)|apple|radeon\(tm\)\s*graphics|vega\s*\d+\s*graphics|adreno|mali|swiftshader|llvmpipe|microsoft basic/i;

/** Integrated or discrete from a GPU's names (`gpuKind("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 ...)")` → "discrete"). */
export function gpuKind(...names: string[]): GpuInfo["kind"] {
  const s = names.join(" ");
  if (DISCRETE.test(s)) return "discrete";
  if (INTEGRATED.test(s)) return "integrated";
  return "unknown";
}
