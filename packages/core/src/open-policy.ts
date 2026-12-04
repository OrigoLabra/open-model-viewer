/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// How a model is opened: which engine, and whether the user is asked first. Nothing here forbids anything: sizes only
// pick the engine and decide when the user is warned; the user's answer is final. The thresholds are defaults the user
// changes in the settings menu, kept here and nowhere else.

/** The defaults of the user's open settings. Measured on an 8 GB machine (docs/benchmark/2026-12-03.md):
 *  the browser peaks at about 0.6 GB + 23 MB per IFC megabyte and gets heavy above 100 MB. */
export const OPEN_DEFAULTS: OpenSettings = {
  /** Warn before opening when the models open together would be above this many MB. */
  noticeMB: 300,
  /** Desktop: open models of this many MB and more with the native engine. */
  native: true,
  nativeMB: 100,
};

export interface OpenSettings {
  noticeMB: number;
  native: boolean;
  nativeMB: number;
}

export type Engine = "native" | "web";

const MB = 1_000_000;

/** The engine for a model of `size` bytes: the native one on the desktop from `nativeMB` on, if the user has it on. */
export function engineFor(size: number, nativeAvailable: boolean, s: OpenSettings = OPEN_DEFAULTS): Engine {
  return nativeAvailable && s.native && size >= s.nativeMB * MB ? "native" : "web";
}

/** What the user asked for: next to the open models, or in place of them. */
export type OpenMode = "add" | "replace";
/** The user's answer to the warning. */
export type OpenAnswer = OpenMode | "cancel";

export interface OpenWarning {
  /** Bytes of IFC open after this one (in add mode the open models included). */
  total: number;
  /** Other models are open: the user can open this next to them or in place of them. */
  canAdd: boolean;
}

/**
 * Whether to warn before opening a model of `size` bytes, given the sizes of the models open now and what the user
 * asked for. Warned: when the models open together would be above `noticeMB` – adding to open models (any engine), or
 * a model alone in the browser engine (a model alone in the native engine is what it is for, no warning).
 * Null: open as asked.
 */
export function openWarning(
  size: number,
  open: readonly number[],
  mode: OpenMode,
  engine: Engine,
  s: OpenSettings = OPEN_DEFAULTS,
): OpenWarning | null {
  const others = open.reduce((a, b) => a + b, 0);
  const limit = s.noticeMB * MB;
  if (mode === "add" && open.length) {
    const total = size + others;
    return total > limit ? { total, canAdd: true } : null;
  }
  return engine === "web" && size > limit ? { total: size, canAdd: false } : null;
}

/** For a request whose mode the user did not state (a file dropped on the window): added when models are open,
 *  in place of them with Shift held, as on the web page. */
export function dropMode(modelsOpen: number, shift: boolean): OpenMode {
  return modelsOpen > 0 && !shift ? "add" : "replace";
}

/** A desktop open request's mode: `add` as the shell says (true: Add Model…, or the second and later of several files
 *  at once; false: Open…, Recent, Finder), null for a drop. */
export function requestMode(add: boolean | null, modelsOpen: number, shift: boolean): OpenMode {
  return add == null ? dropMode(modelsOpen, shift) : add ? "add" : "replace";
}
