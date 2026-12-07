/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Measuring: two points clicked on the model, and how far they are from each other. A point catches the nearest corner
// or edge of the element under the pointer (measure-snap.ts), or is where the surface is. The points are HTML over the
// canvas, the line between them too, as the section's handles are, so nothing is drawn anew while the pointer looks for one.
//
// A point is dragged by its dot. The dots do not take the pointer: the canvas under them does, so the wheel and the other
// buttons do there what they do elsewhere, and only a press near a dot is kept from the view.
import type * as THREE from "three/webgpu";
import type { RayHit } from "./camera.ts";
import type { Snapper } from "./measure-snap.ts";
import type { CutMesh, CutPlane } from "./section-math.ts";

/** What measuring needs of the view. */
export interface MeasureView {
  host: HTMLElement;
  camera: THREE.PerspectiveCamera;
  /** An element's triangles. */
  parts(id: number): Promise<CutMesh[]>;
  planes(): readonly CutPlane[];
  /** What is under a point of the page. */
  hit(clientX: number, clientY: number): Promise<RayHit | null>;
}

/** What a point is on: shown before the click. */
export type Catch = "corner" | "edge" | "face";

export interface Spot {
  id: number;
  point: THREE.Vector3;
  on: Catch;
}

/** In metres: straight, along the ground and up. */
export interface Distances {
  straight: number;
  horizontal: number;
  vertical: number;
}

/** A place the pointer came to. */
interface Hover {
  hit: RayHit;
  /** Which of the hovers. */
  now: number;
  /** The pointer has been there a moment. */
  rests: boolean;
}

/** A point being dragged. */
interface Held {
  /** Which of the points. */
  i: number;
  /** Where it was. */
  from: Spot;
  pointerId: number;
  /** Where it was pressed. */
  x: number;
  y: number;
  moved: boolean;
  /** Where the pointer is now; null: looked at already. */
  to: { x: number; y: number } | null;
  looking: boolean;
}

/** A corner catches a point this many pixels away. */
export const CORNER_PX = 12;
/** How long the pointer is still before the elements beside it are looked at, too. */
const REST_MS = 60;
/** A dot is taken hold of this many pixels from its middle, with a finger from farther. */
const GRAB_PX = 12;
const GRAB_TOUCH_PX = 22;
/** A press moved more than this is a drag, as in the view. */
const DRAG_PX = 4;

/** How far two points are from each other (the view's Y is up). */
export function distances(a: THREE.Vector3, b: THREE.Vector3): Distances {
  return { straight: a.distanceTo(b), horizontal: Math.hypot(b.x - a.x, b.z - a.z), vertical: Math.abs(b.y - a.y) };
}

export class Measure {
  /** After a point came or went. */
  onChange: () => void = () => {};
  /** The points clicked: the third begins anew. */
  private spots: Spot[] = [];
  private on = false;
  private overlay: HTMLDivElement;
  private line: SVGPathElement;
  private dots: HTMLElement[];
  private preview: HTMLElement;
  private under: Spot | null = null;
  /** Counts what the pointer met, the drags, and the clicks' measurements: an answer that comes late is let go. */
  private hovers = 0;
  /** The hover to be looked at next, and whether one is being looked at. */
  private next: Hover | null = null;
  private looking = false;
  private rest?: ReturnType<typeof setTimeout>;
  private drags = 0;
  private round = 0;
  private held: Held | null = null;
  /** The pointer is on a dot: a press takes hold of it, so no mark shows where a point would go. */
  private overDot = false;
  private clicks: Promise<void> = Promise.resolve();
  private snapper: Promise<Snapper> | null = null;

  constructor(private view: MeasureView) {
    const doc = view.host.ownerDocument;
    this.overlay = doc.createElement("div");
    this.overlay.className = "measure-overlay";
    this.overlay.hidden = true;
    const svg = "http://www.w3.org/2000/svg";
    this.line = this.overlay.appendChild(doc.createElementNS(svg, "svg")).appendChild(doc.createElementNS(svg, "path"));
    const dot = (name: string) => {
      const el = this.overlay.appendChild(doc.createElement("div"));
      el.className = `measure-dot ${name}`;
      el.dataset.testid = name;
      el.hidden = true;
      return el;
    };
    this.dots = [dot("measure-point"), dot("measure-point")];
    this.preview = dot("measure-preview");
    view.host.appendChild(this.overlay);
    this.listen("addEventListener");
  }

  dispose(): void {
    this.listen("removeEventListener");
    clearTimeout(this.rest);
    this.overlay.remove();
  }

  /** The tool is on; off, its points go. */
  set editing(on: boolean) {
    this.on = on;
    this.overlay.hidden = !on;
    this.clear();
  }

  /** How many points there are. */
  get points(): number {
    return this.spots.length;
  }

  /** The distance between the two points; null: they are not both there. */
  get result(): Distances | null {
    const [a, b] = this.spots;
    return b ? distances(a.point, b.point) : null;
  }

  /** Removes the points. */
  clear(): void {
    this.round++;
    this.letGo();
    this.hover(null);
    if (!this.spots.length) return;
    this.spots = [];
    this.changed();
  }

  /** Models came or went: `gone` tells the elements no longer there. */
  reset(gone?: (id: number) => boolean): void {
    void this.snapper?.then((s) => s.forget());
    if (gone && this.spots.some((s) => gone(s.id))) this.clear();
  }

  /** A click: a point. */
  click(hit: RayHit | null): void {
    if (!hit) return;
    const round = this.round;
    // one after another, as they were clicked
    this.clicks = this.clicks.then(async () => {
      const spot = await this.snap(hit);
      if (!this.on || round !== this.round) return;
      const from = this.spots.length === 1 ? this.spots : [];
      if (from[0]?.point.distanceTo(spot.point) === 0) return; // a double click
      this.letGo();
      this.spots = [...from, spot];
      this.changed();
    });
  }

  /** What the pointer is on, or nothing: shown where a click would put a point. Moving, it is only the element under
   *  the pointer that is looked at; the ones beside it too once the pointer rests. */
  hover(hit: RayHit | null): void {
    if (this.held) return;
    const now = ++this.hovers;
    clearTimeout(this.rest);
    this.next = null;
    if (hit && !this.overDot) {
      void this.look({ hit, now, rests: false });
      this.rest = setTimeout(() => void this.look({ hit, now, rests: true }), REST_MS);
    } else {
      this.under = null;
      this.place();
    }
  }

  /** Finds what a hover catches, one at a time: of those that come meanwhile, the last one. */
  private async look(hover: Hover): Promise<void> {
    this.next = hover;
    if (this.looking) return;
    this.looking = true;
    for (let h = this.next as Hover | null; h; h = this.next) {
      this.next = null;
      const spot = await this.snap(h.hit, h.rests);
      if (h.now !== this.hovers) continue;
      // a corner caught beside stays while the pointer is near it
      if (!h.rests && spot.on !== "corner" && this.nearCorner(h.hit)) continue;
      this.under = spot;
      this.place();
    }
    this.looking = false;
  }

  private nearCorner(hit: RayHit): boolean {
    const p = this.under?.on === "corner" && this.screen(this.under.point);
    const q = this.screen(hit.point);
    return !!p && !!q && Math.hypot(p.x - q.x, p.y - q.y) <= CORNER_PX;
  }

  /** What a point catches; `beside`: also the corners of the elements beside the one under it. */
  private async snap(hit: RayHit, beside = true): Promise<Spot> {
    try {
      this.snapper ??= import("./measure-snap.ts").then((m) => new m.Snapper(this.view));
      return await (await this.snapper).snap(hit, beside);
    } catch (e) {
      console.warn(`open-model-viewer: no corner or edge to measure from (${e})`);
      return { id: hit.id, point: hit.point, on: "face" };
    }
  }

  // ---------- dragging a point ----------

  /** On the host before the canvas and the view's own listeners: what is on a dot does not reach them. */
  private listen(how: "addEventListener" | "removeEventListener"): void {
    const { host } = this.view;
    host[how]("pointerdown", this.onDown as EventListener, true);
    host[how]("pointermove", this.onMove as EventListener, true);
    for (const type of ["pointerup", "pointercancel"]) host[how](type, this.onUp as EventListener, true);
    host.ownerDocument.defaultView?.[how]("keydown", this.onKey as EventListener, true);
  }

  private onDown = (e: PointerEvent) => {
    if (this.held) return e.stopPropagation(); // another finger
    // a modifier pans
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const i = this.dotAt(e);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.hover(null);
    this.drags++;
    const { pointerId, clientX: x, clientY: y } = e;
    this.held = { i, from: this.spots[i], pointerId, x, y, moved: false, to: null, looking: false };
    this.view.host.setPointerCapture(pointerId);
    this.point("grabbing");
  };

  private onMove = (e: PointerEvent) => {
    if (!this.held) return this.overDots(e);
    e.stopPropagation();
    if (e.pointerId === this.held.pointerId) this.drag(this.held, e);
  };

  private onUp = (e: PointerEvent) => {
    const h = this.held;
    if (!h) return;
    e.stopPropagation();
    if (e.pointerId !== h.pointerId) return;
    if (e.type === "pointerup") this.drag(h, e); // it stays where it was let go
    this.held = null;
    this.hover(null);
    this.overDots(e);
  };

  /** Esc: the point goes back. */
  private onKey = (e: KeyboardEvent) => {
    const h = this.held;
    if (!h || e.key !== "Escape") return;
    e.stopPropagation();
    this.letGo();
    this.hover(null);
    this.move(h.i, h.from);
  };

  /** The pointer moves over the view with nothing held: over a dot or not. */
  private overDots(e: PointerEvent): void {
    const on = !e.buttons && e.pointerType !== "touch" && this.dotAt(e) >= 0;
    this.point(on ? "grab" : null);
    if (on && !this.overDot) this.hover(null);
    this.overDot = on;
  }

  /** The pointer's look over the view (the styles are the app's). */
  private point(grab: "grab" | "grabbing" | null): void {
    const { dataset } = this.view.host;
    if (grab) dataset.grab = grab;
    else delete dataset.grab;
  }

  /** The dot under the pointer, or -1. */
  private dotAt(e: PointerEvent): number {
    const { host } = this.view;
    const at = e.target as Element | null;
    // not through what is over the canvas (the view cube)
    if (!this.spots.length || (at !== host && at?.tagName !== "CANVAS")) return -1;
    const r = host.getBoundingClientRect();
    let best = -1;
    let near = e.pointerType === "touch" ? GRAB_TOUCH_PX : GRAB_PX;
    this.spots.forEach(({ point }, i) => {
      const p = this.screen(point);
      const d = p ? Math.hypot(r.left + p.x - e.clientX, r.top + p.y - e.clientY) : Infinity;
      if (d > near) return;
      best = i;
      near = d;
    });
    return best;
  }

  private drag(h: Held, e: PointerEvent): void {
    const { clientX: x, clientY: y } = e;
    h.moved ||= Math.hypot(x - h.x, y - h.y) > DRAG_PX;
    if (!h.moved) return;
    h.to = { x, y };
    if (!h.looking) void this.follow(h);
  }

  /** Brings the point to what is under the pointer, one look at a time; with nothing there it stays. */
  private async follow(h: Held): Promise<void> {
    const now = this.drags;
    h.looking = true;
    for (let at = h.to; at; at = h.to) {
      h.to = null;
      const hit = await this.view.hit(at.x, at.y);
      const spot = hit && (await this.snap(hit));
      if (now !== this.drags) return;
      if (spot) this.move(h.i, spot);
    }
    h.looking = false;
  }

  private move(i: number, spot: Spot): void {
    this.spots = this.spots.map((s, k) => (k === i ? spot : s));
    if (this.held) this.under = spot; // the mark of what it is on stands for its dot
    this.changed();
  }

  /** No point is held any more; what the pointer was on is not waited for. */
  private letGo(): void {
    this.drags++;
    this.held = null;
    this.overDot = false;
    this.point(null);
  }

  private changed(): void {
    this.place();
    this.onChange();
  }

  /** Puts the points where they are on the screen: after every frame drawn. */
  place(): void {
    if (!this.on) return;
    const { camera } = this.view;
    const put = (el: HTMLElement, spot: Spot | null | undefined) => {
      const p = spot && this.screen(spot.point);
      el.hidden = !p;
      if (!spot || !p) return;
      el.dataset.on = spot.on;
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    };
    this.dots.forEach((el, i) => {
      put(el, this.held?.i === i && this.under ? null : this.spots[i]);
    });
    put(this.preview, this.under);
    // the line, to the pointer while there is one point; what of it is behind the viewer is left out
    const [a, b] = [this.spots[0], this.spots[1] ?? this.under].map((s) =>
      s?.point.clone().applyMatrix4(camera.matrixWorldInverse),
    );
    let d = "";
    if (a && b && Math.min(a.z, b.z) < -camera.near) {
      const front = (p: THREE.Vector3, q: THREE.Vector3) =>
        p.z <= -camera.near ? p : p.clone().lerp(q, (p.z + camera.near) / (p.z - q.z));
      const [p, q] = [front(a, b), front(b, a)].map((x) =>
        this.pixels(x.clone().applyMatrix4(camera.projectionMatrix)),
      );
      d = `M${p.x},${p.y}L${q.x},${q.y}`;
    }
    this.line.setAttribute("d", d);
  }

  /** A point in CSS pixels of the view; null: behind the viewer. */
  private screen(point: THREE.Vector3): { x: number; y: number } | null {
    const p = point.clone().project(this.view.camera);
    return p.z > 1 ? null : this.pixels(p);
  }

  private pixels(p: THREE.Vector3): { x: number; y: number } {
    const { clientWidth: w, clientHeight: h } = this.view.host;
    return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h };
  }
}
