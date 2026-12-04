/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The desktop app (apps/desktop): models the user opens there (File → Open… / Add Model…, the Open and Add buttons,
// Finder/Explorer, drag and drop, Open Recent) arrive as open requests, each saying whether it goes next to the open
// models. Large ones (the user's setting) go to the native IFClite engine in Rust; the rest are read and opened like a
// picked file. Several models of either engine can be open together. The shell's menus and dialogs follow the page's language. In a
// browser none of this loads.
import { engineFor, requestMode } from "@open-model-viewer/core";
import { type DesktopHost, getDesktopHost, isDesktop, type OpenRequest } from "@open-model-viewer/desktop-bridge";
import { session } from "./session.ts";
import { openSettings, setUi, ui, useUi } from "./store.ts";

// Shift held while files are dropped on the window replaces the open models (as on the web page). The shell's drop
// event carries no keys: the page follows Shift itself (while the window has the keyboard).
let shift = false;
if (typeof window !== "undefined") {
  const track = (e: KeyboardEvent) => {
    shift = e.shiftKey;
  };
  window.addEventListener("keydown", track, true);
  window.addEventListener("keyup", track, true);
  window.addEventListener("blur", () => {
    shift = false;
  });
}

let host: DesktopHost | null = null;
let started = false;
let queue: Promise<void> = Promise.resolve();

/** True inside the desktop app (known before the host has loaded). */
export const inDesktop = isDesktop;

/** The desktop host once loaded, else null (in a browser always). */
export const desktopHost = (): DesktopHost | null => host;

/** Subscribes to the shell's open requests (once; a no-op in a browser). */
export async function startDesktop(): Promise<void> {
  if (started || !isDesktop()) return;
  started = true;
  host = await getDesktopHost();
  const h = host;
  if (!h) return;
  void syncLanguage(h);
  const status = await h.nativeEngine().catch(() => null);
  if (status?.memory) session.memory = status.memory;
  await h.onOpenRequest((req) => {
    queue = queue.then(() => openRequest(h, req, status)).catch((e) => console.error(e));
  });
}

/** The user's choice goes to the shell (its menus are rebuilt in it); without one, the page takes the shell's language
 *  (the operating system's: a webview may report another). */
async function syncLanguage(h: DesktopHost): Promise<void> {
  useUi.subscribe((s, prev) => {
    if (s.langSet && (s.lang !== prev.lang || !prev.langSet)) h.language(s.lang).catch((e) => console.error(e));
  });
  const s = ui();
  const lang = await h.language(s.langSet ? s.lang : null).catch(() => null);
  if (lang && !ui().langSet) setUi({ lang });
}

async function openRequest(h: DesktopHost, req: OpenRequest, status: { available: boolean } | null): Promise<void> {
  const add = requestMode(req.add, session.openModels().length, shift) === "add";
  if (engineFor(req.size, !!status?.available, openSettings()) === "native")
    await session.openNative(h.native, req, add);
  else await session.openLazy(req.name, req.size, () => h.readModel(req), add);
}
