---
"@open-model-viewer/web": patch
"@open-model-viewer/viewer": patch
"@open-model-viewer/engine-ifclite": patch
---

Openings are no longer drawn as translucent boxes at doors and windows: geometry that no element of the model owns (it has no class, storey or properties) is left out of the 3D view. See-through elements look the same whatever order they are drawn in: only the nearest see-through surface is blended, so at a high slider value an outer wall's far side no longer shows over its near side. IFClite updated to 10.1.0 (geometry), 11.4.3 (parser) and 33.0.0 (the desktop's native engine).
