/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Measuring: memory (all realms where the browser allows it), frame times, simple statistics.
import type { MemorySample } from "./types.ts";

type UAMemory = { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> };
type HeapMemory = { memory?: { usedJSHeapSize: number } };

/** Garbage collection where the browser exposes it (Chrome with --js-flags=--expose-gc). */
export async function gc(): Promise<void> {
  const g = (globalThis as { gc?: () => void }).gc;
  if (g) {
    g();
    await new Promise((r) => setTimeout(r, 50));
    g();
  }
}

export function heapNow(): number | null {
  return (performance as unknown as HeapMemory).memory?.usedJSHeapSize ?? null;
}

export async function memory(): Promise<MemorySample> {
  await gc();
  let uaBytes: number | null = null;
  const p = performance as unknown as UAMemory;
  if (crossOriginIsolated && p.measureUserAgentSpecificMemory) {
    try {
      // waits for the next garbage collection in Chrome: bounded so a run never hangs on it
      const r = await Promise.race([
        p.measureUserAgentSpecificMemory(),
        new Promise<null>((ok) => setTimeout(() => ok(null), 20_000)),
      ]);
      uaBytes = r?.bytes ?? null;
    } catch {
      uaBytes = null;
    }
  }
  return { uaBytes, heapBytes: heapNow() };
}

/** Samples the page's heap every 100 ms: the peak while loading. */
export function heapSampler(): { stop: () => number | null } {
  let peak = heapNow();
  const t = setInterval(() => {
    const h = heapNow();
    if (h != null && (peak == null || h > peak)) peak = h;
  }, 100);
  return {
    stop: () => {
      clearInterval(t);
      return peak;
    },
  };
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : Number.NaN;
};

export const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : Number.NaN;
};

export const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

/** Turns the camera for `seconds`, one step per animation frame: frames per second and the 95th percentile frame. */
export async function orbitFps(orbit: (angle: number) => void, seconds = 10) {
  const frames: number[] = [];
  const start = await nextFrame();
  let last = start;
  const step = (2 * Math.PI) / (seconds * 60); // one full turn at 60 fps
  while (last - start < seconds * 1000) {
    orbit(step);
    const now = await nextFrame();
    frames.push(now - last);
    last = now;
  }
  const total = (last - start) / 1000;
  return { frames: frames.length, avgFps: frames.length / total, p95FrameMs: percentile(frames, 95), seconds: total };
}

/** Box of a set of points (positions x y z …) after a 4×4 column-major matrix, into min/max. */
export function boxOf(
  pos: ArrayLike<number>,
  stride: number,
  m: ArrayLike<number> | null,
  min: number[],
  max: number[],
): void {
  for (let i = 0; i < pos.length; i += stride) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    if (m) {
      const tx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const ty = m[1] * x + m[5] * y + m[9] * z + m[13];
      const tz = m[2] * x + m[6] * y + m[10] * z + m[14];
      x = tx;
      y = ty;
      z = tz;
    }
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
}

/** Main-thread tasks over 50 ms (PerformanceObserver "longtask"): how often and how long the page could not react. */
export function longTasks(): { take: () => { count: number; totalMs: number; maxMs: number } } {
  let list: number[] = [];
  const obs = new PerformanceObserver((l) => {
    for (const e of l.getEntries()) list.push(e.duration);
  });
  obs.observe({ type: "longtask", buffered: false });
  return {
    take: () => {
      for (const e of obs.takeRecords()) list.push(e.duration);
      const r = {
        count: list.length,
        totalMs: list.reduce((a, b) => a + b, 0),
        maxMs: list.reduce((a, b) => Math.max(a, b), 0),
      };
      list = [];
      return r;
    },
  };
}

/** What WebGPU runs on: the adapter's vendor, architecture and description. */
export async function adapterInfo(): Promise<Record<string, string> | null> {
  const g = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!g) return null;
  const a = await g.requestAdapter();
  if (!a) return null;
  const i = a.info;
  return { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description };
}

/** Bytes of GPU buffers the page has made and not yet freed (WebGL and WebGPU), and their peak. */
export const gpu = { live: 0, peak: 0 };

/** Counts every GPU buffer: WebGL bufferData / deleteBuffer, WebGPU createBuffer / destroy. Before any engine starts. */
export function installGpuCounter(): void {
  const sizes = new WeakMap<object, number>();
  const set = (buf: object, bytes: number) => {
    gpu.live += bytes - (sizes.get(buf) ?? 0);
    sizes.set(buf, bytes);
    if (gpu.live > gpu.peak) gpu.peak = gpu.live;
  };
  const drop = (buf: object) => {
    const b = sizes.get(buf);
    if (b) {
      gpu.live -= b;
      sizes.delete(buf);
    }
  };
  const bytesOf = (d: unknown, rest: unknown[]): number => {
    if (typeof d === "number") return d;
    if (d instanceof ArrayBuffer) return d.byteLength;
    const v = d as ArrayBufferView & { BYTES_PER_ELEMENT?: number };
    const bpe = v.BYTES_PER_ELEMENT ?? 1;
    const [, offset, length] = rest as [number, number?, number?];
    if (length) return length * bpe;
    return v.byteLength - (offset ?? 0) * bpe;
  };
  type GL = WebGL2RenderingContext;
  for (const C of [globalThis.WebGL2RenderingContext, globalThis.WebGLRenderingContext]) {
    if (!C) continue;
    const p = C.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const bound = new WeakMap<object, Map<number, WebGLBuffer | null>>();
    const bind = p.bindBuffer;
    p.bindBuffer = function (this: GL, target: unknown, buf: unknown) {
      let m = bound.get(this);
      if (!m) bound.set(this, (m = new Map()));
      m.set(target as number, buf as WebGLBuffer | null);
      return bind.call(this, target, buf);
    };
    const data = p.bufferData;
    p.bufferData = function (this: GL, target: unknown, d: unknown, ...rest: unknown[]) {
      const b = bound.get(this)?.get(target as number);
      if (b) set(b, bytesOf(d, rest));
      return data.call(this, target, d, ...rest);
    };
    const del = p.deleteBuffer;
    p.deleteBuffer = function (this: GL, buf: unknown) {
      if (buf) drop(buf as object);
      return del.call(this, buf);
    };
  }
  if (globalThis.GPUDevice) {
    const create = GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer = function (this: GPUDevice, desc: GPUBufferDescriptor) {
      const b = create.call(this, desc);
      set(b, desc.size);
      return b;
    };
    const destroy = GPUBuffer.prototype.destroy;
    GPUBuffer.prototype.destroy = function (this: GPUBuffer) {
      drop(this);
      return destroy.call(this);
    };
  }
}
