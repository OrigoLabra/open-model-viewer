/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { createNativeEngine, IFCLITE_HOST_COMMANDS, NATIVE_COMMANDS } from "./native-engine.ts";
import type { DesktopHost, Ipc, McpCall, NativeEngineStatus, OpenRequest, RecentFile, Unsubscribe } from "./types.ts";

/** Command and event names; the Rust side (apps/desktop/src-tauri/src/lib.rs) registers the same names. */
export const COMMANDS = {
  openDialog: "open_model_dialog",
  language: "app_language",
  takeOpenRequests: "take_open_requests",
  readModel: "read_model_file",
  recentFiles: "recent_files",
  openRecent: "open_recent",
  clearRecent: "clear_recent_files",
  window: "app_window",
  mcpTake: "mcp_take",
  mcpAnswer: "mcp_answer",
  mcpSave: "mcp_save",
  nativeEngine: "native_engine_status",
} as const;

/** Every command the shell registers (apps/desktop/src-tauri: build.rs, capabilities/main.json, lib.rs). */
export const ALL_COMMANDS: readonly string[] = [
  ...Object.values(COMMANDS),
  ...IFCLITE_HOST_COMMANDS,
  ...Object.values(NATIVE_COMMANDS),
];

/** Emitted (without payload) when the shell has queued open requests; the UI then drains the queue. */
export const OPEN_REQUESTED_EVENT = "omv://open-requested";

/** Emitted (without payload) when an assistant has asked something, and when an app without its window gets it. */
export const MCP_ASKED_EVENT = "omv://mcp-asked";
export const WINDOW_SHOWN_EVENT = "omv://window-shown";

/** True inside the Tauri webview (same test IFClite's `isTauri()` uses). */
export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function createDesktopHost(ipc: Ipc): DesktopHost {
  return {
    openDialog: (add = false) => ipc.invoke<void>(COMMANDS.openDialog, { add }),
    language: async (lang) =>
      (await ipc.invoke<string>(COMMANDS.language, { lang: lang ?? null })) === "fi" ? "fi" : "en",

    async onOpenRequest(handler) {
      let lastId = -1;
      let draining: Promise<void> = Promise.resolve();
      // Drains one at a time so a nudge that arrives mid-drain cannot deliver the same request twice.
      const drain = () => {
        draining = draining.then(async () => {
          const requests = await ipc.invoke<OpenRequest[]>(COMMANDS.takeOpenRequests);
          for (const r of requests) {
            if (r.id <= lastId) continue;
            lastId = r.id;
            handler(r);
          }
        });
        return draining;
      };
      // Listen first, then drain: nothing queued before or after subscribing is missed.
      const unlisten: Unsubscribe = await ipc.listen(OPEN_REQUESTED_EVENT, () => void drain());
      await drain();
      return unlisten;
    },

    async readModel(request) {
      const bytes = await ipc.invoke<ArrayBuffer>(COMMANDS.readModel, { path: request.path });
      return new File([bytes], request.name, { type: "application/x-step" });
    },

    recentFiles: () => ipc.invoke<RecentFile[]>(COMMANDS.recentFiles),
    openRecent: (path) => ipc.invoke<void>(COMMANDS.openRecent, { path }),
    clearRecentFiles: () => ipc.invoke<void>(COMMANDS.clearRecent),
    window: (show = false) => ipc.invoke<boolean>(COMMANDS.window, { show }),
    onWindowShown: (handler) => ipc.listen(WINDOW_SHOWN_EVENT, handler),

    async onMcpCall(handler) {
      const answer = async (call: McpCall) => {
        const { text, refused } = await handler(call);
        await ipc.invoke<void>(COMMANDS.mcpAnswer, { id: call.id, text, refused });
      };
      // the shell gives each call once
      const drain = async () => {
        for (const call of await ipc.invoke<McpCall[]>(COMMANDS.mcpTake)) answer(call).catch((e) => console.error(e));
      };
      const unlisten = await ipc.listen(MCP_ASKED_EVENT, () => void drain());
      await drain();
      return unlisten;
    },
    saveTable: (name, data) => ipc.invoke<string>(COMMANDS.mcpSave, { name, data: [...data] }),

    nativeEngine: () => ipc.invoke<NativeEngineStatus>(COMMANDS.nativeEngine),
    native: createNativeEngine(ipc),
  };
}

let host: Promise<DesktopHost | null> | undefined;

/**
 * The desktop host, or null in a browser. `@tauri-apps/api` is loaded only inside the shell, so the web build
 * carries no desktop code on its first load.
 */
export function getDesktopHost(): Promise<DesktopHost | null> {
  host ??= isDesktop()
    ? Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]).then(([core, event]) =>
        createDesktopHost({
          invoke: (command, args) => core.invoke(command, args),
          listen: (name, handler) => event.listen(name, () => handler()),
        }),
      )
    : Promise.resolve(null);
  return host;
}
