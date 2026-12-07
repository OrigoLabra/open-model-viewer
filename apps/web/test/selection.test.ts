/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Picking rows with the mouse: one, Ctrl/Cmd, Shift, and the eye of one of several.
import { describe, expect, it } from "vitest";
import { eyeIds, type Keys, marker, type PickRow, pickRow, type Selected } from "../src/selection.ts";

const NONE: Keys = { ctrlKey: false, metaKey: false, shiftKey: false };
const CTRL = { ...NONE, ctrlKey: true };
const CMD = { ...NONE, metaKey: true };
const SHIFT = { ...NONE, shiftKey: true };

const item = (id: number, depth = 1): PickRow => ({ key: `e${id}`, depth, open: false, own: [id], ids: () => [id] });
const group = (key: string, ids: number[], open: boolean, depth = 0): PickRow => ({
  key,
  depth,
  open,
  own: [],
  ids: () => ids,
});

// walls (open): 1 2 3 · doors (folded): 4 5 · pipes (open): 6 7
const ROWS = [
  group("walls", [1, 2, 3], true),
  item(1),
  item(2),
  item(3),
  group("doors", [4, 5], false),
  group("pipes", [6, 7], true),
  item(6),
  item(7),
];

/** Clicks on rows (by key) one after the other, from `sel`. */
function click(sel: Selected, ...clicks: [string, Keys][]): Selected {
  for (const [key, keys] of clicks)
    sel = pickRow(
      "l",
      ROWS,
      ROWS.findIndex((r) => r.key === key),
      keys,
      sel,
    );
  return sel;
}
const EMPTY: Selected = { ids: [] };
const marked = (sel: Selected, list = "l") => ROWS.filter(marker(list, sel)).map((r) => r.key);
const ids = (sel: Selected) => [...sel.ids].sort((a, b) => a - b);

describe("one row", () => {
  it("a plain click selects it alone", () => {
    const s = click(EMPTY, ["e1", NONE], ["e2", NONE]);
    expect(ids(s)).toEqual([2]);
    expect(marked(s)).toEqual(["e2"]);
  });
  it("a group brings all its elements; only its own row is marked", () => {
    const s = click(EMPTY, ["walls", NONE]);
    expect(ids(s)).toEqual([1, 2, 3]);
    expect(marked(s)).toEqual(["walls"]);
  });
});

describe("Ctrl/Cmd", () => {
  it("adds and removes one, elements and groups alike", () => {
    let s = click(EMPTY, ["e1", NONE], ["e3", CTRL], ["doors", CMD]);
    expect(ids(s)).toEqual([1, 3, 4, 5]);
    expect(marked(s)).toEqual(["e1", "e3", "doors"]);
    s = click(s, ["doors", CTRL], ["e1", CMD]);
    expect(ids(s)).toEqual([3]);
    expect(marked(s)).toEqual(["e3"]);
  });
  it("takes an element out of a picked group: the rest stay selected, by themselves", () => {
    const s = click(EMPTY, ["walls", NONE], ["e2", CTRL]);
    expect(ids(s)).toEqual([1, 3]);
    expect(marked(s)).toEqual(["e1", "e3"]);
  });
  it("adds to a selection made elsewhere", () => {
    const s = click({ ids: [7] }, ["e1", CTRL]);
    expect(ids(s)).toEqual([1, 7]);
    expect(marked(s)).toEqual(["e1", "e7"]);
  });
});

describe("Shift", () => {
  it("selects from the anchor to the clicked row, either way, in place of the selection", () => {
    for (const s of [click(EMPTY, ["e1", NONE], ["e3", SHIFT]), click(EMPTY, ["e3", NONE], ["e1", SHIFT])]) {
      expect(ids(s)).toEqual([1, 2, 3]);
      expect(marked(s)).toEqual(["e1", "e2", "e3"]);
    }
  });
  it("keeps the anchor from one Shift click to the next", () => {
    const s = click(EMPTY, ["e2", NONE], ["doors", SHIFT], ["e1", SHIFT]);
    expect(ids(s)).toEqual([1, 2]);
  });
  it("a Ctrl click moves the anchor", () => {
    const s = click(EMPTY, ["e1", NONE], ["e3", CTRL], ["doors", SHIFT]);
    expect(ids(s)).toEqual([3, 4, 5]);
  });
  it("group rows in the range are taken whole, folded or open", () => {
    const s = click(EMPTY, ["walls", NONE], ["e7", SHIFT]);
    expect(ids(s)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(marked(s)).toEqual(ROWS.map((r) => r.key));
  });
  it("an open group the range ends inside of brings only its rows in the range", () => {
    const s = click(EMPTY, ["doors", NONE], ["e6", SHIFT]);
    expect(ids(s)).toEqual([4, 5, 6]);
    expect(marked(s)).toEqual(["doors", "e6"]);
    // from the group's own row too
    expect(ids(click(EMPTY, ["walls", NONE], ["e2", SHIFT]))).toEqual([1, 2]);
  });
  it("without an anchor in this list it is a plain click", () => {
    expect(ids(click(EMPTY, ["e3", SHIFT]))).toEqual([3]);
    expect(ids(click({ ids: [7], pick: { list: "other", anchor: "e1", rows: new Map() } }, ["e3", SHIFT]))).toEqual([
      3,
    ]);
    expect(ids(click({ ids: [9], pick: { list: "l", anchor: "gone", rows: new Map() } }, ["e3", SHIFT]))).toEqual([3]);
  });
  it("with Ctrl the range is added", () => {
    const s = click(EMPTY, ["e7", NONE], ["e1", CTRL], ["e2", { ...SHIFT, ctrlKey: true }]);
    expect(ids(s)).toEqual([1, 2, 7]);
    expect(marked(s)).toEqual(["e1", "e2", "e7"]);
  });
});

describe("marks", () => {
  it("a selection made elsewhere marks its elements' rows, a merged row by any of its items", () => {
    expect(marked({ ids: [2, 6] })).toEqual(["e2", "e6"]);
    const merged: PickRow = { key: "m", depth: 0, open: false, own: [1, 2], ids: () => [1, 2] };
    expect(marker("l", { ids: [2] })(merged)).toBe(true);
    expect(marker("l", { ids: [3] })(merged)).toBe(false);
  });
  it("rows picked in one list are only elements in another", () => {
    const s = click(EMPTY, ["walls", NONE]);
    expect(marked(s, "other")).toEqual(["e1", "e2", "e3"]);
  });
});

describe("the eye", () => {
  const eye = (key: string, s: Selected) => [...eyeIds("l", ROWS.find((r) => r.key === key) as PickRow, s)].sort();
  it("of one of several selected rows is the whole selection's", () => {
    const s = click(EMPTY, ["e1", NONE], ["doors", CTRL]);
    expect(eye("doors", s)).toEqual([1, 4, 5]);
    expect(eye("e1", s)).toEqual([1, 4, 5]);
  });
  it("of a row not selected is its own", () => {
    const s = click(EMPTY, ["e1", NONE], ["doors", CTRL]);
    expect(eye("e2", s)).toEqual([2]);
    expect(eye("pipes", s)).toEqual([6, 7]);
  });
  it("of an element under a picked group is its own", () => {
    expect(eye("e2", click(EMPTY, ["walls", NONE]))).toEqual([2]);
  });
});

it("a range over 100 000 elements takes no time to speak of", () => {
  const n = 100_000;
  const all = Array.from({ length: n }, (_, i) => i + 1);
  const rows = [group("top", all, true), ...all.map((id) => item(id))];
  const t0 = performance.now();
  let s: Selected = pickRow("l", rows, 0, NONE, EMPTY);
  s = pickRow("l", rows, n, SHIFT, s);
  s = pickRow("l", rows, n / 2, CTRL, s);
  const m = marker("l", s);
  const marks = rows.filter(m).length;
  expect(performance.now() - t0).toBeLessThan(3000);
  expect(s.ids.length).toBe(n - 1);
  expect(marks).toBe(n - 1);
});
