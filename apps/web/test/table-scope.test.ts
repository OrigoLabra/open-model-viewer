/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The tables of all elements, the visible or the selected ones. The view is a stand-in that keeps what is hidden.
import { readFileSync } from "node:fs";
import { expandIndex } from "@open-model-viewer/core";
import type { NativeEngine, NativeModel } from "@open-model-viewer/desktop-bridge";
import { delimited, LABELS, totals } from "@open-model-viewer/takeoff";
import type { Viewer } from "@open-model-viewer/viewer";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
vi.stubEnv("DEV", false);

const { session } = await import("../src/session.ts");
const { setUi, ui } = await import("../src/store.ts");
vi.stubGlobal("window", { setTimeout: () => 0 });

const index = expandIndex(
  JSON.parse(
    readFileSync(new URL("../../../test-models/native-index/omv-index-features.json", import.meta.url), "utf8"),
  ),
);
const WALL = 100;
const SLAB = 110;
const DUCT = 160;
/** A stair without geometry, its two flights, and an element on another storey. */
const [STAIR, FLIGHT1, FLIGHT2] = [170, 171, 172];
const PROXY = 190;
const SPACE = 200;
const geometry = [SPACE, WALL, SLAB, DUCT, FLIGHT1, FLIGHT2, PROXY];
const click = { ctrlKey: false, metaKey: false, shiftKey: false };

function fakeViewer() {
  const all = new Set<number>();
  const off: Record<string, Set<number>> = { hidden: new Set(), class: new Set(), storey: new Set() };
  const faint = new Set<number>();
  const mark = (set: Set<number>, ids: Iterable<number>, on: boolean) => {
    for (const id of ids) if (all.has(id)) on ? set.add(id) : set.delete(id);
    if (set !== faint) v.onVisibility();
  };
  const v = {
    ready: Promise.resolve(),
    ofHiddenClasses: new Set<number>(),
    section: { clear: () => {} },
    measure: {},
    setTool: () => {},
    addTile: () => {
      for (const id of geometry) all.add(id);
    },
    removeModel: () => {
      for (const set of [all, ...Object.values(off), faint]) set.clear();
      v.onVisibility();
    },
    fit: async () => {},
    select: async () => {},
    setVisible: async (ids: Iterable<number>, on: boolean) => mark(off.hidden, ids, !on),
    setAside: (ids: Iterable<number>, on: boolean, why = "class") => mark(off[why], ids, on),
    setSeeThrough: (ids: Iterable<number>, on: boolean) => mark(faint, ids, on),
    isAside: (id: number, why?: string) => (why ? off[why].has(id) : off.class.has(id) || off.storey.has(id)),
    isSeeThrough: (id: number) => faint.has(id),
    isVisible: (id: number) => !Object.values(off).some((set) => set.has(id)),
    ids: () => [...all],
    has: (id: number) => all.has(id),
    onPick: (_id: number | null, _add: boolean) => {},
    onVisibility: () => {},
  };
  return v;
}

const engine: NativeEngine = {
  open: async () =>
    ({
      cached: false,
      async *stream() {
        yield { index: 0, buffer: new ArrayBuffer(64), origin: [0, 0, 0] };
      },
      index: async () => index,
      close: async () => {},
    }) as unknown as NativeModel,
  clearCache: async () => 0,
};

describe("the tables' elements", () => {
  let v: ReturnType<typeof fakeViewer>;
  const table = (id = "elements") => {
    const d = session.dataset(id);
    if (!d) throw new Error("No table");
    return d;
  };
  const view = (id?: string) => session.view(table(id));
  const ids = (id?: string) =>
    view(id)
      .rows.map((r) => r.id)
      .sort((a, b) => a - b);
  /** A row of the table, as a click on it. */
  const pickRow = (id: number, keys = click) =>
    session.pickRow("table", [{ key: `i:${id}`, depth: 0, open: false, own: [id], ids: () => [id] }], 0, keys, true);

  beforeEach(async () => {
    session.closeAll();
    setUi({ spaces: false, scope: "all", filters: {}, grouping: {}, columns: {}, tab: "elements" });
    v = fakeViewer();
    session.attach(v as unknown as Viewer);
    await session.openNative(
      engine,
      { id: 1, path: "/m/a.ifc", name: "a.ifc", size: 1, source: "dialog", add: false },
      false,
    );
  });

  it("are all of them at first, whatever is hidden or selected", () => {
    session.show([WALL], false);
    session.select({ ids: [SLAB] });
    expect(view().rows).toBe(table().rows);
    expect(ids("rooms")).toEqual([SPACE]);
  });

  describe("visible", () => {
    it("are those not hidden and on a shown storey, and follow at once", () => {
      session.setScope("visible");
      expect(ids()).toEqual([WALL, SLAB, DUCT, STAIR, FLIGHT1, FLIGHT2, PROXY]);
      session.show([WALL], false);
      expect(ids()).not.toContain(WALL);
      session.showStoreys(["Kellari"]);
      expect(ids()).toEqual([PROXY]);
      session.showStoreys(null);
      session.showAll();
      expect(ids()).toEqual([WALL, SLAB, DUCT, STAIR, FLIGHT1, FLIGHT2, PROXY]);
    });

    it("see-through ones are visible", () => {
      session.setScope("visible");
      const before = ids();
      session.select({ ids: [DUCT] });
      session.othersSeeThrough(true);
      expect(ids()).toEqual(before);
    });

    it("a whole without geometry is while a part of it is; an element without any is not", () => {
      session.setScope("visible");
      expect(v.has(STAIR)).toBe(false);
      session.show([FLIGHT1], false);
      expect(ids()).toContain(STAIR);
      session.show([FLIGHT2], false);
      expect(ids()).not.toContain(STAIR);
      expect(ids()).not.toContain(120); // a beam without geometry
    });

    it("the rooms are there when the spaces are", () => {
      session.setScope("visible");
      expect([ids("rooms"), session.whyEmpty(table("rooms"))]).toEqual([[], "spaces"]);
      session.setSpaces(true);
      expect(ids("rooms")).toEqual([SPACE]);
      session.show([SPACE], false);
      expect(session.whyEmpty(table("rooms"))).toBe("visible");
    });

    it("the view is the same object until its rows change", () => {
      session.setScope("visible");
      session.show([WALL], false);
      const before = view();
      session.setSpaces(true);
      expect(view()).toBe(before);
      session.show([SLAB], false);
      expect(view()).not.toBe(before);
    });
  });

  describe("selected", () => {
    it("are those selected in 3D or in the tree", () => {
      session.setScope("selected");
      expect([ids(), session.whyEmpty(table())]).toEqual([[], "selection"]);
      v.onPick(WALL, false);
      v.onPick(SLAB, true);
      expect(ids()).toEqual([WALL, SLAB]);
      session.select({ ids: [SPACE] });
      expect([ids(), session.whyEmpty(table()), ids("rooms")]).toEqual([[], "selected", [SPACE]]);
    });

    it("a click on a row leaves the other rows; the scope chosen again narrows to it", () => {
      session.select({ ids: [WALL, SLAB, DUCT] });
      session.setScope("selected");
      pickRow(SLAB);
      expect([ui().selection.ids, ids()]).toEqual([[SLAB], [WALL, SLAB, DUCT]]);
      pickRow(SLAB, { ...click, ctrlKey: true });
      expect([ui().selection.ids, ids()]).toEqual([[], [WALL, SLAB, DUCT]]);
      pickRow(DUCT);
      session.setScope("selected");
      expect(ids()).toEqual([DUCT]);
    });

    it("rows picked in the table of all are the selected ones", () => {
      pickRow(WALL);
      session.setScope("selected");
      expect(ids()).toEqual([WALL]);
    });

    it("no elements of a closed model", () => {
      session.select({ ids: [WALL] });
      session.setScope("selected");
      pickRow(WALL);
      session.closeModel(0);
      expect(ui().scopeIds).toEqual([]);
    });
  });

  it("filters, their value lists, sums and exports are of these elements", () => {
    session.select({ ids: [WALL, SLAB] });
    session.setScope("selected");
    const d = table();
    expect(session.rowsForFilter(d, "cls").map((r) => r.id)).toEqual([WALL, SLAB]);
    expect(totals(view().rows, view().cols).count).toBe(2);
    const all = d.rows.length;
    session.setFilter(d, "ifc", { values: ["IfcWall"] });
    expect(ids()).toEqual([WALL]);
    expect(delimited(view(), [], { key: null, dir: 1 }, ",", LABELS.en).split("\r\n")).toHaveLength(3);
    session.setFilter(d, "ifc", { values: ["IfcDoor"] });
    expect([ids(), session.whyEmpty(d)]).toEqual([[], "filters"]);
    // the rows themselves are the model's own: only which of them are shown changes
    session.clearFilters(d);
    expect(view().rows.every((r) => d.rows.includes(r))).toBe(true);
    session.setScope("all");
    expect(view().rows.length).toBe(all);
  });
});
