/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Tests for scripts/check-publish.mjs. Every "secret" here is fake and assembled at run time, so this file itself
// passes the check; fixtures live in temporary git repositories, never in this repository.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain ES module without types
import {
  evaluateLicence,
  forbiddenFile,
  parseDenylist,
  parsePnpmLock,
  runCheck,
  scanSecrets,
  shannonEntropy,
} from "../check-publish.mjs";

const MPL =
  "/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not\n * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */\n";
const fake = {
  github: ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0".repeat(2)].join(""),
  aws: ["AK", "IA", "ABCDEFGHIJKLMNOP"].join(""),
  key: ["-----BEGIN ", "OPENSSH PRIVATE", " KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n"].join(""),
  tauri: Buffer.from(["untrusted comment: rsign encrypted ", "secret key\nRWRTY0Iy"].join("")).toString("base64"),
};

type Finding = { rule: string; where: string; detail: string };
const rules = (list: Finding[]) => list.map((f) => f.rule);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "omv-publish-"));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
      cwd: dir,
      encoding: "utf8",
    });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@users.noreply.github.com");
  const write = (files: Record<string, string | Buffer>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
  };
  const commit = (message: string, files: Record<string, string | Buffer> = {}) => {
    write(files);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const allowlist = (extra: object = {}) => ({
    "scripts/publish-allowlist.json": JSON.stringify({ authorEmails: ["@users\\.noreply\\.github\\.com$"], ...extra }),
  });
  const check = (o: object = {}) =>
    runCheck({ cwd: dir, denylistFiles: [], configHome: join(dir, ".no-config"), denylistText: "", ...o }) as {
      failures: Finding[];
      warnings: Finding[];
    };
  return { dir, git, write, commit, allowlist, check };
}

describe("licences", () => {
  it("evaluates SPDX expressions", () => {
    expect(evaluateLicence("MIT").ok).toBe(true);
    expect(evaluateLicence("MIT OR GPL-3.0-or-later").ok).toBe(true);
    expect(evaluateLicence("(MIT OR Apache-2.0) AND Unicode-3.0").ok).toBe(false);
    expect(evaluateLicence("(MIT OR Apache-2.0) AND Unicode-3.0", new Set(["Unicode-3.0"])).ok).toBe(true);
    expect(evaluateLicence("Apache-2.0 WITH LLVM-exception").ok).toBe(true);
    expect(evaluateLicence("MIT/Apache-2.0").ok).toBe(true);
    expect(evaluateLicence("GPL-3.0-only")).toEqual({ ok: false, bad: ["GPL-3.0-only"] });
    expect(evaluateLicence("MIT AND LGPL-2.1").ok).toBe(false);
    expect(evaluateLicence(undefined).ok).toBe(false);
    expect(evaluateLicence("SEE LICENSE IN LICENSE.txt").ok).toBe(false);
  });

  it("reads packages from a pnpm v9 lockfile", () => {
    const lock =
      "lockfileVersion: '9.0'\n\npackages:\n\n  '@scope/a@1.0.0':\n    resolution: {integrity: x}\n    os: [linux]\n\n  b@2.0.0:\n    resolution: {integrity: y}\n\nsnapshots:\n\n  b@2.0.0: {}\n";
    expect(parsePnpmLock(lock)).toEqual([
      { name: "@scope/a", version: "1.0.0", platform: true },
      { name: "b", version: "2.0.0", platform: false },
    ]);
  });

  it("fails a GPL npm dependency unless it is allow-listed with a reason", () => {
    const r = repo();
    const pkg = (name: string, license: string) => ({
      [`node_modules/.pnpm/${name}@1.0.0/node_modules/${name}/package.json`]: JSON.stringify({
        name,
        version: "1.0.0",
        license,
      }),
    });
    r.write({ ...pkg("good", "MIT"), ...pkg("bad", "GPL-3.0"), ".gitignore": "node_modules/\n" });
    r.commit("deps", {
      ...r.allowlist(),
      "package.json": JSON.stringify({ name: "x", license: "MPL-2.0" }),
      "pnpm-lock.yaml":
        "lockfileVersion: '9.0'\n\npackages:\n\n  good@1.0.0:\n    resolution: {integrity: a}\n\n  bad@1.0.0:\n    resolution: {integrity: b}\n",
    });
    expect(
      r
        .check()
        .failures.filter((f) => f.rule === "licence/npm")
        .map((f) => f.where),
    ).toEqual(["bad@1.0.0"]);
    r.write(r.allowlist({ packages: [{ name: "bad", reason: "test" }] }));
    expect(rules(r.check().failures)).not.toContain("licence/npm");
    r.write(r.allowlist({ packages: [{ name: "bad" }] }));
    expect(rules(r.check().failures)).toContain("allowlist/no-reason");
  });
});

describe("secrets", () => {
  it("finds tokens and keys, and never prints them", () => {
    const text = `token = "${fake.github}"\naws_key=${fake.aws}\n${fake.key}updater: ${fake.tauri}\n`;
    const found = scanSecrets(text, "src/a.ts");
    expect(found.map((f: Finding) => f.rule).sort()).toEqual([
      "secret/aws-access-key",
      "secret/github-token",
      "secret/private-key",
      "secret/tauri-secret-key",
    ]);
    expect(found.find((f: Finding) => f.rule === "secret/github-token").line).toBe(1);
    expect(JSON.stringify(found)).not.toContain(fake.github);
  });

  it("finds passwords in config files but not placeholders", () => {
    expect(rules(scanSecrets('{"dbPassword": "hunter2xyz9"}', "config.json"))).toEqual(["secret/password-in-config"]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal placeholder is the point
    expect(scanSecrets('{"dbPassword": "${DB_PASSWORD}"}', "config.json")).toEqual([]);
    expect(scanSecrets("password: required", "a.yml")).toEqual([]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal GitHub Actions expression is the point
    expect(scanSecrets("TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_KEY }}", "ci.yml")).toEqual([]);
    expect(rules(scanSecrets(["TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "=", "abc123def"].join(""), "x.sh"))).toEqual([
      "secret/tauri-signing-env",
    ]);
  });

  it("finds high-entropy values in .env-like files", () => {
    const value = "q8Zr2LmX0vT7pW4kN9sB3yHc";
    expect(shannonEntropy(value)).toBeGreaterThan(3.5);
    expect(rules(scanSecrets(`API=${value}\nNAME=hello\n`, ".env.example"))).toEqual(["secret/high-entropy-env"]);
  });

  it("forbids key and env files by name", () => {
    expect(forbiddenFile("apps/.env")).toBeTruthy();
    expect(forbiddenFile(".env.production")).toBeTruthy();
    expect(forbiddenFile(".env.example")).toBeNull();
    expect(forbiddenFile("certs/server.pem")).toBeTruthy();
    expect(forbiddenFile("sign.p12")).toBeTruthy();
    expect(forbiddenFile("updater.key")).toBeTruthy();
    expect(forbiddenFile("release.keystore")).toBeTruthy();
    expect(forbiddenFile("apps/bench/models.local.json")).toBeTruthy();
    expect(forbiddenFile("src/keyboard.ts")).toBeNull();
  });
});

describe("runCheck on a repository", () => {
  it("passes a clean repository", () => {
    const r = repo();
    r.commit("init", { ...r.allowlist(), "src/a.ts": `${MPL}export const a = 1;\n`, "README.md": "# x\n" });
    const { failures, warnings } = r.check();
    expect(failures).toEqual([]);
    expect(rules(warnings)).toEqual(["denylist/missing"]);
  });

  it("finds a secret that was committed and deleted later", () => {
    const r = repo();
    r.commit("add", { ...r.allowlist(), "config/app.ts": `${MPL}export const t = "${fake.github}";\n` });
    r.git("rm", "-q", "config/app.ts");
    r.commit("remove");
    const hit = r.check().failures.find((f) => f.rule === "secret/github-token");
    expect(hit?.where).toBe("config/app.ts:3 (only in history)");
  });

  it("checks only what is not on the remote yet, unless asked for all history", () => {
    const r = repo();
    r.commit("old", { ...r.allowlist(), "old.ts": `${MPL}export const t = "${fake.github}";\n` });
    r.git("rm", "-q", "old.ts");
    r.commit("cleanup");
    r.git("update-ref", "refs/remotes/origin/main", "HEAD");
    r.commit("new", { "new.md": "hello\n" });
    expect(rules(r.check().failures)).not.toContain("secret/github-token");
    expect(rules(r.check({ history: "all" }).failures)).toContain("secret/github-token");
  });

  it("fails forbidden files, model files and IFC content; allows listed fixtures", () => {
    const r = repo();
    const ifc = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nENDSEC;\n";
    r.commit("material", {
      ...r.allowlist({ publicFixtures: [{ path: "test-models/public.ifc", reason: "test" }] }),
      ".env": "A=1\n",
      "test-models/public.ifc": `${ifc}/* public */\n`,
      "models/customer.ifc": `${ifc}/* customer */\n`,
      "models/customer.frag": Buffer.from([0, 1, 2]),
      "notes/copy.txt": `${ifc}/* pasted */\n`,
      "big.bin": Buffer.alloc(2 * 1024 * 1024, 1).fill(0, 0, 10),
    });
    const f = r.check().failures.map((x) => `${x.rule} ${x.where}`);
    expect(f).toContain("file/forbidden .env");
    expect(f).toContain("material/model-file models/customer.ifc");
    expect(f).toContain("material/model-file models/customer.frag");
    expect(f).toContain("material/ifc-content notes/copy.txt");
    expect(f.some((x) => x.startsWith("material/large-binary big.bin"))).toBe(true);
    expect(f.join("\n")).not.toContain("test-models/public.ifc");
  });

  it("warns about benchmark images until reviewed by blob", () => {
    const r = repo();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]);
    r.commit("img", { ...r.allowlist(), "docs/benchmark/run/shot.png": png });
    expect(rules(r.check().warnings)).toContain("material/benchmark-image");
    const sha = r.git("rev-parse", "HEAD:docs/benchmark/run/shot.png").trim();
    r.write(r.allowlist({ reviewed: [{ path: "docs/benchmark/run/shot.png", sha, reason: "public model only" }] }));
    expect(rules(r.check().warnings)).not.toContain("material/benchmark-image");
  });

  it("finds denylisted names in content, paths and commit messages without printing them", () => {
    const r = repo();
    const secretName = ["Acme", "Tower"].join("");
    r.commit(`benchmark on ${secretName}`, {
      ...r.allowlist(),
      [`docs/${secretName.toLowerCase()}.md`]: "x\n",
      "docs/b.json": `{"model": "${secretName.toUpperCase()}_ARK.ifc"}`,
    });
    const deny = join(r.dir, "..", `${r.dir.split("/").pop()}-deny.txt`);
    dirs.push(deny);
    writeFileSync(deny, `# confidential\n${secretName}\n`);
    const { failures } = r.check({ denylistFiles: [deny] });
    expect(rules(failures).sort()).toEqual(["confidential/commit", "confidential/content", "confidential/path"]);
    expect(JSON.stringify(failures.filter((f) => f.rule !== "confidential/path"))).not.toMatch(
      new RegExp(secretName, "i"),
    );
    expect(r.check({ denylistText: secretName }).failures.length).toBe(3);
    expect(parseDenylist("# c\n\nab\n/foo\\d+/\nname\n", "x")).toHaveLength(2);
  });

  it("requires the MPL header, and the original header in listed third-party files", () => {
    const r = repo();
    r.commit("src", {
      ...r.allowlist({
        thirdPartyFiles: [{ path: "vendor/lib.js", licence: "MIT", reason: "copied from example/lib" }],
      }),
      "src/no-header.ts": "export const a = 1;\n",
      "src/copied.js": "/* Copyright (c) 2020 Someone. MIT */\nexport {};\n",
      "vendor/lib.js": "export const stripped = true;\n",
      "src/gpl.ts": `${MPL}// SPDX-License-Identifier: GPL-3.0-only\n`,
    });
    const f = r.check().failures.map((x) => `${x.rule} ${x.where}`);
    expect(f).toContain("licence/mpl-header src/no-header.ts");
    expect(f).toContain("licence/unlisted-third-party src/copied.js");
    expect(f).toContain("licence/third-party-header vendor/lib.js");
    expect(f).toContain("licence/spdx src/gpl.ts:3");
  });

  it("warns about author emails outside the allow-list", () => {
    const r = repo();
    r.git("config", "user.email", "someone@private.example");
    r.commit("x", r.allowlist());
    const w = r.check().warnings.filter((x) => x.rule === "identity/email");
    expect(w.map((x) => x.detail).join()).toContain("someone@private.example");
  });
});
