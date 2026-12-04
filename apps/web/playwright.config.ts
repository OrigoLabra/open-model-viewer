/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { defineConfig, devices } from "@playwright/test";

// OMV_E2E_PORT: a port of its own for a run next to another (an existing server on the port is reused outside CI)
const PORT = Number(process.env.OMV_E2E_PORT ?? 5192);

export default defineConfig({
  testDir: "./test",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  fullyParallel: false,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1440, height: 900 }, acceptDownloads: true },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `./node_modules/.bin/vite build --logLevel warn && ./node_modules/.bin/vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
