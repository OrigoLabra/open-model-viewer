/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
export { type IndexOptions, readIndexInWorker } from "./client.ts";
export {
  fromShard,
  type GeometryBatch,
  type GeometryInstanced,
  type GeometryMesh,
  GeometryStreamer,
  isVoidClass,
  type StreamOptions,
} from "./geometry.ts";
export { SIZE_LIMITS, type SizeVerdict, sizeVerdict } from "./limits.ts";
export { IfcLiteReader, parseStore, readIndex } from "./reader.ts";
