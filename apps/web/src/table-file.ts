/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The table as shown, as a file: what the export menu downloads and Claude saves.
import { type Dataset, delimited, LABELS, workbook } from "@open-model-viewer/takeoff";
import { session } from "./session.ts";
import { ui } from "./store.ts";

export type TableFormat = "xlsx" | "csv";

const baseName = (d: Dataset) =>
  `${session.fileName || "model"}_${d.label.toLowerCase().replace(/\s+/g, "_")}`.replace(/[\\/:*?"<>|]+/g, "_");

/** The table as text (`sep`: the language's CSV separator, or "\t" for the clipboard). */
export const tableText = (d: Dataset, sep: string): string =>
  delimited(session.view(d), session.keysOf(d), ui().sort, sep, LABELS[ui().lang]);

export function tableFile(d: Dataset, format: TableFormat): { name: string; data: Uint8Array } {
  const L = LABELS[ui().lang];
  const data =
    format === "xlsx"
      ? workbook(session.view(d), session.keysOf(d), ui().sort, L)
      : new TextEncoder().encode(`﻿${tableText(d, L.csvSep)}`);
  return { name: `${baseName(d)}.${format}`, data };
}
