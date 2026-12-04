/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Benchmark variants of the 3D view: set by bench.ts (?omvBench only) before the view is made; empty in normal use.
import type { ViewerDebug } from "@open-model-viewer/viewer";

export const viewerDebug: { current?: ViewerDebug } = {};
