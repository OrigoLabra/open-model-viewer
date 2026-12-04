/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { DEFAULT_VARIANT } from "@open-model-viewer/viewer";
import { describe, expect, it } from "vitest";
import { BENCH_DEFAULTS, frameStats, parseBenchOptions } from "../src/bench-options.ts";

describe("3D view benchmark options", () => {
  it("default when missing or broken", () => {
    for (const raw of [null, "", "{not json", "42"]) {
      expect(parseBenchOptions(raw)).toEqual({ ...BENCH_DEFAULTS, variant: DEFAULT_VARIANT });
    }
  });

  it("take valid numbers and a variant", () => {
    const o = parseBenchOptions(JSON.stringify({ turnSeconds: 3, costFrames: -1, variant: { material: "lambert" } }));
    expect(o.turnSeconds).toBe(3);
    expect(o.costFrames).toBe(BENCH_DEFAULTS.costFrames);
    expect(o.variant).toEqual({ ...DEFAULT_VARIANT, material: "lambert" });
  });
});

describe("frame statistics", () => {
  it("give the mean, median, 95th percentile and worst frame", () => {
    const ms = Array.from({ length: 100 }, (_, i) => (i < 95 ? 10 : 100));
    const s = frameStats(ms);
    expect(s.frames).toBe(100);
    expect(s.meanMs).toBeCloseTo(14.5);
    expect(s.p50Ms).toBe(10);
    expect(s.p95Ms).toBe(100);
    expect(s.maxMs).toBe(100);
    expect(s.fps).toBeCloseTo(1000 / 14.5);
  });

  it("are empty without frames", () => {
    expect(frameStats([]).frames).toBe(0);
    expect(frameStats([]).meanMs).toBeNaN();
  });
});
