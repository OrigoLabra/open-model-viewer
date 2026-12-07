/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { NativeEngine } from "./native-engine.ts";

/** How a model reached the app. Every route ends in the same queue in the shell. */
export type OpenSource = "dialog" | "association" | "drop" | "recent" | "argv" | "assistant";

/** A model the user asked to open. Mirrors `OpenRequest` in apps/desktop/src-tauri/src/open.rs. */
export interface OpenRequest {
  /** Increasing per app run; lets the UI ignore a request it has already handled. */
  id: number;
  /** Absolute path. Only paths that came through a user action can be read back (see `readModel`). */
  path: string;
  /** File name without folders, for titles and lists. */
  name: string;
  /** Size in bytes when the request was made. */
  size: number;
  source: OpenSource;
  /**
   * Next to the open models (true: File → Add Model…, the Add button, the second and later of several files opened at
   * once), in place of them (false: File → Open…, Open Recent, Finder/Explorer), or null for a drop: the page decides
   * (added when models are open, Shift replaces).
   */
  add: boolean | null;
}

export interface RecentFile {
  path: string;
  name: string;
  /** False when the file has been moved or deleted since; the UI may grey it out. */
  exists: boolean;
}

/** Whether the native engine (IFClite, Rust) is built into this shell. */
export interface NativeEngineStatus {
  available: boolean;
  /** "ifc-lite". */
  engine: string | null;
  /** The engine's version, when available. */
  version: string | null;
  /** The machine's memory in bytes, when known (for the warning before large models are opened together). */
  memory?: number | null;
}

/** A question of an AI assistant. Mirrors `Call` in apps/desktop/src-tauri/src/mcp.rs. */
export interface McpCall {
  id: number;
  tool: string;
  args: Record<string, unknown>;
}

/** The answer, or (`refused`) why there is none. */
export interface McpAnswer {
  text: string;
  refused: boolean;
}

export type Unsubscribe = () => void;

/**
 * What the desktop shell offers the web UI. The web build never needs it: `getDesktopHost()` returns null in a
 * browser, so the UI keeps its own file input and drop zone there.
 */
export interface DesktopHost {
  /**
   * The shell's language (its menus and dialogs). With `lang`, the user's choice: kept and the menus rebuilt in it.
   * Without, a question: the kept choice, else the operating system's language.
   */
  language(lang?: "fi" | "en" | null): Promise<"fi" | "en">;
  /**
   * Shows the native open dialog; `add` keeps the open models. Chosen files arrive through `onOpenRequest` like every
   * other route (several open together).
   */
  openDialog(add?: boolean): Promise<void>;
  /**
   * Calls `handler` for every model the user opens: dialog, Finder/Explorer (file association), drag and drop,
   * Open Recent, or a path on the command line. Requests made before the UI subscribed are delivered at once.
   */
  onOpenRequest(handler: (request: OpenRequest) => void): Promise<Unsubscribe>;
  /** Reads an opened model's bytes. Rejects for a path that did not come through `onOpenRequest`. */
  readModel(request: OpenRequest): Promise<File>;
  recentFiles(): Promise<RecentFile[]>;
  openRecent(path: string): Promise<void>;
  clearRecentFiles(): Promise<void>;
  /** Whether the app has its window (an assistant can start it without); with `show`, it gets it. */
  window(show?: boolean): Promise<boolean>;
  /** Calls `handler` when an app started without its window gets it. */
  onWindowShown(handler: () => void): Promise<Unsubscribe>;
  /** Answers the questions of AI assistants, also those asked before the UI subscribed. */
  onMcpCall(handler: (call: McpCall) => Promise<McpAnswer>): Promise<Unsubscribe>;
  /** Saves a table (.xlsx, .csv) in Downloads, never over another file; its path. */
  saveTable(name: string, data: Uint8Array): Promise<string>;
  nativeEngine(): Promise<NativeEngineStatus>;
  /** The native engine: opens a model by path, streams its geometry and reads its data from Rust. */
  native: NativeEngine;
}

/** The two IPC primitives the host needs; injected so tests can run without a webview. */
export interface Ipc {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen(event: string, handler: () => void): Promise<Unsubscribe>;
}
