/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Messages between the page and the index worker.
import type { ModelIndexData } from "@open-model-viewer/core";

export interface IndexRequest {
  bytes: Uint8Array;
}

export type IndexMessage = { type: "done"; index: ModelIndexData; ms: number } | { type: "error"; message: string };
