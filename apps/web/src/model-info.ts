/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What the properties panel shows of an open model when nothing is selected: who made its file, with what, when and in
// which format. Nothing here knows React, the store or the language's words.
import type { ModelIndexData } from "@open-model-viewer/core";

export type ModelRowKey = "format" | "application" | "author" | "time";

/** A model's rows; what its file leaves empty (or fills with a dash or the like) has none. */
export function modelRows(d: ModelIndexData, locale: string): [ModelRowKey, string][] {
  const said = (s = "") => (/[\p{L}\p{N}]/u.test(s) ? s.trim() : "");
  const h = d.header;
  const rows: [ModelRowKey, string][] = [
    ["format", said(d.schema)],
    ["application", said(h?.application)],
    ["author", [...new Set([said(h?.author), said(h?.organization)])].filter(Boolean).join(", ")],
    ["time", timeText(said(h?.time), locale)],
  ];
  return rows.filter(([, v]) => v);
}

/** The header's time_stamp in the language's format and the user's time; one that is not ISO 8601 as it is. */
export function timeText(time: string, locale: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.exec(time);
  const date = new Date(time);
  // a day the month does not have would roll over to the next month
  if (!m || Number.isNaN(date.getTime()) || Number(m[3]) > new Date(Number(m[1]), Number(m[2]), 0).getDate())
    return time;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
