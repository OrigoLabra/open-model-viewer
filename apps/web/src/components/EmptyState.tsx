/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { Box, FolderOpen } from "lucide-react";
import { useT } from "../i18n/index.ts";
import { pickFile } from "./files.ts";

export function EmptyState() {
  const { t } = useT();
  return (
    <div className="empty">
      <div className="empty-card">
        <div className="empty-art">
          <Box size={28} strokeWidth={1.5} />
        </div>
        <h2>{t("file.dropTitle")}</h2>
        <p>{t("file.dropText")}</p>
        <button type="button" className="btn btn-primary" onClick={() => pickFile()}>
          <FolderOpen size={16} />
          {t("file.chooseFile")}
        </button>
      </div>
    </div>
  );
}
