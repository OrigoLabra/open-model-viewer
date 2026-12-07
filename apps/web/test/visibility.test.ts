/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Visibility in the session: the spaces' switch, show all, the others see-through. The view is a stand-in that keeps the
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
const geometry = [space, wall1, wall2, pipe];
/** A space of a later model, in slot `s`. */
const inSlot = (s: number, id: number) => globalId(s, id);

function fakeViewer() {
  const all = new Set<number>();
  const hidden = new Set<number>();
  const aside = new Set<number>();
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
      for (const id of geometry.map((g) => inSlot(slot, g))) for (const s of [all, hidden, aside, faint]) s.delete(id);
    },
    fit: async () => {},
    select: async () => {},
    setVisible: async (ids: Iterable<number>, on: boolean) => mark(hidden)(ids, !on),
    setAside: mark(aside),
    setSeeThrough: mark(faint),
    isAside: (id: number) => aside.has(id),
    isSeeThrough: (id: number) => faint.has(id),
    isVisible: (id: number) => !hidden.has(id) && !aside.has(id),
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

describe("visibility", () => {
  let v: ReturnType<typeof fakeViewer>;
  const open = (name: string, add = false) =>
    session.openNative(engine, { id: 1, path: `/m/${name}`, name, size: 1, source: "dialog", add }, add);
  const visible = () => v.ids().filter((id) => v.isVisible(id));
  const faint = () => v.ids().filter((id) => v.isSeeThrough(id));
  const pick = (id: number | null) => v.onPick(id, false);

  beforeEach(async () => {
    session.closeAll();
    setUi({ spaces: false, seeThrough: false, toast: null });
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

    it("the class list's box is the same switch", () => {
      session.showClasses([SPACE, "IfcWall"], false);
      expect([ui().spaces, visible()]).toEqual([false, [pipe]]);
      session.showClasses([SPACE, "IfcWall"], true);
      expect([ui().spaces, visible()]).toEqual([true, geometry]);
      session.showClasses([SPACE], false);
      session.setSpaces(true);
      expect(visible()).toEqual(geometry);
    });
  });

  describe("show all", () => {
    it("leaves the spaces as the switch says", () => {
      session.show([wall1, pipe], false);
      session.showAll();
      expect(visible()).toEqual([wall1, wall2, pipe]);
      session.setSpaces(true);
      session.show(geometry, false);
      session.showAll();
      expect(visible()).toEqual(geometry);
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
      expect([session.setSeeThrough(true), ui().seeThrough, faint()]).toEqual([false, false, []]);
    });

    it("leaves the selection solid, and all again when it goes off", () => {
      session.select({ ids: [pipe] });
      expect(session.setSeeThrough(true)).toBe(true);
      expect(faint()).toEqual([space, wall1, wall2]);
      session.setSeeThrough(false);
      expect([ui().seeThrough, faint()]).toEqual([false, []]);
    });

    it("follows what is selected in the lists; a click in 3D and an empty selection leave it", () => {
      session.select({ ids: [wall1, wall2] });
      session.setSeeThrough(true);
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
      session.setSeeThrough(true);
      await open("b.ifc", true);
      expect(faint()).toEqual([space, wall1, wall2, ...geometry.map((id) => inSlot(1, id))]);
      session.closeModel(0);
      expect([ui().seeThrough, faint(), v.seeThroughNew]).toEqual([false, [], false]);
    });
  });
});
