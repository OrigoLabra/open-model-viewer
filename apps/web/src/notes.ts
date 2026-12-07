/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { type Dataset, LABELS, type Note, takeoffNotes } from "@open-model-viewer/takeoff";
import { t } from "./i18n/index.ts";
import { session } from "./session.ts";
import { ui } from "./store.ts";

/** A note about the count in words. */
export const noteText = (n: Note): string =>
  [t(`notes.${n.kind}`, { count: n.count }), ...(n.differ ? [t("notes.differ", { count: n.differ })] : [])].join(" ");

/** The notes (`session.notes`) as they are of the rows the table now shows. */
export function notesOf(d: Dataset): Note[] {
  const m = session.index;
  if (!m || !session.notes.length) return [];
  const { rows } = session.view(d);
  const ids = new Set(rows.map((r) => r.id));
  const { of, counted, apart, unsure } = session.copies;
  const copies = {
    of: new Map([...of].filter(([id]) => ids.has(id))),
    counted,
    apart: apart.filter((id) => ids.has(id)),
    unsure: unsure.filter((id) => ids.has(id)),
  };
  return takeoffNotes(m, copies, [{ ...d, rows: [...rows] }], LABELS[ui().lang]);
}
