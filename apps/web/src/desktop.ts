/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The desktop app (apps/desktop): models the user opens there (File → Open… / Add Model…, the Open and Add buttons,
// Finder/Explorer, drag and drop, Open Recent) arrive as open requests, each saying whether it goes next to the open
// models. Large ones (the user's setting) go to the native IFClite engine in Rust; the rest are read and opened like a
// picked file. Several models of either engine can be open together. The shell's menus and dialogs follow the page's
// language. An AI assistant's questions are answered too (mcp.ts). In a browser none of this loads.
import { engineFor, requestMode } from "@open-model-viewer/core";
import { type DesktopHost, getDesktopHost, isDesktop, type OpenRequest } from "@open-model-viewer/desktop-bridge";
import type { Shell } from "./actions.ts";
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
    queue = queue
      .then(() => openRequest(h, req, status))
      .catch((e) => console.error(e))
      .finally(opened(req.id).done);
  });
  const reveal = () => {
    queue = queue.then(() => showModels(h, status)).catch((e) => console.error(e));
    return queue;
  };
  await h.onWindowShown(() => void reveal());
  const { startMcp } = await import("./mcp.ts");
  await startMcp(h, shell(h, reveal));
}

/** When the model of an open request is open, or will not be. */
function opened(id: number): { is: Promise<void>; done: () => void } {
  let o = opens.get(id);
  if (!o) {
    let done = () => {};
    const is = new Promise<void>((r) => {
      done = r;
    });
    opens.set(id, (o = { is, done }));
  }
  return o;
}
const opens = new Map<number, { is: Promise<void>; done: () => void }>();

/** What an assistant's actions need of the app. */
const shell = (h: DesktopHost, reveal: () => Promise<void>): Shell => ({
  reveal: () => unlessAsked(reveal()),
  async open(a) {
    const requests = (a.requests ?? []) as { id: number; name: string }[];
    await unlessAsked(Promise.all(requests.map((r) => opened(r.id).is)));
    const open = session.openModels().map((m) => m.name);
    if (!ui().tooLarge && requests.some((r) => !open.includes(r.name)))
      throw new Error(ui().toast?.text ?? "The model was not opened.");
  },
  save: (name, data) => h.saveTable(name, data),
});

/** Waits for it, or until the app asks the user whether to open a large model. */
const unlessAsked = (wait: Promise<unknown>) =>
  new Promise<void>((resolve, reject) => {
    const stop = useUi.subscribe((s) => s.tooLarge && resolve());
    wait.then(() => resolve(), reject).finally(stop);
    if (ui().tooLarge) resolve();
  });

/** Models opened without the window: their data without their geometry, until there is something to see it in. */
let unseen: OpenRequest[] = [];

/** The window on the screen, the open models with their geometry. */
async function showModels(h: DesktopHost, status: { available: boolean } | null): Promise<void> {
  await h.window(true);
  const models = unseen;
  unseen = [];
  for (const [i, req] of models.entries()) await openModel(h, req, i > 0, status);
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
  if (!status?.available || (await h.window())) return openModel(h, req, add, status);
  unseen = add ? [...unseen, req] : [req];
  await session.openData(h.native, req, add);
}

async function openModel(
  h: DesktopHost,
  req: OpenRequest,
  add: boolean,
  status: { available: boolean } | null,
): Promise<void> {
  if (engineFor(req.size, !!status?.available, openSettings()) === "native")
    await session.openNative(h.native, req, add);
  else await session.openLazy(req.name, req.size, () => h.readModel(req), add);
}
