/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The properties panel when nothing is selected: the open models' files.
import { useT } from "../i18n/index.ts";
import { modelRows } from "../model-info.ts";
import { session } from "../session.ts";

export function ModelInfo() {
  const { t, L } = useT();
  return (
    <>
      {session.openModels().map(({ slot, name, data }) => (
        <section key={slot} aria-label={name}>
          <div className="insp-head">
            <span className="insp-title">{name}</span>
          </div>
          <dl className="props">
            {modelRows(data, L.locale).map(([key, value]) => (
              <div key={key} className="prop">
                <dt>{t(`inspector.file.${key}`)}</dt>
                <dd>
                  <span className="val">{value}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="hint insp-sub">{t("inspector.empty")}</p>
    </>
  );
}
