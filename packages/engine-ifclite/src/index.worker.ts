/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The index worker: IFClite's parser reads the model and the reader builds the model index, off the page's thread.
// The parsed store lives only in this worker, which ends after one model: its memory is freed at once.
import type { IndexMessage, IndexRequest } from "./protocol.ts";
import { readIndex } from "./reader.ts";

const post = (m: IndexMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<IndexRequest>) => {
  try {
    const t = performance.now();
    const index = await readIndex(e.data.bytes);
    post({ type: "done", index, ms: performance.now() - t });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
