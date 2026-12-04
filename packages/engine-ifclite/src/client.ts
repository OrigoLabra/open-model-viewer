/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The page's side of the index worker.
import type { ModelIndexData } from "@open-model-viewer/core";
import type { IndexMessage } from "./protocol.ts";

export interface IndexOptions {
  /** Aborts the reading (the worker is terminated, its memory freed at once). */
  signal?: AbortSignal;
}

/** Reads the model index in a worker. The bytes are handed over to the worker (the caller's copy is detached). */
export function readIndexInWorker(
  bytes: Uint8Array,
  opts: IndexOptions = {},
): Promise<{ index: ModelIndexData; ms: number }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const worker = new Worker(new URL("./index.worker.ts", import.meta.url), { type: "module" });
    const stop = () => worker.terminate();
    opts.signal?.addEventListener("abort", () => {
      stop();
      reject(new DOMException("Aborted", "AbortError"));
    });
    worker.onmessage = (e: MessageEvent<IndexMessage>) => {
      stop();
      const m = e.data;
      if (m.type === "done") resolve({ index: m.index, ms: m.ms });
      else reject(new Error(m.message));
    };
    worker.onerror = (e) => {
      stop();
      reject(new Error(e.message || "The index worker failed"));
    };
    worker.postMessage({ bytes }, [bytes.buffer]);
  });
}
