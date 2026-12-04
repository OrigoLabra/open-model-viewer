# Libraries

The app is built from small packages. Use them to read IFC data, make takeoff tables or show a model in your own
web app. All are MPL-2.0 and written in TypeScript.

| Package | What it does | Runs in |
|---|---|---|
| [`@open-model-viewer/core`](./core) | Model data types, the compact model index, IFC text helpers | anywhere |
| [`@open-model-viewer/engine-ifclite`](./engine-ifclite) | IFC → model index (IFClite parser, in a worker) and streamed geometry (IFClite WASM) | browser, Node (reader) |
| [`@open-model-viewer/takeoff`](./takeoff) | Tables, grouping, sums, CSV and Excel export | anywhere |
| [`@open-model-viewer/viewer`](./viewer) | 3D view on three.js (WebGPU, WebGL 2 fallback), several models at once | browser |

::: warning Pre-release
The packages are at 0.x and not yet published to npm. The API may change until 1.0.
:::

## Quick start

Read an IFC file, make a table of its walls and write it as CSV. This code is type-checked and run against the
public sample model in CI, so it stays correct:

<<< @/examples/quickstart.ts#quickstart

## API reference

Generated from the source comments: [API reference](/docs/api/).
