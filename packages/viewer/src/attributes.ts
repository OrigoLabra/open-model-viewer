/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The merged meshes' vertex data in as few bytes as the picture allows. Normals and colours take a byte per component
// and four components (the GPU's vertex formats have no three-byte ones): 8 bytes a vertex instead of 24 as float32.
//
// Colours are stored sRGB-encoded, as the view's 8-bit output shows them, and decoded to linear in the shader: an
// 8-bit linear colour would band in dark tones, an 8-bit sRGB one is what the screen gets anyway. Normals are signed
// bytes: their direction is off by at most about half a degree, below one step of the output's shading.

/** A linear colour component (0–1) as an sRGB-encoded byte. */
export function srgb8(linear: number): number {
  const c = Math.min(Math.max(linear, 0), 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/** The linear value of an sRGB-encoded byte (what the shader decodes it to). */
export function linearOf(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Writes the normal at `src[i..i+2]` as signed bytes to `dst[j..j+2]` (the fourth byte is left as it is). */
export function packNormal(src: ArrayLike<number>, i: number, dst: Int8Array, j: number): void {
  const x = src[i];
  const y = src[i + 1];
  const z = src[i + 2];
  // unit length as given; one that is not (or none at all) is scaled to it, so no component leaves the byte's range
  const l = Math.hypot(x, y, z) || 1;
  dst[j] = Math.round((x / l) * 127);
  dst[j + 1] = Math.round((y / l) * 127);
  dst[j + 2] = Math.round((z / l) * 127);
}

/**
 * Vertex normals of an indexed mesh (four signed bytes a vertex), the triangles' normals summed by area at each
 * vertex: what a mesh's normals are when the GPU lost them and only its positions and indexes are kept.
 */
export function vertexNormals(pos: Float32Array, ind: ArrayLike<number>, vertices: number): Int8Array {
  const sum = new Float32Array(vertices * 3);
  for (let k = 0; k + 2 < ind.length; k += 3) {
    const a = ind[k] * 3;
    const b = ind[k + 1] * 3;
    const c = ind[k + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const p of [a, b, c]) {
      sum[p] += nx;
      sum[p + 1] += ny;
      sum[p + 2] += nz;
    }
  }
  const out = new Int8Array(vertices * 4);
  for (let v = 0; v < vertices; v++) packNormal(sum, v * 3, out, v * 4);
  return out;
}
