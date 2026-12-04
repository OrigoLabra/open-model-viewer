/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The native model index's worker: its bytes become text, the text the compact index, the compact index the model
// index – all off the page's thread and out of the page's memory. Only the model index goes back to the page; the
// text and the compact form go with this worker, which ends after one model (its memory is freed at once).
import { expandBytes, type IndexReply } from "./model-index.ts";

self.onmessage = (e: MessageEvent<ArrayBuffer>) => {
  let reply: IndexReply;
  try {
    reply = { type: "done", index: expandBytes(e.data) };
  } catch (err) {
    reply = { type: "error", message: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(reply);
};
