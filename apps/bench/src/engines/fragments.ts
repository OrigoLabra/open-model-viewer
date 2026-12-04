/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// That Open Fragments: the IFC is converted to a .frag in a worker, then loaded into FragmentsModels, which builds
// and streams the meshes (tiles, levels of detail) in its own worker and hands three.js only what the view needs.
import * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { boxOf } from "../metrics.ts";
import type { ElementGeom, Engine, LoadTimes, ModelInput } from "../types.ts";
import { ThreeView } from "./three-view.ts";

const CHUNK = 2000;

export class FragmentsEngine implements Engine {
  readonly id = "fragments" as const;
  readonly label = "That Open Fragments 3.6.1";
  private view!: ThreeView;
  private fragments!: FRAGS.FragmentsModels;
  private importer!: Worker;
  private models: { key: string; model: FRAGS.FragmentsModel }[] = [];

  async init(host: HTMLElement): Promise<void> {
    this.view = new ThreeView(host);
    // the worker is served from this site: FragmentsModels.getWorker() would fetch it from a CDN
    this.fragments = new FRAGS.FragmentsModels(new URL("vendor/fragments/worker.mjs", document.baseURI).href);
    this.fragments.settings.autoCoordinate = true; // later models line up with the first
    this.importer = new Worker(new URL("./fragments-import.worker.ts", import.meta.url), { type: "module" });
  }

  private convert(bytes: Uint8Array): Promise<{ frag: Uint8Array; ms: number }> {
    return new Promise((ok, fail) => {
      this.importer.onmessage = (e) => (e.data.error ? fail(new Error(e.data.error)) : ok(e.data));
      this.importer.onerror = (e) => fail(new Error(e.message));
      this.importer.postMessage({ bytes, wasm: new URL("vendor/web-ifc/", document.baseURI).href });
    });
  }

  private async settle(): Promise<void> {
    // until the tiles of the current view are in
    for (let i = 0; i < 200; i++) {
      await this.fragments.update(true);
      if (!this.models.some((m) => m.model.isBusy)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    this.view.render();
  }

  async load(models: ModelInput[], onFirstFrame: () => void): Promise<LoadTimes> {
    const t0 = performance.now();
    const perModel: LoadTimes["perModel"] = [];
    let first = 0;
    let parse = 0;
    let geometry = 0;
    for (const m of models) {
      const ts = performance.now();
      const { frag } = await this.convert(m.bytes);
      const tc = performance.now();
      const model = await this.fragments.load(frag, { modelId: m.key, camera: this.view.camera });
      model.onViewUpdated.add(() => this.view.render());
      this.view.scene.add(model.object);
      this.models.push({ key: m.key, model });
      if (this.models.length === 1) await this.fitTo(model.box);
      await this.settle();
      const tl = performance.now();
      if (!first) {
        first = tl - t0;
        onFirstFrame();
      }
      perModel.push({ key: m.key, parseMs: tc - ts, geometryMs: tl - tc, totalMs: tl - ts });
      parse += tc - ts;
      geometry += tl - tc;
    }
    return { firstTriangleMs: first, parseMs: parse, geometryMs: geometry, totalMs: performance.now() - t0, perModel };
  }

  async elements(): Promise<Map<string, ElementGeom>> {
    const out = new Map<string, ElementGeom>();
    for (const { key, model } of this.models) {
      const withGeom = new Set(await model.getItemsIdsWithGeometry());
      const cats = await model.getItemsOfCategories([/.*/]);
      const clsOf = new Map<number, string>();
      for (const [c, ids] of Object.entries(cats)) for (const id of ids) clsOf.set(id, c);
      const ids = [...withGeom];
      const world = model.object.matrixWorld;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const geoms = await model.getItemsGeometry(part);
        part.forEach((id, j) => {
          let triangles = 0;
          const min = [Infinity, Infinity, Infinity];
          const max = [-Infinity, -Infinity, -Infinity];
          // the box from the vertices themselves (getBoxes gives looser boxes)
          for (const g of geoms[j] ?? []) {
            triangles += (g.indices?.length ?? 0) / 3;
            if (g.positions) boxOf(g.positions, 3, world.clone().multiply(g.transform).elements, min, max);
          }
          out.set(`${key}:${id}`, {
            cls: clsOf.get(id) ?? "?",
            triangles,
            min: min as ElementGeom["min"],
            max: max as ElementGeom["max"],
          });
        });
      }
    }
    return out;
  }

  async properties(keys: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const byModel = new Map<string, number[]>();
    for (const k of keys) {
      const [mk, id] = k.split(":");
      (byModel.get(mk) ?? byModel.set(mk, []).get(mk)!).push(Number(id));
    }
    for (const { key, model } of this.models) {
      const ids = byModel.get(key) ?? [];
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const data = await model.getItemsData(part, {
          attributesDefault: false,
          relations: { IsDefinedBy: { attributes: true, relations: true } },
          relationsDefault: { attributes: false, relations: false },
        });
        data.forEach((d, j) => {
          // IsDefinedBy also lists the element's type: only property sets and quantity sets are counted
          const rel = (d as Record<string, unknown>).IsDefinedBy;
          const sets = Array.isArray(rel)
            ? rel.filter((x) =>
                /^IFC(PROPERTYSET|ELEMENTQUANTITY)$/i.test(
                  String((x as { _category?: { value?: unknown } })?._category?.value),
                ),
              )
            : [];
          out.set(`${key}:${part[j]}`, sets.length);
        });
      }
    }
    return out;
  }

  async pick(x: number, y: number): Promise<string | null> {
    const r = this.view.canvas.getBoundingClientRect();
    const mouse = new THREE.Vector2(r.left + x, r.top + y);
    let best: { key: string; d: number } | null = null;
    for (const { key, model } of this.models) {
      const hit = await model.raycast({ camera: this.view.camera, mouse, dom: this.view.canvas });
      if (hit && (!best || hit.distance < best.d)) best = { key: `${key}:${hit.localId}`, d: hit.distance };
    }
    return best?.key ?? null;
  }

  private async fitTo(box: THREE.Box3): Promise<void> {
    this.view.fitBox(box);
    await this.fragments.update(true);
  }

  async fit(): Promise<void> {
    const box = new THREE.Box3();
    for (const { model } of this.models) box.union(model.box);
    await this.fitTo(box);
    await this.settle();
  }

  orbit(angle: number): void {
    this.view.orbit(angle);
    void this.fragments.update();
    this.view.render();
  }

  wasmBytes(): number | null {
    return null; // web-ifc runs in the conversion worker; FragmentsModels has no WASM
  }

  async dispose(): Promise<void> {
    for (const { model } of this.models) this.view.scene.remove(model.object);
    await this.fragments.dispose();
    this.importer.terminate();
    this.models = [];
    this.view.dispose();
  }

  notes(): string[] {
    return [
      "parse = IFC → .frag conversion in a worker (IfcImporter, single-threaded web-ifc inside, default classes); geometry = loading the .frag until the view's tiles are in",
      "the .frag could be cached: a second opening of the same model costs only the geometry step",
      "federation: FragmentsModels.settings.autoCoordinate",
      "triangles and boxes per element from getItemsGeometry (the full detail level)",
    ];
  }
}
