/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useT } from "../i18n/index.ts";
import { setUi, useUi } from "../store.ts";
import { AUTHOR, ORG, REPO } from "./TopBar.tsx";

declare const __APP_VERSION__: string;

export function About() {
  const { t } = useT();
  const open = useUi((s) => s.about);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="about-title"
      onClose={() => setUi({ about: false })}
      data-testid="about"
    >
      <div className="dialog-head">
        <h2 id="about-title">{t("about.title")}</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-label={t("common.close")}
          onClick={() => setUi({ about: false })}
        >
          <X size={16} />
        </button>
      </div>
      <dl className="about">
        <dt>{t("about.version")}</dt>
        <dd>{__APP_VERSION__}</dd>
        <dt>{t("about.license")}</dt>
        <dd>
          {t("about.licenseText")}{" "}
          <a href="https://mozilla.org/MPL/2.0/" target="_blank" rel="noopener noreferrer">
            MPL-2.0
          </a>
        </dd>
        <dt>{t("about.warranty")}</dt>
        <dd>{t("about.warrantyText")}</dd>
        <dt>{t("about.source")}</dt>
        <dd>
          <a href={REPO} target="_blank" rel="noopener noreferrer">
            github.com/OrigoLabra/open-model-viewer
          </a>
        </dd>
        <dt>{t("about.privacy")}</dt>
        <dd>{t("about.privacyText")}</dd>
      </dl>
      <div className="about-foot muted">
        <p>
          Open Model Viewer{" "}
          <a href={ORG} target="_blank" rel="noopener noreferrer">
            {t("about.by")}
          </a>
        </p>
        <p>
          {t("about.madeBy")}{" "}
          <a href={AUTHOR} target="_blank" rel="noopener noreferrer" data-testid="author">
            Kerkko Niemi
          </a>
        </p>
      </div>
    </dialog>
  );
}
