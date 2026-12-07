/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Measuring: two points clicked on the model, and how far they are from each other. A point catches the nearest corner
// or edge of the element under the pointer (measure-snap.ts), or is where the surface is. The points are HTML over the
// canvas, the line between them too, as the section's handles are, so nothing is drawn anew while the pointer looks for one.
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
  /** Counts what the pointer met, and the clicks' measurements: an answer that comes late is let go. */
  private hovers = 0;
  private round = 0;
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
  }

  dispose(): void {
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
      this.spots = [...from, spot];
      this.changed();
    });
  }

  /** What the pointer is on, or nothing: shown where a click would put a point. */
  hover(hit: RayHit | null): void {
    const now = ++this.hovers;
    const show = (spot: Spot | null) => {
      if (now !== this.hovers) return;
      this.under = spot;
      this.place();
    };
    if (hit) void this.snap(hit).then(show);
    else show(null);
  }

  private async snap(hit: RayHit): Promise<Spot> {
    try {
      this.snapper ??= import("./measure-snap.ts").then((m) => new m.Snapper(this.view));
      return await (await this.snapper).snap(hit);
    } catch (e) {
      console.warn(`open-model-viewer: no corner or edge to measure from (${e})`);
      return { id: hit.id, point: hit.point, on: "face" };
    }
  }

  private changed(): void {
    this.place();
    this.onChange();
  }

  /** Puts the points where they are on the screen: after every frame drawn. */
  place(): void {
    if (!this.on) return;
    const { camera, host } = this.view;
    const onScreen = (p: THREE.Vector3) =>
      [((p.x + 1) / 2) * host.clientWidth, ((1 - p.y) / 2) * host.clientHeight] as const;
    const put = (el: HTMLElement, spot: Spot | null | undefined) => {
      const p = spot?.point.clone().project(camera);
      el.hidden = !p || p.z > 1;
      if (!spot || !p) return;
      el.dataset.on = spot.on;
      const [x, y] = onScreen(p);
      el.style.transform = `translate(${x}px, ${y}px)`;
    };
    this.dots.forEach((el, i) => {
      put(el, this.spots[i]);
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
      const [p, q] = [front(a, b), front(b, a)].map((x) => onScreen(x.clone().applyMatrix4(camera.projectionMatrix)));
      d = `M${p}L${q}`;
    }
    this.line.setAttribute("d", d);
  }
}
