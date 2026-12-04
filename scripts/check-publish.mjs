/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Pre-publish check: what would be pushed must not leak secrets, customer material, confidential names or code under
// licences that cannot be in an MPL-2.0 project. Scans the files of the pushed commits and every blob and commit
// message that is not yet on the remote (a file deleted later still leaks through history). No network.
//
//   pnpm check:publish                      HEAD and everything not on any remote-tracking branch
//   pnpm check:publish --history all        the whole history of HEAD
//   pnpm check:publish --strict             also fail when a check could not run (CI)
//   node scripts/check-publish.mjs --pre-push <remote> <url>   (git pre-push hook; ref lines on stdin)
//
// Exit code: 0 = no failures (warnings may exist), 1 = failures, 2 = the check itself broke.
// Rules and exceptions: CONTRIBUTING.md ("Before you push") and scripts/publish-allowlist.json.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MPL_HEADER = "This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.";
const ALLOWLIST_FILE = "scripts/publish-allowlist.json";
const MAX_READ = 20 * 1024 * 1024;
const BINARY_LIMIT = 1024 * 1024;
const ANY_LIMIT = 5 * 1024 * 1024;
const ZERO_SHA = /^0+$/;

/** Licences that may be in (or be a dependency of) an MPL-2.0 project without further review. */
export const ALLOWED_LICENCES = new Set([
  "MPL-2.0",
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "OFL-1.1",
  "CC0-1.0",
  "Unlicense",
  "Zlib",
]);
const FORBIDDEN_LICENCE =
  /^(A?GPL|LGPL|SSPL|BUSL|BSL-1\.1|Commons-Clause|Elastic|PolyForm|CC-BY-NC|CC-BY-ND|CC-BY-SA|proprietary|UNLICENSED|SEE LICEN[CS]E)/i;

const SOURCE_EXT = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".css",
  ".scss",
  ".vue",
  ".svelte",
  ".rs",
]);
const CONFIG_EXT = new Set([
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".properties",
  ".xml",
  ".plist",
  ".npmrc",
  ".env",
]);
const MODEL_FAIL_EXT = new Set([
  ".ifc",
  ".ifczip",
  ".ifcxml",
  ".ifcjson",
  ".frag",
  ".rvt",
  ".rfa",
  ".rte",
  ".dwg",
  ".dxf",
  ".nwd",
  ".nwc",
  ".nwf",
  ".dgn",
  ".pln",
  ".pla",
  ".skp",
  ".3dm",
]);
const MODEL_WARN_EXT = new Set([
  ".glb",
  ".gltf",
  ".obj",
  ".fbx",
  ".stl",
  ".dae",
  ".3ds",
  ".ply",
  ".las",
  ".laz",
  ".e57",
]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".bmp", ".tif", ".tiff"]);

// ---------------------------------------------------------------------------------------------------------------
// Secrets

// minisign key comment, split so that this file does not contain it in one piece
const SECRET_KEY_COMMENT = ["untrusted comment: ", " encrypted secret key"];

/** Matches the base64 encoding of any of the texts (built at run time so this file does not match itself). */
function base64Of(texts) {
  const parts = texts.map((t) => {
    const whole = t.slice(0, Math.floor(t.length / 3) * 3);
    return Buffer.from(whole).toString("base64");
  });
  return new RegExp(parts.join("|"), "g");
}

/** gitleaks-style rules: [id, regex, description]. The regexes never match their own source text. */
const SECRET_RULES = [
  ["private-key", /-----BEGIN[ A-Z0-9]*PRIVATE KEY( BLOCK)?-----/g, "private key"],
  [
    "minisign-secret-key",
    /untrusted comment: (?:minisign|rsign) encrypted secret key/g,
    "minisign / Tauri updater secret key",
  ],
  // the same comment base64-encoded, as Tauri writes its updater key files
  [
    "tauri-secret-key",
    base64Of(["rsign", "minisign"].map((tool) => `${SECRET_KEY_COMMENT[0]}${tool}${SECRET_KEY_COMMENT[1]}`)),
    "Tauri updater secret key (base64)",
  ],
  [
    "tauri-signing-env",
    /TAURI_(?:SIGNING_)?PRIVATE_KEY(?:_PASSWORD)?\s*[:=]\s*["']?(?!\$|["'\s]|\{\{)([^\s"']{6,})/g,
    "Tauri signing key or password with a literal value",
  ],
  ["aws-access-key", /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g, "AWS access key id"],
  [
    "aws-secret-key",
    /aws.{0,20}?(?:secret|key).{0,5}?["'=:\s]+([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gi,
    "AWS secret access key",
  ],
  ["github-token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, "GitHub token"],
  ["github-pat", /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g, "GitHub fine-grained token"],
  ["npm-token", /\bnpm_[A-Za-z0-9]{36}\b/g, "npm token"],
  ["npmrc-auth", /_(?:authToken|auth|password)\s*=\s*(?!\$\{)[^\s]{8,}/g, "npm registry credential"],
  ["azure-storage-key", /AccountKey=[A-Za-z0-9+/]{80,}={0,2}/g, "Azure storage account key"],
  ["azure-sas", /[?&]sig=[A-Za-z0-9%+/]{40,}/g, "Azure SAS signature"],
  ["azure-client-secret", /\b[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}\b/g, "Azure AD client secret"],
  ["slack-token", /\bxox[abposr]-[0-9A-Za-z-]{10,}/g, "Slack token"],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/g, "Google API key"],
  ["stripe-key", /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g, "Stripe live key"],
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g, "Anthropic API key"],
  ["openai-key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g, "OpenAI API key"],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "JSON web token"],
  [
    "url-credentials",
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'<>]{1,64}:([^\s/:@"'<>]{3,128})@[a-z0-9.-]+/gi,
    "password in a URL",
  ],
];

const PASSWORD_IN_CONFIG =
  /["']?([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|client[_-]?secret|access[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*["']?([^\s"',#}]{6,})/gi;
const PLACEHOLDER =
  /^(\$|\{\{|<|%|process\.env|env\.|secrets\.|true$|false$|null$|none$|example|changeme|change-me|your[-_]|xxx|\*\*\*|\.\.\.|placeholder|dummy|redacted|todo)/i;

/** Shannon entropy in bits per character. */
export function shannonEntropy(s) {
  const counts = new Map();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Shows enough of a secret to find it, never the secret itself. */
export function redact(s) {
  return `${s.slice(0, 4)}… (${s.length} chars)`;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

const isEnvLike = (path) => {
  const b = basename(path).toLowerCase();
  return b.startsWith(".env") || b.endsWith(".env") || b === ".npmrc" || b === ".netrc";
};
const isConfigLike = (path) => isEnvLike(path) || CONFIG_EXT.has(extname(path).toLowerCase());
const isLockfile = (path) =>
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|bun\.lockb?)$/.test(path);

/**
 * Finds secrets in one text file.
 * @param {string} text file content
 * @param {string} path repository path (decides which config rules apply)
 * @returns {{rule: string, line: number, detail: string}[]}
 */
export function scanSecrets(text, path) {
  const found = [];
  for (const [id, re, what] of SECRET_RULES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const value = m[1] ?? m[0];
      if (id === "url-credentials" && PLACEHOLDER.test(value)) continue;
      found.push({ rule: `secret/${id}`, line: lineOf(text, m.index), detail: `${what}: ${redact(value)}` });
    }
  }
  if (isConfigLike(path) && !isLockfile(path)) {
    for (const m of text.matchAll(PASSWORD_IN_CONFIG)) {
      const [, key, value] = m;
      // a placeholder, or a short plain word such as "password: required", is not a secret
      if (PLACEHOLDER.test(value) || (/^[A-Za-z_-]+$/.test(value) && value.length < 16)) continue;
      found.push({
        rule: "secret/password-in-config",
        line: lineOf(text, m.index),
        detail: `${key} = ${redact(value)}`,
      });
    }
  }
  if (isEnvLike(path)) {
    for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']?([^\s"'#]+)/gm)) {
      const [, key, value] = m;
      if (value.length >= 20 && shannonEntropy(value) > 3.5 && !PLACEHOLDER.test(value)) {
        found.push({
          rule: "secret/high-entropy-env",
          line: lineOf(text, m.index),
          detail: `${key} = ${redact(value)}`,
        });
      }
    }
  }
  return found;
}

/** Files that must never be published, whatever their content. Returns a reason or null. */
export function forbiddenFile(path) {
  const b = basename(path).toLowerCase();
  const ext = extname(b);
  if (b.startsWith(".env") && !/^\.env\.(example|sample|template)$/.test(b)) return ".env file";
  if (
    [
      ".pem",
      ".p12",
      ".pfx",
      ".key",
      ".p8",
      ".ppk",
      ".keystore",
      ".jks",
      ".kdbx",
      ".mobileprovision",
      ".asc",
      ".gpg",
    ].includes(ext)
  )
    return `key / certificate store (${ext})`;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(b)) return "SSH private key";
  if ([".netrc", "credentials.json", "service-account.json", ".git-credentials", ".pypirc"].includes(b))
    return "credentials file";
  if (/\.local\.(json|ya?ml|toml)$/.test(b)) return "local-only config (may hold local model paths)";
  if (/(^|[-_.])denylist\.txt$/.test(b) && !b.includes("example")) return "confidential denylist";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Licences

/**
 * Evaluates an SPDX expression against the allowed licences.
 * `A OR B` passes if either passes, `A AND B` if both, `A WITH exception` as A; legacy `A/B` means OR.
 * @param {string | undefined | null} expr
 * @param {Set<string>} [extra] further licence ids accepted (from the allowlist)
 * @returns {{ok: boolean, bad: string[]}} bad: the ids that made it fail
 */
export function evaluateLicence(expr, extra = new Set()) {
  if (!expr || typeof expr !== "string") return { ok: false, bad: ["(none)"] };
  const tokens = expr
    .replace(/\s*\/\s*/g, " OR ")
    .replace(/([()])/g, " $1 ")
    .trim()
    .split(/\s+/);
  let i = 0;
  const bad = [];
  const ok = (id) => ALLOWED_LICENCES.has(id) || extra.has(id);
  function primary() {
    const t = tokens[i++];
    if (t === "(") {
      const v = orExpr();
      i++; // ")"
      return v;
    }
    let id = t ?? "";
    if (tokens[i] === "WITH") i += 2; // exceptions only add permissions
    id = id.replace(/\+$/, "");
    const pass = ok(id);
    if (!pass) bad.push(id);
    return pass;
  }
  function andExpr() {
    let v = primary();
    while (tokens[i] === "AND") {
      i++;
      v = primary() && v;
    }
    return v;
  }
  function orExpr() {
    let v = andExpr();
    while (tokens[i] === "OR") {
      i++;
      v = andExpr() || v;
    }
    return v;
  }
  const result = orExpr();
  return { ok: result, bad: result ? [] : bad };
}

/** Why a licence check failed, for the report. */
function licenceProblem(bad) {
  return bad.some((id) => FORBIDDEN_LICENCE.test(id))
    ? `${bad.join(", ")}: not allowed in an MPL-2.0 project`
    : `${bad.join(", ")}: unknown or not on the allow-list`;
}

function npmLicence(pkg) {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(" OR ");
  return null;
}

/** name@version → licence for everything pnpm installed under node_modules/.pnpm. */
function installedNpmLicences(root) {
  const map = new Map();
  const store = join(root, "node_modules", ".pnpm");
  if (!existsSync(store)) return null;
  for (const entry of readdirSync(store)) {
    const nm = join(store, entry, "node_modules");
    if (!existsSync(nm)) continue;
    for (const a of readdirSync(nm)) {
      const names = a.startsWith("@") ? readdirSync(join(nm, a)).map((b) => `${a}/${b}`) : [a];
      for (const name of names) {
        const dir = join(nm, name);
        const file = join(dir, "package.json");
        if (lstatSync(dir).isSymbolicLink() || !existsSync(file)) continue;
        try {
          const pkg = JSON.parse(readFileSync(file, "utf8"));
          map.set(`${pkg.name}@${pkg.version}`, npmLicence(pkg));
        } catch {
          /* unreadable package.json: reported as not installed */
        }
      }
    }
  }
  return map;
}

/** Packages in pnpm-lock.yaml (v9): [{name, version, platform}] — platform: only installed on some OS/CPU. */
export function parsePnpmLock(text) {
  const out = [];
  let inPackages = false;
  let current = null;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) {
      inPackages = line.startsWith("packages:");
      current = null;
      continue;
    }
    if (!inPackages) continue;
    const key = line.match(/^ {2}'?([^\s'][^']*?)'?:\s*$/);
    if (key) {
      const at = key[1].lastIndexOf("@");
      current = { name: key[1].slice(0, at), version: key[1].slice(at + 1), platform: false };
      out.push(current);
    } else if (current && /^ {4}(os|cpu|libc):/.test(line)) current.platform = true;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Git

function git(cwd, args, opts = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["pipe", "pipe", "pipe"],
    ...opts,
  });
}

/** Reads many blobs in one `git cat-file --batch`. */
function readBlobs(cwd, shas) {
  const result = new Map();
  if (!shas.length) return result;
  const r = spawnSync("git", ["cat-file", "--batch"], { cwd, input: `${shas.join("\n")}\n`, maxBuffer: 2 ** 31 });
  if (r.status !== 0) throw new Error(`git cat-file failed: ${r.stderr}`);
  const buf = r.stdout;
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    const [sha, , size] = buf.toString("utf8", pos, nl).split(" ");
    const start = nl + 1;
    const end = start + Number(size);
    result.set(sha, buf.subarray(start, end));
    pos = end + 1;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Denylist and allowlist

function denylistSources(cwd, configHome) {
  const sources = [];
  try {
    const common = git(cwd, ["rev-parse", "--git-common-dir"]).trim();
    sources.push(join(common.startsWith("/") ? common : join(cwd, common), "info", "publish-denylist.txt"));
  } catch {
    /* not a git repository */
  }
  sources.push(join(configHome, "open-model-viewer", "denylist.txt"));
  return sources;
}

/**
 * Loads confidential terms: one per line, `#` comments, case-insensitive substrings; `/regex/flags` for a regex.
 * The terms are never printed, only their number and source.
 */
export function parseDenylist(text, source) {
  const terms = [];
  text.split(/\r?\n/).forEach((raw, n) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const re = line.match(/^\/(.+)\/([a-z]*)$/);
    const label = `${source.startsWith("$") ? source : basename(source)} line ${n + 1}`;
    if (re) terms.push({ label, re: new RegExp(re[1], re[2].includes("i") ? re[2] : `${re[2]}i`) });
    else if (line.length >= 3) terms.push({ label, needle: line.toLowerCase() });
  });
  return terms;
}

function matchTerm(term, haystackLower, haystack) {
  return term.needle ? haystackLower.includes(term.needle) : term.re.test(haystack);
}

function loadAllowlist(cwd) {
  const file = join(cwd, ALLOWLIST_FILE);
  const empty = {
    publicFixtures: [],
    reviewed: [],
    licences: [],
    packages: [],
    thirdPartyFiles: [],
    ignore: [],
    authorEmails: [],
  };
  if (!existsSync(file)) return { ...empty, errors: [] };
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const list = { ...empty, ...raw, errors: [] };
  for (const key of ["publicFixtures", "reviewed", "licences", "packages", "thirdPartyFiles", "ignore"]) {
    for (const e of list[key])
      if (!e.reason?.trim()) list.errors.push(`${ALLOWLIST_FILE}: ${key} entry without a reason: ${JSON.stringify(e)}`);
  }
  return list;
}

// ---------------------------------------------------------------------------------------------------------------
// The check

/**
 * Runs every check and returns the findings; prints nothing.
 * @param {object} o
 * @param {string} o.cwd repository root
 * @param {string[]} [o.refs] commits to check (default HEAD)
 * @param {"unpushed" | "all"} [o.history] which history: not on a remote (default) or all of it
 * @param {string[]} [o.exclude] revs already published (default: every remote-tracking branch)
 * @param {string[]} [o.denylistFiles] replaces the default denylist locations
 * @param {string} [o.denylistText] extra terms (the OMV_PUBLISH_DENYLIST variable in CI)
 * @param {string} [o.configHome] default ~/.config
 * @param {boolean} [o.strict] a check that could not run is a failure, not a warning
 */
export function runCheck(o) {
  const cwd = o.cwd;
  const failures = [];
  const warnings = [];
  const fail = (rule, where, detail) => failures.push({ rule, where, detail });
  const warn = (rule, where, detail) => warnings.push({ rule, where, detail });
  const notChecked = (rule, detail) => (o.strict ? fail : warn)(rule, "-", detail);

  const allow = loadAllowlist(cwd);
  for (const e of allow.errors) fail("allowlist/no-reason", ALLOWLIST_FILE, e);
  const ignored = (rule, path) =>
    allow.ignore.some((e) => (e.rule === rule || rule.startsWith(`${e.rule}/`)) && (!e.path || e.path === path));
  const add = (bucket) => (rule, where, detail) => {
    const path = where.split(":")[0];
    if (!ignored(rule, path)) bucket(rule, where, detail);
  };
  const F = add(fail);
  const W = add(warn);

  // what is pushed: the trees of the refs, and the objects not yet on the remote
  const refs = (o.refs?.length ? o.refs : ["HEAD"]).map((r) =>
    git(cwd, ["rev-parse", "--verify", `${r}^{commit}`]).trim(),
  );
  let exclude = [];
  if (o.history !== "all") {
    exclude =
      o.exclude ?? git(cwd, ["for-each-ref", "--format=%(objectname)", "refs/remotes"]).split("\n").filter(Boolean);
  }
  const notArgs = exclude.length ? ["--not", ...exclude] : [];

  /** blob sha → {size, paths:Set, inTree:boolean} */
  const blobs = new Map();
  const addBlob = (sha, path, inTree) => {
    let b = blobs.get(sha);
    if (!b) {
      b = { sha, size: 0, paths: new Set(), inTree: false };
      blobs.set(sha, b);
    }
    b.paths.add(path);
    b.inTree ||= inTree;
  };
  const treeFiles = new Map(); // path → sha (of the first ref; same path in other refs adds blobs)
  for (const ref of refs) {
    for (const rec of git(cwd, ["ls-tree", "-r", "-z", "--full-tree", ref]).split("\0").filter(Boolean)) {
      const [meta, path] = rec.split("\t");
      const [mode, type, sha] = meta.split(" ");
      if (type !== "blob") continue;
      if (!treeFiles.has(path)) treeFiles.set(path, { sha, mode });
      addBlob(sha, path, true);
    }
  }
  const objects = git(cwd, ["rev-list", "--objects", ...refs, ...notArgs])
    .split("\n")
    .filter(Boolean);
  const candidates = objects.map((l) => [
    l.slice(0, l.indexOf(" ") < 0 ? l.length : l.indexOf(" ")),
    l.includes(" ") ? l.slice(l.indexOf(" ") + 1) : "",
  ]);
  if (candidates.length) {
    const r = spawnSync("git", ["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
      cwd,
      input: `${candidates.map(([s]) => s).join("\n")}\n`,
      maxBuffer: 1 << 30,
      encoding: "utf8",
    });
    const blobShas = new Set(
      r.stdout
        .split("\n")
        .filter((l) => l.endsWith(" blob"))
        .map((l) => l.split(" ")[0]),
    );
    for (const [sha, path] of candidates) if (blobShas.has(sha) && path) addBlob(sha, path, false);
  }
  const sizeCheck = spawnSync("git", ["cat-file", "--batch-check=%(objectname) %(objectsize)"], {
    cwd,
    input: `${[...blobs.keys()].join("\n")}\n`,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  for (const l of sizeCheck.stdout.split("\n").filter(Boolean)) {
    const [s, n] = l.split(" ");
    blobs.get(s).size = Number(n);
  }
  const contents = readBlobs(
    cwd,
    [...blobs.values()].filter((b) => b.size <= MAX_READ).map((b) => b.sha),
  );

  // commits not yet published
  const commits = git(cwd, ["log", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x1e", ...refs, ...notArgs])
    .split("\x1e")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const [sha, an, ae, cn, ce, body] = c.split("\0");
      return { sha, an, ae, cn, ce, body: body ?? "" };
    });

  // denylist
  const configHome = o.configHome ?? process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  const terms = [];
  const sources = o.denylistFiles ?? denylistSources(cwd, configHome);
  for (const f of sources) if (existsSync(f)) terms.push(...parseDenylist(readFileSync(f, "utf8"), f));
  const envTerms = o.denylistText ?? process.env.OMV_PUBLISH_DENYLIST;
  if (envTerms) terms.push(...parseDenylist(envTerms, "$OMV_PUBLISH_DENYLIST"));
  if (!terms.length)
    warn(
      "denylist/missing",
      "-",
      `no denylist found (${sources.join(", ")}, $OMV_PUBLISH_DENYLIST): confidential names were not checked`,
    );

  const reviewed = (path, sha) => allow.reviewed.some((e) => e.path === path && (!e.sha || sha.startsWith(e.sha)));
  const isFixture = (path) => allow.publicFixtures.some((e) => e.path === path);
  const third = new Map(allow.thirdPartyFiles.map((e) => [e.path, e]));
  const extraLicences = new Set(allow.licences.map((e) => e.id));

  for (const b of blobs.values()) {
    const paths = [...b.paths];
    const hist = b.inTree ? "" : " (only in history)";
    const where = `${paths[0]}${paths.length > 1 ? ` (+${paths.length - 1} paths)` : ""}${hist}`;
    const data = contents.get(b.sha);
    const binary = data ? isBinary(data) : true;

    // path rules, for every path the blob had
    for (const path of paths) {
      const ext = extname(path).toLowerCase();
      const forb = forbiddenFile(path);
      if (forb) F("file/forbidden", path + hist, forb);
      if (MODEL_FAIL_EXT.has(ext) && !isFixture(path))
        F("material/model-file", path + hist, `${ext} model file (only allow-listed public fixtures may be published)`);
      if (MODEL_WARN_EXT.has(ext) && !reviewed(path, b.sha))
        W("material/3d-file", path + hist, `${ext} 3D file: is it derived from a non-public model?`);
      if (IMAGE_EXT.has(ext) && path.startsWith("docs/benchmark/") && !reviewed(path, b.sha))
        W(
          "material/benchmark-image",
          path + hist,
          "benchmark image: review that it shows no non-public model, then add it to `reviewed`",
        );
    }
    if (!paths.every((p) => isFixture(p) || reviewed(p, b.sha))) {
      if (binary && b.size > BINARY_LIMIT)
        F("material/large-binary", where, `${(b.size / 1048576).toFixed(1)} MiB binary`);
      else if (b.size > ANY_LIMIT) F("material/large-file", where, `${(b.size / 1048576).toFixed(1)} MiB`);
    }
    if (!data) continue;

    // content rules
    const latin = data.toString("latin1");
    const text = binary ? latin : data.toString("utf8");
    if (!binary) {
      if (/ISO-10303-21;\s*HEADER;/.test(text) && !paths.every(isFixture))
        F("material/ifc-content", where, "IFC (STEP) content in a file that is not an allow-listed fixture");
      for (const s of scanSecrets(text, paths[0])) F(s.rule, `${paths[0]}:${s.line}${hist}`, s.detail);
    } else {
      for (const s of scanSecrets(latin, paths[0]).filter((x) => x.rule === "secret/private-key"))
        F(s.rule, where, s.detail);
    }
    if (terms.length) {
      const lower = text.toLowerCase();
      const lowerLatin = binary ? lower : latin.toLowerCase();
      for (const t of terms) {
        if (matchTerm(t, lower, text) || (!binary && matchTerm(t, lowerLatin, latin)))
          F("confidential/content", where, `contains denylist term (${t.label})`);
      }
    }
  }
  if (terms.length) {
    const allPaths = new Set([...blobs.values()].flatMap((b) => [...b.paths]));
    for (const p of allPaths)
      for (const t of terms)
        if (matchTerm(t, p.toLowerCase(), p))
          F("confidential/path", p, `file path contains denylist term (${t.label})`);
    for (const c of commits) {
      const meta = `${c.an}\n${c.cn}\n${c.ae}\n${c.ce}\n${c.body}`;
      for (const t of terms)
        if (matchTerm(t, meta.toLowerCase(), meta))
          F(
            "confidential/commit",
            `commit ${c.sha.slice(0, 9)}`,
            `message or author contains denylist term (${t.label})`,
          );
    }
  }

  // commit messages: secrets too
  for (const c of commits)
    for (const s of scanSecrets(c.body, "COMMIT_MSG")) F(s.rule, `commit ${c.sha.slice(0, 9)} message`, s.detail);

  // author and committer emails
  const emailPatterns = allow.authorEmails.map((p) => new RegExp(p, "i"));
  const emails = new Map();
  for (const c of commits) {
    const coauthors = [...c.body.matchAll(/^Co-authored-by:.*<([^>]+)>/gim)].map((m) => m[1]);
    for (const e of [c.ae, c.ce, ...coauthors]) {
      if (emailPatterns.some((re) => re.test(e))) continue;
      emails.set(e, (emails.get(e) ?? 0) + 1);
    }
  }
  for (const [e, n] of emails)
    W(
      "identity/email",
      `${n}× in commits`,
      `author/committer email "${e}" is not on the allow-list (use your GitHub noreply address)`,
    );

  // MPL header and copied third-party files (only files that are in the pushed trees)
  for (const [path, { sha, mode }] of treeFiles) {
    if (mode === "120000") continue;
    const data = contents.get(sha);
    if (!data) continue;
    const ext = extname(path).toLowerCase();
    const text = data.toString("utf8");
    const head = text.slice(0, 1500);
    const tp = third.get(path);
    if (tp) {
      const lic = evaluateLicence(tp.licence, extraLicences);
      if (!lic.ok) F("licence/third-party-file", path, `licence ${tp.licence} (${licenceProblem(lic.bad)})`);
      if (!/copyright|SPDX-License-Identifier|@license|licen[cs]e/i.test(head))
        F("licence/third-party-header", path, "copied third-party file lost its original licence header");
    } else if (SOURCE_EXT.has(ext) && !path.endsWith(".d.ts")) {
      if (!text.slice(0, 400).includes(MPL_HEADER)) {
        if (/copyright \(c\)|copyright ©|SPDX-License-Identifier|@license/i.test(head))
          F(
            "licence/unlisted-third-party",
            path,
            "looks copied from elsewhere (own licence header): list it in thirdPartyFiles with its licence and source",
          );
        else F("licence/mpl-header", path, "MPL-2.0 header missing");
      }
    }
    if (!isBinary(data)) {
      for (const m of text.matchAll(/SPDX-License-Identifier:[ \t]*([A-Za-z0-9.+\-() ]+?)[ \t]*(?:\*\/|-->|$)/gm)) {
        const lic = evaluateLicence(m[1].trim(), extraLicences);
        if (!lic.ok)
          F(
            "licence/spdx",
            `${path}:${lineOf(text, m.index)}`,
            `SPDX licence ${m[1].trim()} (${licenceProblem(lic.bad)})`,
          );
      }
      if (SOURCE_EXT.has(ext) && /under the terms of the GNU (Affero |Lesser )?General Public License/i.test(text))
        F("licence/gpl-text", path, "GPL licence grant in a source file");
    }
    const b = basename(path).toUpperCase();
    if (/^(LICEN[CS]E|COPYING)(\.|$|-)/.test(b) && path !== "LICENSE") {
      if (/GNU (AFFERO |LESSER )?GENERAL PUBLIC LICENSE/i.test(text))
        F("licence/file", path, "GPL-family licence file");
      else if (
        !/Mozilla Public License|Permission is hereby granted|Apache License|Redistribution and use|Permission to use, copy, modify|SIL OPEN FONT LICENSE|CC0|unlicense/i.test(
          text,
        )
      )
        W("licence/file", path, "licence file of unknown type: review");
    }
    if (basename(path) === "package.json") {
      try {
        const pkg = JSON.parse(text);
        if (pkg.license !== "MPL-2.0")
          F(
            "licence/workspace-package",
            path,
            `our package declares license "${pkg.license ?? "(none)"}", expected MPL-2.0`,
          );
      } catch {
        F("file/invalid-json", path, "package.json is not valid JSON");
      }
    }
  }

  // dependencies
  const accepted = (name, version) =>
    allow.packages.some((e) => e.name === name && (!e.version || e.version === version));
  if (treeFiles.has("pnpm-lock.yaml")) {
    const lock = parsePnpmLock(contents.get(treeFiles.get("pnpm-lock.yaml").sha).toString("utf8"));
    const installed = installedNpmLicences(cwd);
    if (!installed)
      notChecked("licence/npm-not-installed", "node_modules missing: run `pnpm install` to check npm licences");
    else {
      const missing = [];
      for (const p of lock) {
        const key = `${p.name}@${p.version}`;
        if (!installed.has(key)) {
          if (!p.platform) missing.push(key);
          continue;
        }
        const lic = evaluateLicence(installed.get(key), extraLicences);
        if (!lic.ok && !accepted(p.name, p.version))
          F("licence/npm", key, `licence "${installed.get(key) ?? "(none)"}" (${licenceProblem(lic.bad)})`);
      }
      if (missing.length)
        notChecked(
          "licence/npm-not-installed",
          `${missing.length} locked packages are not installed (run \`pnpm install\`): ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? " …" : ""}`,
        );
    }
  }
  if (treeFiles.has("Cargo.lock") && treeFiles.has("Cargo.toml")) {
    const r = spawnSync("cargo", ["metadata", "--format-version", "1", "--locked", "--offline"], {
      cwd,
      encoding: "utf8",
      maxBuffer: 1 << 30,
    });
    if (r.status !== 0)
      notChecked(
        "licence/cargo-unavailable",
        `cargo metadata failed (run \`cargo fetch --locked\`): ${(r.error?.message ?? r.stderr).split("\n")[0]}`,
      );
    else {
      for (const p of JSON.parse(r.stdout).packages) {
        const key = `${p.name}@${p.version}`;
        if (!p.source) {
          if (p.license !== "MPL-2.0")
            F(
              "licence/workspace-crate",
              key,
              `our crate declares license "${p.license ?? "(none)"}", expected MPL-2.0`,
            );
          continue;
        }
        const lic = evaluateLicence(p.license, extraLicences);
        if (!lic.ok && !accepted(p.name, p.version))
          F("licence/cargo", key, `licence "${p.license ?? `file ${p.license_file}`}" (${licenceProblem(lic.bad)})`);
      }
    }
  }

  return {
    failures,
    warnings,
    stats: {
      refs,
      excluded: exclude.length,
      blobs: blobs.size,
      files: treeFiles.size,
      commits: commits.length,
      denylistTerms: terms.length,
    },
  };
}

function isBinary(data) {
  return data.subarray(0, 8000).includes(0);
}

// ---------------------------------------------------------------------------------------------------------------
// CLI

function group(list) {
  const by = new Map();
  for (const f of list) by.set(f.rule, [...(by.get(f.rule) ?? []), f]);
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function print(title, list) {
  if (!list.length) return;
  console.log(`\n${title} (${list.length})`);
  for (const [rule, items] of group(list)) {
    console.log(`  ${rule}`);
    for (const f of items) console.log(`    ${f.where}  ${f.detail}`);
  }
}

async function main(argv) {
  const opts = { cwd: git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim(), refs: [], strict: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") continue;
    if (a === "--strict") opts.strict = true;
    else if (a === "--history") opts.history = argv[++i];
    else if (a === "--ref") opts.refs.push(argv[++i]);
    else if (a === "--denylist") opts.denylistFiles = [...(opts.denylistFiles ?? []), argv[++i]];
    else if (a === "--pre-push") {
      const remote = argv[++i];
      const stdin = readFileSync(0, "utf8");
      const exclude = git(opts.cwd, ["for-each-ref", "--format=%(objectname)", `refs/remotes/${remote}`])
        .split("\n")
        .filter(Boolean);
      for (const line of stdin.split("\n").filter(Boolean)) {
        const [, localSha, , remoteSha] = line.split(" ");
        if (ZERO_SHA.test(localSha)) continue; // deleting a remote ref publishes nothing
        opts.refs.push(localSha);
        if (
          !ZERO_SHA.test(remoteSha) &&
          spawnSync("git", ["cat-file", "-e", remoteSha], { cwd: opts.cwd }).status === 0
        )
          exclude.push(remoteSha);
      }
      if (!opts.refs.length) return 0;
      opts.exclude = exclude;
      i++; // url
    } else if (a === "--help" || a === "-h") {
      console.log(
        readFileSync(fileURLToPath(import.meta.url), "utf8")
          .split("\n")
          .slice(2, 13)
          .join("\n"),
      );
      return 0;
    } else throw new Error(`unknown option ${a}`);
  }
  const r = runCheck(opts);
  const s = r.stats;
  console.log(
    `check:publish — ${s.refs.map((x) => x.slice(0, 9)).join(", ")}: ${s.files} files, ${s.blobs} blobs, ${s.commits} commits ${opts.history === "all" ? "(whole history)" : `not on the remote (${s.excluded} published refs excluded)`}, ${s.denylistTerms} denylist terms`,
  );
  print("FAILURES", r.failures);
  print("WARNINGS", r.warnings);
  console.log(
    `\n${r.failures.length ? "FAIL" : "OK"}: ${r.failures.length} failures, ${r.warnings.length} warnings.${r.failures.length ? " Fix them, or add a reviewed exception with a reason to scripts/publish-allowlist.json. See CONTRIBUTING.md." : ""}`,
  );
  return r.failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`check:publish broke: ${e.stack ?? e}`);
      process.exit(2);
    },
  );
}
