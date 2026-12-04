/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// IFC → Fragments conversion off the page's thread (That Open's IfcImporter, web-ifc inside).
import { IfcImporter } from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";

// IfcImporter calls IfcAPI.Init() without arguments: on a cross-origin isolated page web-ifc then starts its
// multi-threaded build, whose thread workers cannot start inside a module worker. Single-threaded, as in the app.
const init = WEBIFC.IfcAPI.prototype.Init;
WEBIFC.IfcAPI.prototype.Init = function (handler) {
  return init.call(this, handler, true);
};

self.onmessage = async (e: MessageEvent<{ bytes: Uint8Array; wasm: string }>) => {
  try {
    const t = performance.now();
    const importer = new IfcImporter();
    importer.wasm = { path: e.data.wasm, absolute: true };
    importer.parseOnce = true; // one parse for geometry and attributes: half the memory
    const frag = await importer.process({ bytes: e.data.bytes, raw: false });
    (self as unknown as Worker).postMessage({ frag, ms: performance.now() - t }, [frag.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
