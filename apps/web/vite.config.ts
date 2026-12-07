/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Nothing leaves the page: the built page allows connections to its own origin only (also in public/_headers). */
export const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";

const csp = (): Plugin => ({
  name: "omv-csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

/** Cross-origin isolation (also in public/_headers): SharedArrayBuffer for IFClite's pool of geometry workers.
 *  Without it IFClite meshes in one streaming worker – slower, but the model still opens. */
const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

// Static build: relative base so dist/ can be hosted from any folder.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), csp()],
  // IFClite's WASM is bundled as an asset and served from the app's own origin (never a CDN)
  optimizeDeps: { exclude: ["@ifc-lite/wasm"] },
  worker: { format: "es" },
  server: { port: 5190, headers: ISOLATION },
  preview: { port: 5191, headers: ISOLATION },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
    sourcemap: true,
    // of IFClite's renderer only what measuring uses: its shaders and GPU library stay out
    rolldownOptions: {
      treeshake: { moduleSideEffects: [{ test: /[\\/]@(ifc-lite[\\/]renderer|luma\.gl)[\\/]/, sideEffects: false }] },
    },
  },
});
