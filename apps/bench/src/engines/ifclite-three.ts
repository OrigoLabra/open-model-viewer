/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// IFClite's geometry (Rust/WASM worker pool) and data model drawn by three.js on WebGL: no WebGPU needed.
// Each streamed batch is merged into one mesh with vertex colours (as IFClite's threejs-viewer example does), and a
// triangle → element table per merged mesh picks elements.
import { GeometryProcessor, type MeshData } from "@ifc-lite/geometry";
import { extractPropertiesOnDemand, extractQuantitiesOnDemand, type IfcDataStore, IfcParser } from "@ifc-lite/parser";
import * as THREE from "three";
import { boxOf } from "../metrics.ts";
import type { ElementGeom, Engine, LoadTimes, ModelInput } from "../types.ts";
import { ThreeView } from "./three-view.ts";

type Range = { key: string; start: number; count: number };
type Origin = { origin?: [number, number, number] };

export class IfcLiteThreeEngine implements Engine {
  readonly id = "ifclite-three" as const;
  readonly label = "IFClite geometry 9.1 + parser 11.4, drawn by three.js (WebGL)";
  private view!: ThreeView;
  private geometry!: GeometryProcessor;
  private parser = new IfcParser();
  private stores = new Map<string, IfcDataStore | null>();
  private geom = new Map<string, ElementGeom>();
  private ranges = new Map<THREE.Object3D, Range[]>();
  private boxes = new Map<string, THREE.Box3>();
  private workerHeap = new Map<number, number>();
  private ray = new THREE.Raycaster();
  /** Every vertex is drawn relative to this point (the first mesh's origin): float32 stays precise. */
  private base: [number, number, number] | null = null;

  async init(host: HTMLElement): Promise<void> {
    this.view = new ThreeView(host);
    this.geometry = new GeometryProcessor({ enableInstancing: false });
    await this.geometry.init();
  }

  async load(models: ModelInput[], onFirstFrame: () => void): Promise<LoadTimes> {
    const t0 = performance.now();
    const perModel: LoadTimes["perModel"] = [];
    let first = 0;
    let parse = 0;
    let geometry = 0;
    let shared: { x: number; y: number; z: number } | undefined;
    for (const [i, m] of models.entries()) {
      const ts = performance.now();
      this.stores.set(m.key, null);
      const parsing = this.parser.parseColumnar(m.bytes.slice().buffer).then((s) => {
        this.stores.set(m.key, s);
        return performance.now() - ts;
      });
      const box = new THREE.Box3();
      this.boxes.set(m.key, box);
      for await (const ev of this.geometry.processAdaptive(m.bytes, { sharedRtcOffset: shared })) {
        if (ev.type === "rtcOffset" && i === 0 && ev.hasRtc) shared = ev.rtcOffset;
        else if (ev.type === "workerMemory")
          this.workerHeap.set(ev.workerIndex, Math.max(this.workerHeap.get(ev.workerIndex) ?? 0, ev.wasmHeapBytes));
        else if (ev.type === "batch" && ev.meshes.length) {
          this.addBatch(m.key, ev.meshes, box);
          if (!first) {
            this.fitNow();
            this.view.render();
            first = performance.now() - t0;
            onFirstFrame();
          } else this.view.render();
        }
      }
      const tg = performance.now();
      const parseMs = await parsing;
      perModel.push({ key: m.key, parseMs, geometryMs: tg - ts, totalMs: performance.now() - ts });
      parse += parseMs;
      geometry += tg - ts;
    }
    this.view.render();
    return { firstTriangleMs: first, parseMs: parse, geometryMs: geometry, totalMs: performance.now() - t0, perModel };
  }

  /** One batch → one opaque mesh and one mesh per transparency, vertex colours, positions baked relative to base. */
  private addBatch(key: string, meshes: MeshData[], box: THREE.Box3): void {
    const groups = new Map<number, MeshData[]>();
    for (const mesh of meshes) {
      this.record(key, mesh, box);
      const a = mesh.color[3] >= 1 ? 1 : Math.round(mesh.color[3] * 100) / 100;
      const g = groups.get(a) ?? [];
      g.push(mesh);
      groups.set(a, g);
    }
    for (const [alpha, list] of groups) {
      let verts = 0;
      let idx = 0;
      for (const m of list) {
        verts += m.positions.length / 3;
        idx += m.indices.length;
      }
      const pos = new Float32Array(verts * 3);
      const nor = new Float32Array(verts * 3);
      const col = new Float32Array(verts * 3);
      const ind = new Uint32Array(idx);
      const ranges: Range[] = [];
      let v = 0;
      let k = 0;
      for (const m of list) {
        const o = (m as MeshData & Origin).origin ?? [0, 0, 0];
        this.base ??= [o[0], o[1], o[2]];
        const dx = o[0] - this.base[0];
        const dy = o[1] - this.base[1];
        const dz = o[2] - this.base[2];
        const n = m.positions.length / 3;
        for (let j = 0; j < n; j++) {
          pos[(v + j) * 3] = m.positions[j * 3] + dx;
          pos[(v + j) * 3 + 1] = m.positions[j * 3 + 1] + dy;
          pos[(v + j) * 3 + 2] = m.positions[j * 3 + 2] + dz;
          col[(v + j) * 3] = m.color[0];
          col[(v + j) * 3 + 1] = m.color[1];
          col[(v + j) * 3 + 2] = m.color[2];
        }
        nor.set(m.normals, v * 3);
        for (let j = 0; j < m.indices.length; j++) ind[k + j] = m.indices[j] + v;
        ranges.push({ key: `${key}:${m.expressId}`, start: k / 3, count: m.indices.length / 3 });
        v += n;
        k += m.indices.length;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(ind, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const transparent = alpha < 1;
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        transparent,
        opacity: alpha,
        side: THREE.DoubleSide,
        depthWrite: !transparent,
      });
      const mesh = new THREE.Mesh(g, mat);
      this.view.scene.add(mesh);
      this.ranges.set(mesh, ranges);
      box.union(g.boundingBox!);
    }
  }

  private record(key: string, mesh: MeshData, _box: THREE.Box3): void {
    const k = `${key}:${mesh.expressId}`;
    const g = this.geom.get(k) ?? {
      cls: mesh.ifcType ?? "?",
      triangles: 0,
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    };
    this.geom.set(k, g);
    g.triangles += mesh.indices.length / 3;
    const o = (mesh as MeshData & Origin).origin;
    boxOf(mesh.positions, 3, o ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, o[0], o[1], o[2], 1] : null, g.min, g.max);
  }

  async elements(): Promise<Map<string, ElementGeom>> {
    return new Map([...this.geom].filter(([, g]) => g.triangles > 0));
  }

  modelBoxes(): Record<string, { min: number[]; max: number[] }> {
    const out: Record<string, { min: number[]; max: number[] }> = {};
    for (const [k, b] of this.boxes) if (!b.isEmpty()) out[k] = { min: b.min.toArray(), max: b.max.toArray() };
    return out;
  }

  async properties(keys: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const k of keys) {
      const [mk, id] = k.split(":");
      const s = this.stores.get(mk);
      if (!s) continue;
      out.set(k, extractPropertiesOnDemand(s, Number(id)).length + extractQuantitiesOnDemand(s, Number(id)).length);
    }
    return out;
  }

  async pick(x: number, y: number): Promise<string | null> {
    const r = this.view.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), this.view.camera);
    const hit = this.ray.intersectObjects(this.view.scene.children, false)[0];
    if (!hit || hit.faceIndex == null) return null;
    const ranges = this.ranges.get(hit.object) ?? [];
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const g = ranges[mid];
      if (hit.faceIndex < g.start) hi = mid - 1;
      else if (hit.faceIndex >= g.start + g.count) lo = mid + 1;
      else return g.key;
    }
    return null;
  }

  private fitNow(): void {
    const box = new THREE.Box3();
    for (const b of this.boxes.values()) box.union(b);
    if (!box.isEmpty()) this.view.fitBox(box);
  }

  async fit(): Promise<void> {
    this.fitNow();
    this.view.render();
  }

  orbit(angle: number): void {
    this.view.orbit(angle);
    this.view.render();
  }

  wasmBytes(): number | null {
    let b = 0;
    for (const v of this.workerHeap.values()) b += v;
    return this.workerHeap.size ? b : null;
  }

  async dispose(): Promise<void> {
    this.view.dispose();
    this.geometry.dispose();
    this.stores.clear();
    this.geom.clear();
    this.ranges.clear();
  }

  notes(): string[] {
    return [
      "IFClite geometry (processAdaptive, worker pool) and data model (parseColumnar), drawn by three.js WebGL: no WebGPU",
      "each streamed batch merged into one mesh per transparency with vertex colours; picking by triangle ranges",
      "instancing off (comparable counts); positions baked relative to the first mesh's origin",
    ];
  }
}
