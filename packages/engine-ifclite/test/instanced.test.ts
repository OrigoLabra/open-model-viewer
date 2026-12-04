/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// IFClite's instanced shards (IFC's frame, Z up) turned into the meshes' frame (Y up): an occurrence placed by the
// converted transform lands where the shard's own transform puts it, turned into Y up.
import { encodeInstancedShard } from "@ifc-lite/geometry";
import { describe, expect, it } from "vitest";
import { fromShard } from "../src/geometry.ts";

/** Z up → Y up. */
const yUp = (p: number[]) => [p[0], p[2], -p[1]];

/** A row-major 4 × 4 (or 3 × 4) applied to a point. */
const apply = (m: ArrayLike<number>, p: number[]) =>
  [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);

describe("fromShard", () => {
  // a turn of 90° about Z with a move, then a mirror in X: both kinds an IFC placement makes
  const turn = [0, -1, 0, 5, 1, 0, 0, 2, 0, 0, 1, 3, 0, 0, 0, 1];
  const mirror = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const template = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0.5]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    origin: [10, 20, 30] as const,
  };
  const shard = encodeInstancedShard(
    [template],
    [
      { templateIndex: 0, entityId: 7, color: [0.5, 0.25, 1, 1], transform: turn },
      { templateIndex: 0, entityId: 8, color: [1, 1, 1, 0.5], transform: mirror },
    ],
  );
  const [t] = fromShard(shard);

  it("keeps the template and its occurrences", () => {
    expect(t.indices).toEqual(template.indices);
    expect(t.occurrences.map((o) => o.expressId)).toEqual([7, 8]);
    expect(t.occurrences[0].color).toEqual([0.5, 0.25, 1, 1]);
    expect(t.occurrences[1].color[3]).toBe(0.5);
    expect(t.origin).toEqual(yUp([10, 20, 30]));
    expect(Array.from(t.normals.slice(0, 3))).toEqual(yUp([0, 0, 1]));
  });

  it("places every point where the shard's transform does, in Y up", () => {
    for (const [k, m] of [turn, mirror].entries()) {
      for (let v = 0; v < 3; v++) {
        const local = [0, 1, 2].map((c) => template.positions[v * 3 + c] + template.origin[c]);
        const want = yUp(apply(m, local));
        const point = [0, 1, 2].map((c) => t.positions[v * 3 + c] + t.origin[c]);
        const got = apply(t.occurrences[k].transform, point);
        for (let c = 0; c < 3; c++) expect(got[c]).toBeCloseTo(want[c], 5);
      }
    }
  });
});
