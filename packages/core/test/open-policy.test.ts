/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { dropMode, engineFor, OPEN_DEFAULTS, openWarning, requestMode } from "../src/open-policy.ts";

const MB = 1_000_000;

describe("open policy", () => {
  it("routes by the user's setting, the native engine only where there is one", () => {
    const at = OPEN_DEFAULTS.nativeMB * MB;
    expect(engineFor(at, true)).toBe("native");
    expect(engineFor(at - 1, true)).toBe("web");
    expect(engineFor(5e9, false)).toBe("web");
    // the user's own threshold, and the native engine turned off
    expect(engineFor(60 * MB, true, { ...OPEN_DEFAULTS, nativeMB: 50 })).toBe("native");
    expect(engineFor(5e9, true, { ...OPEN_DEFAULTS, native: false })).toBe("web");
  });

  it("warns, never forbids: above the notice the user chooses next to, in place of or cancel", () => {
    const s = { ...OPEN_DEFAULTS, noticeMB: 300 };
    // a large model alone in the native engine: what it is for
    expect(openWarning(1000 * MB, [], "replace", "native", s)).toBeNull();
    // replacing the open ones: only the new model counts
    expect(openWarning(1000 * MB, [50 * MB], "replace", "native", s)).toBeNull();
    // alone in the browser engine above the notice: open or cancel
    expect(openWarning(400 * MB, [], "replace", "web", s)).toEqual({ total: 400 * MB, canAdd: false });
    expect(openWarning(200 * MB, [], "replace", "web", s)).toBeNull();
    // next to open models, any engine: the total counts and the user can also replace
    expect(openWarning(1000 * MB, [50 * MB], "add", "native", s)).toEqual({ total: 1050 * MB, canAdd: true });
    expect(openWarning(20 * MB, [1000 * MB], "add", "web", s)).toEqual({ total: 1020 * MB, canAdd: true });
    expect(openWarning(100 * MB, [100 * MB], "add", "web", s)).toBeNull();
    // "add" with nothing open is a plain open
    expect(openWarning(400 * MB, [], "add", "web", s)).toEqual({ total: 400 * MB, canAdd: false });
    // the user's own threshold
    expect(openWarning(100 * MB, [100 * MB], "add", "web", { ...s, noticeMB: 150 })).not.toBeNull();
  });

  it("adds a dropped file to open models, Shift replaces them", () => {
    expect(dropMode(0, false)).toBe("replace");
    expect(dropMode(2, false)).toBe("add");
    expect(dropMode(2, true)).toBe("replace");
  });

  it("follows the desktop shell's add flag, a drop as on the web page", () => {
    expect(requestMode(true, 0, false)).toBe("add"); // Add Model… (nothing open: a plain open, see openWarning)
    expect(requestMode(true, 3, true)).toBe("add");
    expect(requestMode(false, 3, false)).toBe("replace"); // Open…, Recent, Finder
    expect(requestMode(null, 3, false)).toBe("add"); // a drop onto open models
    expect(requestMode(null, 3, true)).toBe("replace"); // with Shift
    expect(requestMode(null, 0, false)).toBe("replace");
  });
});
