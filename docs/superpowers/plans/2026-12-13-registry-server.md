# Registry Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the local `@manifold/registry` server so an account can publish an immutable agent or library, and anyone who can reach the process can search, read a version document, and download the original gzip.

**Architecture:** One private ESM package with no dependencies. `node:sqlite` `DatabaseSync` holds accounts and version rows. The original gzip is the only publish write, at `tarballs/<sha512-hex>.tgz`. `inspectTarball` reads root `package.json`, `manifest.json`, and `README.md` from the gunzipped ustar in memory. `listen` runs `assertRawUrl`, then `handleApi`, then `handleWeb`.

**Tech Stack:** Plain JavaScript. `node:sqlite` `DatabaseSync`, `node:http`, `node:crypto` `scryptSync` and `timingSafeEqual`. Tests are `node --test`.

## Global Constraints

- Plain JavaScript. `node:sqlite` `DatabaseSync`, `node:http`, `node:crypto` `scryptSync` and `timingSafeEqual`. Tests are `node --test`. They may bind `127.0.0.1` on port `0`. They must not call a public host, a model, or Docker, and they must not write `registry/data/`.
- `registry/` is one Node package, `@manifold/registry` at `1.0.0`, private, ESM, engines `>=22.13`, no dependencies. There is no `dependencies` field and no `registry/lib/`. Implementation files are under `registry/src/`.
- Do not edit `spec/`. Do not change bootloader, runtime, hooks, citation-researcher, or workflow. Do not create `registry/src/web.js`, `registry/src/registry.css`, `registry/src/cli.js`, `registry/src/pack.js`, or `registry/bin/`.
- `package.json` is the object in `docs/research/registry-server.md` section 5. `registry/.gitignore` contains `data/`.
- Tarball inspect. `inspectTarball` reads root `package.json`, `manifest.json`, and `README.md` from the gunzipped ustar in memory. Publish does not extract into a temp directory. The only publish write is the gzip file at `tarballs/<sha512-hex>.tgz`.
- `PUT /v1/packages/:name` stays JSON and accepts the token only as `Authorization: Bearer`. The server does not accept that token in a query string, a cookie, or a form field. `POST /publish` multipart parsing is the web plan. This plan exports `publishGzip(db, dataDir, token, gzipBytes)` for that caller.
- The server does not read `registry/data/auth.json` or `MANIFOLD_REGISTRY_AUTH`. Passwords, tokens, `Authorization` headers, and request bodies are not logged. stderr for an unexpected API throw is `registry: <err.code or err.name>` and nothing from the request.
- `tarballFilename(name, version)` is the segment after the only `/`, or the whole name, then `-${version}.tgz`. `@manifold/hooks@1.0.0` is `hooks-1.0.0.tgz`. The download path is `/v1/packages/<encodePackageName(name)>/-/<encodeURIComponent(filename)>`.
- `listen` returns `{ url, host, port, close }`. It writes nothing to stdout. `close` calls `server.closeAllConnections()`, waits for `server.close()`, then `db.close()`.
- Request order is `assertRawUrl`, then `handleApi`, then `handleWeb`. Package name segments use `splitRawUrl` and `parsePackageName`. They do not use the WHATWG pathname, because that turns `%2F` into a slash. When `handleWeb` is passed, `listen` does not import `./web.js`.
- `description`, `author`, and `license` may be `""` when `agent` is false, so `@manifold/hooks` can be published with no `author`. When `agent` is true, each of those strings has length 1 through 4096. Control characters are rejected in either case.
- `packUstar` entries are `{ name, bytes?, mode? }`. A name ending in `/` is a directory at mode `0o755`. A file mode is `0o644` or `0o755`. The default is `0o644`.
- `publishGzip(db, dataDir, token, gzipBytes)` returns `{ status: 201, name, version } | { status, error }`. It builds the publish body from the archive the same way the CLI pack document does, including `keywords: ["agent"]` when an agent `package.json` omits `keywords`, and `author: ""` for a library with no author. The gzip bytes are hashed with `sriSha512` and sent as base64 inside that body. The caller does not supply a digest. Expected failures do not throw.
- `readPackagePage(db, name, version)` returns `{ status: 200, doc, versions } | { status, error }`. `version` undefined means latest. `doc` is the version document. `versions` is newest-first semver strings. Not found and invalid version return a status, they do not throw.
- `listen({ dataDir, host, port, handleWeb })` passes this `ctx` into `handleWeb`: `{ db, dataDir, searchPackages, readPackagePage, publishGzip }`. `handleApi` receives `{ db, dataDir, url }`.
- HTTP tests call `listen` with `handleWeb: () => false`.
- Run every `node --test` command from the repository root.

## File map

| File | Responsibility |
| --- | --- |
| `registry/package.json` | Package identity, `"type": "module"`, export map, `node --test` script |
| `registry/.gitignore` | Ignores `data/` |
| `registry/src/limits.js` | `LIMITS` and `SCRYPT_PARAMS` |
| `registry/src/errors.js` | `RegistryError` with `status`, `message`, and `name` |
| `registry/src/semver.js` | SemVer 2.0.0 precedence, `chooseLatest`, newest-first sort |
| `registry/src/names.js` | Agent, library, and user names; encode, parse, tarball filename |
| `registry/src/tarball.js` | In-memory ustar pack and inspect, SRI, content-address path |
| `registry/src/db.js` | `openDatabase`, schema, symlink refusal, file modes |
| `registry/src/auth.js` | `createUser`, `loginUser`, `authenticate` |
| `registry/src/store.js` | Publish checks, documents, search, `publishGzip`, `readPackagePage` |
| `registry/src/http.js` | `splitRawUrl`, `handleApi`, `sendJson` |
| `registry/src/server.js` | `resolveDataDir`, `listen` |
| `registry/test/*.test.js` | `semver`, `tarball`, `auth`, and `http` |

---

### Task 1: Semver precedence

**Files:**
- Create: `registry/package.json`
- Create: `registry/.gitignore`
- Create: `registry/src/semver.js`
- Test: `registry/test/semver.test.js`

**Interfaces:**
- Consumes: none
- Produces:
  - `isSemver(version) -> boolean`. The schema pattern, then SemVer 2.0.0 identifier rules. Length at most 256. `1.0.0-01` is false. Build identifiers may contain leading zeros.
  - `isPrerelease(version) -> boolean`. True when the version with its `+build` suffix removed contains `-`.
  - `compareSemver(a, b) -> -1 | 0 | 1`. Major, minor, and patch compare by digit length then code units, so long digit strings stay exact. A prerelease is lower than the same triple without one. Numeric prerelease identifiers are lower than non-numeric. A longer prerelease list is higher when the shared prefix is equal. Build metadata is ignored, so `compareSemver("1.0.0+build", "1.0.0")` is `0`.
  - `chooseLatest(records) -> record | null` for `{ version, created_at }[]`. If every record is a prerelease, all are eligible. Otherwise prereleases are dropped. The greatest `compareSemver` wins. A `0` result keeps the earlier `created_at`.
  - `sortVersionsNewestFirst(records) -> records`. `compareSemver` descending. Precedence ties put the later `created_at` first. The input array is not mutated.

- [ ] **Step 1: Write the failing test**

Create `registry/package.json` so the test loads as ESM:

```json
{
  "name": "@manifold/registry",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "license": "MIT",
  "description": "Local package registry for Manifold agents and libraries.",
  "engines": { "node": ">=22.13" },
  "bin": {
    "manifold-registry": "./bin/manifold-registry"
  },
  "exports": {
    ".": "./src/server.js",
    "./http": "./src/http.js",
    "./store": "./src/store.js",
    "./tarball": "./src/tarball.js",
    "./auth": "./src/auth.js",
    "./names": "./src/names.js",
    "./semver": "./src/semver.js",
    "./db": "./src/db.js"
  },
  "scripts": {
    "test": "node --test"
  }
}
```

Create `registry/.gitignore`:

```
data/
```

Create `registry/test/semver.test.js`:

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseLatest,
  compareSemver,
  isPrerelease,
  isSemver,
  sortVersionsNewestFirst,
} from "../src/semver.js";

const chain = [
  "1.0.0-alpha",
  "1.0.0-alpha.1",
  "1.0.0-alpha.beta",
  "1.0.0-beta",
  "1.0.0-beta.2",
  "1.0.0-beta.11",
  "1.0.0-rc.1",
  "1.0.0",
];

test("semver precedence follows the 2.0.0 chain", () => {
  for (let i = 0; i < chain.length - 1; i += 1) {
    assert.equal(compareSemver(chain[i], chain[i + 1]), -1);
    assert.equal(compareSemver(chain[i + 1], chain[i]), 1);
  }
  assert.equal(compareSemver("1.0.0+build", "1.0.0"), 0);
  assert.equal(compareSemver("1.9.0", "1.10.0"), -1);
});

test("isSemver rejects a leading-zero prerelease and accepts a release", () => {
  assert.equal(isSemver("1.0.0-01"), false);
  assert.equal(isSemver("1.0.0"), true);
  assert.equal(isSemver("1.0.0+01"), true);
  assert.equal(isSemver("1.0.0-alpha."), false);
  assert.equal(isSemver("01.0.0"), false);
  assert.equal(isSemver(`1.0.0-${"a".repeat(260)}`), false);
});

test("isPrerelease ignores build metadata", () => {
  assert.equal(isPrerelease("1.0.0-alpha+build"), true);
  assert.equal(isPrerelease("1.0.0+build"), false);
});

test("chooseLatest drops prereleases unless every record is one", () => {
  const onlyPre = [
    { version: "1.0.0-alpha", created_at: "2026-01-01T00:00:00.000Z" },
    { version: "1.0.0-beta", created_at: "2026-01-02T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(onlyPre).version, "1.0.0-beta");
  const mixed = [
    { version: "1.0.0-alpha", created_at: "2026-01-03T00:00:00.000Z" },
    { version: "1.0.0", created_at: "2026-01-01T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(mixed).version, "1.0.0");
  const minor = [
    { version: "1.9.0", created_at: "2026-01-02T00:00:00.000Z" },
    { version: "1.10.0", created_at: "2026-01-01T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(minor).version, "1.10.0");
});

test("build metadata ties keep the earlier publish as latest and sort the later one first", () => {
  const records = [
    { version: "1.0.0+aaa", created_at: "2026-01-01T00:00:00.000Z" },
    { version: "1.0.0+bbb", created_at: "2026-01-02T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(records).version, "1.0.0+aaa");
  assert.deepEqual(
    sortVersionsNewestFirst(records).map((record) => record.version),
    ["1.0.0+bbb", "1.0.0+aaa"],
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/semver.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/semver.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/semver.js`:

```javascript
const VERSION_MAX = 256;
const SEMVER_RE =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export function isSemver(version) {
  if (typeof version !== "string" || version.length === 0 || version.length > VERSION_MAX) {
    return false;
  }
  const match = SEMVER_RE.exec(version);
  if (!match) return false;
  if (match[4] !== undefined) {
    const identifiers = match[4].slice(1).split(".");
    for (const id of identifiers) {
      if (id.length === 0) return false;
      if (/^[0-9]+$/.test(id) && id.length > 1 && id[0] === "0") return false;
    }
  }
  if (match[5] !== undefined) {
    const identifiers = match[5].slice(1).split(".");
    for (const id of identifiers) {
      if (id.length === 0) return false;
    }
  }
  return true;
}

export function isPrerelease(version) {
  const plus = version.indexOf("+");
  const core = plus === -1 ? version : version.slice(0, plus);
  return core.includes("-");
}

function cmpNumeric(a, b) {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function cmpId(a, b) {
  const aNum = /^[0-9]+$/.test(a);
  const bNum = /^[0-9]+$/.test(b);
  if (aNum && bNum) return cmpNumeric(a, b);
  if (aNum) return -1;
  if (bNum) return 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function parseVersion(version) {
  const plus = version.indexOf("+");
  const noBuild = plus === -1 ? version : version.slice(0, plus);
  const dash = noBuild.indexOf("-");
  const core = dash === -1 ? noBuild : noBuild.slice(0, dash);
  const [major, minor, patch] = core.split(".");
  const pre = dash === -1 ? [] : noBuild.slice(dash + 1).split(".");
  return { major, minor, patch, pre };
}

export function compareSemver(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  let cmp = cmpNumeric(left.major, right.major);
  if (cmp !== 0) return cmp;
  cmp = cmpNumeric(left.minor, right.minor);
  if (cmp !== 0) return cmp;
  cmp = cmpNumeric(left.patch, right.patch);
  if (cmp !== 0) return cmp;
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  const count = Math.min(left.pre.length, right.pre.length);
  for (let i = 0; i < count; i += 1) {
    cmp = cmpId(left.pre[i], right.pre[i]);
    if (cmp !== 0) return cmp;
  }
  if (left.pre.length === right.pre.length) return 0;
  return left.pre.length < right.pre.length ? -1 : 1;
}

export function chooseLatest(records) {
  if (records.length === 0) return null;
  const allPre = records.every((record) => isPrerelease(record.version));
  const eligible = allPre ? records : records.filter((record) => !isPrerelease(record.version));
  let best = eligible[0];
  for (let i = 1; i < eligible.length; i += 1) {
    const cmp = compareSemver(eligible[i].version, best.version);
    if (cmp > 0 || (cmp === 0 && eligible[i].created_at < best.created_at)) {
      best = eligible[i];
    }
  }
  return best;
}

export function sortVersionsNewestFirst(records) {
  return records.slice().sort((a, b) => {
    const cmp = compareSemver(a.version, b.version);
    if (cmp !== 0) return -cmp;
    if (a.created_at === b.created_at) return 0;
    return a.created_at > b.created_at ? -1 : 1;
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/semver.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add registry/package.json registry/.gitignore registry/src/semver.js registry/test/semver.test.js
git commit -m "$(cat <<'EOF'
feat: add registry semver precedence

EOF
)"
```

### Task 2: Package names

**Files:**
- Create: `registry/src/limits.js`
- Create: `registry/src/errors.js`
- Create: `registry/src/names.js`
- Test: `registry/test/tarball.test.js`

**Interfaces:**
- Consumes: none
- Produces:
  - `LIMITS.nameMax` is `214`. Also `rawNameMax` 512, `userNameMax` 64, `passwordMin` 8, `passwordMax` 128, `textMax` 4096, `keywordMax` 16, `readmeBytes` `1 * 1024 * 1024`, `gzipBytes` `20 * 1024 * 1024`, `gunzipBytes` `64 * 1024 * 1024`, `rootFileBytes` `1 * 1024 * 1024`, `entryMax` 4096, `queryMax` 200, `searchMax` 50, `urlMax` 4096, `authBodyBytes` `64 * 1024`, `publishBodyBytes` `28 * 1024 * 1024`.
  - `SCRYPT_PARAMS` is `{ N: 16384, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 }`.
  - `RegistryError` has `message`, `status`, and `name === "RegistryError"`.
  - `AGENT_NAME`, `LIBRARY_NAME`, and `USER_NAME` are the contract regular expressions.
  - `isAgentName(name)` and `isLibraryName(name)` require a full-string match, length at most 214, and `name.includes("..") === false`. Every agent name is also a library name. `@manifold/hooks` is a library name and not an agent name.
  - `isUserName(name)` matches `USER_NAME` with length 1 through 64.
  - `encodePackageName("@manifold/hooks")` is `@manifold%2Fhooks`. `@` stays `@`.
  - `parsePackageName(rawSegment)` throws `400` `invalid name` unless the contract's six rules hold, and otherwise returns the decoded name.
  - `tarballFilename("@manifold/hooks", "1.0.0")` is `hooks-1.0.0.tgz`. `tarballFilename("citation-researcher", "1.0.0")` is `citation-researcher-1.0.0.tgz`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/tarball.test.js`:

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import { RegistryError } from "../src/errors.js";
import { LIMITS } from "../src/limits.js";
import {
  encodePackageName,
  isAgentName,
  isLibraryName,
  isUserName,
  parsePackageName,
  tarballFilename,
} from "../src/names.js";

test("package names keep one scope segment and build the tarball filename", () => {
  assert.equal(isAgentName("citation-researcher"), true);
  assert.equal(isAgentName("@manifold/hooks"), false);
  assert.equal(isLibraryName("@manifold/hooks"), true);
  assert.equal(isLibraryName("foo..bar"), false);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax)), true);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax + 1)), false);
  assert.equal(isUserName("manifold"), true);
  assert.equal(isUserName("A"), false);
  assert.equal(encodePackageName("@manifold/hooks"), "@manifold%2Fhooks");
  assert.equal(parsePackageName("@manifold%2Fhooks"), "@manifold/hooks");
  assert.equal(parsePackageName("citation-researcher"), "citation-researcher");
  assert.equal(tarballFilename("@manifold/hooks", "1.0.0"), "hooks-1.0.0.tgz");
  assert.equal(tarballFilename("citation-researcher", "1.0.0"), "citation-researcher-1.0.0.tgz");
  assert.throws(
    () => parsePackageName("@manifold%2Fhooks%2Fextra"),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid name",
  );
  assert.throws(
    () => parsePackageName("foo..bar"),
    (err) => err instanceof RegistryError && err.message === "invalid name",
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/tarball.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/names.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/limits.js`:

```javascript
export const LIMITS = Object.freeze({
  nameMax: 214,
  rawNameMax: 512,
  userNameMax: 64,
  passwordMin: 8,
  passwordMax: 128,
  textMax: 4096,
  keywordMax: 16,
  readmeBytes: 1 * 1024 * 1024,
  gzipBytes: 20 * 1024 * 1024,
  gunzipBytes: 64 * 1024 * 1024,
  rootFileBytes: 1 * 1024 * 1024,
  entryMax: 4096,
  queryMax: 200,
  searchMax: 50,
  urlMax: 4096,
  authBodyBytes: 64 * 1024,
  publishBodyBytes: 28 * 1024 * 1024,
});

export const SCRYPT_PARAMS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  keylen: 32,
  maxmem: 32 * 1024 * 1024,
});
```

Create `registry/src/errors.js`:

```javascript
export class RegistryError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "RegistryError";
    this.status = status;
  }
}
```

Create `registry/src/names.js`:

```javascript
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";

export const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const USER_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function isAgentName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.nameMax
    && name.includes("..") === false
    && AGENT_NAME.test(name);
}

export function isLibraryName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.nameMax
    && name.includes("..") === false
    && LIBRARY_NAME.test(name);
}

export function isUserName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.userNameMax
    && USER_NAME.test(name);
}

export function encodePackageName(name) {
  return name.replaceAll("/", "%2F");
}

export function tarballFilename(name, version) {
  const slash = name.indexOf("/");
  const base = slash === -1 ? name : name.slice(slash + 1);
  return `${base}-${version}.tgz`;
}

export function parsePackageName(rawSegment) {
  if (typeof rawSegment !== "string"
    || rawSegment.length < 1
    || rawSegment.length > LIMITS.rawNameMax
    || rawSegment.includes("/")) {
    throw new RegistryError(400, "invalid name");
  }
  const encodedSlashes = rawSegment.match(/%2f/gi);
  if (encodedSlashes !== null && encodedSlashes.length > 1) {
    throw new RegistryError(400, "invalid name");
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    throw new RegistryError(400, "invalid name");
  }
  if (decoded.includes("%") || decoded.includes("\\") || decoded.includes("..")) {
    throw new RegistryError(400, "invalid name");
  }
  const parts = decoded.split("/");
  if (parts.length > 2) throw new RegistryError(400, "invalid name");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") {
      throw new RegistryError(400, "invalid name");
    }
  }
  if (!isLibraryName(decoded)) throw new RegistryError(400, "invalid name");
  return decoded;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/tarball.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add registry/src/limits.js registry/src/errors.js registry/src/names.js registry/test/tarball.test.js
git commit -m "$(cat <<'EOF'
feat: add registry package name rules

EOF
)"
```

### Task 3: In-memory ustar pack and inspect

**Files:**
- Create: `registry/src/tarball.js`
- Modify: `registry/test/tarball.test.js`
- Test: `registry/test/tarball.test.js`

**Interfaces:**
- Consumes: `RegistryError`, `LIMITS.gzipBytes`, `LIMITS.gunzipBytes`, `LIMITS.rootFileBytes`, `LIMITS.entryMax`
- Produces:
  - `sriSha512(bytes)` returns `sha512-` plus standard base64, with padding, of SHA-512.
  - `sha512Hex(bytes)` returns 128 lowercase hex characters.
  - `tarballFilePath(dataDir, sha512Hex)` joins `tarballs/<hex>.tgz` only when the hex matches `^[0-9a-f]{128}$`. Any other string throws `RegistryError` `400` `invalid integrity`.
  - `packUstar(entries)` entries are `{ name, bytes?, mode? }`. A name ending in `/` is a directory at mode `0o755` with no payload. A file `bytes` is a `Buffer`. File mode is `0o644` or `0o755`; the default is `0o644`. Any other mode throws `400` `invalid tarball`. Names use the same rejection rules as `inspectTarball` (`400` `unsafe tarball entry`). A name that does not fit the 100-byte name field plus the 155-byte prefix field, split on a `/`, throws `400` `invalid tarball`. uid, gid, and mtime are 0. Magic is `ustar\0`, version `00`. The archive ends with two 512-byte zero blocks. The return value is `gzipSync(tarBytes, { level: 9 })`. `packUstar` does not read the filesystem.
  - `inspectTarball(gzipBytes)` returns `{ "package.json": Buffer | null, "manifest.json": Buffer | null, "README.md": Buffer | null }`. Limits use exclusive upper bounds. The first two bytes must be `0x1f` `0x8b`. `gunzipSync` `ERR_BUFFER_TOO_LARGE` maps to `413` `tarball too large`. Any other gunzip failure maps to `400` `invalid tarball`. A bad checksum, a truncated payload, a duplicate full name, or a non-ustar magic is `400` `invalid tarball`. Typeflag `'0'` or a zero byte is a regular file. Typeflag `'5'` is a directory and its size must be 0. Typeflag `'1'`, `'2'`, or anything else, including pax and GNU long names, is `400` `unsafe tarball entry`. After one leading `./` is stripped, the name is rejected when it starts with `/`, contains a backslash, contains `:`, or any segment is `""`, `"."`, or `".."`. One trailing slash is the directory marker and is removed before that segment check. Root identity is `manifest.json`, `package.json`, or `README.md` with no remaining slash. `package/manifest.json` is not an identity file. `./manifest.json` is. The three root files must be fatal UTF-8. Invalid UTF-8 is `400` `invalid tarball`.

- [ ] **Step 1: Write the failing test**

Replace `registry/test/tarball.test.js` with:

```javascript
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { RegistryError } from "../src/errors.js";
import { LIMITS } from "../src/limits.js";
import {
  encodePackageName,
  isAgentName,
  isLibraryName,
  isUserName,
  parsePackageName,
  tarballFilename,
} from "../src/names.js";
import { inspectTarball, packUstar, sha512Hex, sriSha512, tarballFilePath } from "../src/tarball.js";

test("package names keep one scope segment and build the tarball filename", () => {
  assert.equal(isAgentName("citation-researcher"), true);
  assert.equal(isAgentName("@manifold/hooks"), false);
  assert.equal(isLibraryName("@manifold/hooks"), true);
  assert.equal(isLibraryName("foo..bar"), false);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax)), true);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax + 1)), false);
  assert.equal(isUserName("manifold"), true);
  assert.equal(isUserName("A"), false);
  assert.equal(encodePackageName("@manifold/hooks"), "@manifold%2Fhooks");
  assert.equal(parsePackageName("@manifold%2Fhooks"), "@manifold/hooks");
  assert.equal(parsePackageName("citation-researcher"), "citation-researcher");
  assert.equal(tarballFilename("@manifold/hooks", "1.0.0"), "hooks-1.0.0.tgz");
  assert.equal(tarballFilename("citation-researcher", "1.0.0"), "citation-researcher-1.0.0.tgz");
  assert.throws(
    () => parsePackageName("@manifold%2Fhooks%2Fextra"),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid name",
  );
  assert.throws(
    () => parsePackageName("foo..bar"),
    (err) => err instanceof RegistryError && err.message === "invalid name",
  );
});

function gzipEntry({ name = "x", prefix = "", typeflag = "0", payload = Buffer.alloc(0) }) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  if (prefix.length > 0) header.write(prefix, 345, "utf8");
  header.write("0000644\0", 100, "ascii");
  header.write("0000000\0", 108, "ascii");
  header.write("0000000\0", 116, "ascii");
  const size = payload.length.toString(8).padStart(11, "0");
  header.write(size, 124, "ascii");
  header[135] = 0;
  header.write("00000000000\0", 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = typeflag.charCodeAt(0);
  header.write("ustar\0", 257, "binary");
  header.write("00", 263, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const oct = sum.toString(8).padStart(6, "0");
  header.write(oct, 148, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  const blocks = Math.ceil(payload.length / 512);
  const data = Buffer.alloc(blocks * 512);
  payload.copy(data);
  return gzipSync(Buffer.concat([header, data, Buffer.alloc(1024)]));
}

function modeOf(gzipBytes) {
  const raw = gunzipSync(gzipBytes);
  let text = "";
  for (const byte of raw.subarray(100, 108)) {
    if (byte === 0 || byte === 0x20) continue;
    text += String.fromCharCode(byte);
  }
  return Number.parseInt(text, 8);
}

test("inspectTarball reads the three root files and ignores a nested manifest", () => {
  const gzipBytes = packUstar([
    { name: "manifest.json", bytes: Buffer.from('{"name":"citation-researcher"}\n') },
    { name: "package.json", bytes: Buffer.from('{"name":"citation-researcher"}\n') },
    { name: "README.md", bytes: Buffer.from("# Citation researcher\n") },
    { name: "package/manifest.json", bytes: Buffer.from("{}\n") },
  ]);
  const found = inspectTarball(gzipBytes);
  assert.equal(found["manifest.json"].toString("utf8"), '{"name":"citation-researcher"}\n');
  assert.equal(found["package.json"].toString("utf8"), '{"name":"citation-researcher"}\n');
  assert.equal(found["README.md"].toString("utf8"), "# Citation researcher\n");
  const nested = packUstar([
    { name: "package/manifest.json", bytes: Buffer.from("{}\n") },
    { name: "package.json", bytes: Buffer.from("{}\n") },
  ]);
  assert.equal(inspectTarball(nested)["manifest.json"], null);
  assert.ok(inspectTarball(nested)["package.json"]);
  const dotted = packUstar([{ name: "./manifest.json", bytes: Buffer.from("{}\n") }]);
  assert.equal(inspectTarball(dotted)["manifest.json"].toString("utf8"), "{}\n");
  assert.equal(sha512Hex(gzipBytes).length, 128);
  assert.match(sriSha512(gzipBytes), /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  assert.throws(
    () => tarballFilePath(os.tmpdir(), "abcd"),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid integrity",
  );
  assert.throws(
    () => inspectTarball(packUstar([
      { name: "a.txt", bytes: Buffer.from("1") },
      { name: "a.txt", bytes: Buffer.from("2") },
    ])),
    (err) => err.message === "invalid tarball",
  );
});

test("packUstar stores file mode 0o644 by default, 0o755 when asked, and 0o755 for directories", () => {
  const file = packUstar([{ name: "README.md", bytes: Buffer.from("hi\n") }]);
  assert.equal(modeOf(file), 0o644);
  const exec = packUstar([{ name: "run", bytes: Buffer.from("#!/bin/sh\n"), mode: 0o755 }]);
  assert.equal(modeOf(exec), 0o755);
  assert.equal(gunzipSync(exec)[156], 0x30);
  const dir = packUstar([
    { name: "src/" },
    { name: "src/index.js", bytes: Buffer.from("export {}\n") },
  ]);
  const raw = gunzipSync(dir);
  assert.equal(raw[156], 0x35);
  assert.equal(modeOf(dir), 0o755);
  assert.equal(inspectTarball(dir)["package.json"], null);
  assert.throws(
    () => packUstar([{ name: "run", bytes: Buffer.from("x"), mode: 0o777 }]),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid tarball",
  );
});

test("unsafe names and link typeflags are rejected", () => {
  const cases = [
    gzipEntry({ name: "../escape" }),
    gzipEntry({ name: "/tmp/escape" }),
    gzipEntry({ name: "escape", prefix: ".." }),
    gzipEntry({ name: "link", typeflag: "2" }),
    gzipEntry({ name: "link", typeflag: "1" }),
    gzipEntry({ name: "long", typeflag: "x" }),
  ];
  for (const gzipBytes of cases) {
    assert.throws(
      () => inspectTarball(gzipBytes),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "unsafe tarball entry",
    );
  }
  assert.throws(
    () => packUstar([{ name: "../escape", bytes: Buffer.alloc(0) }]),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "unsafe tarball entry",
  );
});

test("a gzip larger than 20 MiB fails before gunzip", () => {
  assert.throws(
    () => inspectTarball(Buffer.alloc(20 * 1024 * 1024 + 1)),
    (err) => err instanceof RegistryError && err.status === 413 && err.message === "tarball too large",
  );
});

test("inspectTarball keeps the archive in memory", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "manifold-inspect-"));
  try {
    const before = readdirSync(dir);
    inspectTarball(packUstar([{ name: "package.json", bytes: Buffer.from("{}\n") }]));
    assert.deepEqual(readdirSync(dir), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a path that needs the ustar prefix round-trips and an unsplittable name fails", () => {
  const longName = `${"d".repeat(80)}/${"f".repeat(80)}.txt`;
  const gzipBytes = packUstar([{ name: longName, bytes: Buffer.from("x") }]);
  assert.equal(inspectTarball(gzipBytes)["package.json"], null);
  const raw = gunzipSync(gzipBytes);
  const prefix = raw.subarray(345, 500).toString("utf8").replace(/\0.*/, "");
  assert.equal(prefix.length > 0, true);
  assert.throws(
    () => packUstar([{ name: "a".repeat(101), bytes: Buffer.from("x") }]),
    (err) => err.message === "invalid tarball",
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/tarball.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/tarball.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/tarball.js`:

```javascript
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";

const BLOCK = 512;
const NAME_LEN = 100;
const PREFIX_LEN = 155;

export function sriSha512(bytes) {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

export function sha512Hex(bytes) {
  return createHash("sha512").update(bytes).digest("hex");
}

export function tarballFilePath(dataDir, sha512HexValue) {
  if (typeof sha512HexValue !== "string" || /^[0-9a-f]{128}$/.test(sha512HexValue) === false) {
    throw new RegistryError(400, "invalid integrity");
  }
  return path.join(dataDir, "tarballs", `${sha512HexValue}.tgz`);
}

function checksum(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : header[i];
  }
  return sum;
}

function parseOctal(field) {
  let text = "";
  for (const byte of field) {
    if (byte === 0 || byte === 0x20) continue;
    if (byte < 0x30 || byte > 0x37) return null;
    text += String.fromCharCode(byte);
  }
  if (text.length === 0) return 0;
  return Number.parseInt(text, 8);
}

function readField(field) {
  let end = field.indexOf(0);
  if (end === -1) end = field.length;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(field.subarray(0, end));
  } catch {
    return null;
  }
}

function writeOctal(buf, offset, length, value) {
  const digits = length - 1;
  const text = value.toString(8).padStart(digits, "0");
  if (text.length > digits) throw new RegistryError(400, "invalid tarball");
  buf.write(text, offset, "ascii");
  buf[offset + digits] = 0;
}

function buildHeader({ name, prefix, mode, size, typeflag }) {
  const buf = Buffer.alloc(BLOCK);
  buf.write(name, 0, "utf8");
  if (prefix.length > 0) buf.write(prefix, 345, "utf8");
  writeOctal(buf, 100, 8, mode);
  writeOctal(buf, 108, 8, 0);
  writeOctal(buf, 116, 8, 0);
  writeOctal(buf, 124, 12, size);
  writeOctal(buf, 136, 12, 0);
  buf.fill(0x20, 148, 156);
  buf[156] = typeflag.charCodeAt(0);
  buf.write("ustar\0", 257, "binary");
  buf.write("00", 263, "ascii");
  const sum = checksum(buf);
  const oct = sum.toString(8).padStart(6, "0");
  buf.write(oct, 148, "ascii");
  buf[154] = 0;
  buf[155] = 0x20;
  return buf;
}

function normalizedArchiveName(full) {
  if (typeof full !== "string" || full.length === 0) {
    throw new RegistryError(400, "unsafe tarball entry");
  }
  let name = full;
  if (name.startsWith("./")) name = name.slice(2);
  if (name.startsWith("/") || name.includes("\\") || name.includes(":")) {
    throw new RegistryError(400, "unsafe tarball entry");
  }
  let bare = name;
  if (bare.endsWith("/")) bare = bare.slice(0, -1);
  if (bare.length === 0) throw new RegistryError(400, "unsafe tarball entry");
  for (const segment of bare.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new RegistryError(400, "unsafe tarball entry");
    }
  }
  return name;
}

function splitUstarName(full) {
  if (Buffer.byteLength(full) <= NAME_LEN) return { name: full, prefix: "" };
  let cut = -1;
  for (let i = 0; i < full.length; i += 1) {
    if (full[i] !== "/") continue;
    const prefix = full.slice(0, i);
    const name = full.slice(i + 1);
    if (prefix.length === 0 || name.length === 0) continue;
    if (Buffer.byteLength(prefix) <= PREFIX_LEN && Buffer.byteLength(name) <= NAME_LEN) {
      cut = i;
    }
  }
  if (cut === -1) throw new RegistryError(400, "invalid tarball");
  return { name: full.slice(cut + 1), prefix: full.slice(0, cut) };
}

export function packUstar(entries) {
  if (!Array.isArray(entries)) throw new RegistryError(400, "invalid tarball");
  const parts = [];
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object" || typeof entry.name !== "string" || entry.name.length === 0) {
      throw new RegistryError(400, "invalid tarball");
    }
    normalizedArchiveName(entry.name);
    const directory = entry.name.endsWith("/");
    let mode;
    let bytes = Buffer.alloc(0);
    if (directory) {
      if (entry.bytes != null && (!Buffer.isBuffer(entry.bytes) || entry.bytes.length !== 0)) {
        throw new RegistryError(400, "invalid tarball");
      }
      if (entry.mode == null) mode = 0o755;
      else if (entry.mode === 0o755) mode = 0o755;
      else throw new RegistryError(400, "invalid tarball");
    } else {
      if (!Buffer.isBuffer(entry.bytes)) throw new RegistryError(400, "invalid tarball");
      bytes = entry.bytes;
      if (entry.mode == null) mode = 0o644;
      else if (entry.mode === 0o644 || entry.mode === 0o755) mode = entry.mode;
      else throw new RegistryError(400, "invalid tarball");
    }
    const split = splitUstarName(entry.name);
    parts.push(buildHeader({
      name: split.name,
      prefix: split.prefix,
      mode,
      size: bytes.length,
      typeflag: directory ? "5" : "0",
    }));
    if (bytes.length > 0) {
      parts.push(bytes);
      const pad = (BLOCK - (bytes.length % BLOCK)) % BLOCK;
      if (pad > 0) parts.push(Buffer.alloc(pad));
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

function identityOf(full) {
  let name = full;
  if (name.startsWith("./")) name = name.slice(2);
  if (name.endsWith("/")) name = name.slice(0, -1);
  return name;
}

export function inspectTarball(gzipBytes) {
  if (!Buffer.isBuffer(gzipBytes)) throw new RegistryError(400, "invalid tarball");
  if (gzipBytes.length > LIMITS.gzipBytes) throw new RegistryError(413, "tarball too large");
  if (gzipBytes.length < 2 || gzipBytes[0] !== 0x1f || gzipBytes[1] !== 0x8b) {
    throw new RegistryError(400, "invalid tarball");
  }
  let raw;
  try {
    raw = gunzipSync(gzipBytes, { maxOutputLength: LIMITS.gunzipBytes });
  } catch (err) {
    if (err && err.code === "ERR_BUFFER_TOO_LARGE") {
      throw new RegistryError(413, "tarball too large");
    }
    throw new RegistryError(400, "invalid tarball");
  }
  const found = {
    "package.json": null,
    "manifest.json": null,
    "README.md": null,
  };
  const seen = new Set();
  let offset = 0;
  let count = 0;
  let ended = false;
  while (offset + BLOCK <= raw.length) {
    const header = raw.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      ended = true;
      break;
    }
    count += 1;
    if (count > LIMITS.entryMax) throw new RegistryError(400, "invalid tarball");
    if (header.subarray(257, 262).toString("binary") !== "ustar") {
      throw new RegistryError(400, "invalid tarball");
    }
    if (header[262] !== 0 && header[262] !== 0x20) throw new RegistryError(400, "invalid tarball");
    const stored = parseOctal(header.subarray(148, 156));
    if (stored === null || stored !== checksum(header)) throw new RegistryError(400, "invalid tarball");
    const nameField = readField(header.subarray(0, NAME_LEN));
    const prefixField = readField(header.subarray(345, 500));
    if (nameField === null || prefixField === null) throw new RegistryError(400, "invalid tarball");
    const full = prefixField.length > 0 ? `${prefixField}/${nameField}` : nameField;
    const size = parseOctal(header.subarray(124, 136));
    if (size === null || size < 0) throw new RegistryError(400, "invalid tarball");
    offset += BLOCK;
    const payloadBlocks = Math.ceil(size / BLOCK);
    if (offset + payloadBlocks * BLOCK > raw.length) throw new RegistryError(400, "invalid tarball");
    const payload = raw.subarray(offset, offset + size);
    offset += payloadBlocks * BLOCK;
    const typeflag = header[156];
    if (typeflag === 0x31 || typeflag === 0x32 || (typeflag !== 0x30 && typeflag !== 0x00 && typeflag !== 0x35)) {
      throw new RegistryError(400, "unsafe tarball entry");
    }
    if (typeflag === 0x35 && size !== 0) throw new RegistryError(400, "invalid tarball");
    normalizedArchiveName(full);
    if (seen.has(full)) throw new RegistryError(400, "invalid tarball");
    seen.add(full);
    const identity = identityOf(full);
    if ((typeflag === 0x30 || typeflag === 0x00)
      && Object.hasOwn(found, identity)
      && identity.includes("/") === false) {
      if (payload.length > LIMITS.rootFileBytes) throw new RegistryError(413, "tarball too large");
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(payload);
      } catch {
        throw new RegistryError(400, "invalid tarball");
      }
      if (found[identity] !== null) throw new RegistryError(400, "invalid tarball");
      found[identity] = Buffer.from(payload);
    }
  }
  if (!ended && offset !== raw.length) throw new RegistryError(400, "invalid tarball");
  return found;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/tarball.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add registry/src/tarball.js registry/test/tarball.test.js
git commit -m "$(cat <<'EOF'
feat: inspect and pack registry tarballs in memory

EOF
)"
```

### Task 4: Accounts and the sqlite database

**Files:**
- Create: `registry/src/db.js`
- Create: `registry/src/auth.js`
- Test: `registry/test/auth.test.js`

**Interfaces:**
- Consumes: `RegistryError`, `LIMITS.passwordMin`, `LIMITS.passwordMax`, `SCRYPT_PARAMS`, `isUserName`
- Produces:
  - `openDatabase(dataDir)` resolves the directory, refuses a symlink leaf with `Error` code `ERR_SYMLINK` and message `data directory must not be a symlink`, and does the same for `tarballs`. It creates both directories at mode `0700`, opens `DatabaseSync`, chmods `registry.sqlite` to `0600`, sets `journal_mode = WAL`, `foreign_keys = ON`, and `busy_timeout = 5000`, and runs `SCHEMA_SQL` once when `sqlite_master` has no `users` table. `db.close()` closes it.
  - `createUser(db, { name, password })` returns `{ name }`. A duplicate name is `409` `user exists` from SQLite `code === "ERR_SQLITE_ERROR"` and `errcode === 2067`.
  - `loginUser(db, { name, password })` returns `{ token, name }`. The token is `randomBytes(32).toString("base64url")`, 43 characters. `token_hash` is SHA-256 of that string and is the only stored form. Each login inserts a new token. Older tokens stay valid.
  - `authenticate(db, authorizationHeader)` returns `{ id, name }`. The header must match `/^Bearer [A-Za-z0-9_-]{43}$/`. The scheme is case-sensitive. A miss compares the computed hash with a fixed 32-byte module value through `timingSafeEqual`. Unknown user and wrong password both run `scryptSync` and throw `401` `invalid login`. A bad header throws `401` `authentication required`.
  - User name length is 1 through 64. Password UTF-16 length is 8 through 128. Missing password is `400` `missing field password`. A bad password shape is `400` `invalid field password`. A bad name is `400` `invalid name`. These shape errors happen before the password check.
  - The salt is `randomBytes(16)`. The hash is `scryptSync(password, salt, 32, SCRYPT_PARAMS)` with `N`, `r`, and `p` stored on the row. `StatementSync.run().lastInsertRowid` is coerced with `Number()`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/auth.test.js`:

```javascript
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createUser, loginUser, authenticate } from "../src/auth.js";
import { openDatabase } from "../src/db.js";
import { RegistryError } from "../src/errors.js";

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "manifold-registry-"));
}

test("accounts hash passwords and keep every issued token", () => {
  const dir = tempDir();
  const db = openDatabase(dir);
  try {
    assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(statSync(path.join(dir, "registry.sqlite")).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(dir, "tarballs")).mode & 0o777, 0o700);
    assert.deepEqual(createUser(db, { name: "manifold", password: "test-password" }), { name: "manifold" });
    assert.throws(
      () => createUser(db, { name: "manifold", password: "test-password" }),
      (err) => err instanceof RegistryError && err.status === 409 && err.message === "user exists",
    );
    assert.throws(
      () => createUser(db, { name: "other", password: "1234567" }),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid field password",
    );
    const first = loginUser(db, { name: "manifold", password: "test-password" });
    const second = loginUser(db, { name: "manifold", password: "test-password" });
    assert.equal(first.token.length, 43);
    assert.equal(second.token.length, 43);
    assert.notEqual(first.token, second.token);
    assert.deepEqual(authenticate(db, `Bearer ${first.token}`), { id: 1, name: "manifold" });
    assert.deepEqual(authenticate(db, `Bearer ${second.token}`), { id: 1, name: "manifold" });
    assert.throws(
      () => loginUser(db, { name: "manifold", password: "wrong-password" }),
      (err) => err.status === 401 && err.message === "invalid login",
    );
    assert.throws(
      () => loginUser(db, { name: "missing", password: "test-password" }),
      (err) => err.status === 401 && err.message === "invalid login",
    );
    assert.throws(
      () => authenticate(db, "bearer " + first.token),
      (err) => err.status === 401 && err.message === "authentication required",
    );
    const rows = db.prepare(
      "SELECT token_hash, password_hash, password_salt FROM tokens JOIN users",
    ).all();
    assert.equal(rows.length, 2);
    const stored = Buffer.concat(rows.flatMap((row) => [
      Buffer.from(row.token_hash),
      Buffer.from(row.password_hash),
      Buffer.from(row.password_salt),
    ]));
    assert.equal(stored.includes(Buffer.from(first.token)), false);
    assert.equal(stored.includes(Buffer.from(second.token)), false);
    assert.equal(stored.includes(Buffer.from("test-password")), false);
    const hashes = rows.map((row) => Buffer.from(row.token_hash));
    const expected = [first.token, second.token].map((token) => createHash("sha256").update(token, "utf8").digest());
    assert.equal(hashes.some((hash) => hash.equals(expected[0])), true);
    assert.equal(hashes.some((hash) => hash.equals(expected[1])), true);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openDatabase refuses a symlink data directory and a symlink tarballs directory", () => {
  const parent = tempDir();
  try {
    const real = path.join(parent, "real");
    const link = path.join(parent, "link");
    mkdirSync(real);
    symlinkSync(real, link);
    assert.throws(
      () => openDatabase(link),
      (err) => err.code === "ERR_SYMLINK" && err.message === "data directory must not be a symlink",
    );
    const data = path.join(parent, "data");
    mkdirSync(data);
    symlinkSync(real, path.join(data, "tarballs"));
    assert.throws(
      () => openDatabase(data),
      (err) => err.code === "ERR_SYMLINK" && err.message === "data directory must not be a symlink",
    );
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("login shape errors stay 400", () => {
  const dir = tempDir();
  const db = openDatabase(dir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    assert.throws(
      () => loginUser(db, { name: "manifold" }),
      (err) => err.status === 400 && err.message === "missing field password",
    );
    assert.throws(
      () => loginUser(db, { name: "No", password: "test-password" }),
      (err) => err.status === 400 && err.message === "invalid name",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/auth.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/auth.js` or `registry/src/db.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/db.js`:

```javascript
import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_SQL = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  password_salt BLOB NOT NULL,
  password_hash BLOB NOT NULL,
  scrypt_n INTEGER NOT NULL,
  scrypt_r INTEGER NOT NULL,
  scrypt_p INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash BLOB NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE packages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  agent INTEGER NOT NULL CHECK (agent IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE versions (
  id INTEGER PRIMARY KEY,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  author TEXT NOT NULL,
  license TEXT NOT NULL,
  keywords TEXT NOT NULL,
  readme TEXT NOT NULL,
  manifest TEXT,
  integrity TEXT NOT NULL,
  sha512_hex TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (package_id, version)
);
`;

function assertNotSymlink(dir) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (stat.isSymbolicLink()) {
    const error = new Error("data directory must not be a symlink");
    error.code = "ERR_SYMLINK";
    throw error;
  }
}

export function openDatabase(dataDir) {
  const root = path.resolve(dataDir);
  assertNotSymlink(root);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  const tarballs = path.join(root, "tarballs");
  assertNotSymlink(tarballs);
  mkdirSync(tarballs, { recursive: true, mode: 0o700 });
  chmodSync(tarballs, 0o700);
  const dbPath = path.join(root, "registry.sqlite");
  const db = new DatabaseSync(dbPath);
  chmodSync(dbPath, 0o600);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  const users = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'",
  ).get();
  if (!users) db.exec(SCHEMA_SQL);
  return db;
}
```

Create `registry/src/auth.js`:

```javascript
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { RegistryError } from "./errors.js";
import { LIMITS, SCRYPT_PARAMS } from "./limits.js";
import { isUserName } from "./names.js";

const ABSENT_SALT = randomBytes(16);
const ABSENT_PASSWORD_HASH = randomBytes(32);
const DUMMY_TOKEN_HASH = createHash("sha256").update("manifold-registry-absent-token", "utf8").digest();
const MISSING_TOKEN_HASH = randomBytes(32);
const TOKEN_HEADER = /^Bearer [A-Za-z0-9_-]{43}$/;

function scrypt(password, salt, params) {
  return scryptSync(password, salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: params.maxmem,
  });
}

function uniqueViolation(err) {
  return err && err.code === "ERR_SQLITE_ERROR" && err.errcode === 2067;
}

function checkPasswordShape(password) {
  if (typeof password !== "string"
    || password.length < LIMITS.passwordMin
    || password.length > LIMITS.passwordMax) {
    throw new RegistryError(400, "invalid field password");
  }
}

export function createUser(db, input) {
  if (!isUserName(input?.name)) throw new RegistryError(400, "invalid name");
  if (!Object.hasOwn(input, "password") || input.password === undefined) {
    throw new RegistryError(400, "missing field password");
  }
  checkPasswordShape(input.password);
  const salt = randomBytes(16);
  const hash = scrypt(input.password, salt, SCRYPT_PARAMS);
  try {
    db.prepare(
      `INSERT INTO users (name, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.name,
      salt,
      hash,
      SCRYPT_PARAMS.N,
      SCRYPT_PARAMS.r,
      SCRYPT_PARAMS.p,
      new Date().toISOString(),
    );
  } catch (err) {
    if (uniqueViolation(err)) throw new RegistryError(409, "user exists");
    throw err;
  }
  return { name: input.name };
}

export function loginUser(db, input) {
  if (!isUserName(input?.name)) throw new RegistryError(400, "invalid name");
  if (!Object.hasOwn(input, "password") || input.password === undefined) {
    throw new RegistryError(400, "missing field password");
  }
  checkPasswordShape(input.password);
  const row = db.prepare(
    "SELECT id, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p FROM users WHERE name = ?",
  ).get(input.name);
  const salt = row ? Buffer.from(row.password_salt) : ABSENT_SALT;
  const params = row
    ? { N: row.scrypt_n, r: row.scrypt_r, p: row.scrypt_p, keylen: SCRYPT_PARAMS.keylen, maxmem: SCRYPT_PARAMS.maxmem }
    : SCRYPT_PARAMS;
  const hash = scrypt(input.password, salt, params);
  const expected = row ? Buffer.from(row.password_hash) : ABSENT_PASSWORD_HASH;
  const match = hash.length === expected.length && timingSafeEqual(hash, expected);
  if (!row || !match) throw new RegistryError(401, "invalid login");
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token, "utf8").digest();
  db.prepare(
    "INSERT INTO tokens (user_id, token_hash, created_at) VALUES (?, ?, ?)",
  ).run(Number(row.id), tokenHash, new Date().toISOString());
  return { token, name: input.name };
}

export function authenticate(db, authorizationHeader) {
  const header = typeof authorizationHeader === "string" ? authorizationHeader : "";
  const ok = TOKEN_HEADER.test(header);
  const computed = ok
    ? createHash("sha256").update(header.slice("Bearer ".length), "utf8").digest()
    : DUMMY_TOKEN_HASH;
  const row = ok
    ? db.prepare("SELECT user_id, token_hash FROM tokens WHERE token_hash = ?").get(computed)
    : undefined;
  const stored = row ? Buffer.from(row.token_hash) : MISSING_TOKEN_HASH;
  const equal = stored.length === computed.length && timingSafeEqual(stored, computed);
  if (!row || !equal) throw new RegistryError(401, "authentication required");
  const user = db.prepare("SELECT id, name FROM users WHERE id = ?").get(row.user_id);
  if (!user) throw new RegistryError(401, "authentication required");
  return { id: Number(user.id), name: user.name };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/auth.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add registry/src/db.js registry/src/auth.js registry/test/auth.test.js
git commit -m "$(cat <<'EOF'
feat: add registry accounts and sqlite metadata

EOF
)"
```

### Task 5: Publish store

**Files:**
- Create: `registry/src/store.js`
- Test: `registry/test/http.test.js`

**Interfaces:**
- Consumes: `RegistryError`, `LIMITS`, `isAgentName`, `isLibraryName`, `encodePackageName`, `tarballFilename`, `isSemver`, `chooseLatest`, `sortVersionsNewestFirst`, `authenticate`, `inspectTarball`, `sha512Hex`, `sriSha512`, `tarballFilePath`
- Produces:
  - `jsonEqual(a, b)` compares JSON values: `null`, booleans, numbers with `Object.is`, strings, arrays in order, and plain objects by key set.
  - `publishPackage(db, dataDir, user, urlName, body)` returns the version document and throws `RegistryError` for every rejection in `docs/research/registry-server.md` section 4.5, with the contract's text-field rule: empty `description`, `author`, and `license` are valid only when `agent` is false. The version check inside `BEGIN IMMEDIATE` comes before the kind check. The gzip is written with flag `wx` and mode `0600` to `<hex>.tgz.partial`, then renamed. If the final file already exists, the partial is removed and the existing file is kept. A unique violation on the version insert is `409` `version exists`.
  - `searchPackages(db, q)` returns `{ packages }`. `q` longer than 200 throws `400` `invalid query`. Matching is `toLowerCase()` substring on name, description, and any keyword. Results are `updated_at DESC, name ASC`, at most 50. `version` is `chooseLatest`.
  - `getPackageDocument(db, name)` returns the package document or `null`. `versions` is newest-first. `document` is the `chooseLatest` version document.
  - `getVersionDocument(db, name, version)` throws `400` `invalid version` for a bad version string other than `latest`. It returns `null` when the package or version is missing. `latest` returns the concrete version.
  - `readPublishedTarball(db, dataDir, name, filename)` returns the stored `Buffer` or throws the route's `RegistryError`s. A missing file or a hash that disagrees with the row throws `500` `internal error` with `err.empty === true`.
  - `readPackagePage(db, name, version)` and `publishGzip(db, dataDir, token, gzipBytes)` use the signatures in Global Constraints. Library `author` is a string, or `author.name` when `author` is an object with a string `name`, or `""` when absent. A present field of the wrong shape is `400` `invalid field <name>`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/http.test.js`:

```javascript
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { RegistryError } from "../src/errors.js";
import { createUser, loginUser } from "../src/auth.js";
import { openDatabase } from "../src/db.js";
import {
  getVersionDocument,
  publishGzip,
  publishPackage,
  readPackagePage,
} from "../src/store.js";
import { packUstar } from "../src/tarball.js";

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "manifold-registry-"));
}

test("publishPackage accepts an empty library author and rejects an empty agent author", () => {
  const dataDir = tempDir();
  const db = openDatabase(dataDir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    const user = loginUser(db, { name: "manifold", password: "test-password" });
    const authUser = { id: 1, name: "manifold" };
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-agent", {
        name: "tiny-agent",
        version: "1.0.0",
        description: "An agent",
        author: "",
        license: "MIT",
        keywords: ["agent"],
        readme: "",
        agent: true,
        manifest: { name: "tiny-agent", version: "1.0.0" },
        dist: { integrity: "x", tarball: "y" },
      }),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid field author",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        extra: true,
        name: "tiny-lib",
      }),
      (err) => err.status === 400 && err.message === "unknown field extra",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        name: "tiny-lib",
        version: "1.0.0",
        description: "bad\ntext",
        author: "",
        license: "MIT",
        keywords: [],
        readme: "",
        agent: false,
        dist: { integrity: "x", tarball: "yyyy" },
      }),
      (err) => err.status === 400 && err.message === "invalid field description",
    );
    const pkg = { name: "tiny-lib", version: "1.0.0", license: "MIT" };
    const gzipBytes = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(pkg)}\n`) },
    ]);
    const published = publishGzip(db, dataDir, user.token, gzipBytes);
    assert.deepEqual(published, { status: 201, name: "tiny-lib", version: "1.0.0" });
    const doc = getVersionDocument(db, "tiny-lib", "1.0.0");
    assert.equal(doc.author, "");
    assert.equal(doc.description, "");
    assert.deepEqual(doc.keywords, []);
    assert.equal(doc.agent, false);
    assert.equal(Object.hasOwn(doc, "manifest"), false);
    const agentPkg = { name: "tiny-agent", version: "1.0.0" };
    const manifest = {
      name: "tiny-agent",
      version: "1.0.0",
      description: "An agent",
      author: "manifold",
      license: "MIT",
    };
    const agentGzip = packUstar([
      { name: "manifest.json", bytes: Buffer.from(`${JSON.stringify(manifest)}\n`) },
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(agentPkg)}\n`) },
    ]);
    const agent = publishGzip(db, dataDir, user.token, agentGzip);
    assert.equal(agent.status, 201);
    assert.deepEqual(getVersionDocument(db, "tiny-agent", "1.0.0").keywords, ["agent"]);
    const authorObject = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({
        name: "ada-lib",
        version: "1.0.0",
        author: { name: "Ada" },
      })}\n`) },
    ]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, authorObject), {
      status: 201,
      name: "ada-lib",
      version: "1.0.0",
    });
    assert.equal(getVersionDocument(db, "ada-lib", "1.0.0").author, "Ada");
    const page = readPackagePage(db, "tiny-lib");
    assert.equal(page.status, 200);
    assert.equal(page.doc.version, "1.0.0");
    assert.deepEqual(page.versions, ["1.0.0"]);
    assert.deepEqual(readPackagePage(db, "missing"), { status: 404, error: "package not found" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "1.0.0-01"), { status: 400, error: "invalid version" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "9.9.9"), { status: 404, error: "version not found" });
    const first = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+aaa" })}\n`) },
    ]));
    assert.equal(first.status, 201);
    const second = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+bbb" })}\n`) },
    ]));
    assert.equal(second.status, 201);
    const listed = readPackagePage(db, "build-lib");
    assert.equal(listed.doc.version, "1.0.0+aaa");
    assert.deepEqual(listed.versions, ["1.0.0+bbb", "1.0.0+aaa"]);
    assert.equal(listed.doc.dist.tarball.includes("%2B"), true);
    const kindGzip = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.1.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, kindGzip), {
      status: 409,
      error: "package kind mismatch",
    });
    const repeatAgent = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.0.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, repeatAgent), {
      status: 409,
      error: "version exists",
    });
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/http.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/store.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/store.js`:

```javascript
import { timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { isAgentName, isLibraryName, encodePackageName, tarballFilename } from "./names.js";
import { isSemver, chooseLatest, sortVersionsNewestFirst } from "./semver.js";
import { authenticate } from "./auth.js";
import { inspectTarball, sha512Hex, sriSha512, tarballFilePath } from "./tarball.js";

const REQUIRED = ["name", "version", "description", "author", "license", "keywords", "readme", "agent", "dist"];
const TOP_LEVEL = new Set([...REQUIRED, "manifest"]);
const KEYWORD = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SRI = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function jsonEqual(a, b) {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
    return a === b;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!jsonEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || !jsonEqual(a[key], b[key])) return false;
  }
  return true;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function uniqueViolation(err) {
  return err && err.code === "ERR_SQLITE_ERROR" && err.errcode === 2067;
}

function emptyInternal() {
  const err = new RegistryError(500, "internal error");
  err.empty = true;
  return err;
}

function decodeUtf8(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function assertText(field, value, agent) {
  if (typeof value !== "string") throw new RegistryError(400, `invalid field ${field}`);
  if (value.length > LIMITS.textMax || (agent && value.length < 1)) {
    throw new RegistryError(400, `invalid field ${field}`);
  }
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 0x20) throw new RegistryError(400, `invalid field ${field}`);
  }
}

function versionDocument(pkg, row) {
  const doc = {
    name: pkg.name,
    version: row.version,
    description: row.description,
    author: row.author,
    license: row.license,
    keywords: JSON.parse(row.keywords),
    readme: row.readme,
    agent: Number(pkg.agent) === 1,
  };
  if (doc.agent) doc.manifest = JSON.parse(row.manifest);
  doc.created = row.created_at;
  doc.dist = {
    integrity: row.integrity,
    tarball: `/v1/packages/${encodePackageName(pkg.name)}/-/${encodeURIComponent(tarballFilename(pkg.name, row.version))}`,
  };
  return doc;
}

function writeTarball(dataDir, hex, gzipBytes) {
  const finalPath = tarballFilePath(dataDir, hex);
  if (existsSync(finalPath)) return;
  const partial = `${finalPath}.partial`;
  const fd = openSync(partial, "wx", 0o600);
  try {
    writeSync(fd, gzipBytes);
  } finally {
    closeSync(fd);
  }
  if (existsSync(finalPath)) {
    rmSync(partial, { force: true });
    return;
  }
  try {
    renameSync(partial, finalPath);
  } catch (err) {
    rmSync(partial, { force: true });
    if (!existsSync(finalPath)) throw err;
  }
}

export function publishPackage(db, dataDir, user, urlName, body) {
  if (!isPlainObject(body)) throw new RegistryError(400, "invalid json");
  for (const key of Object.keys(body)) {
    if (!TOP_LEVEL.has(key)) throw new RegistryError(400, `unknown field ${key}`);
  }
  for (const key of REQUIRED) {
    if (!Object.hasOwn(body, key)) throw new RegistryError(400, `missing field ${key}`);
  }
  if (!isPlainObject(body.dist)) throw new RegistryError(400, "invalid field dist");
  for (const key of Object.keys(body.dist)) {
    if (key !== "integrity" && key !== "tarball") {
      throw new RegistryError(400, `unknown field dist.${key}`);
    }
  }
  if (!Object.hasOwn(body.dist, "integrity")) throw new RegistryError(400, "missing field dist.integrity");
  if (!Object.hasOwn(body.dist, "tarball")) throw new RegistryError(400, "missing field dist.tarball");
  if (typeof body.agent !== "boolean") throw new RegistryError(400, "invalid field agent");
  if (body.agent && !Object.hasOwn(body, "manifest")) throw new RegistryError(400, "missing field manifest");
  if (!body.agent && Object.hasOwn(body, "manifest")) throw new RegistryError(400, "manifest not allowed");
  if (body.agent && !isPlainObject(body.manifest)) throw new RegistryError(400, "invalid field manifest");
  if (body.agent) {
    if (!isAgentName(body.name)) throw new RegistryError(400, "invalid name");
  } else if (!isLibraryName(body.name)) {
    throw new RegistryError(400, "invalid name");
  }
  if (body.name !== urlName) throw new RegistryError(400, "name mismatch");
  if (!isSemver(body.version)) throw new RegistryError(400, "invalid version");
  assertText("description", body.description, body.agent);
  assertText("author", body.author, body.agent);
  assertText("license", body.license, body.agent);
  if (!Array.isArray(body.keywords) || body.keywords.length > LIMITS.keywordMax) {
    throw new RegistryError(400, "invalid field keywords");
  }
  const seenKeywords = new Set();
  for (const keyword of body.keywords) {
    if (typeof keyword !== "string" || !KEYWORD.test(keyword) || seenKeywords.has(keyword)) {
      throw new RegistryError(400, "invalid field keywords");
    }
    seenKeywords.add(keyword);
  }
  if (typeof body.readme !== "string" || Buffer.byteLength(body.readme) > LIMITS.readmeBytes) {
    throw new RegistryError(400, "invalid field readme");
  }
  if (typeof body.dist.integrity !== "string" || !SRI.test(body.dist.integrity)) {
    throw new RegistryError(400, "invalid integrity");
  }
  const claimed = Buffer.from(body.dist.integrity.slice("sha512-".length), "base64");
  if (claimed.length !== 64) throw new RegistryError(400, "invalid integrity");
  if (typeof body.dist.tarball !== "string"
    || !B64.test(body.dist.tarball)
    || body.dist.tarball.length % 4 !== 0) {
    throw new RegistryError(400, "invalid tarball");
  }
  const gzipBytes = Buffer.from(body.dist.tarball, "base64");
  if (gzipBytes.length > LIMITS.gzipBytes) throw new RegistryError(413, "tarball too large");
  const actual = sriSha512(gzipBytes);
  const left = Buffer.from(actual, "utf8");
  const right = Buffer.from(body.dist.integrity, "utf8");
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new RegistryError(400, "integrity mismatch");
  }
  const inspected = inspectTarball(gzipBytes);
  const manifestBuf = inspected["manifest.json"];
  const packageBuf = inspected["package.json"];
  const readmeBuf = inspected["README.md"];
  if (manifestBuf === null && packageBuf === null) {
    throw new RegistryError(400, "missing package identity");
  }
  const archiveAgent = manifestBuf !== null;
  if (archiveAgent !== body.agent) throw new RegistryError(400, "agent flag mismatch");
  let parsedManifest = null;
  if (archiveAgent) {
    let manifest;
    try {
      manifest = JSON.parse(decodeUtf8(manifestBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(manifest)) throw new RegistryError(400, "invalid tarball");
    parsedManifest = manifest;
    if (!isAgentName(manifest.name)) throw new RegistryError(400, "invalid name");
    if (manifest.name !== body.name) throw new RegistryError(400, "name mismatch");
    if (!isSemver(manifest.version)) throw new RegistryError(400, "invalid version");
    if (manifest.version !== body.version) throw new RegistryError(400, "version mismatch");
    if (!jsonEqual(body.manifest, manifest)) throw new RegistryError(400, "manifest mismatch");
    if (packageBuf !== null) {
      let pkg;
      try {
        pkg = JSON.parse(decodeUtf8(packageBuf));
      } catch {
        throw new RegistryError(400, "package.json does not match manifest");
      }
      if (!isPlainObject(pkg) || pkg.name !== manifest.name || pkg.version !== manifest.version) {
        throw new RegistryError(400, "package.json does not match manifest");
      }
    }
  } else {
    let pkg;
    try {
      pkg = JSON.parse(decodeUtf8(packageBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
    if (!isLibraryName(pkg.name)) throw new RegistryError(400, "invalid name");
    if (pkg.name !== body.name) throw new RegistryError(400, "name mismatch");
    if (!isSemver(pkg.version)) throw new RegistryError(400, "invalid version");
    if (pkg.version !== body.version) throw new RegistryError(400, "version mismatch");
  }
  if (readmeBuf !== null) {
    let text;
    try {
      text = decodeUtf8(readmeBuf);
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (text !== body.readme) throw new RegistryError(400, "readme mismatch");
  } else if (body.readme !== "") {
    throw new RegistryError(400, "readme mismatch");
  }
  const hex = sha512Hex(gzipBytes);
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const pkgRow = db.prepare(
      "SELECT id, owner_id, agent FROM packages WHERE name = ?",
    ).get(body.name);
    if (pkgRow && Number(pkgRow.owner_id) !== Number(user.id)) {
      throw new RegistryError(403, "not the owner");
    }
    if (pkgRow) {
      const existing = db.prepare(
        "SELECT id FROM versions WHERE package_id = ? AND version = ?",
      ).get(pkgRow.id, body.version);
      if (existing) throw new RegistryError(409, "version exists");
      if (Number(pkgRow.agent) !== (body.agent ? 1 : 0)) {
        throw new RegistryError(409, "package kind mismatch");
      }
    }
    writeTarball(dataDir, hex, gzipBytes);
    let packageId;
    if (!pkgRow) {
      const info = db.prepare(
        "INSERT INTO packages (name, owner_id, agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).run(body.name, user.id, body.agent ? 1 : 0, now, now);
      packageId = Number(info.lastInsertRowid);
    } else {
      packageId = Number(pkgRow.id);
    }
    db.prepare(
      `INSERT INTO versions (
        package_id, version, description, author, license, keywords, readme, manifest,
        integrity, sha512_hex, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      packageId,
      body.version,
      body.description,
      body.author,
      body.license,
      JSON.stringify(body.keywords),
      body.readme,
      body.agent ? JSON.stringify(parsedManifest) : null,
      actual,
      hex,
      now,
    );
    db.prepare("UPDATE packages SET updated_at = ? WHERE id = ?").run(now, packageId);
    db.exec("COMMIT");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* the transaction is already closed */ }
    if (uniqueViolation(err)) throw new RegistryError(409, "version exists");
    throw err;
  }
  return versionDocument(
    { name: body.name, agent: body.agent ? 1 : 0 },
    {
      version: body.version,
      description: body.description,
      author: body.author,
      license: body.license,
      keywords: JSON.stringify(body.keywords),
      readme: body.readme,
      manifest: body.agent ? JSON.stringify(parsedManifest) : null,
      integrity: actual,
      created_at: now,
    },
  );
}

export function searchPackages(db, q) {
  if (typeof q !== "string" || q.length > LIMITS.queryMax) {
    throw new RegistryError(400, "invalid query");
  }
  const needle = q.toLowerCase();
  const packages = db.prepare(
    "SELECT id, name, updated_at FROM packages ORDER BY updated_at DESC, name ASC",
  ).all();
  const out = [];
  for (const pkg of packages) {
    const versions = db.prepare(
      "SELECT version, description, keywords, created_at FROM versions WHERE package_id = ?",
    ).all(pkg.id);
    const latest = chooseLatest(versions);
    if (!latest) continue;
    const keywords = JSON.parse(latest.keywords);
    const fields = [pkg.name, latest.description, ...keywords];
    const match = fields.some((field) => String(field).toLowerCase().includes(needle));
    if (!match) continue;
    out.push({
      name: pkg.name,
      description: latest.description,
      version: latest.version,
      keywords,
      updated: pkg.updated_at,
    });
    if (out.length === LIMITS.searchMax) break;
  }
  return { packages: out };
}

export function getPackageDocument(db, name) {
  const pkg = db.prepare("SELECT id, name, agent FROM packages WHERE name = ?").get(name);
  if (!pkg) return null;
  const rows = db.prepare(
    `SELECT version, description, author, license, keywords, readme, manifest, integrity, created_at
     FROM versions WHERE package_id = ?`,
  ).all(pkg.id);
  const latest = chooseLatest(rows);
  if (!latest) return null;
  return {
    name: pkg.name,
    latest: latest.version,
    versions: sortVersionsNewestFirst(rows).map((row) => row.version),
    document: versionDocument(pkg, latest),
  };
}

export function getVersionDocument(db, name, version) {
  if (version !== "latest" && !isSemver(version)) {
    throw new RegistryError(400, "invalid version");
  }
  const pkg = db.prepare("SELECT id, name, agent FROM packages WHERE name = ?").get(name);
  if (!pkg) return null;
  const rows = db.prepare(
    `SELECT version, description, author, license, keywords, readme, manifest, integrity, created_at
     FROM versions WHERE package_id = ?`,
  ).all(pkg.id);
  const row = version === "latest"
    ? chooseLatest(rows)
    : rows.find((item) => item.version === version);
  if (!row) return null;
  return versionDocument(pkg, row);
}

export function readPublishedTarball(db, dataDir, name, filename) {
  if (typeof filename !== "string"
    || /%2f/i.test(filename)
    || filename.includes("/")
    || filename.includes("\\")
    || filename.includes("..")) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const slash = name.indexOf("/");
  const base = slash === -1 ? name : name.slice(slash + 1);
  const prefix = `${base}-`;
  if (!filename.startsWith(prefix) || !filename.endsWith(".tgz")) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const version = filename.slice(prefix.length, -".tgz".length);
  if (!isSemver(version) || tarballFilename(name, version) !== filename) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const pkg = db.prepare("SELECT id FROM packages WHERE name = ?").get(name);
  const row = pkg
    ? db.prepare("SELECT sha512_hex FROM versions WHERE package_id = ? AND version = ?").get(pkg.id, version)
    : undefined;
  if (!row) throw new RegistryError(404, "tarball not found");
  let bytes;
  try {
    bytes = readFileSync(tarballFilePath(dataDir, row.sha512_hex));
  } catch {
    throw emptyInternal();
  }
  const actual = Buffer.from(sha512Hex(bytes), "utf8");
  const expected = Buffer.from(row.sha512_hex, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw emptyInternal();
  }
  return bytes;
}

export function readPackagePage(db, name, version) {
  try {
    if (version !== undefined && version !== "latest" && !isSemver(version)) {
      return { status: 400, error: "invalid version" };
    }
    const pkg = getPackageDocument(db, name);
    if (!pkg) return { status: 404, error: "package not found" };
    if (version === undefined || version === "latest") {
      return { status: 200, doc: pkg.document, versions: pkg.versions };
    }
    const doc = getVersionDocument(db, name, version);
    if (!doc) return { status: 404, error: "version not found" };
    return { status: 200, doc, versions: pkg.versions };
  } catch (err) {
    if (err instanceof RegistryError) return { status: err.status, error: err.message };
    throw err;
  }
}

function stringField(pkg, key) {
  if (!Object.hasOwn(pkg, key)) return "";
  if (typeof pkg[key] !== "string") throw new RegistryError(400, `invalid field ${key}`);
  return pkg[key];
}

function authorField(pkg) {
  if (!Object.hasOwn(pkg, "author")) return "";
  if (typeof pkg.author === "string") return pkg.author;
  if (isPlainObject(pkg.author) && typeof pkg.author.name === "string") return pkg.author.name;
  throw new RegistryError(400, "invalid field author");
}

function keywordField(pkg, agentDefault) {
  if (!Object.hasOwn(pkg, "keywords")) return agentDefault ? ["agent"] : [];
  if (!Array.isArray(pkg.keywords) || pkg.keywords.some((item) => typeof item !== "string")) {
    throw new RegistryError(400, "invalid field keywords");
  }
  return pkg.keywords;
}

function buildPublishBody(inspected, gzipBytes) {
  const manifestBuf = inspected["manifest.json"];
  const packageBuf = inspected["package.json"];
  const readmeBuf = inspected["README.md"];
  const readme = readmeBuf === null ? "" : decodeUtf8(readmeBuf);
  const integrity = sriSha512(gzipBytes);
  const tarball = gzipBytes.toString("base64");
  if (manifestBuf !== null) {
    let manifest;
    try {
      manifest = JSON.parse(decodeUtf8(manifestBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(manifest)) throw new RegistryError(400, "invalid tarball");
    let keywords = ["agent"];
    if (packageBuf !== null) {
      let pkg;
      try {
        pkg = JSON.parse(decodeUtf8(packageBuf));
      } catch {
        throw new RegistryError(400, "invalid tarball");
      }
      if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
      keywords = keywordField(pkg, true);
    }
    return {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      license: manifest.license,
      keywords,
      readme,
      agent: true,
      manifest,
      dist: { integrity, tarball },
    };
  }
  if (packageBuf === null) throw new RegistryError(400, "missing package identity");
  let pkg;
  try {
    pkg = JSON.parse(decodeUtf8(packageBuf));
  } catch {
    throw new RegistryError(400, "invalid tarball");
  }
  if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
  return {
    name: pkg.name,
    version: pkg.version,
    description: stringField(pkg, "description"),
    author: authorField(pkg),
    license: stringField(pkg, "license"),
    keywords: keywordField(pkg, false),
    readme,
    agent: false,
    dist: { integrity, tarball },
  };
}

export function publishGzip(db, dataDir, token, gzipBytes) {
  try {
    const user = authenticate(db, `Bearer ${token}`);
    const inspected = inspectTarball(gzipBytes);
    const body = buildPublishBody(inspected, gzipBytes);
    const doc = publishPackage(db, dataDir, user, body.name, body);
    return { status: 201, name: doc.name, version: doc.version };
  } catch (err) {
    if (err instanceof RegistryError) return { status: err.status, error: err.message };
    throw err;
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/http.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add registry/src/store.js registry/test/http.test.js
git commit -m "$(cat <<'EOF'
feat: publish and read registry packages

EOF
)"
```

### Task 6: HTTP API and listen

**Files:**
- Create: `registry/src/http.js`
- Create: `registry/src/server.js`
- Modify: `registry/test/http.test.js`
- Test: `registry/test/http.test.js`

**Interfaces:**
- Consumes: every export from Tasks 1 through 5 that the HTTP and listen paths call
- Produces:
  - `splitRawUrl(rawUrl)` splits on the first `?`, splits the raw path on `/`, and parses the query with `URLSearchParams`. It does not use the WHATWG pathname.
  - `assertRawUrl(req)` throws `414` `uri too long` when `req.url` is longer than 4096 characters.
  - `sendJson(res, status, obj, extraHeaders)` sets `content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`, and `content-length`.
  - `handleApi(req, res, ctx)` returns a promise of `true` when `segments[1] === "v1"` or the URL was rejected as too long. It returns `false` for every other path and writes nothing. `ctx` is `{ db, dataDir, url }`. A matched path with the wrong method is `405` `{ "error": "method not allowed" }` plus `Allow`. `Allow` is `POST` for the two auth posts, `GET` for `/v1/me` and the reads, and `GET, PUT` for `/v1/packages/:name`. An unmatched `/v1/...` path is `404` `{ "error": "not found" }`.
  - Auth bodies are limited to `64 * 1024` bytes. Publish bodies are limited to `28 * 1024 * 1024` bytes. A non-integer `Content-Length` is `400` `invalid content length`. A length over the limit is `413` `body too large` before the stream is consumed. `Content-Type` on `POST /v1/users`, `POST /v1/login`, and `PUT /v1/packages/:name` must be `application/json`, optionally with only `charset=utf-8`. Anything else is `415` `content type must be application/json`. `JSON.parse` failure, or a value that is not a plain object, is `400` `invalid json`.
  - Success bodies and statuses are the section 4.6 table. `GET /v1/packages?q=` uses `URLSearchParams.get("q")`; a missing parameter is `""`. Unknown package is `404` `package not found`. A version segment other than `latest` that fails `isSemver` is `400` `invalid version`. An unpublished semver is `404` `version not found`. The tarball route decodes the filename once. A raw `%2f`, a slash, a backslash, or `..` is `400` `invalid tarball name`. The decoded name must equal `tarballFilename(packageName, version)` for an `isSemver` version. A pattern match for an unpublished version is `404` `tarball not found`. Success is the stored gzip, `content-type: application/gzip`, `content-length`, `cache-control: no-store`, and `x-content-type-options: nosniff`. A missing file or a hash mismatch is `500` with an empty body.
  - `resolveDataDir(explicit)` uses a non-empty `explicit`, then a non-empty `MANIFOLD_REGISTRY_DATA`, then `path.join(registryRoot, "data")`. `registryRoot` is `fileURLToPath(new URL("..", import.meta.url))` from `registry/src/server.js`.
  - `listen({ dataDir, host, port, handleWeb })` requires `dataDir`, resolves it, and opens the database. `host` defaults to `127.0.0.1`. `port` defaults to `4873`. `0` is an ephemeral port. A port that is not an integer from 0 through 65535 throws `Error` `invalid port` before bind. The return value is `{ url, host, port, close }`. `url` is `http://${host}:${boundPort}`. `listen` does not read the environment and writes nothing to stdout. When `handleWeb` is omitted it `await import("./web.js")`. When the option is passed, that import does not run.

- [ ] **Step 1: Write the failing test**

Replace `registry/test/http.test.js` with:

```javascript
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { RegistryError } from "../src/errors.js";
import { createUser, loginUser } from "../src/auth.js";
import { openDatabase } from "../src/db.js";
import { listen, resolveDataDir } from "../src/server.js";
import {
  getVersionDocument,
  publishGzip,
  publishPackage,
  readPackagePage,
} from "../src/store.js";
import { packUstar, sha512Hex, sriSha512 } from "../src/tarball.js";
import { handleApi, splitRawUrl } from "../src/http.js";

function repoRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(path.join(dir, "citation-researcher", "manifest.json"))
      && existsSync(path.join(dir, "hooks", "package.json"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error("fixtures not found");
}

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "manifold-registry-"));
}

async function start() {
  const dataDir = tempDir();
  const running = await listen({
    dataDir,
    host: "127.0.0.1",
    port: 0,
    handleWeb: () => false,
  });
  return { ...running, dataDir };
}

async function jsonRequest(url, { method = "GET", token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: text.length === 0 ? null : JSON.parse(text),
  };
}

function publishBody(name, version, extra, gzipBytes) {
  return {
    name,
    version,
    description: extra.description,
    author: extra.author,
    license: extra.license,
    keywords: extra.keywords,
    readme: extra.readme,
    agent: extra.agent,
    ...(extra.agent ? { manifest: extra.manifest } : {}),
    dist: {
      integrity: sriSha512(gzipBytes),
      tarball: gzipBytes.toString("base64"),
    },
  };
}

test("resolveDataDir uses the explicit path, then the environment, then registry/data", () => {
  const previous = process.env.MANIFOLD_REGISTRY_DATA;
  try {
    process.env.MANIFOLD_REGISTRY_DATA = path.join(os.tmpdir(), "from-env");
    assert.equal(resolveDataDir(path.join(os.tmpdir(), "explicit")), path.resolve(os.tmpdir(), "explicit"));
    assert.equal(resolveDataDir(""), path.resolve(os.tmpdir(), "from-env"));
    delete process.env.MANIFOLD_REGISTRY_DATA;
    const expected = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
    assert.equal(resolveDataDir(undefined), expected);
  } finally {
    if (previous === undefined) delete process.env.MANIFOLD_REGISTRY_DATA;
    else process.env.MANIFOLD_REGISTRY_DATA = previous;
  }
});

test("publishPackage accepts an empty library author and rejects an empty agent author", () => {
  const dataDir = tempDir();
  const db = openDatabase(dataDir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    const user = loginUser(db, { name: "manifold", password: "test-password" });
    const authUser = { id: 1, name: "manifold" };
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-agent", {
        name: "tiny-agent",
        version: "1.0.0",
        description: "An agent",
        author: "",
        license: "MIT",
        keywords: ["agent"],
        readme: "",
        agent: true,
        manifest: { name: "tiny-agent", version: "1.0.0" },
        dist: { integrity: "x", tarball: "y" },
      }),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid field author",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        extra: true,
        name: "tiny-lib",
      }),
      (err) => err.status === 400 && err.message === "unknown field extra",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        name: "tiny-lib",
        version: "1.0.0",
        description: "bad\ntext",
        author: "",
        license: "MIT",
        keywords: [],
        readme: "",
        agent: false,
        dist: { integrity: "x", tarball: "yyyy" },
      }),
      (err) => err.status === 400 && err.message === "invalid field description",
    );
    const pkg = { name: "tiny-lib", version: "1.0.0", license: "MIT" };
    const gzipBytes = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(pkg)}\n`) },
    ]);
    const published = publishGzip(db, dataDir, user.token, gzipBytes);
    assert.deepEqual(published, { status: 201, name: "tiny-lib", version: "1.0.0" });
    const doc = getVersionDocument(db, "tiny-lib", "1.0.0");
    assert.equal(doc.author, "");
    assert.equal(doc.description, "");
    assert.deepEqual(doc.keywords, []);
    assert.equal(doc.agent, false);
    assert.equal(Object.hasOwn(doc, "manifest"), false);
    const agentPkg = { name: "tiny-agent", version: "1.0.0" };
    const manifest = {
      name: "tiny-agent",
      version: "1.0.0",
      description: "An agent",
      author: "manifold",
      license: "MIT",
    };
    const agentGzip = packUstar([
      { name: "manifest.json", bytes: Buffer.from(`${JSON.stringify(manifest)}\n`) },
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(agentPkg)}\n`) },
    ]);
    const agent = publishGzip(db, dataDir, user.token, agentGzip);
    assert.equal(agent.status, 201);
    assert.deepEqual(getVersionDocument(db, "tiny-agent", "1.0.0").keywords, ["agent"]);
    const authorObject = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({
        name: "ada-lib",
        version: "1.0.0",
        author: { name: "Ada" },
      })}\n`) },
    ]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, authorObject), {
      status: 201,
      name: "ada-lib",
      version: "1.0.0",
    });
    assert.equal(getVersionDocument(db, "ada-lib", "1.0.0").author, "Ada");
    const page = readPackagePage(db, "tiny-lib");
    assert.equal(page.status, 200);
    assert.equal(page.doc.version, "1.0.0");
    assert.deepEqual(page.versions, ["1.0.0"]);
    assert.deepEqual(readPackagePage(db, "missing"), { status: 404, error: "package not found" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "1.0.0-01"), { status: 400, error: "invalid version" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "9.9.9"), { status: 404, error: "version not found" });
    const first = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+aaa" })}\n`) },
    ]));
    assert.equal(first.status, 201);
    const second = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+bbb" })}\n`) },
    ]));
    assert.equal(second.status, 201);
    const listed = readPackagePage(db, "build-lib");
    assert.equal(listed.doc.version, "1.0.0+aaa");
    assert.deepEqual(listed.versions, ["1.0.0+bbb", "1.0.0+aaa"]);
    assert.equal(listed.doc.dist.tarball.includes("%2B"), true);
    const kindGzip = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.1.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, kindGzip), {
      status: 409,
      error: "package kind mismatch",
    });
    const repeatAgent = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.0.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, repeatAgent), {
      status: 409,
      error: "version exists",
    });
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("the HTTP API publishes, searches, downloads, and rejects", async () => {
  const root = repoRoot();
  const running = await start();
  try {
    assert.match(running.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(running.host, "127.0.0.1");
    assert.equal(typeof running.port, "number");
    const created = await jsonRequest(`${running.url}/v1/users`, {
      method: "POST",
      body: { name: "manifold", password: "test-password" },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(created.json, { name: "manifold" });
    const loggedIn = await jsonRequest(`${running.url}/v1/login`, {
      method: "POST",
      body: { name: "manifold", password: "test-password" },
    });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.json.token.length, 43);
    assert.equal(loggedIn.json.name, "manifold");
    const me = await jsonRequest(`${running.url}/v1/me`, { token: loggedIn.json.token });
    assert.deepEqual(me.json, { name: "manifold" });

    const manifestBytes = readFileSync(path.join(root, "citation-researcher", "manifest.json"));
    const packageBytes = readFileSync(path.join(root, "citation-researcher", "package.json"));
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    const readme = "# Citation researcher\n";
    const agentGzip = packUstar([
      { name: "manifest.json", bytes: manifestBytes },
      { name: "package.json", bytes: packageBytes },
      { name: "README.md", bytes: Buffer.from(readme) },
    ]);
    const agentBody = publishBody("citation-researcher", "1.0.0", {
      description: "Answer a question with citation-backed findings.",
      author: "manifold",
      license: "MIT",
      keywords: ["agent"],
      readme,
      agent: true,
      manifest,
    }, agentGzip);
    const agent = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: agentBody,
    });
    assert.equal(agent.status, 201);
    assert.equal(agent.json.agent, true);
    assert.equal(agent.json.manifest.model.id, "gpt-4o-mini");
    assert.equal(agent.json.dist.tarball, "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz");
    assert.deepEqual(Object.keys(agent.json.dist), ["integrity", "tarball"]);
    assert.equal(agent.json.dist.tarball.includes("sha512-"), false);

    const hooksPackage = readFileSync(path.join(root, "hooks", "package.json"));
    const hooksJson = JSON.parse(hooksPackage.toString("utf8"));
    const hooksReadme = readFileSync(path.join(root, "hooks", "README.md"));
    const hooksGzip = packUstar([
      { name: "package.json", bytes: hooksPackage },
      { name: "README.md", bytes: hooksReadme },
    ]);
    const hooks = await jsonRequest(`${running.url}/v1/packages/@manifold%2Fhooks`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: publishBody("@manifold/hooks", "1.0.0", {
        description: hooksJson.description,
        author: "manifold",
        license: "MIT",
        keywords: ["hooks"],
        readme: hooksReadme.toString("utf8"),
        agent: false,
      }, hooksGzip),
    });
    assert.equal(hooks.status, 201);
    assert.equal(hooks.json.agent, false);
    assert.equal(Object.hasOwn(hooks.json, "manifest"), false);
    assert.equal(hooks.json.dist.tarball, "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
    assert.equal(splitRawUrl("/v1/packages/@manifold%2Fhooks").segments[3], "@manifold%2Fhooks");

    const all = await jsonRequest(`${running.url}/v1/packages?q=`);
    assert.deepEqual(all.json.packages.map((item) => item.name).sort(), ["@manifold/hooks", "citation-researcher"]);
    const citation = await jsonRequest(`${running.url}/v1/packages?q=citation`);
    assert.deepEqual(citation.json.packages.map((item) => item.name), ["citation-researcher"]);
    const byHooks = await jsonRequest(`${running.url}/v1/packages?q=hooks`);
    assert.deepEqual(byHooks.json.packages.map((item) => item.name), ["@manifold/hooks"]);
    const model = await jsonRequest(`${running.url}/v1/packages?q=gpt-4o-mini`);
    assert.deepEqual(model.json, { packages: [] });

    for (const doc of [agent.json, hooks.json]) {
      const downloaded = await fetch(running.url + doc.dist.tarball);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get("content-type"), "application/gzip");
      const bytes = Buffer.from(await downloaded.arrayBuffer());
      assert.equal(sriSha512(bytes), doc.dist.integrity);
    }

    const repeat = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: agentBody,
    });
    assert.equal(repeat.status, 409);
    assert.deepEqual(repeat.json, { error: "version exists" });

    const other = await jsonRequest(`${running.url}/v1/users`, {
      method: "POST",
      body: { name: "other", password: "test-password" },
    });
    assert.equal(other.status, 201);
    const otherLogin = await jsonRequest(`${running.url}/v1/login`, {
      method: "POST",
      body: { name: "other", password: "test-password" },
    });
    const nextManifest = { ...manifest, version: "1.0.1" };
    const nextPackage = { ...JSON.parse(packageBytes.toString("utf8")), version: "1.0.1" };
    const nextGzip = packUstar([
      { name: "manifest.json", bytes: Buffer.from(`${JSON.stringify(nextManifest)}\n`) },
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(nextPackage)}\n`) },
      { name: "README.md", bytes: Buffer.from(readme) },
    ]);
    const owned = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: otherLogin.json.token,
      body: publishBody("citation-researcher", "1.0.1", {
        description: "Answer a question with citation-backed findings.",
        author: "manifold",
        license: "MIT",
        keywords: ["agent"],
        readme,
        agent: true,
        manifest: nextManifest,
      }, nextGzip),
    });
    assert.equal(owned.status, 403);
    assert.deepEqual(owned.json, { error: "not the owner" });

    const mismatch = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: {
        ...agentBody,
        dist: { ...agentBody.dist, integrity: sriSha512(Buffer.from("different")) },
      },
    });
    assert.equal(mismatch.status, 400);
    assert.deepEqual(mismatch.json, { error: "integrity mismatch" });

    const escape = gzipEntry({ name: "../escape" });
    const escaped = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: publishBody("citation-researcher", "1.0.2", {
        description: "Answer a question with citation-backed findings.",
        author: "manifold",
        license: "MIT",
        keywords: ["agent"],
        readme: "",
        agent: true,
        manifest,
      }, escape),
    });
    assert.equal(escaped.status, 400);
    assert.deepEqual(escaped.json, { error: "unsafe tarball entry" });

    const latest = await jsonRequest(`${running.url}/v1/packages/citation-researcher/latest`);
    assert.equal(latest.status, 200);
    assert.equal(latest.json.version, "1.0.0");
    const missingVersion = await jsonRequest(`${running.url}/v1/packages/citation-researcher/9.9.9`);
    assert.equal(missingVersion.status, 404);
    assert.deepEqual(missingVersion.json, { error: "version not found" });
    const badVersion = await jsonRequest(`${running.url}/v1/packages/citation-researcher/1.0.0-01`);
    assert.equal(badVersion.status, 400);
    assert.deepEqual(badVersion.json, { error: "invalid version" });
    const missingPackage = await jsonRequest(`${running.url}/v1/packages/not-a-package`);
    assert.equal(missingPackage.status, 404);
    assert.deepEqual(missingPackage.json, { error: "package not found" });

    const method = await jsonRequest(`${running.url}/v1/me`, { method: "POST", body: {} });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get("allow"), "GET");

    const hex = sha512Hex(agentGzip);
    rmSync(path.join(running.dataDir, "tarballs", `${hex}.tgz`));
    const broken = await fetch(running.url + agent.json.dist.tarball);
    assert.equal(broken.status, 500);
    assert.equal(await broken.text(), "");

    const otherPage = await fetch(`${running.url}/not-v1`);
    assert.equal(otherPage.status, 404);
    assert.deepEqual(await otherPage.json(), { error: "not found" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

function gzipEntry({ name }) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  header.write("0000644\0", 100, "ascii");
  header.write("0000000\0", 108, "ascii");
  header.write("0000000\0", 116, "ascii");
  header.write(`${"0".repeat(11)}\0`, 124, "ascii");
  header.write(`${"0".repeat(11)}\0`, 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write("ustar\0", 257, "binary");
  header.write("00", 263, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const oct = sum.toString(8).padStart(6, "0");
  header.write(oct, 148, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return gzipSync(Buffer.concat([header, Buffer.alloc(1024)]));
}

test("listen rejects a port that is not an integer from 0 through 65535", async () => {
  const dataDir = tempDir();
  try {
    await assert.rejects(
      () => listen({ dataDir, port: 65536, handleWeb: () => false }),
      (err) => err instanceof Error && err.message === "invalid port",
    );
    await assert.rejects(
      () => listen({ dataDir, port: 1.5, handleWeb: () => false }),
      (err) => err.message === "invalid port",
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("a non-v1 GET is 404 when handleWeb returns false", async () => {
  const running = await start();
  try {
    const response = await fetch(`${running.url}/`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not found" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

test("JSON routes reject the wrong content type", async () => {
  const running = await start();
  try {
    const response = await fetch(`${running.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "{}",
    });
    assert.equal(response.status, 415);
    assert.deepEqual(await response.json(), { error: "content type must be application/json" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

test("invalid content length is 400 before the body is read", async () => {
  const req = new EventEmitter();
  req.url = "/v1/users";
  req.method = "POST";
  req.headers = { "content-type": "application/json", "content-length": "nope" };
  req.destroy = () => {};
  const res = {
    status: 0,
    body: "",
    writableEnded: false,
    writeHead(status) { this.status = status; },
    end(body) { this.body = body === undefined ? "" : String(body); this.writableEnded = true; },
  };
  const handled = await handleApi(req, res, { db: null, dataDir: os.tmpdir(), url: "http://127.0.0.1:9" });
  assert.equal(handled, true);
  assert.equal(res.status, 400);
  assert.deepEqual(JSON.parse(res.body), { error: "invalid content length" });
});

test("an auth body over 64 KiB is 413 and a long URL is 414", async () => {
  const running = await start();
  try {
    const huge = await fetch(`${running.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: Buffer.alloc(64 * 1024 + 1, 0x61),
    });
    assert.equal(huge.status, 413);
    assert.deepEqual(await huge.json(), { error: "body too large" });
    const longUrl = await fetch(`${running.url}/${"a".repeat(4096)}`);
    assert.equal(longUrl.status, 414);
    assert.deepEqual(await longUrl.json(), { error: "uri too long" });
    const query = await fetch(`${running.url}/v1/packages?q=${"b".repeat(201)}`);
    assert.equal(query.status, 400);
    assert.deepEqual(await query.json(), { error: "invalid query" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/http.test.js`

Expected: FAIL with `Cannot find module` for `registry/src/server.js` or `registry/src/http.js`.

- [ ] **Step 3: Write the implementation**

Create `registry/src/http.js`:

```javascript
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { parsePackageName } from "./names.js";
import { createUser, loginUser, authenticate } from "./auth.js";
import {
  getPackageDocument,
  getVersionDocument,
  publishPackage,
  readPublishedTarball,
  searchPackages,
} from "./store.js";

export function splitRawUrl(rawUrl) {
  const mark = rawUrl.indexOf("?");
  const pathPart = mark === -1 ? rawUrl : rawUrl.slice(0, mark);
  const query = mark === -1 ? "" : rawUrl.slice(mark + 1);
  return { segments: pathPart.split("/"), query: new URLSearchParams(query) };
}

export function assertRawUrl(req) {
  if (typeof req.url === "string" && req.url.length > LIMITS.urlMax) {
    throw new RegistryError(414, "uri too long");
  }
}

export function sendJson(res, status, obj, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isJsonContentType(header) {
  if (typeof header !== "string") return false;
  const [type, ...params] = header.split(";").map((part) => part.trim()).filter((part) => part.length > 0);
  if (type.toLowerCase() !== "application/json") return false;
  if (params.length === 0) return true;
  return params.length === 1 && params[0].toLowerCase() === "charset=utf-8";
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = req.headers["content-length"];
    if (declared !== undefined) {
      if (typeof declared !== "string" || /^[0-9]+$/.test(declared) === false) {
        reject(new RegistryError(400, "invalid content length"));
        return;
      }
      if (Number(declared) > limit) {
        reject(new RegistryError(413, "body too large"));
        return;
      }
    }
    const chunks = [];
    let total = 0;
    let failed = false;
    const fail = (err) => {
      if (failed) return;
      failed = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > limit) {
        fail(new RegistryError(413, "body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => fail(err));
  });
}

async function readJson(req, limit) {
  if (!isJsonContentType(req.headers["content-type"])) {
    throw new RegistryError(415, "content type must be application/json");
  }
  const bytes = await readBody(req, limit);
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new RegistryError(400, "invalid json");
  }
  if (!isPlainObject(parsed)) throw new RegistryError(400, "invalid json");
  return parsed;
}

function methodNotAllowed(res, allow) {
  sendJson(res, 405, { error: "method not allowed" }, { allow });
}

function decodeOnce(segment, message) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new RegistryError(400, message);
  }
}

async function dispatch(req, res, ctx, segments, query) {
  if (segments[2] === "users" && segments.length === 3) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readJson(req, LIMITS.authBodyBytes);
    sendJson(res, 201, createUser(ctx.db, body));
    return;
  }
  if (segments[2] === "login" && segments.length === 3) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readJson(req, LIMITS.authBodyBytes);
    sendJson(res, 200, loginUser(ctx.db, body));
    return;
  }
  if (segments[2] === "me" && segments.length === 3) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const user = authenticate(ctx.db, req.headers.authorization);
    sendJson(res, 200, { name: user.name });
    return;
  }
  if (segments[2] === "packages" && segments.length === 3) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const param = query.get("q");
    sendJson(res, 200, searchPackages(ctx.db, param === null ? "" : param));
    return;
  }
  if (segments[2] === "packages" && segments.length === 4) {
    if (req.method !== "GET" && req.method !== "PUT") return methodNotAllowed(res, "GET, PUT");
    const name = parsePackageName(segments[3]);
    if (req.method === "GET") {
      const doc = getPackageDocument(ctx.db, name);
      if (!doc) {
        sendJson(res, 404, { error: "package not found" });
        return;
      }
      sendJson(res, 200, doc);
      return;
    }
    const user = authenticate(ctx.db, req.headers.authorization);
    const body = await readJson(req, LIMITS.publishBodyBytes);
    sendJson(res, 201, publishPackage(ctx.db, ctx.dataDir, user, name, body));
    return;
  }
  if (segments[2] === "packages" && segments.length === 5) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const name = parsePackageName(segments[3]);
    const version = decodeOnce(segments[4], "invalid version");
    const doc = getVersionDocument(ctx.db, name, version);
    if (!doc) {
      const pkg = getPackageDocument(ctx.db, name);
      sendJson(res, 404, { error: pkg ? "version not found" : "package not found" });
      return;
    }
    sendJson(res, 200, doc);
    return;
  }
  if (segments[2] === "packages" && segments.length === 6 && segments[4] === "-") {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const name = parsePackageName(segments[3]);
    if (/%2f/i.test(segments[5])) throw new RegistryError(400, "invalid tarball name");
    const filename = decodeOnce(segments[5], "invalid tarball name");
    const bytes = readPublishedTarball(ctx.db, ctx.dataDir, name, filename);
    if (res.writableEnded) return;
    res.writeHead(200, {
      "content-type": "application/gzip",
      "content-length": bytes.length,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(bytes);
    return;
  }
  sendJson(res, 404, { error: "not found" });
}

export async function handleApi(req, res, ctx) {
  try {
    assertRawUrl(req);
  } catch (err) {
    if (err instanceof RegistryError) {
      sendJson(res, err.status, { error: err.message });
      return true;
    }
    throw err;
  }
  const raw = typeof req.url === "string" ? req.url : "/";
  const { segments, query } = splitRawUrl(raw);
  if (segments[1] !== "v1") return false;
  try {
    await dispatch(req, res, ctx, segments, query);
  } catch (err) {
    if (err instanceof RegistryError) {
      if (err.empty) {
        if (!res.writableEnded) {
          res.writeHead(err.status, {
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-length": "0",
          });
          res.end();
        }
      } else {
        sendJson(res, err.status, { error: err.message });
      }
    } else {
      const code = err.code || err.name || "Error";
      process.stderr.write(`registry: ${code}\n`);
      sendJson(res, 500, { error: "internal error" });
    }
  }
  return true;
}
```

Create `registry/src/server.js`:

```javascript
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import { RegistryError } from "./errors.js";
import { assertRawUrl, handleApi, sendJson } from "./http.js";
import { publishGzip, readPackagePage, searchPackages } from "./store.js";

const registryRoot = fileURLToPath(new URL("..", import.meta.url));

export function resolveDataDir(explicit) {
  if (typeof explicit === "string" && explicit.length > 0) return path.resolve(explicit);
  const env = process.env.MANIFOLD_REGISTRY_DATA;
  if (typeof env === "string" && env.length > 0) return path.resolve(env);
  return path.join(registryRoot, "data");
}

export async function listen({ dataDir, host, port, handleWeb } = {}) {
  if (typeof dataDir !== "string" || dataDir.length === 0) {
    throw new Error("dataDir is required");
  }
  const resolved = path.resolve(dataDir);
  const boundHost = host === undefined ? "127.0.0.1" : host;
  const boundPort = port === undefined ? 4873 : port;
  if (!Number.isInteger(boundPort) || boundPort < 0 || boundPort > 65535) {
    throw new Error("invalid port");
  }
  const db = openDatabase(resolved);
  let web = handleWeb;
  if (web === undefined) {
    try {
      const mod = await import("./web.js");
      web = mod.handleWeb;
    } catch (err) {
      db.close();
      throw err;
    }
  }
  const apiCtx = { db, dataDir: resolved, url: "" };
  const webCtx = { db, dataDir: resolved, searchPackages, readPackagePage, publishGzip };
  const server = createServer((req, res) => {
    void onRequest(req, res);
  });
  let actualPort;
  try {
    actualPort = await new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      server.once("error", onError);
      server.listen(boundPort, boundHost, () => {
        server.removeListener("error", onError);
        resolve(server.address().port);
      });
    });
  } catch (err) {
    db.close();
    throw err;
  }
  const url = `http://${boundHost}:${actualPort}`;
  apiCtx.url = url;

  async function onRequest(req, res) {
    try {
      try {
        assertRawUrl(req);
      } catch (err) {
        if (err instanceof RegistryError) {
          sendJson(res, err.status, { error: err.message });
          return;
        }
        throw err;
      }
      if (await handleApi(req, res, apiCtx)) return;
      const handled = await web(req, res, webCtx);
      if (!handled) sendJson(res, 404, { error: "not found" });
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof RegistryError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      process.stderr.write(`registry: ${err.code || err.name || "Error"}\n`);
      sendJson(res, 500, { error: "internal error" });
    }
  }

  return {
    url,
    host: boundHost,
    port: actualPort,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/http.test.js`

Expected: exit code 0 and `# fail 0`.

- [ ] **Step 5: Run the server suite**

Run: `node --test registry/test/semver.test.js registry/test/tarball.test.js registry/test/auth.test.js registry/test/http.test.js`

Expected: exit code 0 and `# fail 0`. The HTTP tests call `listen` with `handleWeb: () => false` and do not import `registry/src/web.js`.

- [ ] **Step 6: Commit**

```bash
git add registry/src/http.js registry/src/server.js registry/test/http.test.js
git commit -m "$(cat <<'EOF'
feat: serve the registry HTTP API

EOF
)"
```
