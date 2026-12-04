/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The 3D view benchmark's options and frame statistics (bench.ts), apart so they can be tested without a page.
import { parseVariant, type ViewerVariant } from "@open-model-viewer/viewer";

export interface BenchOptions {
  /** The drawing variant (`ViewerVariant`, partial). */
  variant?: unknown;
  /** Seconds of camera turn at display pace. */
  turnSeconds?: number;
  /** Frames drawn one at a time with a wait for the GPU, and the most seconds they may take. */
  costFrames?: number;
  costSeconds?: number;
  /** Pause after each phase, so the runner can read the memory of a quiet process. */
  settleMs?: number;
}

/** Defaults of the measurement, in one place. */
export const BENCH_DEFAULTS = { turnSeconds: 10, costFrames: 60, costSeconds: 30, settleMs: 2000 } as const;

/** Frame times (ms): count, mean, median, 95th percentile, worst, and the rate they make. */
export function frameStats(ms: readonly number[]) {
  const s = [...ms].sort((a, b) => a - b);
  const at = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : Number.NaN);
  const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : Number.NaN;
  return {
    frames: s.length,
    meanMs: mean,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    maxMs: s.at(-1) ?? Number.NaN,
    fps: 1000 / mean,
  };
}

export type ParsedOptions = Required<Omit<BenchOptions, "variant">> & { variant: ViewerVariant };

/** Options from the query value; anything missing or invalid takes the default. */
export function parseBenchOptions(raw: string | null): ParsedOptions {
  let o: BenchOptions = {};
  try {
    o = raw ? (JSON.parse(raw) as BenchOptions) : {};
  } catch {
    o = {};
  }
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
  return {
    variant: parseVariant(o?.variant),
    turnSeconds: num(o?.turnSeconds, BENCH_DEFAULTS.turnSeconds),
    costFrames: num(o?.costFrames, BENCH_DEFAULTS.costFrames),
    costSeconds: num(o?.costSeconds, BENCH_DEFAULTS.costSeconds),
    settleMs: num(o?.settleMs, BENCH_DEFAULTS.settleMs),
  };
}
