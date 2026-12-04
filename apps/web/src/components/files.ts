/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Opening files: the picker, drag and drop on the page, and ?model= for development and tests.

import { desktopHost } from "../desktop.ts";
import { t } from "../i18n/index.ts";
import { session } from "../session.ts";
import { toast } from "../store.ts";

let input: HTMLInputElement | null = null;

function fileInput(): HTMLInputElement {
  if (!input) {
    input = document.createElement("input");
    input.type = "file";
    input.accept = ".ifc,.IFC";
    input.multiple = true;
    input.hidden = true;
    input.dataset.testid = "file-input";
    input.addEventListener("change", () => {
      void openAll([...(input?.files ?? [])], adding);
      if (input) input.value = "";
    });
    document.body.appendChild(input);
  }
  return input;
}

let adding = false;

/** Opens files one after the other: the first in place of the open models (unless `add`), the rest next to it. */
async function openAll(files: File[], add: boolean): Promise<void> {
  for (const [i, f] of files.entries()) await session.openFile(f, add || i > 0);
}

/** The file picker: several files can be chosen (they open together). `add` keeps the open models. */
export function pickFile(add = false): void {
  // the desktop app's own dialog: the files are opened by path (large ones by the native engine), also when added
  const host = desktopHost();
  if (host) {
    void host.openDialog(add);
    return;
  }
  adding = add;
  fileInput().click();
}

/** The hidden file input exists from the start (tests set files on it). */
export const ensureFileInput = (): void => void fileInput();

/** Dropped files: with models open they are added (Shift: in place of them). */
export function openDropped(files: FileList | undefined | null, replace = false): void {
  const ifc = [...(files ?? [])].filter((x) => /\.ifc$/i.test(x.name));
  if (ifc.length) void openAll(ifc, !replace && session.openModels().length > 0);
  else toast(t("file.dropOnlyIfc"));
}
