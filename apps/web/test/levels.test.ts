/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { storeyLevels } from "../src/levels.ts";

/** Elements by id: their storey's elevation, and the heights they reach from and to. */
type Elements = Record<number, { elevation?: number; from: number; to: number }>;
const levels = (storeys: Record<string, number[]>, els: Elements) =>
  storeyLevels(
    Object.entries(storeys).map(([key, ids]) => ({ key, ids })),
    (id) => els[id]?.elevation ?? null,
    (id) => (els[id] ? [els[id].from, els[id].to] : null),
  ).map(({ key, cut }) => [key, +cut.toFixed(3)]);

describe("the storeys' cuts", () => {
  it("are 1.2 m above the floor", () => {
    const els = {
      1: { elevation: 3, from: 3, to: 5.8 },
      2: { elevation: 0, from: 0, to: 2.8 },
      3: { elevation: 0, from: -0.4, to: 0 }, // the floor itself
    };
    expect(levels({ up: [1], down: [2, 3] }, els)).toEqual([
      ["up", 4.2],
      ["down", 1.2],
    ]);
  });

  it("are found from the elements when the elevations are not where they are", () => {
    const els = {
      1: { elevation: 0, from: 103, to: 106 },
      2: { elevation: 0, from: 100, to: 103 },
    };
    expect(levels({ up: [1], down: [2] }, els)).toEqual([
      ["up", 104.2],
      ["down", 101.2],
    ]);
    expect(levels({ only: [1] }, { 1: { from: 20, to: 23 } })).toEqual([["only", 21.2]]);
  });

  it("are half way to the next floor when a storey is low", () => {
    const els = {
      1: { elevation: 1.6, from: 1.6, to: 4 },
      2: { elevation: 0, from: 0, to: 1.6 },
    };
    expect(levels({ up: [1], crawl: [2] }, els)).toEqual([
      ["up", 2.8],
      ["crawl", 0.8],
    ]);
  });

  it("are not asked of two models' floors of one storey that are a little apart", () => {
    const els = {
      1: { elevation: 0.1, from: 0.1, to: 3 },
      2: { elevation: 0, from: 0, to: 3 },
    };
    expect(levels({ architect: [1], structure: [2] }, els)).toEqual([
      ["architect", 1.3],
      ["structure", 1.2],
    ]);
  });

  it("leave out a storey without geometry, and what is on no storey", () => {
    expect(levels({ empty: [1], "": [2] }, { 2: { from: 0, to: 1 } })).toEqual([]);
  });
});
