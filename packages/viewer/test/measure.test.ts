/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Box3, BoxGeometry, Matrix4, PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { type RayElement, type RayHit, raycastElements } from "../src/camera.ts";
import { distances, Measure, type MeasureView } from "../src/measure.ts";
import { Snapper } from "../src/measure-snap.ts";
import type { CutMesh, CutPlane } from "../src/section-math.ts";

/** Equal to a hundredth of a millimetre. */
const near = (x: number, y: number, z: number) => ({
  x: expect.closeTo(x, 5),
  y: expect.closeTo(y, 5),
  z: expect.closeTo(z, 5),
});
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** A wall 5 m long, 3 m high and 0.2 m thick, placed by a matrix; its front is at z = 0, its lower left at x, y = 0. */
function wall(m = new Matrix4()): CutMesh {
  const g = new BoxGeometry(5, 3, 0.2).translate(2.5, 1.5, -0.1);
  const ind = (g.index?.array ?? []) as ArrayLike<number>;
  return { pos: g.getAttribute("position").array, stride: 3, ind, i0: 0, in: ind.length, matrix: m.toArray() };
}

/** Snaps a point of the wall's front, seen from ten metres straight ahead of it. */
function pointing(part: CutMesh, planes: CutPlane[] = [], m = new Matrix4()) {
  const camera = new PerspectiveCamera(45, 1);
  const rect = { left: 0, top: 0, width: 800, height: 800 };
  const host = { clientHeight: 800, getBoundingClientRect: () => rect } as HTMLElement; // about a centimetre a pixel
  const snapper = new Snapper({ host, camera, parts: async () => [part], planes: () => planes, hit: async () => null });
  return (x: number, y: number, z = 0, normal = v(0, 0, 1)) => {
    const point = v(x, y, z).applyMatrix4(m);
    const turned = normal.transformDirection(m);
    camera.position.copy(point).addScaledVector(v(0, 0, 1).transformDirection(m), 10);
    camera.lookAt(point);
    camera.updateMatrixWorld();
    return snapper.snap({ id: 7, point, normal: turned, distance: 10 });
  };
}

describe("the distance between two points", () => {
  it("is told straight, along the ground and up", () => {
    expect(distances(v(1, 10, 1), v(4, 22, 5))).toEqual({ straight: 13, horizontal: 5, vertical: 12 });
    expect(distances(v(0, 3, 0), v(0, 0, 0))).toEqual({ straight: 3, horizontal: 0, vertical: 3 });
  });
});

describe("what a point catches", () => {
  it("is the corner or the edge near it, or the surface; not the line between two triangles", async () => {
    const at = pointing(wall());
    expect(await at(0.05, 2.96)).toMatchObject({ on: "corner", point: near(0, 3, 0) });
    expect(await at(2, 2.95)).toMatchObject({ on: "edge", point: near(2, 3, 0) });
    expect(await at(2.5, 1.5)).toMatchObject({ on: "face", point: near(2.5, 1.5, 0) });
  });

  it("measures a placed, turned wall far from the view's origin to the millimetre", async () => {
    const m = new Matrix4().makeRotationY(0.4).setPosition(800, 40, -600);
    const at = pointing(wall(m), [], m);
    const [a, b] = [await at(0.05, 2.96), await at(4.96, 0.04)];
    expect([a.on, b.on]).toEqual(["corner", "corner"]);
    const d = distances(a.point, b.point);
    expect(d.straight).toBeCloseTo(Math.hypot(5, 3), 3);
    expect(d.horizontal).toBeCloseTo(5, 3);
    expect(d.vertical).toBeCloseTo(3, 3);
  });

  it("is never in what is cut away: the edge of the cut is caught", async () => {
    const at = pointing(wall(), [{ normal: v(0, 1, 0), at: v(0, 1.2, 0) }]);
    expect(await at(0.05, 1.17)).toMatchObject({ on: "corner", point: near(0, 1.2, 0) });
    expect(await at(2, 1.15)).toMatchObject({ on: "edge", point: { x: 2, y: expect.closeTo(1.2, 5) } });
    // on the cut surface itself
    expect(await at(2, 1.2, -0.02, v(0, 1, 0))).toMatchObject({ on: "edge", point: { z: expect.closeTo(0, 5) } });
  });

  it("is found in a geometry tile's quantised triangles", async () => {
    // a 32 m tile: steps of half a millimetre
    const step = 32 / 65535;
    const w = wall();
    const pos = Uint16Array.from({ length: (w.pos.length / 3) * 4 }, (_, i) =>
      i % 4 === 3 ? 0 : Math.round((w.pos[Math.floor(i / 4) * 3 + (i % 4)] + 1) / step),
    );
    const matrix = new Matrix4().makeScale(step, step, step).setPosition(-1, -1, -1).toArray();
    const at = pointing({ ...w, pos, stride: 4, matrix });
    const [a, b] = [await at(0.05, 2.96), await at(0.05, 0.04)];
    expect([a.on, b.on]).toEqual(["corner", "corner"]);
    expect(Math.abs(distances(a.point, b.point).straight - 3)).toBeLessThan(step * 2);
  });
});

/** A box's triangles as they are: a corner of it and the one across. */
function box(a: Vector3, b: Vector3): CutMesh {
  const size = b.clone().sub(a);
  const g = new BoxGeometry(size.x, size.y, size.z).translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
  const ind = (g.index?.array ?? []) as ArrayLike<number>;
  return { pos: g.getAttribute("position").array, stride: 3, ind, i0: 0, in: ind.length, matrix: null };
}

/** A view of boxes, 800 pixels a side, 100 from the page's left: element n is the nth box. */
function scene(boxes: CutMesh[], from: Vector3, to: Vector3) {
  const camera = new PerspectiveCamera(45, 1);
  camera.position.copy(from);
  camera.lookAt(to);
  camera.updateMatrixWorld();
  const elements = boxes.map((chunk, id): [number, RayElement] => [
    id,
    { box: new Box3().setFromArray(chunk.pos as Float32Array), parts: [{ chunk, i0: 0, in: chunk.in }] },
  ]);
  const made: ReturnType<typeof element>[] = [];
  const createElement = () => made[made.push(element()) - 1];
  const doc = { createElement, createElementNS: createElement, defaultView: new EventTarget() };
  const host = Object.assign(new EventTarget(), element(), {
    ownerDocument: doc,
    clientWidth: 800,
    clientHeight: 800,
    getBoundingClientRect: () => ({ left: 100, top: 0, width: 800, height: 800 }),
    setPointerCapture: () => {},
  });
  const view: MeasureView = {
    host: host as unknown as HTMLElement,
    camera: camera as unknown as MeasureView["camera"],
    parts: async (id) => [boxes[id]],
    planes: () => [],
    hit: async (x, y): Promise<RayHit | null> => {
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2((x - 100) / 400 - 1, 1 - y / 400), camera);
      return raycastElements(ray.ray, elements, () => false);
    },
  };
  /** Where a point is on the page. */
  const page = (p: Vector3) => {
    const { x, y } = p.clone().project(camera);
    return { x: 100 + (x + 1) * 400, y: (1 - y) * 400 };
  };
  return { view, host, page, window: doc.defaultView, made };
}

/** As much of an element as measuring uses. */
function element() {
  return {
    style: {},
    dataset: {} as Record<string, string>,
    hidden: false,
    appendChild: <T>(child: T) => child,
    setAttribute: () => {},
    remove: () => {},
  };
}

describe("a corner ten pixels from the pointer", () => {
  // a plate in front of a wall
  const plate = box(v(0, 0, 0), v(2, 2, 0.2));
  const wallBehind = box(v(-9, -9, -0.5), v(9, 9, 0));
  const corner = v(2, 2, 0.2);
  it.each([
    ["straight ahead", v(1, 1, 8)],
    ["from the side", v(8, 1, 3)],
    ["from below, askew", v(-5, -5, 2.5)],
  ])("is caught from the element and from what is beside or behind it: seen %s", async (_, from) => {
    const { view, page } = scene([plate, wallBehind], from, v(1.5, 1.5, 0));
    const snapper = new Snapper(view);
    const on = new Set<number>();
    for (let k = 0; k < 12; k++) {
      const turn = (k * Math.PI) / 6;
      const at = page(corner);
      const hit = await view.hit(at.x + 10 * Math.cos(turn), at.y + 10 * Math.sin(turn));
      if (!hit) continue;
      on.add(hit.id);
      const spot = await snapper.snap(hit);
      expect(spot.on).toBe("corner");
      // the plate is thin: its corner at the wall may be the nearer one
      expect(spot.point).toMatchObject({ x: expect.closeTo(2, 5), y: expect.closeTo(2, 5) });
    }
    expect([...on].sort()).toEqual([0, 1]);
  });

  it("is not caught when it is behind something", async () => {
    const { view, page } = scene([plate, wallBehind, box(v(1.8, 1.8, 1), v(3, 3, 1.1))], v(1, 1, 8), v(1.5, 1.5, 0));
    const at = page(v(1.96, 1.96, 0.2)); // nearer to it than to the corner of what is in front
    const hit = await view.hit(at.x, at.y);
    expect(hit?.id).toBe(2);
    expect(hit && (await new Snapper(view).snap(hit))).toMatchObject({ on: "corner", point: near(1.8, 1.8, 1.1) });
  });
});

describe("the pointer moving over the model", () => {
  it("is looked for one place at a time, beside it only when it rests", async () => {
    const { view, page, made } = scene(
      [box(v(0, 0, 0), v(2, 2, 0.2)), box(v(-9, -9, -0.5), v(9, 9, 0))],
      v(1, 1, 8),
      v(1, 1, 0),
    );
    let [picks, snaps] = [0, 0];
    const measure = new Measure({
      ...view,
      planes: () => (snaps++, []),
      hit: (x, y) => (picks++, view.hit(x, y)),
    });
    measure.editing = true;
    const preview = made.find((el) => el.dataset.testid === "measure-preview");
    const corner = page(v(2, 2, 0.2));
    // on the wall, towards the plate's corner
    for (let x = 60; x >= 8; x--) measure.hover(await view.hit(corner.x + x, corner.y));
    await expect.poll(() => preview?.dataset.on, { interval: 1 }).toBe("face");
    expect(picks).toBe(0);
    await expect.poll(() => preview?.dataset.on).toBe("corner");
    expect(picks).toBeLessThan(13);
    // it stays while the pointer moves near it, and goes when it moves away
    picks = 0;
    measure.hover(await view.hit(corner.x + 9, corner.y));
    await new Promise((done) => setTimeout(done, 10));
    expect(preview?.dataset.on).toBe("corner");
    snaps = 0;
    const hit = await view.hit(corner.x + 40, corner.y);
    for (let n = 0; n < 50; n++) measure.hover(hit);
    await expect.poll(() => preview?.dataset.on, { interval: 1 }).toBe("face");
    expect(snaps).toBeLessThan(3); // the first and the last
    measure.hover(null);
    await new Promise((done) => setTimeout(done, 90));
    expect(picks).toBe(0);
    expect(preview?.hidden).toBe(true);
  });
});

describe("dragging a point", () => {
  /** A wall with the tool on it, and what a pointer does to it. */
  async function tool(points: Vector3[]) {
    const { view, host, page, window } = scene([box(v(0, 0, -0.2), v(5, 3, 0))], v(2.5, 1.5, 10), v(2.5, 1.5, 0));
    const measure = new Measure(view);
    measure.editing = true;
    const settle = () => new Promise((done) => setTimeout(done, 20));
    for (const p of points) measure.click(await view.hit(page(p).x, page(p).y));
    await expect.poll(() => measure.points).toBe(points.length);
    /** True: the event went on to the view. */
    const send = (type: string, p: Vector3, more = {}) => {
      const { x: clientX, y: clientY } = page(p);
      const press = { button: 0, buttons: 0, isPrimary: true, pointerId: 1, pointerType: "mouse" };
      const e = Object.assign(new Event(type, { cancelable: true }), press, { clientX, clientY }, more);
      host.dispatchEvent(e);
      return !e.cancelBubble;
    };
    const esc = () => {
      const e = Object.assign(new Event("keydown"), { key: "Escape" });
      window.dispatchEvent(e);
      return !e.cancelBubble;
    };
    return { measure, host, send, esc, settle };
  }
  const [low, high] = [v(0, 0, 0), v(5, 3, 0)];

  it("moves it to what is under the pointer, caught as a click is; the distance follows", async () => {
    const t = await tool([low, v(4.5, 2.5, 0)]);
    t.send("pointermove", v(4.55, 2.5, 0));
    expect(t.host.dataset.grab).toBe("grab");
    // the view sees nothing of it
    expect(t.send("pointerdown", v(4.55, 2.5, 0))).toBe(false);
    expect(t.host.dataset.grab).toBe("grabbing");
    expect(t.send("pointermove", v(4.97, 2.97, 0))).toBe(false);
    await expect.poll(() => t.measure.result?.straight).toBeCloseTo(Math.hypot(5, 3), 5);
    t.send("pointermove", v(4.97, 0.03, 0));
    expect(t.send("pointerup", v(4.97, 0.03, 0))).toBe(false);
    await expect.poll(() => t.measure.result?.straight).toBeCloseTo(5, 5);
  });

  it("works on the first point alone, and leaves it where it last was over nothing", async () => {
    const t = await tool([v(1, 1, 0)]);
    t.send("pointerdown", v(1, 1, 0));
    t.send("pointermove", v(0.03, 2.97, 0));
    await t.settle();
    t.send("pointermove", v(-2, 2, 0));
    t.send("pointerup", v(-2, 2, 0));
    await t.settle();
    expect(t.measure.points).toBe(1);
    t.measure.click({ id: 0, point: low, normal: v(0, 0, 1), distance: 10 });
    await expect.poll(() => t.measure.result).toMatchObject({ straight: expect.closeTo(3, 5) });
  });

  it("does nothing on a press without moving, and Esc puts the point back", async () => {
    const t = await tool([low, high]);
    const was = t.measure.result;
    t.send("pointerdown", high);
    t.send("pointerup", v(4.98, 2.98, 0));
    await t.settle();
    expect(t.measure.result).toEqual(was);
    t.send("pointerdown", high);
    t.send("pointermove", v(2, 1, 0));
    await t.settle();
    expect(t.measure.result).not.toEqual(was);
    expect(t.esc()).toBe(false);
    t.send("pointermove", v(3, 1, 0), { buttons: 1 });
    t.send("pointerup", v(3, 1, 0));
    await t.settle();
    expect(t.measure.result).toEqual(was);
    expect(t.esc()).toBe(true); // nothing held: the app's own Esc
  });

  it("leaves the other buttons, modifiers and presses elsewhere to the view", async () => {
    const t = await tool([low, high]);
    for (const [p, more] of [
      [high, { button: 2 }],
      [high, { button: 1 }],
      [high, { shiftKey: true }],
      [v(2, 1, 0), {}],
    ] as const)
      expect(t.send("pointerdown", p, more)).toBe(true);
    // a finger reaches farther
    const aside = v(4.83, 2.95, 0);
    t.send("pointerdown", aside);
    expect(t.host.dataset.grab).toBeUndefined();
    t.send("pointerdown", aside, { pointerType: "touch" });
    expect(t.host.dataset.grab).toBe("grabbing");
    t.measure.editing = false;
    expect(t.host.dataset.grab).toBeUndefined();
  });
});
