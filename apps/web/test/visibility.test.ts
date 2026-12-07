/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Visibility in the session: the spaces' switch, show all, see-through, storeys. The view is a stand-in that keeps the
// same sets as the real one (no GPU here).
import { readFileSync } from "node:fs";
import { expandIndex, globalId } from "@open-model-viewer/core";
import type { NativeEngine, NativeModel } from "@open-model-viewer/desktop-bridge";
import type { Viewer } from "@open-model-viewer/viewer";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
vi.stubEnv("DEV", false);

const { session, SPACE } = await import("../src/session.ts");
const { setUi, ui } = await import("../src/store.ts");
vi.stubGlobal("window", { setTimeout: () => 0 });

const index = expandIndex(
  JSON.parse(readFileSync(new URL("../../../test-models/native-index/omv-sample.json", import.meta.url), "utf8")),
);
const of = (cls: string) => index.elements.filter((e) => e.cls === cls).map((e) => e.id);
const [space] = of(SPACE);
const [wall1, wall2] = of("IfcWall");
const [pipe] = of("IfcPipeSegment");
/** The sample's upper storey. */
const UP = 52;
const geometry = [space, wall1, wall2, pipe];
/** A space of a later model, in slot `s`. */
const inSlot = (s: number, id: number) => globalId(s, id);

function fakeViewer() {
  const all = new Set<number>();
  const hidden = new Set<number>();
  const aside: Record<string, Set<number>> = { class: new Set(), storey: new Set() };
  const faint = new Set<number>();
  const mark = (set: Set<number>) => (ids: Iterable<number>, on: boolean) => {
    for (const id of ids) if (all.has(id)) on ? set.add(id) : set.delete(id);
  };
  const v = {
    ready: Promise.resolve(),
    asideNew: true,
    seeThroughNew: false,
    ofHiddenClasses: new Set<number>(),
    // the native engine's tiles do not tell the classes
    addTile: (slot: number) => {
      for (const id of geometry.map((g) => inSlot(slot, g))) {
        all.add(id);
        if (v.seeThroughNew) faint.add(id);
      }
    },
    removeModel: (slot: number) => {
      for (const id of geometry.map((g) => inSlot(slot, g)))
        for (const s of [all, hidden, ...Object.values(aside), faint]) s.delete(id);
    },
    fit: async () => {},
    select: async () => {},
    setVisible: async (ids: Iterable<number>, on: boolean) => mark(hidden)(ids, !on),
    setAside: (ids: Iterable<number>, on: boolean, why = "class") => mark(aside[why])(ids, on),
    setSeeThrough: mark(faint),
    isAside: (id: number, why?: string) => (why ? aside[why].has(id) : Object.values(aside).some((set) => set.has(id))),
    isSeeThrough: (id: number) => faint.has(id),
    isVisible: (id: number) => !hidden.has(id) && !v.isAside(id),
    ids: () => [...all],
    has: (id: number) => all.has(id),
    onPick: (_id: number | null, _add: boolean) => {},
    onVisibility: () => {},
    section: { planes: [] as object[], editing: false, onChange: () => {}, clear: vi.fn() },
    measure: { editing: false, points: 0, result: null, onChange: () => {}, click: vi.fn() },
    setTool: vi.fn(),
  };
  return v;
}

/** The models' index as opened (its ids are the fake view's). */
let opened = index;
const engine: NativeEngine = {
  open: async () =>
    ({
      cached: false,
      async *stream() {
        yield { index: 0, buffer: new ArrayBuffer(64), origin: [0, 0, 0] };
      },
      index: async () => opened,
      close: async () => {},
    }) as unknown as NativeModel,
  clearCache: async () => 0,
};

describe("visibility", () => {
  let v: ReturnType<typeof fakeViewer>;
  const open = (name: string, add = false) =>
    session.openNative(engine, { id: 1, path: `/m/${name}`, name, size: 1, source: "dialog", add }, add);
  const visible = () => v.ids().filter((id) => v.isVisible(id));
  const faint = () => v.ids().filter((id) => v.isSeeThrough(id));
  const pick = (id: number | null) => v.onPick(id, false);

  beforeEach(async () => {
    session.closeAll();
    opened = index;
    setUi({ spaces: false, toast: null });
    v = fakeViewer();
    session.attach(v as unknown as Viewer);
    await open("a.ifc");
  });

  describe("spaces", () => {
    it("are off at first, also where the geometry does not tell its class, and go on and off", () => {
      expect(visible()).toEqual([wall1, wall2, pipe]);
      session.setSpaces(true);
      expect(visible()).toEqual(geometry);
      expect(v.asideNew).toBe(false);
      session.setSpaces(false);
      expect(visible()).toEqual([wall1, wall2, pipe]);
    });

    it("leave what is hidden hidden, a space too", () => {
      session.show([wall1], false);
      session.setSpaces(true);
      session.show([space], false);
      session.setSpaces(false);
      session.setSpaces(true);
      expect(visible()).toEqual([wall2, pipe]);
    });

    it("of a model added later are as the switch says", async () => {
      await open("b.ifc", true);
      expect(v.isVisible(inSlot(1, space))).toBe(false);
      session.setSpaces(true);
      await open("c.ifc", true);
      expect([0, 1, 2].map((s) => v.isVisible(inSlot(s, space)))).toEqual([true, true, true]);
    });

    it("the eye of a row of all of them is the same switch, and of a storey's row it is not", () => {
      const row = (key: string, ...ids: number[]) => ({ key, depth: 0, open: false, own: [], ids: () => ids });
      const [spaces, walls] = [row("spaces", space), row("walls", wall1, wall2)];
      session.toggleRow("l", spaces);
      expect([ui().spaces, visible()]).toEqual([true, geometry]);
      session.toggleRow("l", spaces);
      expect([ui().spaces, visible()]).toEqual([false, [wall1, wall2, pipe]]);
      const storey = row("storey", ...geometry);
      session.toggleRow("l", storey);
      session.toggleRow("l", storey);
      expect([ui().spaces, visible()]).toEqual([false, [wall1, wall2, pipe]]);
      // together with another row
      session.pickRow("l", [spaces, walls], 0, { ctrlKey: false, metaKey: false, shiftKey: false });
      session.pickRow("l", [spaces, walls], 1, { ctrlKey: false, metaKey: false, shiftKey: true });
      session.toggleRow("l", walls);
      expect([ui().spaces, visible()]).toEqual([false, [pipe]]);
      session.toggleRow("l", walls);
      expect([ui().spaces, visible()]).toEqual([true, geometry]);
      session.select({ ids: [] });
    });

    it("a class shown or hidden as a whole is the same switch", () => {
      session.showClasses([SPACE, "IfcWall"], false);
      expect([ui().spaces, visible()]).toEqual([false, [pipe]]);
      session.showClasses([SPACE, "IfcWall"], true);
      expect([ui().spaces, visible()]).toEqual([true, geometry]);
      session.showClasses([SPACE], false);
      session.setSpaces(true);
      expect(visible()).toEqual(geometry);
    });
  });

  describe("the section tool", () => {
    it("has the view's clicks while it is on, and leaves its cut when it is left", () => {
      session.setTool("section");
      expect([ui().tool, v.section.editing, v.setTool.mock.lastCall?.[0] != null]).toEqual(["section", true, true]);
      v.section.planes = [{}];
      v.section.onChange();
      v.section.clear.mockClear();
      session.setTool(null);
      expect([ui().tool, v.section.editing, v.setTool.mock.lastCall?.[0]]).toEqual([null, false, null]);
      expect(ui().cuts).toBe(1);
      expect(v.section.clear).not.toHaveBeenCalled();
    });

    it("goes off and its cut with it when the last model is closed", () => {
      session.setTool("section");
      v.section.clear.mockClear();
      session.closeAll();
      expect(ui().tool).toBeNull();
      expect(v.section.clear).toHaveBeenCalled();
    });

    it("leaves what is visible as it is", () => {
      const before = visible();
      v.section.planes = [{}];
      v.section.onChange();
      expect(visible()).toEqual(before);
    });
  });

  describe("the measuring tool", () => {
    it("takes turns with the section tool", () => {
      session.setTool("section");
      session.setTool("measure");
      expect([ui().tool, v.section.editing, v.measure.editing]).toEqual(["measure", false, true]);
      v.setTool.mock.lastCall?.[0]?.click(null);
      expect(v.measure.click).toHaveBeenCalledOnce();
      session.setTool(null);
      expect([ui().tool, v.measure.editing, v.setTool.mock.lastCall?.[0]]).toEqual([null, false, null]);
    });
  });

  describe("show all", () => {
    it("removes the section cut", () => {
      v.section.clear.mockClear();
      session.showAll();
      expect(v.section.clear).toHaveBeenCalledOnce();
    });

    it("leaves the spaces as the switch says", () => {
      session.show([wall1, pipe], false);
      session.showAll();
      expect(visible()).toEqual([wall1, wall2, pipe]);
      session.setSpaces(true);
      session.show(geometry, false);
      session.showAll();
      expect(visible()).toEqual(geometry);
    });

    it("makes everything solid and shows all storeys", () => {
      session.select({ ids: [pipe] });
      session.othersSeeThrough(true);
      session.showAll();
      expect([ui().seeThrough, faint(), v.seeThroughNew]).toEqual(["none", [], false]);
      session.toggleSelectionSeeThrough();
      session.showAll();
      expect([ui().seeThrough, faint()]).toEqual(["none", []]);
    });

    it("sets a space shown by itself aside again", async () => {
      session.select({ ids: [space] });
      await session.isolate();
      expect(visible()).toEqual([space]);
      session.showAll();
      expect(visible()).toEqual([wall1, wall2, pipe]);
    });
  });

  describe("an eye", () => {
    const row = (ids: number[]) => ({ key: "r", depth: 0, open: false, own: [], ids: () => ids });

    it("of a storey or a model does not bring the spaces along while they are off", () => {
      expect(session.visState(geometry)).toBe("on");
      session.toggleRow("tree", row(geometry));
      expect([session.visState(geometry), visible()]).toEqual(["off", []]);
      session.toggleRow("tree", row(geometry));
      expect(visible()).toEqual([wall1, wall2, pipe]);
    });

    it("of a space itself shows it", () => {
      expect(session.visState([space])).toBe("off");
      session.toggleRow("tree", row([space]));
      expect(visible()).toEqual(geometry);
    });
  });

  describe("the others see-through", () => {
    it("does not go on with nothing selected", () => {
      expect([session.othersSeeThrough(true), ui().seeThrough, faint()]).toEqual([false, "none", []]);
    });

    it("leaves the selection solid, and all again when it goes off", () => {
      session.select({ ids: [pipe] });
      expect(session.othersSeeThrough(true)).toBe(true);
      expect(faint()).toEqual([space, wall1, wall2]);
      session.othersSeeThrough(false);
      expect([ui().seeThrough, faint()]).toEqual(["none", []]);
    });

    it("follows what is selected in the lists; a click in 3D and an empty selection leave it", () => {
      session.select({ ids: [wall1, wall2] });
      session.othersSeeThrough(true);
      pick(wall1);
      expect([ui().selection.ids, faint()]).toEqual([[wall1], [space, pipe]]);
      pick(null);
      session.select({ ids: [] });
      expect(faint()).toEqual([space, pipe]);
      session.select({ ids: [pipe] });
      expect(faint()).toEqual([space, wall1, wall2]);
    });

    it("takes in a model added while it is on, and ends when the solid elements' model is closed", async () => {
      session.select({ ids: [pipe] });
      session.othersSeeThrough(true);
      await open("b.ifc", true);
      expect(faint()).toEqual([space, wall1, wall2, ...geometry.map((id) => inSlot(1, id))]);
      session.closeModel(0);
      expect([ui().seeThrough, faint(), v.seeThroughNew]).toEqual(["none", [], false]);
    });
  });

  describe("a row's see-through button", () => {
    const row = (ids: number[], key = "r") => ({ key, depth: 0, open: false, own: [], ids: () => ids });
    const press = (ids: number[]) => session.toggleRowSeeThrough("tree", row(ids));

    it("makes the row see-through and solid again, one row after another", () => {
      expect(session.solidState([wall1, wall2])).toBe("on");
      press([wall1]);
      expect([faint(), ui().seeThrough, session.solidState([wall1])]).toEqual([[wall1], "some", "off"]);
      press([pipe]);
      press([wall1]);
      expect([faint(), session.solidState([wall1])]).toEqual([[pipe], "on"]);
      press([pipe]);
      expect([faint(), ui().seeThrough]).toEqual([[], "none"]);
    });

    it("of a row that is partly see-through makes all of it so; the top row switches everything", () => {
      press([wall1]);
      expect(session.solidState([wall1, wall2])).toBe("mixed");
      press([wall1, wall2]);
      expect(faint()).toEqual([wall1, wall2]);
      for (const all of [geometry, []]) {
        press(geometry);
        expect(faint()).toEqual(all);
      }
    });

    it("switches the whole selection when the row is one of the selected, as the eye does", () => {
      const rows = [row([wall1], "a"), row([wall2], "b"), row([pipe], "c")];
      const keys = { ctrlKey: true, metaKey: false, shiftKey: false };
      session.pickRow("tree", rows, 0, { ...keys, ctrlKey: false });
      session.pickRow("tree", rows, 1, keys);
      session.toggleRowSeeThrough("tree", rows[2]);
      expect(faint()).toEqual([pipe]);
      session.toggleRowSeeThrough("tree", rows[1]);
      expect(faint()).toEqual([wall1, wall2, pipe]);
      session.toggleRowSeeThrough("tree", rows[0]);
      expect(faint()).toEqual([pipe]);
    });

    it("hides nothing, and what has no geometry has no state", () => {
      const before = visible();
      press(geometry);
      expect([visible(), session.solidState([UP]), session.solidState([])]).toEqual([before, "none", "none"]);
    });

    it("leaves a model opened later solid", async () => {
      press(geometry);
      await open("b.ifc", true);
      expect(faint()).toEqual(geometry);
    });

    it("while the others are see-through changes only the row, and ends following the selection", async () => {
      session.select({ ids: [pipe] });
      session.othersSeeThrough(true);
      press([wall1]);
      expect([faint(), ui().seeThrough]).toEqual([[space, wall2], "some"]);
      session.select({ ids: [wall2] });
      await open("b.ifc", true);
      expect(faint()).toEqual([space, wall2]);
      // a row without geometry changes nothing
      session.othersSeeThrough(true);
      session.seeThrough([UP], true);
      expect(ui().seeThrough).toBe("others");
    });
  });

  describe("the selection's see-through button", () => {
    it("makes it see-through, and solid again when all of it is see-through", () => {
      session.select({ ids: [wall1] });
      session.toggleSelectionSeeThrough();
      expect([ui().seeThrough, faint()]).toEqual(["some", [wall1]]);
      session.select({ ids: [wall1, wall2] });
      session.toggleSelectionSeeThrough();
      expect(faint()).toEqual([wall1, wall2]);
      session.toggleSelectionSeeThrough();
      expect([ui().seeThrough, faint()]).toEqual(["none", []]);
    });

    it("ends when the last such element's model is closed", async () => {
      await open("b.ifc", true);
      session.select({ ids: [inSlot(1, wall1)] });
      session.toggleSelectionSeeThrough();
      session.closeModel(0);
      expect(ui().seeThrough).toBe("some");
      await open("c.ifc", true);
      session.closeModel(1);
      expect(ui().seeThrough).toBe("none");
    });
  });

  describe("storeys", () => {
    const click = { ctrlKey: false, metaKey: false, shiftKey: false };
    const at = (key: string) => session.storeys.findIndex((s) => s.key === key);
    const storeys = () => session.storeys.map((s) => s.key);

    // wall 2 upstairs, the pipe without a storey
    beforeEach(async () => {
      const storey = (id: number, st: number | null) => (id === wall2 ? UP : id === pipe ? null : st);
      opened = { ...index, elements: index.elements.map((e) => ({ ...e, storey: storey(e.id, e.storey) })) };
      await open("s.ifc");
    });

    it("are listed from the top down, the elements without one last; models' storeys of a name are one", async () => {
      expect(storeys()).toEqual(["2. krs", "1. krs", ""]);
      await open("b.ifc", true);
      expect(storeys()).toEqual(["2. krs", "1. krs", ""]);
      session.pickStorey(0, click);
      expect(visible()).toEqual([wall2, inSlot(1, wall2)]);
    });

    it("a click shows one, Ctrl or Cmd and Shift several, and all again", () => {
      session.pickStorey(at("1. krs"), click);
      expect([ui().storeys?.keys, visible()]).toEqual([["1. krs"], [wall1]]);
      session.pickStorey(at(""), { ...click, ctrlKey: true });
      expect([ui().storeys?.keys, visible()]).toEqual([
        ["1. krs", ""],
        [wall1, pipe],
      ]);
      session.pickStorey(at("2. krs"), click);
      session.pickStorey(at(""), { ...click, shiftKey: true });
      expect([ui().storeys?.keys.length, visible()]).toEqual([3, [wall1, wall2, pipe]]);
      session.pickStorey(at("1. krs"), { ...click, metaKey: true });
      expect(visible()).toEqual([wall2, pipe]);
      session.showStoreys(null);
      expect([ui().storeys, visible()]).toEqual([null, [wall1, wall2, pipe]]);
      // the last one taken out: all of them
      session.pickStorey(0, click);
      session.pickStorey(0, { ...click, ctrlKey: true });
      expect([ui().storeys, visible()]).toEqual([null, [wall1, wall2, pipe]]);
    });

    it("leave what is hidden hidden, and the spaces as their switch says", () => {
      session.show([wall1], false);
      session.showStoreys(["1. krs"]);
      expect(visible()).toEqual([]);
      session.setSpaces(true);
      expect(visible()).toEqual([space]);
      session.showStoreys(["2. krs"]);
      expect(visible()).toEqual([wall2]);
      session.setSpaces(false);
      session.showStoreys(null);
      expect(visible()).toEqual([wall2, pipe]);
      session.showStoreys(["1. krs"]);
      session.showAll();
      expect([ui().storeys, visible()]).toEqual([null, [wall1, wall2, pipe]]);
    });

    it("an eye of elements that are on no shown storey shows them, one of others too leaves them", async () => {
      const row = (ids: number[]) => ({ key: "r", depth: 0, open: false, own: [], ids: () => ids });
      session.showStoreys(["1. krs"]);
      expect([session.visState([wall1, wall2]), session.visState([wall2])]).toEqual(["on", "off"]);
      session.toggleRow("tree", row([wall1, wall2]));
      session.toggleRow("tree", row([wall1, wall2]));
      expect(visible()).toEqual([wall1]);
      session.toggleRow("tree", row([wall2]));
      expect(visible()).toEqual([wall1, wall2]);
      session.showStoreys(["1. krs"]);
      session.select({ ids: [wall1, pipe] });
      await session.isolate();
      expect(visible()).toEqual([wall1, pipe]);
    });

    it("hold for a model added, and end with the last model that has one of those shown", async () => {
      session.showStoreys(["2. krs"]);
      await open("b.ifc", true);
      expect(visible()).toEqual([wall2, inSlot(1, wall2)]);
      opened = index; // everything on the first storey
      await open("c.ifc", true);
      session.closeModel(0);
      expect(visible()).toEqual([inSlot(1, wall2)]);
      session.closeModel(1);
      expect([ui().storeys, visible()]).toEqual([null, [wall1, wall2, pipe].map((id) => inSlot(2, id))]);
      session.showStoreys(["1. krs"]);
      session.closeAll();
      expect(ui().storeys).toBe(null);
    });
  });
});
