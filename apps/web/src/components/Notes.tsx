/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// What to know of how the models' parts were counted: a small button, there only when there is something, and its
// dialog of a line each.
import { TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";

export function Notes() {
  const { t } = useT();
  useUi((s) => s.dataVersion);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const { notes } = session;
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
  }, [open]);
  // the models were closed with it open
  const none = !notes.length;
  useEffect(() => {
    if (none) setOpen(false);
  }, [none]);
  if (none) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm notes"
        aria-haspopup="dialog"
        aria-label={`${t("notes.title")}: ${notes.length}`}
        title={t("notes.title")}
        onClick={() => setOpen(true)}
        data-testid="notes"
      >
        <TriangleAlert size={15} />
        {notes.length}
      </button>
      {open && (
        <dialog
          ref={ref}
          className="dialog"
          aria-labelledby="notes-title"
          onClose={() => setOpen(false)}
          data-testid="notes-dialog"
        >
          <div className="dialog-head">
            <h2 id="notes-title">{t("notes.title")}</h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={t("common.close")}
              onClick={() => ref.current?.close()}
            >
              <X size={16} />
            </button>
          </div>
          <ul className="notes-list">
            {notes.map((n) => (
              <li key={n.kind} data-note={n.kind}>
                <span>
                  {t(`notes.${n.kind}`, { count: n.count })}
                  {n.differ ? ` ${t("notes.differ", { count: n.differ })}` : ""}
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    session.select({ ids: n.ids });
                    ref.current?.close();
                  }}
                >
                  {t("notes.show")}
                </button>
              </li>
            ))}
          </ul>
        </dialog>
      )}
    </>
  );
}
