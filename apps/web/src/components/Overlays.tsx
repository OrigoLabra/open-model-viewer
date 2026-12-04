/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { Check, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { inDesktop } from "../desktop.ts";
import { formatNumber, useT } from "../i18n/index.ts";
import { openSettings, setUi, useUi } from "../store.ts";
import { openDropped } from "./files.ts";

export function ProgressOverlay() {
  const { t } = useT();
  const p = useUi((s) => s.progress);
  if (!p) return null;
  return (
    <div className="overlay progress" role="status" aria-live="polite" data-testid="progress">
      <div className="progress-card">
        <div className="progress-label">
          <span className="spinner" aria-hidden="true" />
          {t(`progress.${p.stage}`)}…
        </div>
        <div className={`bar${p.value == null ? " indeterminate" : ""}`}>
          <span style={{ width: p.value == null ? undefined : `${Math.round(p.value * 100)}%` }} />
        </div>
        {p.cancel && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.cancel}>
            {t("common.cancel")}
          </button>
        )}
      </div>
    </div>
  );
}

export function DropOverlay() {
  const { t } = useT();
  const [on, setOn] = useState(false);
  useEffect(() => {
    let depth = 0;
    const isFile = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      depth++;
      setOn(true);
    };
    const leave = (e: DragEvent) => {
      if (!isFile(e)) return;
      if (--depth <= 0) {
        depth = 0;
        setOn(false);
      }
    };
    const over = (e: DragEvent) => {
      if (isFile(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      depth = 0;
      setOn(false);
      openDropped(e.dataTransfer?.files, e.shiftKey);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  if (!on) return null;
  return (
    <div className="overlay drop">
      <div>
        <Upload size={28} />
        {t("file.dropHere")}
      </div>
    </div>
  );
}

export function Toast() {
  const toast = useUi((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setUi({ toast: null }), 3600);
    return () => clearTimeout(id);
  }, [toast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite" data-testid="toast">
      <Check size={16} />
      <span>{toast.text}</span>
    </div>
  );
}

/**
 * The warning before large models: the size of what would be open, the machine's memory when known, and the choice –
 * open (next to the open models, or in place of them) or cancel. Opening is the default answer; nothing is forbidden.
 */
export function TooLargeDialog() {
  const { t } = useT();
  const q = useUi((s) => s.tooLarge);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (q && !dlg.open) {
      dlg.showModal();
      // opening is the default answer (React's autoFocus does not reach a dialog opened with showModal)
      dlg.querySelector<HTMLButtonElement>('[data-testid="open-anyway"]')?.focus();
    }
    if (!q && dlg.open) dlg.close();
  }, [q]);
  const mb = (b: number) => formatNumber(Math.round(b / 1e6));
  const gb = (b: number) => formatNumber(b / 2 ** 30, { maximumFractionDigits: 1 });
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="large-title"
      onCancel={() => q?.answer("cancel")}
      data-testid="too-large"
    >
      {q && (
        <>
          <div className="dialog-head">
            <h2 id="large-title">{t("large.title")}</h2>
          </div>
          <div className="dialog-body">
            <p>
              {t(q.canAdd ? "large.together" : "large.alone", {
                name: q.name,
                size: mb(q.size),
                notice: formatNumber(openSettings().noticeMB),
              })}
            </p>
            {q.memory ? <p data-testid="large-memory">{t("large.memory", { memory: gb(q.memory) })}</p> : null}
            <p className="muted">{t(inDesktop() ? "large.settings" : "large.desktop")}</p>
          </div>
          <div className="dialog-foot">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => q.answer("cancel")}>
              {t("common.cancel")}
            </button>
            {q.canAdd && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => q.answer("replace")}
                data-testid="open-replace"
              >
                {t("large.replace")}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => q.answer(q.canAdd ? "add" : "replace")}
              data-testid="open-anyway"
            >
              {t(q.canAdd ? "large.add" : "large.open")}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
