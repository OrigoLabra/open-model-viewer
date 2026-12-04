---
"@open-model-viewer/viewer": minor
"@open-model-viewer/web": minor
"@open-model-viewer/desktop": minor
---

Desktop app, large models: the geometry cache groups elements into 32 m cubes, and the 3D view skips tiles out of view and elements too small to see (under half a pixel; two pixels and a triangle budget while the camera moves). The viewer takes the thresholds as the `culling` option and `setCulling()`, with `CULLING_DEFAULTS`. Models cached by an earlier version are meshed again.
