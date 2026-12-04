/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// IFClite: Rust/WASM parser and geometry (geometry in a worker pool), WebGPU renderer.
import { GeometryProcessor, type MeshData } from "@ifc-lite/geometry";
import { extractPropertiesOnDemand, extractQuantitiesOnDemand, type IfcDataStore, IfcParser } from "@ifc-lite/parser";
import { Renderer } from "@ifc-lite/renderer";
import { boxOf } from "../metrics.ts";
import type { ElementGeom, Engine, LoadTimes, ModelInput } from "../types.ts";

const DIR = (() => {
  const v = [0.6, 0.7, 0.9];
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
})();
const FOV = (45 * Math.PI) / 180;

export class IfcLiteEngine implements Engine {
  readonly id = "ifclite" as const;
  readonly label = "IFClite (parser 11.4, geometry 9.1, renderer 8.0 WebGPU)";
  private canvas!: HTMLCanvasElement;
  private renderer!: Renderer;
  private geometry!: GeometryProcessor;
  private parser = new IfcParser();
  private stores: { key: string; offset: number; store: IfcDataStore | null }[] = [];
  private geom = new Map<string, ElementGeom>();
  private workerHeap = new Map<number, number>();
  private target = [0, 0, 0];
  private position = [0, 0, 0];

  async init(host: HTMLElement): Promise<void> {
    if (!("gpu" in navigator) || !(await navigator.gpu.requestAdapter())) throw new Error("WebGPU is not available");
    this.canvas = document.createElement("canvas");
    this.canvas.width = host.clientWidth;
    this.canvas.height = host.clientHeight;
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    host.appendChild(this.canvas);
    this.renderer = new Renderer(this.canvas);
    this.geometry = new GeometryProcessor({ enableInstancing: false });
    await Promise.all([this.renderer.init(), this.geometry.init()]);
    this.renderer.setMaxPixelRatio(1); // the same pixel count for every engine
    this.renderer.resize(host.clientWidth, host.clientHeight);
  }

  async load(models: ModelInput[], onFirstFrame: () => void): Promise<LoadTimes> {
    const t0 = performance.now();
    const perModel: LoadTimes["perModel"] = [];
    let first = 0;
    let parse = 0;
    let geometry = 0;
    let shared: { x: number; y: number; z: number } | undefined;
    let nextOffset = 0;
    for (const [i, m] of models.entries()) {
      const ts = performance.now();
      const offset = nextOffset;
      const entry = { key: m.key, offset, store: null as IfcDataStore | null };
      this.stores.push(entry);
      // the data model is read alongside the geometry, as IFClite's viewer does
      const parsing = this.parser.parseColumnar(m.bytes.slice().buffer).then((s) => {
        entry.store = s;
        return performance.now() - ts;
      });
      let maxId = 0;
      for await (const ev of this.geometry.processAdaptive(m.bytes, { sharedRtcOffset: shared })) {
        if (ev.type === "rtcOffset" && i === 0 && ev.hasRtc) shared = ev.rtcOffset;
        else if (ev.type === "workerMemory")
          this.workerHeap.set(ev.workerIndex, Math.max(this.workerHeap.get(ev.workerIndex) ?? 0, ev.wasmHeapBytes));
        else if (ev.type === "batch" && ev.meshes.length) {
          for (const mesh of ev.meshes) {
            if (mesh.expressId > maxId) maxId = mesh.expressId;
            this.record(m.key, mesh);
            // ids unique across the models: the renderer keys its tables by express id
            mesh.expressId += offset;
            mesh.modelIndex = i;
          }
          this.renderer.addMeshes(ev.meshes, true);
          if (!first) {
            this.fitNow();
            this.draw();
            first = performance.now() - t0;
            onFirstFrame();
          } else this.draw();
        }
      }
      const tg = performance.now();
      const parseMs = await parsing;
      nextOffset = offset + maxId + 1;
      perModel.push({ key: m.key, parseMs, geometryMs: tg - ts, totalMs: performance.now() - ts });
      parse += parseMs;
      geometry += tg - ts;
    }
    this.draw();
    return { firstTriangleMs: first, parseMs: parse, geometryMs: geometry, totalMs: performance.now() - t0, perModel };
  }

  private record(key: string, mesh: MeshData): void {
    const k = `${key}:${mesh.expressId}`;
    const g = this.geom.get(k) ?? {
      cls: mesh.ifcType ?? "?",
      triangles: 0,
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    };
    this.geom.set(k, g);
    g.triangles += mesh.indices.length / 3;
    // vertices are relative to the element's own origin (when the mesh has one)
    const o = (mesh as MeshData & { origin?: [number, number, number] }).origin;
    boxOf(mesh.positions, 3, o ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, o[0], o[1], o[2], 1] : null, g.min, g.max);
  }

  /** The same background as the three.js views. */
  private draw(): void {
    this.renderer.render({ clearColor: [0xf4 / 255, 0xf5 / 255, 0xf7 / 255, 1] });
  }

  async elements(): Promise<Map<string, ElementGeom>> {
    return new Map([...this.geom].filter(([, g]) => g.triangles > 0));
  }

  async properties(keys: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const stores = new Map(this.stores.map((s) => [s.key, s.store]));
    for (const k of keys) {
      const [mk, id] = k.split(":");
      const s = stores.get(mk);
      if (!s) continue;
      out.set(k, extractPropertiesOnDemand(s, Number(id)).length + extractQuantitiesOnDemand(s, Number(id)).length);
    }
    return out;
  }

  async pick(x: number, y: number): Promise<string | null> {
    const hit = await this.renderer.pick(x, y);
    if (!hit) return null;
    const s = [...this.stores].reverse().find((e) => hit.expressId >= e.offset);
    return s ? `${s.key}:${hit.expressId - s.offset}` : null;
  }

  /** The scene's box as the renderer places it (the meshes' own coordinates are shifted again when drawn). */
  private box(): { min: number[]; max: number[] } {
    const b = this.renderer.getModelBounds() ?? this.renderer.getScene().getBounds();
    if (!b) return { min: [-1, -1, -1], max: [1, 1, 1] };
    return { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
  }

  modelBoxes(): Record<string, { min: number[]; max: number[] }> {
    const out: Record<string, { min: number[]; max: number[] }> = {};
    this.stores.forEach((s, i) => {
      const b = this.renderer.getModelPlacementBounds(i);
      if (b) out[s.key] = { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
    });
    return out;
  }

  private fitNow(): void {
    const { min, max } = this.box();
    const c = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
    const r = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 0.5);
    const d = r / Math.sin(FOV / 2);
    this.target = c;
    this.position = c.map((v, a) => v + DIR[a] * d);
    this.applyCamera();
  }

  private applyCamera(): void {
    const cam = this.renderer.getCamera();
    cam.setFOV(FOV);
    cam.setUp(0, 1, 0);
    cam.setTarget(this.target[0], this.target[1], this.target[2]);
    cam.setPosition(this.position[0], this.position[1], this.position[2]);
  }

  async fit(): Promise<void> {
    this.fitNow();
    this.draw();
    await this.renderer.whenReady?.();
  }

  orbit(angle: number): void {
    const [tx, , tz] = this.target;
    const dx = this.position[0] - tx;
    const dz = this.position[2] - tz;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.position[0] = tx + dx * c + dz * s;
    this.position[2] = tz - dx * s + dz * c;
    this.applyCamera();
    this.draw();
  }

  wasmBytes(): number | null {
    let b = 0;
    for (const v of this.workerHeap.values()) b += v;
    return this.workerHeap.size ? b : null;
  }

  async dispose(): Promise<void> {
    this.renderer.destroy();
    this.geometry.dispose();
    this.stores = [];
    this.geom.clear();
    this.canvas.remove();
  }

  notes(): string[] {
    return [
      "geometry streamed in batches from IFClite's worker pool; the data model (parseColumnar) read at the same time",
      "instancing turned off so every element arrives as its own mesh (comparable counts); with it on, repeated elements cost less",
      "federation: express ids offset per model, the first model's RTC offset shared with the others",
      "WASM bytes: the largest heap each geometry worker reported",
    ];
  }
}
