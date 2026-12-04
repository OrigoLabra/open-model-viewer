/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// web-ifc straight into three.js, the plain way: every placed geometry becomes its own mesh. No merging,
// no instancing, no tiles – the baseline the other two engines improve on.
import * as THREE from "three";
import * as WEBIFC from "web-ifc";
import { boxOf } from "../metrics.ts";
import type { ElementGeom, Engine, LoadTimes, ModelInput } from "../types.ts";
import { ThreeView } from "./three-view.ts";

export class WebIfcEngine implements Engine {
  readonly id = "webifc" as const;
  readonly label = "web-ifc 0.0.81 + three.js (naive)";
  private api = new WEBIFC.IfcAPI();
  private view!: ThreeView;
  private open: { key: string; id: number }[] = [];
  private geom = new Map<string, ElementGeom>();
  private meshes: THREE.Mesh[] = [];
  private materials = new Map<string, THREE.MeshLambertMaterial>();

  async init(host: HTMLElement): Promise<void> {
    this.api.SetWasmPath(new URL("vendor/web-ifc/", document.baseURI).href, true);
    await this.api.Init(undefined, true); // single-threaded: the same as the app's reader
    this.view = new ThreeView(host);
  }

  async load(models: ModelInput[], onFirstFrame: () => void): Promise<LoadTimes> {
    const t0 = performance.now();
    const perModel: LoadTimes["perModel"] = [];
    let base: THREE.Matrix4 | null = null;
    let first = 0;
    let parse = 0;
    let geometry = 0;
    for (const m of models) {
      const ts = performance.now();
      // every model is moved near the origin by its own matrix; the others are then moved back by theirs and by
      // the first one's, so they line up with it (as That Open's components do it)
      const id = this.api.OpenModel(m.bytes, { COORDINATE_TO_ORIGIN: true });
      this.open.push({ key: m.key, id });
      const tp = performance.now();
      const made = this.meshesOf(m.key, id);
      // web-ifc knows the matrix only once it has made geometry
      const own = new THREE.Matrix4().fromArray(this.api.GetCoordinationMatrix(id));
      if (!base) base = own;
      else this.move(m.key, made, base.clone().multiply(own.clone().invert()));
      const tg = performance.now();
      this.view.render();
      if (!first) {
        first = performance.now() - t0;
        onFirstFrame();
      }
      perModel.push({ key: m.key, parseMs: tp - ts, geometryMs: tg - tp, totalMs: performance.now() - ts });
      parse += tp - ts;
      geometry += tg - tp;
      await new Promise((r) => setTimeout(r, 0));
    }
    return { firstTriangleMs: first, parseMs: parse, geometryMs: geometry, totalMs: performance.now() - t0, perModel };
  }

  private material(c: WEBIFC.Color): THREE.MeshLambertMaterial {
    const k = `${c.x.toFixed(3)},${c.y.toFixed(3)},${c.z.toFixed(3)},${c.w.toFixed(3)}`;
    let m = this.materials.get(k);
    if (!m) {
      m = new THREE.MeshLambertMaterial({
        color: new THREE.Color(c.x, c.y, c.z),
        side: THREE.DoubleSide,
        transparent: c.w < 1,
        opacity: c.w,
      });
      this.materials.set(k, m);
    }
    return m;
  }

  /** Moves a model's meshes and element boxes. */
  private move(key: string, meshes: THREE.Mesh[], m: THREE.Matrix4): void {
    for (const mesh of meshes) {
      mesh.matrix.premultiply(m);
      mesh.matrixWorld.copy(mesh.matrix);
    }
    const box = new THREE.Box3();
    for (const [k, g] of this.geom) {
      if (!k.startsWith(`${key}:`) || !g.triangles) continue;
      box.min.fromArray(g.min);
      box.max.fromArray(g.max);
      box.applyMatrix4(m);
      g.min = box.min.toArray();
      g.max = box.max.toArray();
    }
  }

  private meshesOf(key: string, modelId: number): THREE.Mesh[] {
    const made: THREE.Mesh[] = [];
    const api = this.api;
    const classOf = new Map<number, string>();
    api.StreamAllMeshes(modelId, (flat) => {
      const ek = `${key}:${flat.expressID}`;
      let cls = classOf.get(flat.expressID);
      if (!cls) {
        cls = api.GetNameFromTypeCode(api.GetLineType(modelId, flat.expressID));
        classOf.set(flat.expressID, cls);
      }
      const g = this.geom.get(ek) ?? {
        cls,
        triangles: 0,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
      };
      this.geom.set(ek, g);
      for (let i = 0; i < flat.geometries.size(); i++) {
        const pg = flat.geometries.get(i);
        const geo = api.GetGeometry(modelId, pg.geometryExpressID);
        const verts = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
        const index = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
        geo.delete();
        if (!index.length) continue;
        const buf = new THREE.InterleavedBuffer(verts.slice(), 6);
        const bg = new THREE.BufferGeometry();
        bg.setAttribute("position", new THREE.InterleavedBufferAttribute(buf, 3, 0));
        bg.setAttribute("normal", new THREE.InterleavedBufferAttribute(buf, 3, 3));
        bg.setIndex(new THREE.BufferAttribute(index.slice(), 1));
        const mesh = new THREE.Mesh(bg, this.material(pg.color));
        const mat = new THREE.Matrix4().fromArray(pg.flatTransformation);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(mat);
        mesh.matrixWorld.copy(mat);
        mesh.userData.key = ek;
        this.view.scene.add(mesh);
        this.meshes.push(mesh);
        made.push(mesh);
        g.triangles += index.length / 3;
        boxOf(verts, 6, mat.elements, g.min, g.max);
      }
    });
    return made;
  }

  async elements(): Promise<Map<string, ElementGeom>> {
    return new Map([...this.geom].filter(([, g]) => g.triangles > 0));
  }

  async properties(keys: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const ids = new Map(this.open.map((o) => [o.key, o.id]));
    for (const k of keys) {
      const [mk, eid] = k.split(":");
      const sets = await this.api.properties.getPropertySets(ids.get(mk)!, Number(eid), true);
      out.set(k, sets.length);
    }
    return out;
  }

  private ray = new THREE.Raycaster();

  async pick(x: number, y: number): Promise<string | null> {
    const r = this.view.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), this.view.camera);
    const hit = this.ray.intersectObjects(this.meshes, false)[0];
    return (hit?.object.userData.key as string) ?? null;
  }

  async fit(): Promise<void> {
    const box = new THREE.Box3();
    for (const g of this.geom.values())
      if (g.triangles) box.expandByPoint(new THREE.Vector3(...g.min)).expandByPoint(new THREE.Vector3(...g.max));
    this.view.fitBox(box);
    this.view.render();
  }

  orbit(angle: number): void {
    this.view.orbit(angle);
    this.view.render();
  }

  wasmBytes(): number | null {
    const heap = (this.api as unknown as { wasmModule?: { HEAPU8?: Uint8Array } }).wasmModule?.HEAPU8;
    return heap ? heap.byteLength : null;
  }

  async dispose(): Promise<void> {
    for (const o of this.open) this.api.CloseModel(o.id);
    this.open = [];
    this.view.dispose();
    this.meshes = [];
    this.materials.clear();
    this.geom.clear();
    this.api.Dispose();
  }

  notes(): string[] {
    return [
      "single-threaded web-ifc; one three.js mesh per placed geometry, no merging or instancing",
      "models stay open after loading so properties can be read: their memory is part of the figures",
      "federation: each model to the origin by its coordination matrix, the others then by first · own⁻¹",
    ];
  }
}
