/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { chunkBytes, DEFAULT_VARIANT, frameCounts, gpuKind, parseVariant, variantLabel } from "../src/debug.ts";

describe("drawing variants", () => {
  it("default to how the view always draws", () => {
    expect(DEFAULT_VARIANT).toEqual({ renderer: "webgpu", material: "standard", antialias: true, maxPixelRatio: 2 });
    expect(parseVariant(undefined)).toEqual(DEFAULT_VARIANT);
    expect(parseVariant("nonsense")).toEqual(DEFAULT_VARIANT);
    expect(variantLabel(DEFAULT_VARIANT)).toBe("default");
  });

  it("take the known fields and ignore the rest", () => {
    const v = parseVariant({ renderer: "classic", material: "lambert", antialias: false, maxPixelRatio: 1, x: 3 });
    expect(v).toEqual({ renderer: "classic", material: "lambert", antialias: false, maxPixelRatio: 1 });
    expect(variantLabel(v)).toBe("classic+lambert+no-aa+pr1");
  });

  it("keep the default for invalid values", () => {
    const v = parseVariant({ renderer: "vulkan", material: 1, antialias: "no", maxPixelRatio: -2 });
    expect(v).toEqual(DEFAULT_VARIANT);
    expect(parseVariant({ maxPixelRatio: "1.5" }).maxPixelRatio).toBe(1.5);
  });

  it("hold WebGPURenderer to WebGL 2 on request", () => {
    expect(parseVariant({ renderer: "webgl2" }).renderer).toBe("webgl2");
    expect(variantLabel(parseVariant({ renderer: "webgl2" }))).toBe("webgl2");
  });
});

describe("GPU kind", () => {
  it("guesses integrated or discrete from the names", () => {
    expect(
      gpuKind("Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
    ).toBe("discrete");
    expect(gpuKind("nvidia", "", "ampere")).toBe("discrete");
    expect(gpuKind("ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe("discrete");
    expect(gpuKind("ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe("integrated");
    expect(gpuKind("ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe("integrated");
    expect(gpuKind("Apple Inc.", "Apple GPU")).toBe("integrated");
    expect(gpuKind("", "")).toBe("unknown");
  });
});

describe("frame counts", () => {
  it("read WebGPURenderer's and WebGLRenderer's info alike", () => {
    expect(frameCounts({ drawCalls: 12, triangles: 3000, frameCalls: 1 })).toEqual({ drawCalls: 12, triangles: 3000 });
    expect(frameCounts({ calls: 7, triangles: 90 })).toEqual({ drawCalls: 7, triangles: 90 });
    expect(frameCounts(undefined)).toEqual({ drawCalls: 0, triangles: 0 });
  });
});

describe("chunk bytes", () => {
  it("sum each array once", () => {
    const pos = new Float32Array(9);
    const ind = new Uint32Array(3);
    const shared = new Float32Array(9);
    const b = chunkBytes([
      { positions: pos, normals: shared, colors: shared, indices: ind },
      { positions: new Float32Array(3), indices: new Uint32Array(6), hidden: new Uint32Array(6) },
    ]);
    expect(b).toEqual({
      positions: 48,
      normals: 36,
      colors: 0,
      indices: 36,
      hiddenCopies: 24,
      instances: 0,
      total: 144,
    });
    // instanced meshes' matrices and colours count apart; a missing array counts nothing
    const i = chunkBytes([
      { instances: new Float32Array(16) },
      { instances: new Float32Array(3) },
      { instances: null },
    ]);
    expect(i.instances).toBe(76);
    expect(i.total).toBe(76);
  });
});
