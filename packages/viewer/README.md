# @open-model-viewer/viewer

The 3D view of [Open Model Viewer](https://github.com/OrigoLabra/open-model-viewer) on [three.js](https://threejs.org):
WebGPU where the browser has it, WebGL 2 otherwise (three's `WebGPURenderer` falls back by itself), so a model opens
without WebGPU and even without a GPU (software WebGL – slow to turn, but it shows). Browser only.

> Pre-release (0.x), not yet on npm. The API may change until 1.0.

## Example

```ts
import { Viewer } from "@open-model-viewer/viewer";

const viewer = new Viewer(document.getElementById("view")!, { hiddenClasses: ["IfcSpace"] });
await viewer.ready; // viewer.backend: "webgpu" | "webgl2"
viewer.onPick = (id, add) => viewer.select(id === null ? [] : [id]);
// e.g. GeometryStreamer of @open-model-viewer/engine-ifclite
for await (const batch of batches) {
  viewer.addMeshes(0, batch.meshes);
  viewer.addInstanced(0, batch.instanced);
}
await viewer.fit();
```

- **Streaming:** every `addMeshes` batch becomes one merged mesh per transparency (vertex colours, double-sided: IFC's
  triangle winding is unreliable). Draw calls stay few however many elements a model has.
- **Repeated geometry:** `addInstanced` takes templates with their occurrences (row-major 3 × 4 transforms); a
  template is uploaded once (also when a later batch brings it again: found by its contents) and drawn by one instanced
  mesh per transparency. Picking, selection and hiding work on occurrences as on merged meshes.
- **Geometry tiles** (the desktop app's large models): `addTile(slot, index, buffer, source)` uploads a tile of the
  desktop cache (`decodeTile`, the format of `crates/tiles`) as it is – positions as u16 fractions of the tile's cube,
  normals in 4 bytes, 12 bytes a vertex – one draw per tile and transparency. The parts' colours are a small table
  the vertex shader looks up (4 bytes a part): selection and hiding write only that. The page keeps no copy once the
  GPU has a tile: `source.pick` answers the ray for its triangles (the desktop app: Rust, on the tiles on disk) and
  `source.load` reads a tile again when the GPU drops the view.
- **Culling** (geometry tiles): tiles out of view are not drawn, and a tile's elements are drawn only down to those
  that would be under `stillPx` pixels (0.5). Tiles keep their elements largest first, so this is one index range a
  tile. While the camera moves, the limit is `movingPx` (2) and is raised until at most `movingTriangles` (4 M) are
  drawn. `settleMs` (150) after it stops, the view is drawn once in full. The defaults are `CULLING_DEFAULTS`; the
  `culling` option and `setCulling(partial)` change them.
- **Several models:** each has a slot; an element's id is `slot × 2^28 + express id` (`globalId()` of
  `@open-model-viewer/core`), slot 0 keeps the express ids. `removeModel(slot)` takes one model out, `clear()` all.
  Vertices are stored relative to the first mesh's origin, so float32 stays precise far from IFC's origin.
- **Picking** maps the hit triangle to its element through a table of triangle ranges; **selection** recolours the
  element's vertices; **hiding** leaves its triangles out of the indexes drawn (a copy of them, kept only while something
  in that mesh is hidden). The scene is drawn only when something changed.
- **Set aside:** `setAside(ids, on, why?)` takes out of the view what is switched off rather than hidden (such as
  spaces): not drawn and not counted in `hiddenCount`, and `setVisible` does not bring it back. Each reason (`why`) is
  kept apart: an element is back when none is left. `hiddenClasses` are set aside as they arrive (`why`: `"class"`).
- **See-through:** `setSeeThrough(ids, on)` draws elements faint, and picking, turning and zooming pass them. How faint:
  the option `seeThroughOpacity` (0.1) and `setSeeThroughOpacity(opacity)`; at 1 they are drawn and picked as
  solid. Only meshes with such elements get a second draw; when none are see-through it costs nothing.
- **Section:** `viewer.section` cuts everything with planes: `cutFace(hit)` at a face (level or upright, also where the
  face slopes), `viewer.cutAbove(height)` above
  a height (metres from IFC's zero), then `move`, `flip`, `remove`, `clear`. The GPU clips (`ClippingGroup`), so moving
  a plane costs no more than drawing a frame, and with no plane there is no cost. Cut-away parts are not picked,
  turned about or zoomed to. Opaque elements are filled where they are cut, their outlines found by
  [`@ifc-lite/drawing-2d`](https://www.npmjs.com/package/@ifc-lite/drawing-2d) (loaded with the first cut) in at most
  8 ms a frame: a large model's filling, and that of geometry tiles, comes when the plane rests. Not filled:
  transparent and see-through elements, open surfaces, an element with over 5 000 lines in the plane.
  `section.editing` shows the handles (`.section-*` in the page's styles); `section.onChange` follows the planes.
- **Measuring:** `viewer.measure`: `click(hit)` twice gives `result`, the distance in metres (straight, horizontal,
  vertical); `editing` shows the points and the line (`.measure-*` in the page's styles), `onChange` follows them. Points
  catch corners and edges with `SnapDetector` of
  [`@ifc-lite/renderer`](https://www.npmjs.com/package/@ifc-lite/renderer) (loaded with the first point). An element's
  triangles in geometry tiles are read again with `source.load`.
- **Tools:** `setTool({ click, hover })` gives a tool the view's clicks and the faces under the pointer (`RayHit`:
  element, point, normal); `setTool(null)` gives them back to picking. The host has `data-tool` meanwhile.
- **Camera:** drag turns about the point under the pointer, the wheel zooms toward the point under the cursor (its step
  a share of the distance: it stops in front of a surface, never through it, and never stalls in empty space). The
  point is found by one ray per press and per wheel gesture: the elements' boxes cull, then only those elements'
  triangles are tried – no acceleration structure, no extra memory. Hidden elements are ignored.
- **View cube:** a CSS 3D cube in the view's corner (no second scene, no extra draws) that turns with the camera; a
  face, edge or corner glides the camera to that side and fits the visible elements. `viewFrom(dir)` does the same
  from code; `setViewCubeLabels(labels)` sets its words. Colours come from the page (`.viewcube`, `.viewcube-face`,
  `.viewcube-zone`, `.lit`).

Main methods: `addMeshes(slot, meshes)`, `addInstanced(slot, templates)`, `addTile(slot, index, buffer, source)`, `removeModel(slot)`, `clear()`, `fit(ids?)`, `select(ids)`,
`setVisible(ids, on)`, `isVisible(id)`, `setAside(ids, on, why?)`, `isAside(id, why?)`, `setSeeThrough(ids, on)`, `setSeeThroughOpacity(opacity)`, `isSeeThrough(id)`, `has(id)`, `ids()`, `pickAt(x, y)`, `cutAbove(height)`, `setTool(tool)`, `viewFrom(dir)`, `setViewCubeLabels(labels)`,
`keepInView(point)`, `setHighlight(color)`, `setCulling(culling)`, `stats()`, `dispose()`. Callbacks: `onPick`, `onSelect`, `onVisibility`. Options: `highlight`, `hiddenClasses`, `seeThroughOpacity`, `forceWebGL`, `culling`.

## License

MPL-2.0
