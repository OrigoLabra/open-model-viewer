#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The app version: one number for web and desktop. Source of truth is apps/web/package.json, which Changesets bumps
// together with apps/desktop/package.json (a "fixed" group in .changeset/config.json). This script copies it to the
// places Changesets does not know about and turns the app's changelog into the root CHANGELOG.md.
//
//   node scripts/app-version.mjs check [--tag vX.Y.Z]   every copy matches (and the tag, when given); exit 1 if not
//   node scripts/app-version.mjs sync                   after `changeset version`: copy + root CHANGELOG.md
//   node scripts/app-version.mjs set X.Y.Z              write the version everywhere by hand (hotfix, emergencies)
//   node scripts/app-version.mjs notes X.Y.Z            GitHub Release notes (fi/en) for that version, to stdout
//   node scripts/app-version.mjs pending                changesets not yet in a version; exit 1 if any
//
// Where the version lives (tauri.conf.json reads apps/desktop/package.json; the About dialog gets
// __APP_VERSION__ from apps/web/package.json through Vite's define, the desktop About menu from tauri.conf.json):
//   apps/web/package.json, apps/desktop/package.json, package.json (root), apps/desktop/src-tauri/Cargo.toml, Cargo.lock,
//   apps/claude-plugin/manifest.json, apps/claude-plugin/.claude-plugin/plugin.json
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "apps/web/package.json";
const PACKAGE_JSONS = [
  SOURCE,
  "apps/desktop/package.json",
  "package.json",
  "apps/claude-plugin/manifest.json",
  "apps/claude-plugin/.claude-plugin/plugin.json",
];
const CARGO_TOML = "apps/desktop/src-tauri/Cargo.toml";
const CARGO_LOCK = "Cargo.lock";
const CRATE = "open-model-viewer-desktop";
const APP_CHANGELOGS = ["apps/web/CHANGELOG.md", "apps/desktop/CHANGELOG.md"];
const NOTES_TEMPLATE = ".github/release-notes.md";

/** X.Y.Z, optionally with a pre-release like -beta.0 or -rc.1 (what `changeset pre enter beta` produces). */
export const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[a-z]+\.(0|[1-9]\d*))?$/;
export const isPrerelease = (version) => version.includes("-");

const read = (root, file) => readFileSync(join(root, file), "utf8");
const write = (root, file, text) => writeFileSync(join(root, file), text);
const cargoTomlRe = /^(\[package\][^[]*?^version\s*=\s*")([^"]+)(")/m;
const cargoLockRe = new RegExp(`(name = "${CRATE}"\\nversion = ")([^"]+)(")`);

/** Every place the app version is written, keyed by file. */
export function readVersions(root = ROOT) {
  const out = {};
  for (const file of PACKAGE_JSONS) out[file] = JSON.parse(read(root, file)).version;
  out[CARGO_TOML] = read(root, CARGO_TOML).match(cargoTomlRe)?.[2];
  out[CARGO_LOCK] = read(root, CARGO_LOCK).match(cargoLockRe)?.[2];
  return out;
}

/** Problems as readable lines; empty when every copy equals apps/web/package.json (and the tag, if given). */
export function check(root = ROOT, tag) {
  const versions = readVersions(root);
  const want = versions[SOURCE];
  const errors = [];
  if (!VERSION_RE.test(want ?? "")) errors.push(`${SOURCE}: "${want}" is not X.Y.Z or X.Y.Z-beta.N`);
  for (const [file, v] of Object.entries(versions))
    if (v !== want) errors.push(`${file}: ${v ?? "no version"}, expected ${want}`);
  if (tag !== undefined && tag !== `v${want}`) errors.push(`tag ${tag} does not match the app version v${want}`);
  return errors;
}

/** Write `version` to every place. */
export function setVersion(root, version) {
  if (!VERSION_RE.test(version)) throw new Error(`"${version}" is not X.Y.Z or X.Y.Z-beta.N`);
  for (const file of PACKAGE_JSONS) {
    const text = read(root, file);
    write(root, file, text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`));
  }
  for (const [file, re] of [
    [CARGO_TOML, cargoTomlRe],
    [CARGO_LOCK, cargoLockRe],
  ]) {
    const text = read(root, file);
    if (!re.test(text)) throw new Error(`${file}: version of ${CRATE} not found`);
    write(root, file, text.replace(re, `$1${version}$3`));
  }
}

/**
 * Changeset files that no `changeset version` has consumed yet. In pre mode (betas) Changesets keeps the files until
 * `changeset pre exit` and lists the consumed ones in .changeset/pre.json, so those do not count.
 */
export function pendingChangesets(root = ROOT) {
  const dir = join(root, ".changeset");
  const pre = existsSync(join(dir, "pre.json")) ? JSON.parse(readFileSync(join(dir, "pre.json"), "utf8")) : undefined;
  const consumed = new Set(pre?.changesets ?? []);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .filter((f) => !consumed.has(f.slice(0, -3)));
}

// ---- changelog ---------------------------------------------------------------------------------------------------

const GROUP_ORDER = ["Major Changes", "Minor Changes", "Patch Changes"];
const LIBS_ONLY = "- Library updates only, see `packages/*/CHANGELOG.md`.";

/** Parse a Changesets-style changelog: `## <version> [(date)]`, `### <group>`, `- ` items (indented lines continue). */
export function parseChangelog(text) {
  const head = [];
  const sections = [];
  let section;
  let group;
  for (const line of text.split("\n")) {
    const v = line.match(/^## (\S+)(?:\s+\((\d{4}-\d{2}-\d{2})\))?/);
    if (v) {
      section = { version: v[1], date: v[2], groups: new Map() };
      sections.push(section);
      group = undefined;
    } else if (!section) {
      head.push(line);
    } else if (line.startsWith("### ")) {
      group = line.slice(4).trim();
      if (!section.groups.has(group)) section.groups.set(group, []);
    } else if (line === LIBS_ONLY) {
      // our own placeholder for an empty version: rendered again when the section stays empty
    } else if (line.startsWith("- ")) {
      if (!group) {
        group = "Changes";
        section.groups.set(group, section.groups.get(group) ?? []);
      }
      section.groups.get(group).push(line);
    } else if (/^\s+\S/.test(line) && group) {
      const items = section.groups.get(group);
      if (items.length) items[items.length - 1] += `\n${line}`;
    }
  }
  return { head: head.join("\n").trimEnd(), sections };
}

const isDependencyBump = (item) => item.startsWith("- Updated dependencies");
/** Changesets writes "- abc1234: text" when it knows the commit; the product changelog keeps just the text. */
const stripHash = (item) => item.replace(/^- [0-9a-f]{7,40}: /, "- ");

function renderChangelog({ head, sections }) {
  const parts = [head];
  for (const s of sections) {
    parts.push(`## ${s.version}${s.date ? ` (${s.date})` : ""}`);
    const names = [...s.groups.keys()].sort(
      (a, b) => (GROUP_ORDER.indexOf(a) + 1 || 9) - (GROUP_ORDER.indexOf(b) + 1 || 9),
    );
    const filled = names.filter((n) => s.groups.get(n).length);
    if (!filled.length) parts.push(LIBS_ONLY);
    for (const n of filled) parts.push(`### ${n}`, s.groups.get(n).join("\n"));
  }
  return `${parts.join("\n\n")}\n`;
}

export const ROOT_CHANGELOG_HEAD = `# Changelog

Changes to the Open Model Viewer app. Web and desktop are one product and share the version
([docs/JULKAISUT.md](docs/JULKAISUT.md)). The library packages keep their own changelogs in \`packages/*/CHANGELOG.md\`.`;

/**
 * Move what Changesets wrote into apps/web and apps/desktop CHANGELOG.md into the root CHANGELOG.md (one entry per
 * version, dependency-bump noise dropped, date added) and delete the app files. Safe to run twice.
 */
export function mergeAppChangelogs(root = ROOT, date = new Date().toISOString().slice(0, 10)) {
  const target = existsSync(join(root, "CHANGELOG.md"))
    ? parseChangelog(read(root, "CHANGELOG.md"))
    : { head: ROOT_CHANGELOG_HEAD, sections: [] };
  const fresh = [];
  for (const file of APP_CHANGELOGS) {
    if (!existsSync(join(root, file))) continue;
    for (const s of parseChangelog(read(root, file)).sections) {
      let into = target.sections.find((t) => t.version === s.version);
      if (!into) {
        into = { version: s.version, date, groups: new Map() };
        fresh.push(into);
        target.sections.push(into);
      }
      for (const [name, items] of s.groups) {
        const list = into.groups.get(name) ?? [];
        for (const item of items.filter((i) => !isDependencyBump(i)).map(stripHash))
          if (!list.includes(item)) list.push(item);
        into.groups.set(name, list);
      }
    }
    rmSync(join(root, file));
  }
  // newest first: new sections go above the old ones, in the order Changesets wrote them
  target.sections = [...fresh, ...target.sections.filter((s) => !fresh.includes(s))];
  write(root, "CHANGELOG.md", renderChangelog(target));
  return fresh.map((s) => s.version);
}

/** The changelog section for `version` as Markdown (groups as ### headings), or undefined. */
export function changelogSection(root, version) {
  const s = parseChangelog(read(root, "CHANGELOG.md")).sections.find((x) => x.version === version);
  if (!s) return undefined;
  return renderChangelog({ head: "", sections: [s] })
    .replace(/^\s*## .*\n\n/, "")
    .trim();
}

/** Release notes for the GitHub Release: the bilingual template with the version and its changelog filled in. */
export function releaseNotes(root, version, { webUrl = "" } = {}) {
  const changes = changelogSection(root, version) ?? "_No entry in CHANGELOG.md for this version._";
  const pre = isPrerelease(version);
  let text = read(root, NOTES_TEMPLATE)
    .replace(/<!--[\s\S]*?-->\n?/, "")
    .replace(/{{#PRERELEASE}}\n([\s\S]*?){{\/PRERELEASE}}\n/g, pre ? "$1" : "")
    .replaceAll("{{VERSION}}", version)
    .replaceAll("{{CHANGES}}", changes);
  text = webUrl ? text.replaceAll("{{WEB_URL}}", webUrl.replace(/\/$/, "")) : text.replace(/^.*{{WEB_URL}}.*\n/gm, "");
  return text.trimStart();
}

// ---- CLI ---------------------------------------------------------------------------------------------------------

function main([command, ...args]) {
  const fail = (msg) => {
    console.error(msg);
    process.exit(1);
  };
  if (command === "check") {
    const tagAt = args.indexOf("--tag");
    const errors = check(ROOT, tagAt >= 0 ? args[tagAt + 1] : undefined);
    if (errors.length)
      fail(`App version mismatch:\n  ${errors.join("\n  ")}\nFix: node scripts/app-version.mjs set X.Y.Z`);
    console.log(`App version ${readVersions()[SOURCE]}: all copies match.`);
  } else if (command === "sync") {
    const version = readVersions()[SOURCE];
    setVersion(ROOT, version);
    const merged = mergeAppChangelogs();
    console.log(
      `App version ${version} written everywhere.${merged.length ? ` CHANGELOG.md: ${merged.join(", ")}.` : ""}`,
    );
  } else if (command === "set") {
    if (!args[0]) fail("Usage: node scripts/app-version.mjs set X.Y.Z");
    setVersion(ROOT, args[0]);
    console.log(`App version ${args[0]} written everywhere. Add its CHANGELOG.md entry by hand.`);
  } else if (command === "notes") {
    const version = (args[0] ?? readVersions()[SOURCE]).replace(/^v/, "");
    process.stdout.write(releaseNotes(ROOT, version, { webUrl: process.env.OMV_WEB_URL }));
  } else if (command === "pending") {
    const pending = pendingChangesets();
    if (pending.length) fail(`Changesets not in a version yet (run pnpm release:version): ${pending.join(", ")}`);
    console.log("No pending changesets.");
  } else {
    fail("Usage: node scripts/app-version.mjs check [--tag vX.Y.Z] | sync | set X.Y.Z | notes [X.Y.Z] | pending");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
