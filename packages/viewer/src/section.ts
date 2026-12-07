/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The section cut: planes that take away what is on one side of them. The models' meshes are in `group`, which three.js
// clips on the GPU (a ClippingGroup: every material in it, on WebGPU and WebGL 2); with no plane it is an ordinary group,
// so an uncut view costs nothing. Nothing is hidden or counted otherwise: only what is drawn and what a ray meets.
//
// While the tool is on (`editing`), a click on a face cuts there and every plane has a handle to drag, the one last used
// also moved by Ctrl (Cmd) + wheel. The handles are HTML over the canvas, as the view cube is: always the same size, in
// front of the model, and nothing is drawn anew while the pointer only looks for a face.
import * as THREE from "three/webgpu";
import { type RayHit, wheelPixels } from "./camera.ts";
import type { CapModel, Caps } from "./section-caps.ts";
import {
  type Along,
  beyond,
  type CutPlane,
  dragDirection,
  dragMetres,
  faceInset,
  keptBox,
  keptSpan,
  planeAxes,
  type Span,
  straightCut,
} from "./section-math.ts";

/** What the section needs of the view. */
export interface SectionView {
  host: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  caps: CapModel;
  /** Asks for a frame; `moving`: more are coming, so a quick one. */
  redraw(moving?: boolean): void;
  /** The box of all models; null: there are none. */
  bounds(): THREE.Box3 | null;
}

/** A plane and its handle. */
interface Cut extends CutPlane {
  clip: THREE.Plane;
  /** Where its handle is: a point of the plane in view. */
  spot: THREE.Vector3;
  /** Made by `cutAbove`. */
  level: boolean;
  handle: HTMLElement;
}

/** A face's and a handle's size on the screen. */
const FACE_PX = 46;
/** Two faces are the same plane when they are this near to parallel (a cosine) and to each other (metres). */
const SAME_TURN = 0.9999;
const SAME_PLACE = 0.01;
/** A wheel's notch (100 pixels) moves a plane this share of its distance from the viewer. */
const NOTCH = 0.01;

const ARROW =
  '<svg viewBox="-28 -28 56 56" aria-hidden="true"><path d="M0-25 8-15H3V15H8L0 25-8 15H-3V-15H-8Z" /></svg>';

export class Section {
  /** The models' meshes: what the planes cut. */
  readonly group = new THREE.ClippingGroup();
  /** After planes came or went. */
  onChange: () => void = () => {};
  private cuts: Cut[] = [];
  private active: Cut | null = null;
  private on = false;
  private caps: Caps | null = null;
  private wantsCaps = false;
  private overlay: HTMLDivElement;
  /** The face under the pointer: where a click would cut. */
  private preview: HTMLElement;
  private under: RayHit | null = null;
  /** Ctrl is held down for real: a pinch comes as a wheel with Ctrl, too. */
  private ctrl = false;

  constructor(private view: SectionView) {
    this.group.enabled = false;
    view.scene.add(this.group);
    const doc = view.host.ownerDocument;
    this.overlay = doc.createElement("div");
    this.overlay.className = "section-overlay";
    this.overlay.hidden = true;
    this.preview = this.overlay.appendChild(doc.createElement("div"));
    this.preview.className = "section-face section-preview";
    this.preview.hidden = true;
    view.host.appendChild(this.overlay);
    for (const type of ["keydown", "keyup", "blur"]) window.addEventListener(type, this.onKey);
  }

  dispose(): void {
    for (const type of ["keydown", "keyup", "blur"]) window.removeEventListener(type, this.onKey);
    this.overlay.remove();
    this.caps?.dispose();
  }

  get planes(): readonly CutPlane[] {
    return this.cuts;
  }

  /** The handles are shown and the active plane moves by the wheel. */
  get editing(): boolean {
    return this.on;
  }

  set editing(on: boolean) {
    this.on = on;
    this.overlay.hidden = !on;
    this.hover(null);
    this.place();
  }

  // ---------- the planes ----------

  /** Cuts at a face, level or upright (`straightCut`): what is in front of it goes away. On a plane that is already
   *  there: that one is the active one. */
  cutFace(hit: Pick<RayHit, "point" | "normal">): void {
    this.hover(null);
    const { point } = hit;
    const normal = this.straight(hit);
    const inset = faceInset(point, this.view.bounds());
    const same = this.cuts.find(
      (c) => Math.abs(c.normal.dot(normal)) > SAME_TURN && Math.abs(beyond(c, point)) < inset + SAME_PLACE,
    );
    if (same) this.activate(same);
    else this.add(normal, point.clone().addScaledVector(normal, -inset), false);
  }

  private straight({ point, normal }: Pick<RayHit, "point" | "normal">): THREE.Vector3 {
    return straightCut(normal, new THREE.Vector3().subVectors(this.view.camera.position, point));
  }

  /** Takes away what is above a height (in the view's frame): one such plane, put where it is asked for last. */
  cutAbove(y: number): void {
    const normal = new THREE.Vector3(0, 1, 0);
    const at = (this.view.bounds() ?? new THREE.Box3()).getCenter(new THREE.Vector3()).setY(y);
    const level = this.cuts.find((c) => c.level);
    if (!level) this.add(normal, at, true, this.middle({ normal, at }) ?? at);
    else {
      level.normal.copy(normal);
      level.at.copy(at);
      level.spot.copy(this.middle(level) ?? at);
      this.activate(level);
      this.changed();
    }
  }

  /** Moves the active plane along its normal, in metres. */
  move(metres: number): void {
    if (!this.active || !metres) return;
    this.shift(this.active, metres);
  }

  private shift(c: Cut, metres: number): void {
    c.at.addScaledVector(c.normal, metres);
    c.spot.addScaledVector(c.normal, metres);
    this.changed(true);
  }

  /** The active plane takes the other side away. */
  flip(): void {
    if (!this.active) return;
    this.active.normal.negate();
    this.changed();
  }

  /** Removes the active plane; the one made before it is the active one. */
  remove(): void {
    const gone = this.active;
    if (!gone) return;
    gone.handle.remove();
    this.cuts = this.cuts.filter((c) => c !== gone);
    this.activate(this.cuts[this.cuts.length - 1] ?? null);
    this.renewed();
  }

  /** Removes every plane. */
  clear(): void {
    if (!this.cuts.length) return;
    for (const c of this.cuts) c.handle.remove();
    this.cuts = [];
    this.activate(null);
    this.renewed();
  }

  private add(normal: THREE.Vector3, at: THREE.Vector3, level: boolean, spot = at): void {
    const c: Cut = { normal, at, spot: spot.clone(), clip: new THREE.Plane(), level, handle: this.handle() };
    c.handle.addEventListener("pointerdown", (e) => this.drag(c, e));
    this.cuts.push(c);
    this.activate(c);
    this.renewed();
  }

  private activate(c: Cut | null): void {
    this.active = c;
    for (const x of this.cuts) x.handle.classList.toggle("active", x === c);
    this.place();
  }

  /** There are other planes than before. */
  private renewed(): void {
    this.group.clippingPlanes = this.cuts.map((c) => c.clip);
    this.group.enabled = this.cuts.length > 0;
    this.caps?.set(this.cuts);
    if (this.cuts.length) void this.loadCaps();
    this.changed();
    this.onChange();
  }

  /** A plane moved. */
  private changed(moving = false): void {
    for (const c of this.cuts) {
      c.clip.normal.copy(c.normal).negate(); // three keeps the side its plane's normal points to
      c.clip.constant = c.normal.dot(c.at);
    }
    this.view.redraw(moving);
  }

  /** The cut surfaces' code comes with the first cut. */
  private async loadCaps(): Promise<void> {
    if (this.wantsCaps) return;
    this.wantsCaps = true;
    const { Caps } = await import("./section-caps.ts");
    this.caps = new Caps(this.view.scene, this.view.caps, () => this.view.redraw());
    this.caps.set(this.cuts);
  }

  // ---------- what they leave ----------

  /** What the planes leave of a ray; null: nothing. */
  span(ray: THREE.Ray, near: number): Span | null {
    return keptSpan(ray, this.cuts, near);
  }

  /** The cut surface a ray comes in through: its element, or null. */
  capHit(ray: THREE.Ray, span: Span): RayHit | null {
    if (!span.by || !this.caps) return null;
    const point = ray.at(span.near, new THREE.Vector3());
    const id = this.caps.at(span.by, point);
    return id == null ? null : { id, distance: span.near, point, normal: span.by.normal.clone() };
  }

  /** What the planes leave of a box; null: nothing. */
  kept(box: THREE.Box3): THREE.Box3 | null {
    return this.cuts.length ? keptBox(box, this.cuts) : box;
  }

  /** What is shown, see-through or selected changed. */
  refresh(): void {
    this.caps?.refresh();
  }

  /** Models came or went. */
  reset(): void {
    this.caps?.reset();
  }

  /** Before a frame is drawn. */
  step(): void {
    this.caps?.step();
  }

  // ---------- the tool ----------

  /** A face the pointer is on, or none: how a click would cut there is shown. */
  hover(hit: RayHit | null): void {
    this.under = hit;
    this.place();
  }

  /** The wheel with Ctrl or Cmd: moves the active plane, up away from the viewer. False: not this wheel. */
  wheel(e: WheelEvent, pagePx: number): boolean {
    const c = this.active;
    if (!this.on || !c || !(e.metaKey || (e.ctrlKey && this.ctrl))) return false;
    const toViewer = new THREE.Vector3().subVectors(this.view.camera.position, c.spot);
    const facing = c.normal.dot(toViewer) >= 0 ? 1 : -1;
    const { deltaY, deltaMode } = e;
    const pixels = wheelPixels({ deltaY, deltaMode, ctrlKey: false }, pagePx);
    this.move((pixels / 100) * NOTCH * toViewer.length() * facing);
    return true;
  }

  /** Whether an event is on the handles (over the canvas). */
  owns(target: EventTarget | null): boolean {
    return target instanceof Node && this.overlay.contains(target);
  }

  private onKey = (e: Event) => {
    this.ctrl = e instanceof KeyboardEvent && (e.key === "Control" ? e.type === "keydown" : e.ctrlKey);
  };

  private handle(): HTMLElement {
    const doc = this.view.host.ownerDocument;
    const el = doc.createElement("div");
    el.className = "section-handle";
    el.dataset.testid = "section-handle";
    el.innerHTML = `<div class="section-face"></div>${ARROW}`;
    this.overlay.appendChild(el);
    return el;
  }

  /** Drags a plane along its normal. */
  private drag(c: Cut, e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    this.activate(c);
    this.hover(null);
    const el = c.handle;
    el.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
    // the way it goes is set at the start: it does not bend as the plane comes nearer
    const along = this.along(c.spot, c.normal);
    let gone = 0;
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId || !along) return;
      const by = dragMetres(m.clientX - e.clientX, m.clientY - e.clientY, along);
      this.shift(c, by - gone);
      gone = by;
    };
    const end = () => {
      el.classList.remove("dragging");
      el.removeEventListener("pointermove", move);
      for (const t of ["pointerup", "pointercancel"]) el.removeEventListener(t, end);
    };
    el.addEventListener("pointermove", move);
    for (const t of ["pointerup", "pointercancel"]) el.addEventListener(t, end);
  }

  /** Puts the handles where their planes are on the screen: after every frame drawn. */
  place(): void {
    if (!this.on) return;
    for (const c of this.cuts) {
      this.keepInView(c);
      const a = this.along(c.spot, c.normal);
      const p = this.screen(c.spot);
      c.handle.hidden = !a || !p;
      if (!a || !p) continue;
      c.handle.style.transform = `translate(${p.x}px, ${p.y}px)`;
      const [face, arrow] = c.handle.children as unknown as [HTMLElement, SVGElement];
      face.style.transform = this.lying(c.spot, c.normal);
      const d = dragDirection(a);
      arrow.style.transform = `rotate(${Math.atan2(d.y, d.x) + Math.PI / 2}rad)`;
    }
    const hit = this.under;
    const p = hit && this.screen(hit.point);
    this.preview.hidden = !p;
    if (hit && p)
      this.preview.style.transform = `translate(${p.x}px, ${p.y}px) ${this.lying(hit.point, this.straight(hit))}`;
  }

  /** A handle out of the view comes to its plane's point in the middle of the view. */
  private keepInView(c: Cut): void {
    const p = this.screen(c.spot);
    const { clientWidth: w, clientHeight: h } = this.view.host;
    if (p && p.x > 0 && p.y > 0 && p.x < w && p.y < h) return;
    const spot = this.middle(c);
    if (spot) c.spot.copy(spot);
  }

  /** A plane's point in the middle of the view; null: that is not at the models. */
  private middle(p: CutPlane): THREE.Vector3 | null {
    const cam = this.view.camera;
    // (not where the camera looks: the view may be off its middle)
    const dir = new THREE.Vector3(0, 0, 0.5).unproject(cam).sub(cam.position).normalize();
    const t = -beyond(p, cam.position) / p.normal.dot(dir);
    const point = cam.position.clone().addScaledVector(dir, t);
    // a hair of room: a storey's plane may be at the top of all there is
    const room = this.view.bounds()?.clone().expandByScalar(0.01);
    return t > cam.near && room?.containsPoint(point) ? point : null;
  }

  /** A point in CSS pixels of the view; null: behind the viewer. */
  private screen(point: THREE.Vector3): { x: number; y: number } | null {
    const { camera, host } = this.view;
    const p = point.clone().project(camera);
    if (p.z > 1) return null;
    return { x: ((p.x + 1) / 2) * host.clientWidth, y: ((1 - p.y) / 2) * host.clientHeight };
  }

  /** Pixels a metre across the view at a point. */
  private perMetre(point: THREE.Vector3): number {
    const { camera, host } = this.view;
    const depth = new THREE.Vector3()
      .subVectors(point, camera.position)
      .dot(camera.getWorldDirection(new THREE.Vector3()));
    return host.clientHeight / (2 * Math.max(depth, camera.near) * Math.tan((camera.fov * Math.PI) / 360));
  }

  private along(at: THREE.Vector3, normal: THREE.Vector3): Along | null {
    const perMetre = this.perMetre(at);
    // a short step along the normal, so that it does not go behind the viewer
    const step = FACE_PX / perMetre;
    const p = this.screen(at);
    const q = this.screen(at.clone().addScaledVector(normal, step));
    if (!p || !q) return null;
    const facing = normal.dot(new THREE.Vector3().subVectors(this.view.camera.position, at)) > 0;
    return { x: (q.x - p.x) / step, y: (q.y - p.y) / step, perMetre, facing };
  }

  /** The CSS transform that lays a square on a plane. */
  private lying(at: THREE.Vector3, normal: THREE.Vector3): string {
    const p = this.screen(at);
    const step = FACE_PX / this.perMetre(at);
    const [a, b, c, d] = planeAxes(normal).flatMap((axis) => {
      const q = this.screen(at.clone().addScaledVector(axis, step));
      return p && q ? [(q.x - p.x) / FACE_PX, (q.y - p.y) / FACE_PX] : [0, 0];
    });
    return `matrix(${[a, b, c, d].map((x) => x.toFixed(4)).join(",")},0,0)`;
  }
}
