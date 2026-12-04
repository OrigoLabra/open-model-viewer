/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The three.js view shared by the web-ifc and Fragments engines: one camera, two lights, frames drawn on request.
import * as THREE from "three";

/** The camera direction every engine uses: from the south-east and above (Y up). */
export const VIEW_DIR = new THREE.Vector3(0.6, 0.7, 0.9).normalize();
export const FOV = 45;

export class ThreeView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 5000);
  readonly renderer: THREE.WebGLRenderer;
  readonly target = new THREE.Vector3();

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(1); // the same pixel count for every engine
    this.renderer.setClearColor(0xf4f5f7);
    host.appendChild(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.4, 1, 0.6);
    this.scene.add(sun);
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Camera to the box from VIEW_DIR, the box's bounding sphere filling the view. */
  fitBox(box: THREE.Box3): void {
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
    const d = r / Math.sin((FOV * Math.PI) / 360);
    this.camera.near = Math.max(d / 1000, 0.01);
    this.camera.far = d * 50;
    this.camera.position.copy(c).addScaledVector(VIEW_DIR, d);
    this.camera.lookAt(c);
    this.camera.updateProjectionMatrix();
    this.target.copy(c);
  }

  /** Turns the camera around the vertical axis through the target. */
  orbit(angle: number): void {
    const off = this.camera.position
      .clone()
      .sub(this.target)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    this.camera.position.copy(this.target).add(off);
    this.camera.lookAt(this.target);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) for (const x of mat) x.dispose();
      else mat?.dispose();
    });
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
