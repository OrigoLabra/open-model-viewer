/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without types
import {
  appTree,
  newWebkit,
  parseFootprint,
  parseGpuMemory,
  parseWinProcesses,
  rssByKind,
  webkitProcesses,
} from "../scripts/os-memory.mjs";

const WK = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices";

describe("the desktop app's processes on macOS", () => {
  const table = [
    { pid: 1, ppid: 0, rss: 10, cmd: "/sbin/launchd" },
    {
      pid: 50,
      ppid: 1,
      rss: 100,
      cmd: `${WK}/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent`,
    },
    { pid: 60, ppid: 1, rss: 200, cmd: `${WK}/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU` },
    {
      pid: 70,
      ppid: 1,
      rss: 5,
      cmd: `${WK}/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking`,
    },
    {
      pid: 80,
      ppid: 1,
      rss: 300,
      cmd: `${WK}/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent`,
    },
    { pid: 90, ppid: 1, rss: 40, cmd: "/path/to/open-model-viewer" },
  ];

  it("finds WebKit's helpers by kind and the ones that are new", () => {
    const all = webkitProcesses(table);
    expect([...all]).toEqual([
      [50, "page"],
      [60, "GPU"],
      [70, "other"],
      [80, "page"],
    ]);
    const before = new Map([[50, "page"]]);
    expect([...newWebkit(before, all).keys()]).toEqual([60, 70, 80]);
  });

  it("sums resident memory by kind", () => {
    const kinds = new Map([
      [60, "GPU"],
      [80, "page"],
      [90, "app"],
    ]);
    expect(rssByKind(kinds, table)).toEqual({ GPU: 200, page: 300, app: 40 });
  });

  it("reads footprint's byte output, now and at peak", () => {
    const text = [
      "======================================================================",
      "com.apple.WebKit.GPU [60]: 64-bit    Footprint: 6358272 B (16384 bytes per page)",
      "======================================================================",
      "",
      "Auxiliary data:",
      "    phys_footprint: 6391040 B",
      "    phys_footprint_peak: 7898368 B",
      "com.apple.WebKit.WebContent [80]: 64-bit    Footprint: 100 B (16384 bytes per page)",
      "    phys_footprint: 1000 B",
      "    phys_footprint_peak: 5000 B",
    ].join("\n");
    expect(parseFootprint(text)).toEqual({ 60: { now: 6391040, peak: 7898368 }, 80: { now: 1000, peak: 5000 } });
    expect(parseFootprint("")).toEqual({});
  });
});

describe("the desktop app's processes on Windows", () => {
  const exe = "C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\131.0\\msedgewebview2.exe";
  const json = JSON.stringify([
    { ProcessId: 4, ParentProcessId: 0, Name: "System", CommandLine: null, WorkingSetSize: 100 },
    { ProcessId: 100, ParentProcessId: 9, Name: "open-model-viewer.exe", CommandLine: "x", WorkingSetSize: 1000 },
    {
      ProcessId: 110,
      ParentProcessId: 100,
      Name: "msedgewebview2.exe",
      CommandLine: `"${exe}" --embedded-browser-webview=1`,
      WorkingSetSize: 2000,
      PeakWorkingSetSize: 3,
      PageFileUsage: 1,
      PeakPageFileUsage: 4,
    },
    {
      ProcessId: 120,
      ParentProcessId: 110,
      Name: "msedgewebview2.exe",
      CommandLine: `"${exe}" --type=gpu-process`,
      WorkingSetSize: 3000,
    },
    {
      ProcessId: 130,
      ParentProcessId: 110,
      Name: "msedgewebview2.exe",
      CommandLine: `"${exe}" --type=renderer`,
      WorkingSetSize: 4000,
    },
    {
      ProcessId: 140,
      ParentProcessId: 110,
      Name: "msedgewebview2.exe",
      CommandLine: `"${exe}" --type=utility`,
      WorkingSetSize: 5,
    },
    {
      ProcessId: 200,
      ParentProcessId: 1,
      Name: "msedgewebview2.exe",
      CommandLine: `"${exe}" --type=renderer`,
      WorkingSetSize: 9,
    },
  ]);

  it("reads Win32_Process in bytes (its peaks and commit are in KB)", () => {
    const t = parseWinProcesses(json);
    expect(t).toHaveLength(7);
    expect(t[2]).toMatchObject({ pid: 110, ppid: 100, rss: 2000, rssPeak: 3072, private: 1024, privatePeak: 4096 });
    expect(t[0].cmd).toBe("");
    // one process comes as an object, not an array; broken output is no processes
    expect(parseWinProcesses(JSON.stringify({ ProcessId: 1, ParentProcessId: 0 }))).toHaveLength(1);
    expect(parseWinProcesses("")).toEqual([]);
    expect(parseWinProcesses("oops")).toEqual([]);
  });

  it("finds WebView2's processes under the app, not another app's", () => {
    const kinds = appTree(parseWinProcesses(json), 100);
    expect([...kinds]).toEqual([
      [100, "app"],
      [110, "other"],
      [120, "GPU"],
      [130, "page"],
      [140, "other"],
    ]);
  });

  it("sums the GPU counters by process", () => {
    const rows = [
      { Name: "pid_120_luid_0x00000000_0x0000D1F0_phys_0", DedicatedUsage: 500, SharedUsage: 10 },
      { Name: "pid_120_luid_0x00000000_0x0000E2A1_phys_0", DedicatedUsage: 0, SharedUsage: 5 },
      { Name: "pid_130_luid_0x00000000_0x0000D1F0_phys_0", DedicatedUsage: 7, SharedUsage: 0 },
      { Name: "_Total", DedicatedUsage: 1, SharedUsage: 1 },
    ];
    expect(parseGpuMemory(JSON.stringify(rows))).toEqual({
      120: { dedicated: 500, shared: 15 },
      130: { dedicated: 7, shared: 0 },
    });
    expect(parseGpuMemory("")).toEqual({});
  });
});
