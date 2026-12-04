/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

/** Cross-origin isolation: SharedArrayBuffer for IFClite's worker pool and an exact memory measurement
 *  (performance.measureUserAgentSpecificMemory). */
const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

/** Serves /models/<key>.ifc from the paths in models.local.json (git-ignored): the models stay where they are. */
function models(): Plugin {
  const file = resolve(here, "models.local.json");
  const table = (): Record<string, string> => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
  const serve = (url: string | undefined, res: import("node:http").ServerResponse, next: () => void) => {
    if (url === "/models/index.json") {
      // keys starting with "_" are served but not listed: private models stay out of the results' model list
      const list = Object.entries(table())
        .filter(([k, p]) => !k.startsWith("$") && !k.startsWith("_") && existsSync(resolve(here, p)))
        .map(([key, p]) => ({ key, name: p.split("/").pop(), bytes: statSync(resolve(here, p)).size }));
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(list));
      return;
    }
    const m = url?.match(/^\/models\/([a-z0-9_-]+)\.ifc$/i);
    const p = m && table()[m[1]];
    if (!p) return next();
    const abs = resolve(here, p);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(statSync(abs).size));
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    createReadStream(abs).pipe(res);
  };
  return {
    name: "bench-models",
    configureServer: (s) => void s.middlewares.use((req, res, next) => serve(req.url, res, next)),
    configurePreviewServer: (s) => void s.middlewares.use((req, res, next) => serve(req.url, res, next)),
  };
}

export default defineConfig({
  base: "./",
  plugins: [models()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@ifc-lite/wasm", "web-ifc", "@thatopen/fragments"] },
  server: { port: 5199, headers: ISOLATION },
  preview: { port: 5198, headers: ISOLATION },
  build: { target: "es2022", manifest: true, chunkSizeWarningLimit: 10000 },
});
