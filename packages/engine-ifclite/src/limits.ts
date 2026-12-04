/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Model size in the browser. There is no hard limit: above `noticeMB` (all open models together) the user is told the
// browser may get slow and asked whether to open it; the answer is theirs. Measured on an 8 GB machine
// (docs/benchmark/2026-12-03.md): the browser peaks at about 0.6 GB + 23 MB per IFC megabyte.

import { OPEN_DEFAULTS } from "@open-model-viewer/core";

/** The default (the user changes it in the settings menu; @open-model-viewer/core OPEN_DEFAULTS is the one place). */
export const SIZE_LIMITS = {
  /** Above this many MB the browser shows a notice before opening (it may be slow and use a lot of memory). */
  noticeMB: OPEN_DEFAULTS.noticeMB,
} as const;

export type SizeVerdict = "open" | "notice";

const MB = 1_000_000;

/** Whether `bytes` of IFC (the models already open included) opens at once or after the notice. */
export function sizeVerdict(bytes: number, limits: { noticeMB: number } = SIZE_LIMITS): SizeVerdict {
  return bytes <= limits.noticeMB * MB ? "open" : "notice";
}
