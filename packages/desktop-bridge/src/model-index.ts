/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The native model index as the page gets it: Rust sends the compact format as JSON bytes (packages/core
// compact-index), which become the ModelIndexData in a worker. A large model's index is tens of MB of JSON, its parsed
// compact form several times that; read on the page's thread both would stay in the page's memory as garbage until
// a collection, at the moment the tables are being made from the index.
import { type CompactIndex, expandIndex, type ModelIndexData } from "@open-model-viewer/core";

export type IndexReply = { type: "done"; index: ModelIndexData } | { type: "error"; message: string };

/** The model index of the compact format's JSON bytes. */
export function expandBytes(bytes: ArrayBuffer): ModelIndexData {
  return expandIndex(JSON.parse(new TextDecoder().decode(bytes)) as CompactIndex);
}

/**
 * The model index of the compact format's JSON bytes, made in a worker (the bytes are handed over, not copied); where
 * there are no workers, here. Aborting ends the worker.
 */
export function expandInWorker(bytes: ArrayBuffer, signal?: AbortSignal): Promise<ModelIndexData> {
  if (typeof Worker === "undefined") return Promise.resolve(expandBytes(bytes));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./index.worker.ts", import.meta.url), { type: "module" });
    const stop = () => {
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      stop();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort);
    worker.onmessage = (e: MessageEvent<IndexReply>) => {
      stop();
      if (e.data.type === "done") resolve(e.data.index);
      else reject(new Error(e.data.message));
    };
    worker.onerror = (e) => {
      stop();
      reject(new Error(e.message || "The model index worker failed"));
    };
    worker.postMessage(bytes, [bytes]);
  });
}
