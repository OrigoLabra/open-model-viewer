/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The classic THREE.WebGLRenderer for the view, a benchmark variant only (`ViewerDebug.classicRenderer`): a separate
// entry point (@open-model-viewer/viewer/classic), so the view's own bundle never carries it. three's builds share
// their core, so the scene, its meshes and materials draw in either renderer.
import { WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";

/** A WebGLRenderer that answers what the view asks of a WebGPURenderer (`init()`, `backend`). */
export function classicRenderer(opts: { antialias: boolean; alpha: boolean }): WebGPURenderer {
  const r = new WebGLRenderer({ antialias: opts.antialias, alpha: opts.alpha });
  return Object.assign(r, {
    // `get` answers "no GPU buffer yet" for every attribute: the view then keeps its normal and colour arrays (it lets
    // them go only once three's WebGPURenderer reports them uploaded), so this variant's page memory is not comparable
    backend: { isWebGPUBackend: false, gl: r.getContext(), get: () => ({}) },
    init: async () => r,
  }) as unknown as WebGPURenderer;
}
