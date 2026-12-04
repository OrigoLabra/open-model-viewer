# @open-model-viewer/engine-ifclite

IFC in the browser and in Node for [Open Model Viewer](https://github.com/OrigoLabra/open-model-viewer), on
[IFClite](https://ifclite.dev) (MPL-2.0): IFClite's parser reads the properties into the compact model index of
`@open-model-viewer/core`, and IFClite's Rust/WASM geometry kernel streams the meshes in batches for a renderer
(`@open-model-viewer/viewer`, or your own three.js code).

> Pre-release (0.x), not yet on npm. The API may change until 1.0.

## Entry points

| Import | Use |
|---|---|
| `readIndexInWorker(bytes, { signal })` | Browser: parses and reads the model index in a Web Worker. Abort with an `AbortSignal` (the worker is terminated). |
| `new GeometryStreamer()` · `stream(bytes, { signal, onProgress })` | Browser: the model's geometry, a batch at a time (an async iterator): `{ meshes, instanced }` – plain meshes, and repeated geometry once with its occurrences (IFClite's instanced shards turned into Y up; a file under 2 MB has none). Several models streamed by one instance share one coordinate frame (federation); `reset()` starts a new one. |
| `readIndex(bytes)`, `IfcLiteReader` (`@open-model-viewer/engine-ifclite/reader`) | Node or your own worker: the reader alone. |
| `SIZE_LIMITS`, `sizeVerdict(bytes)` | The default size notice (300 MB of IFC, no hard limit); the app decides with `openWarning` and the user's setting (`@open-model-viewer/core`) |

## Browser: open a model

```ts
import { GeometryStreamer, readIndexInWorker } from "@open-model-viewer/engine-ifclite";
import { Viewer } from "@open-model-viewer/viewer";

const viewer = new Viewer(document.getElementById("view")!);
await viewer.ready;
const bytes = new Uint8Array(await file.arrayBuffer());
const indexing = readIndexInWorker(bytes.slice()); // the worker takes its own copy
for await (const batch of new GeometryStreamer().stream(bytes)) {
  viewer.addMeshes(0, batch.meshes);
  viewer.addInstanced(0, batch.instanced);
}
const { index } = await indexing; // ModelIndexData for the panels and the takeoff
await viewer.fit();
```

- **WASM from your own origin.** IFClite locates its `.wasm` with `new URL(…, import.meta.url)`; Vite and webpack 5 bundle
  it as an asset, so nothing is fetched from a CDN. With Vite, exclude `@ifc-lite/wasm` from `optimizeDeps`.
- **Cross-origin isolation** (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`)
  gives IFClite a pool of geometry workers (SharedArrayBuffer). Without it the geometry streams from one worker: slower,
  but the model opens.
- **Instancing is off.** IFClite's instanced path only works for the first of several models (repeated elements of the
  others would be missing); every element comes as a plain mesh instead, which the viewer merges per batch.
- **Coordinates:** metres, Y up; `world = origin + position`. The first model's offset from IFC's far-away world
  coordinates is reused for every later model, so federated models line up.

## Node: read properties only

```ts
import { readFileSync } from "node:fs";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";

const index = await readIndex(new Uint8Array(readFileSync("model.ifc")));
```

The reader walks IFClite's columnar store (every entity indexed by id and type, attributes decoded on demand) and builds
the same `ModelIndexData` as the earlier web-ifc reader did: attributes, type, material (layers with thickness),
classification, systems and groups, coverings, property and quantity sets (own and the type's), the spatial tree and the
storeys' elevations; lengths, areas and volumes in metres, m² and m³ by the model's own units. Every set is stored once.

## License

MPL-2.0
