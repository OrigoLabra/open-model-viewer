/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import * as app from "../app-version.mjs";

const ROOT: string = app.ROOT;
const text = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** A throwaway copy of just the files the version script touches. */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "omv-release-"));
  for (const f of [
    "package.json",
    "apps/web/package.json",
    "apps/desktop/package.json",
    "apps/claude-plugin/manifest.json",
    "apps/claude-plugin/.claude-plugin/plugin.json",
    "apps/desktop/src-tauri/Cargo.toml",
    "Cargo.lock",
    ".github/release-notes.md",
  ]) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    cpSync(join(ROOT, f), join(dir, f));
  }
  writeFileSync(join(dir, "CHANGELOG.md"), `${app.ROOT_CHANGELOG_HEAD}\n`);
  return dir;
}

describe("app version", () => {
  it("is the same in every copy of the repository", () => {
    expect(app.check(ROOT)).toEqual([]);
  });

  it("desktop bundle and About read it from package.json, not a copy of their own", () => {
    expect(JSON.parse(text("apps/desktop/src-tauri/tauri.conf.json")).version).toBe("../package.json");
    // web: the About dialog shows __APP_VERSION__, defined from apps/web/package.json in apps/web/vite.config.ts
  });

  it("set writes every place, check catches drift and a wrong tag", () => {
    const dir = fixture();
    app.setVersion(dir, "1.4.0-beta.2");
    expect(new Set(Object.values(app.readVersions(dir)))).toEqual(new Set(["1.4.0-beta.2"]));
    expect(app.check(dir, "v1.4.0-beta.2")).toEqual([]);
    expect(app.check(dir, "v1.4.0")).toEqual(["tag v1.4.0 does not match the app version v1.4.0-beta.2"]);
    // a dependency's "version" further down Cargo.toml / package.json is not touched
    expect(readFileSync(join(dir, "apps/desktop/src-tauri/Cargo.toml"), "utf8")).toMatch(/tauri = \{ version = "2"/);

    const web = join(dir, "apps/web/package.json");
    writeFileSync(web, readFileSync(web, "utf8").replace("1.4.0-beta.2", "1.5.0"));
    expect(app.check(dir)).toContain("apps/desktop/package.json: 1.4.0-beta.2, expected 1.5.0");
  });

  it("accepts SemVer with -beta.N / -rc.N only", () => {
    for (const ok of ["0.1.0", "1.0.0", "2.10.3-beta.0", "1.0.0-rc.12"]) expect(app.VERSION_RE.test(ok)).toBe(true);
    for (const bad of ["v1.0.0", "1.0", "01.0.0", "1.0.0-beta", "1.0.0+build.1"])
      expect(app.VERSION_RE.test(bad)).toBe(false);
    expect(() => app.setVersion(fixture(), "1.0")).toThrow(/not X\.Y\.Z/);
  });
});

describe("pending changesets", () => {
  it("counts new changesets, not the ones a beta already consumed (pre mode keeps their files)", () => {
    const dir = fixture();
    mkdirSync(join(dir, ".changeset"));
    writeFileSync(join(dir, ".changeset/README.md"), "");
    expect(app.pendingChangesets(dir)).toEqual([]);
    writeFileSync(join(dir, ".changeset/old-cats.md"), "");
    writeFileSync(join(dir, ".changeset/new-dogs.md"), "");
    expect(app.pendingChangesets(dir).sort()).toEqual(["new-dogs.md", "old-cats.md"]);
    writeFileSync(
      join(dir, ".changeset/pre.json"),
      JSON.stringify({ mode: "pre", tag: "beta", changesets: ["old-cats"] }),
    );
    expect(app.pendingChangesets(dir)).toEqual(["new-dogs.md"]);
  });
});

describe("changelog", () => {
  const webLog = `# @open-model-viewer/web

## 0.3.0

### Minor Changes

- 1a2b3c4: Room list can be exported to XLSX
  with the outline kept

### Patch Changes

- 9f8e7d6: Fix the search field losing focus
- Updated dependencies [1a2b3c4]
  - @open-model-viewer/takeoff@0.2.0

## 0.2.1

### Patch Changes

- Updated dependencies
  - @open-model-viewer/core@0.1.1
`;
  const desktopLog =
    "# @open-model-viewer/desktop\n\n## 0.3.0\n\n### Patch Changes\n\n- Fix the window title on Linux\n";

  it("moves the app changelogs into the root CHANGELOG.md, newest first, without dependency noise", () => {
    const dir = fixture();
    writeFileSync(
      join(dir, "CHANGELOG.md"),
      `${app.ROOT_CHANGELOG_HEAD}\n\n## 0.2.0 (2026-11-01)\n\n### Minor Changes\n\n- First beta\n`,
    );
    writeFileSync(join(dir, "apps/web/CHANGELOG.md"), webLog);
    writeFileSync(join(dir, "apps/desktop/CHANGELOG.md"), desktopLog);

    expect(app.mergeAppChangelogs(dir, "2026-12-24")).toEqual(["0.3.0", "0.2.1"]);
    expect(existsSync(join(dir, "apps/web/CHANGELOG.md"))).toBe(false);
    expect(existsSync(join(dir, "apps/desktop/CHANGELOG.md"))).toBe(false);
    const out = readFileSync(join(dir, "CHANGELOG.md"), "utf8");
    expect(out).toBe(`${app.ROOT_CHANGELOG_HEAD}

## 0.3.0 (2026-12-24)

### Minor Changes

- Room list can be exported to XLSX
  with the outline kept

### Patch Changes

- Fix the search field losing focus
- Fix the window title on Linux

## 0.2.1 (2026-12-24)

- Library updates only, see \`packages/*/CHANGELOG.md\`.

## 0.2.0 (2026-11-01)

### Minor Changes

- First beta
`);
    // running it again (no app changelogs left) changes nothing
    app.mergeAppChangelogs(dir, "2027-01-01");
    expect(readFileSync(join(dir, "CHANGELOG.md"), "utf8")).toBe(out);
  });

  it("release notes are bilingual, carry the version's changes and a beta banner only for pre-releases", () => {
    const dir = fixture();
    writeFileSync(join(dir, "apps/web/CHANGELOG.md"), webLog);
    app.mergeAppChangelogs(dir, "2026-12-24");

    const notes: string = app.releaseNotes(dir, "0.3.0");
    expect(notes).toMatch(/^## Suomeksi/);
    expect(notes).toContain("## In English");
    expect(notes).toContain("- Room list can be exported to XLSX\n  with the outline kept");
    expect(notes).toContain("blob/v0.3.0/CHANGELOG.md");
    expect(notes).not.toMatch(/{{|}}|Beta\.|<!--|Selaimessa/); // no placeholders; no web line without WEB_URL

    const withWeb: string = app.releaseNotes(dir, "0.3.0", { webUrl: "https://omv.example/" });
    expect(withWeb).toContain("https://omv.example/app/");

    const beta: string = app.releaseNotes(dir, "0.4.0-beta.0");
    expect(beta).toMatch(/^> \[!WARNING\]/);
    expect(beta).toContain("_No entry in CHANGELOG.md for this version._");
  });
});

describe("release workflows", () => {
  const release = text(".github/workflows/release.yml");
  const desktop = text(".github/workflows/release-desktop.yml");

  it("one tag push builds the desktop app once: release.yml calls release-desktop.yml, which has no trigger of its own", () => {
    expect(release).toMatch(/on:\n\s+push:\n\s+tags: \["v\*"\]/);
    expect(release).toContain("uses: ./.github/workflows/release-desktop.yml");
    expect(desktop).toMatch(/on:\n\s+workflow_call:/);
    expect(desktop).not.toMatch(/^\s+push:/m);
  });

  it("checks the tag against the app version before anything is built", () => {
    expect(release).toContain('node scripts/app-version.mjs check --tag "$GITHUB_REF_NAME"');
  });

  it("npm publishing stays off until the repository variable NPM_PUBLISH is set", () => {
    const npmJob = release.slice(release.indexOf("\n  npm:"));
    expect(npmJob).toMatch(/if: .*vars\.NPM_PUBLISH == 'true'/);
  });
});

describe("GitHub rulesets (.github/rulesets, applied by scripts/github/apply-settings.sh)", () => {
  const main = JSON.parse(text(".github/rulesets/main.json"));
  const tags = JSON.parse(text(".github/rulesets/release-tags.json"));
  const rule = (set: { rules: { type: string; parameters?: Record<string, unknown> }[] }, type: string) =>
    set.rules.find((r) => r.type === type);

  it("main changes only through squash-merged pull requests, nobody bypasses, no force push or deletion", () => {
    expect(main.conditions.ref_name.include).toContain("~DEFAULT_BRANCH");
    expect(main.bypass_actors).toEqual([]);
    expect(rule(main, "pull_request")?.parameters?.allowed_merge_methods).toEqual(["squash"]);
    for (const t of ["non_fast_forward", "deletion", "required_linear_history"]) expect(rule(main, t)).toBeDefined();
  });

  it("every required check is the name of a job that runs on pull requests", () => {
    const contexts: string[] = (
      (rule(main, "required_status_checks")?.parameters?.required_status_checks ?? []) as { context: string }[]
    ).map((c) => c.context);
    expect(contexts).toEqual(["Tests", "E2E", "Nothing leaks, licences OK"]);
    const jobs = (file: string) =>
      existsSync(join(ROOT, file)) ? [...text(file).matchAll(/^ {4}name: (.+)$/gm)].map((m) => m[1].trim()) : undefined;
    expect(jobs(".github/workflows/ci.yml")).toEqual(["Tests", "E2E"]);
    expect(text(".github/workflows/ci.yml")).toMatch(/on:\n\s+pull_request:/);
    // publish-check.yml comes from the publish-check branch; checked once both are merged
    const publish = jobs(".github/workflows/publish-check.yml");
    if (publish) expect(publish).toContain("Nothing leaks, licences OK");
  });

  it("release tags v* can be created only by admins and never moved or deleted", () => {
    expect(tags.target).toBe("tag");
    expect(tags.conditions.ref_name.include).toEqual(["refs/tags/v*"]);
    expect(tags.bypass_actors).toEqual([{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }]);
    for (const t of ["creation", "update", "deletion", "non_fast_forward"]) expect(rule(tags, t)).toBeDefined();
  });
});
