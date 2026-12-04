// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! Vertex attributes in as few bytes as the picture allows, 16 a vertex:
//!
//! - position: four u16 (the fourth is 0, for the GPU's 4-byte alignment), each a fraction of the tile's **cube**, the
//!   cube's edge being the box's longest side. One scale for all three axes keeps the view's normal matrix a rotation
//!   (a scale per axis would skew the normals). Step = edge / 65535: 1 mm on a 65 m tile, 3 mm on a 200 m one.
//! - normal: four i8, `round(n · 127)` of the unit normal (the fourth byte 0): about half a degree off at most.
//! - colour: four u8, the colour sRGB-encoded (decoded to linear in the shader), the fourth 255. 8-bit linear would
//!   band in dark tones.
//!
//! Normals and colours are exactly what packages/viewer/src/attributes.ts writes for the merged meshes of the web path.

use crate::Bbox;

/// Steps of a quantised position component.
pub const STEPS: f32 = 65535.0;

/// Where a tile's positions are measured from, and their step: position = origin + q × scale (q 0–65535 per axis).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cube {
    pub origin: [f32; 3],
    /// The cube's edge / 65535 (metres a step); 0 for a box without size.
    pub scale: f32,
}

impl Cube {
    /// The cube that holds `b`, anchored at its min corner.
    pub fn of(b: &Bbox) -> Self {
        let edge = (b[3] - b[0]).max(b[4] - b[1]).max(b[5] - b[2]).max(0.0);
        Self { origin: [b[0], b[1], b[2]], scale: edge / STEPS }
    }

    /// The largest distance a quantised position is from the real one (half a step on each axis).
    pub fn max_error(&self) -> f32 {
        self.scale * 0.5 * 3f32.sqrt()
    }

    pub fn quantize(&self, p: [f32; 3]) -> [u16; 4] {
        let q = |k: usize| {
            if self.scale > 0.0 { ((p[k] - self.origin[k]) / self.scale).round().clamp(0.0, STEPS) as u16 } else { 0 }
        };
        [q(0), q(1), q(2), 0]
    }

    pub fn dequantize(&self, q: [u16; 4]) -> [f32; 3] {
        [0, 1, 2].map(|k| self.origin[k] + q[k] as f32 * self.scale)
    }
}

/// A normal (x, y, z; any length) as four signed bytes. A zero normal stays zero.
pub fn pack_normal(n: [f32; 3]) -> [i8; 4] {
    let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    let l = if l > 0.0 && l.is_finite() { l } else { 1.0 };
    let b = |v: f32| (v / l * 127.0).round().clamp(-127.0, 127.0) as i8;
    [b(n[0]), b(n[1]), b(n[2]), 0]
}

/// A linear colour component (0–1) as an sRGB-encoded byte (attributes.ts `srgb8`).
pub fn srgb8(linear: f32) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let s = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (s * 255.0).round() as u8
}

/// The linear value of an sRGB-encoded byte (attributes.ts `linearOf`).
pub fn linear_of(byte: u8) -> f32 {
    let s = byte as f32 / 255.0;
    if s <= 0.040_45 { s / 12.92 } else { ((s + 0.055) / 1.055).powf(2.4) }
}

/// An RGBA colour (0–1, linear) as the four bytes of a vertex: sRGB red, green, blue and 255. Alpha is the group's.
pub fn pack_colour(c: [f32; 4]) -> [u8; 4] {
    [srgb8(c[0]), srgb8(c[1]), srgb8(c[2]), 255]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_come_back_within_half_a_step() {
        let b: Bbox = [-12.5, 0.0, 3.0, 52.5, 10.0, 4.0];
        let cube = Cube::of(&b);
        assert!((cube.scale - 65.0 / STEPS).abs() < 1e-9);
        for p in [[-12.5, 0.0, 3.0], [52.5, 10.0, 4.0], [7.123_456, 9.999, 3.5], [0.0, 0.000_1, 3.000_7]] {
            let back = cube.dequantize(cube.quantize(p));
            let d = ((back[0] - p[0]).powi(2) + (back[1] - p[1]).powi(2) + (back[2] - p[2]).powi(2)).sqrt();
            assert!(d <= cube.max_error() + 1e-5, "{p:?} → {back:?}: {d}");
        }
        assert!(cube.max_error() < 0.001, "a 65 m tile keeps a millimetre");
    }

    #[test]
    fn a_box_without_size_and_points_outside_are_safe() {
        let flat = Cube::of(&[1.0, 2.0, 3.0, 1.0, 2.0, 3.0]);
        assert_eq!(flat.scale, 0.0);
        assert_eq!(flat.quantize([1.0, 2.0, 3.0]), [0, 0, 0, 0]);
        let cube = Cube::of(&[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]);
        assert_eq!(cube.quantize([-5.0, 0.5, 9.0]), [0, 32768, 65535, 0]);
    }

    #[test]
    fn normals_and_colours_match_the_viewers_bytes() {
        assert_eq!(pack_normal([0.0, 0.0, 2.0]), [0, 0, 127, 0]);
        assert_eq!(pack_normal([0.0, -1.0, 0.0]), [0, -127, 0, 0]);
        assert_eq!(pack_normal([0.0, 0.0, 0.0]), [0, 0, 0, 0]);
        assert_eq!(pack_normal([1.0, 1.0, 0.0]), [90, 90, 0, 0]);
        // attributes.ts: srgb8(0.5) = 188, srgb8(0.002) = 7
        assert_eq!(pack_colour([0.0, 0.5, 1.0, 0.3]), [0, 188, 255, 255]);
        assert_eq!(srgb8(0.002), 7);
        for b in [0u8, 7, 100, 188, 255] {
            assert_eq!(srgb8(linear_of(b)), b);
        }
    }
}
