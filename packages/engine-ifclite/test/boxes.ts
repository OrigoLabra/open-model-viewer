/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// For tests and the takeoff oracle: the boxes around elements' geometry, meshed by the web app's engine in Node. Only
// the elements asked for are meshed, so that a large model's few are soon there.
import { readFileSync } from "node:fs";
import { GeometryProcessor } from "@ifc-lite/geometry";

export type Box = [number, number, number, number, number, number];

type Vec = { x: number; y: number; z: number };
interface PrePass {
  jobs?: Uint32Array;
  unitScale: number;
  [k: string]: unknown;
}
interface Meshes {
  length: number;
  get(i: number): { expressId: number; positions: Float32Array; origin?: ArrayLike<number>; free(): void } | undefined;
  free(): void;
}
/** GeometryProcessor's parts that its types keep to themselves. */
interface Inside {
  bridge: {
    getApi(): {
      buildPrePassOnce(bytes: Uint8Array): PrePass;
      processGeometryBatch(...args: unknown[]): Meshes;
      clearPrePassCache(): void;
    };
  };
  applyPrePassMetadata(p: PrePass, shared?: Vec): Vec & { needsShift: boolean };
}

async function init(): Promise<Inside> {
  // the engine fetches its WASM, which in Node is a file
  const web = globalThis.fetch;
  globalThis.fetch = async (url, o) =>
    String(url).startsWith("file:")
      ? new Response(readFileSync(new URL(String(url))), { headers: { "content-type": "application/wasm" } })
      : web(url, o);
  try {
    const p = new GeometryProcessor({ preferNative: false });
    await p.init();
    return p as unknown as Inside;
  } finally {
    globalThis.fetch = web;
  }
}

/** Jobs meshed at a time. */
const BATCH = 500;

/** Boxes of models' elements: those of one instance are in one frame, as the models open together are. */
export class Boxes {
  private ready: Promise<Inside> | undefined;
  private frame: Vec | undefined;

  /** Express id → box, of the elements that have geometry. */
  async of(bytes: Uint8Array, wanted: (id: number) => boolean): Promise<Map<number, Box>> {
    const p = await (this.ready ??= init());
    const api = p.bridge.getApi();
    const pre = api.buildPrePassOnce(bytes);
    const at = p.applyPrePassMetadata(pre, this.frame);
    this.frame ??= { x: at.x, y: at.y, z: at.z };
    const out = new Map<number, Box>();
    // a job: an element's id, and where in the file it begins and ends
    const jobs: number[] = [];
    for (let i = 0; i < (pre.jobs?.length ?? 0); i += 3) {
      const [id, from, to] = (pre.jobs as Uint32Array).subarray(i, i + 3);
      if (wanted(id)) jobs.push(id, from, to);
    }
    for (let i = 0; i < jobs.length; i += BATCH * 3) {
      const meshes = api.processGeometryBatch(
        bytes,
        new Uint32Array(jobs.slice(i, i + BATCH * 3)),
        pre.unitScale,
        ...[at.x, at.y, at.z, at.needsShift],
        ...[pre.voidKeys, pre.voidCounts, pre.voidValues, pre.styleIds, pre.styleColors, pre.planeAngleToRadians],
        ...[pre.materialElementIds, pre.materialColorCounts, pre.materialColors],
      );
      for (let k = 0; k < meshes.length; k++) {
        const m = meshes.get(k);
        if (!m) continue;
        const box = out.get(m.expressId) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        const origin = m.origin?.length === 3 ? m.origin : [0, 0, 0];
        const pos = m.positions;
        for (let v = 0; v < pos.length; v++) {
          const c = v % 3;
          const x = pos[v] + origin[c];
          if (x < box[c]) box[c] = x;
          if (x > box[c + 3]) box[c + 3] = x;
        }
        if (pos.length) out.set(m.expressId, box);
        m.free();
      }
      meshes.free();
    }
    api.clearPrePassCache();
    return out;
  }
}
