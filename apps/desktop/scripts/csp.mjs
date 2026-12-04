/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The desktop app uses the web app's Content-Security-Policy with one change: the page may also talk to the Tauri
// shell over IPC (`ipc:` on macOS/Linux, `http://ipc.localhost` on Windows). Nothing else, so no network access.

export const IPC_SOURCES = ["ipc:", "http://ipc.localhost"];

/** @param {string} webCsp the policy from apps/web/vite.config.ts */
export function desktopCsp(webCsp) {
  const directives = webCsp
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);
  if (!directives.some((d) => d.startsWith("connect-src "))) throw new Error("web CSP has no connect-src");
  return directives.map((d) => (d.startsWith("connect-src ") ? `${d} ${IPC_SOURCES.join(" ")}` : d)).join("; ");
}

/** Reads the CSP constant out of apps/web/vite.config.ts without importing Vite. @param {string} viteConfigSource */
export function webCspFrom(viteConfigSource) {
  const m = viteConfigSource.match(/export const CSP\s*=\s*"([^"]+)"/);
  if (!m) throw new Error("CSP constant not found in apps/web/vite.config.ts");
  return m[1];
}

/**
 * The web build carries its CSP in a <meta> tag. In the desktop app Tauri sends the policy as a header (from
 * tauri.conf.json, adding hashes for its own scripts), so the tag is removed to keep exactly one policy in force.
 * @param {string} html
 */
export function stripCspMeta(html) {
  return html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/i, "");
}
