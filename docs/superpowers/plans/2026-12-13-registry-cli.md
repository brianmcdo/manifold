# Registry CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `manifold-registry` so it can serve, register, log in, pack, publish, search, view, and install against the registry contract.

**Architecture:** `registry/bin/manifold-registry` is a mode `0755` executable that calls `runCli` in `registry/src/cli.js`. That module parses argv, resolves the registry URL and the auth file, and speaks HTTP with global `fetch`. `registry/src/pack.js` walks a directory and calls `packUstar` in `registry/src/tarball.js`; it also extracts a gzip ustar into an empty directory. `serve` dynamic-imports `listen` from `registry/src/server.js` and prints one JSON line from `{ url, host, port, close }`. Install does not invent a filename: it `GET`s the version document and downloads that document's `dist.tarball` on the same origin. `@manifold/hooks@1.0.0` therefore downloads `hooks-1.0.0.tgz`.

**Tech Stack:** Node.js `>=22.13`, plain JavaScript, ESM, `node --test`, `node:assert/strict`, global `fetch`, `node:zlib`, `node:crypto`, `node:fs`, `node:http` inside tests only. No npm dependencies and no TypeScript.

## Global Constraints

- Plain JavaScript. ESM. Engines `>=22.13`. No dependencies. No TypeScript and no compile step.
- Tests are `node --test`. They may bind `127.0.0.1` on port `0`. They must not call a public host, a model, or Docker, and they must not write `registry/data/`.
- Do not edit `spec/`. Do not change bootloader, runtime, hooks, citation-researcher, or workflow.
- Do not create `registry/package.json`. Do not create `registry/.gitignore`. Do not create `registry/lib/`. Do not create or edit `registry/src/tarball.js` or `registry/src/server.js`.
- CLI files are only `registry/bin/manifold-registry` (mode `0755`), `registry/src/cli.js`, `registry/src/pack.js`, `registry/test/cli.test.js`, and `registry/test/pack.test.js`.
- `docs/swarm/03-registry-contract.md` wins over `docs/research/registry-cli.md`. Where this plan names a contract rule, follow it.
- `login` always writes the auth file, for the registry URL it just used. `publish` reads that file when `--token` is omitted. Tests set `MANIFOLD_REGISTRY_AUTH`.
- `install` downloads `dist.tarball` from the version document. That value is a path, not base64. The path shape is `/v1/packages/<encodePackageName(name)>/-/<encodeURIComponent(filename)>`. `encodePackageName` replaces each `/` with `%2F` and leaves `@` as itself. `@manifold/hooks@1.0.0` is `hooks-1.0.0.tgz` at `/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz`. The CLI does not build `@manifold-hooks-1.0.0.tgz` and does not use `name.replaceAll("/", "-")`.
- The publish body still sends `dist.tarball` as standard base64 of the gzip bytes and `dist.integrity` as `sha512-` plus standard base64 of SHA-512 over those bytes.
- Pack calls `packUstar` from `registry/src/tarball.js`. Entries are `{ name, bytes?, mode? }`. A name ending in `/` is a directory at mode `0o755`. A file mode is `0o644` or `0o755`. The default is `0o644`. The CLI sets `0o755` when the source mode includes owner-execute (`0o100`). There is no second ustar writer.
- `listen` is imported from `registry/src/server.js` and returns `{ url, host, port, close }`. It writes nothing to stdout. The CLI prints the listen line. Import it only when the command is `serve`.
- `description`, `author`, and `license` may be `""` when `agent` is false. When `agent` is true, each of those strings has length 1 through 4096. Control characters (code units below U+0020, and U+007F) are rejected in either case.
- Success of `adduser`, `login`, `publish`, and `install` writes nothing on stdout. Diagnostics go to stderr, one line and a newline. A non-zero exit leaves stdout empty. `serve` prints its listen line before it stays up.
- Do not log passwords, tokens, or `Authorization` headers. `fetch` uses `redirect: "error"` and a 30 second timeout.
- Pack tests must not start a server and must not import `registry/src/server.js`. CLI HTTP tests spawn the bin against a fake `node:http` server written in the test file. They do not import `registry/src/server.js`. Mock-`fetch` tests cover the same JSON shapes before `listen` exists.
- Run every `node --test` command from the repository root.

## File structure

- `registry/bin/manifold-registry` — shebang, calls `runCli`, stays alive only after a successful `serve`.
- `registry/src/cli.js` — argv, registry URL, package spec, auth file, data directory, listen line, HTTP commands.
- `registry/src/pack.js` — `packDirectory` (walk plus `packUstar`) and `extractTarball` (gzip ustar into `--out`).
- `registry/test/cli.test.js` — unit tests for `cli.js`, plus spawn tests against the in-test fake registry.
- `registry/test/pack.test.js` — unit tests for pack and extract. No sockets.

`registry/src/tarball.js` already belongs to the server part. This plan only calls `packUstar(entries)`, `sriSha512(bytes)`, and `inspectTarball(gzipBytes)`. `packUstar` must store `entry.mode` (`0o644` or `0o755`) and must treat a name ending in `/` as a directory at `0o755`. `sriSha512` returns `` `sha512-${sha512Base64}` ``. `inspectTarball` throws an error whose `message` is the registry string (`invalid tarball`, `unsafe tarball entry`, `tarball too large`).

---

### Task 1: Parse arguments

**Files:**
- Create: `registry/src/cli.js`
- Test: `registry/test/cli.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `parseArgs(argv) -> { ok: true, command, positionals, flags } | { ok: false, code: 2, message }`
  - `argv[0]` is the node path and `argv[1]` is the script path.
  - `command` is `serve`, `adduser`, `login`, `publish`, `install`, `search`, or `view`.
  - `positionals` is an array of strings. `flags` is a plain object of the flags that were present.
  - For `serve`, `flags.host` is a string (default `127.0.0.1`) and `flags.port` is a number (default `4873`).
  - There are no short flags and no `--flag=value` form. A value that starts with `--` is a missing value. `--` is `unknown flag --`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/cli.test.js`:

```javascript
import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs } from "../src/cli.js";

function argv(args) {
  return ["node", "manifold-registry", ...args];
}

test("parseArgs requires a known subcommand", () => {
  assert.deepEqual(parseArgs(["node", "manifold-registry"]), {
    ok: false,
    code: 2,
    message: "missing subcommand"
  });
  assert.deepEqual(parseArgs(argv(["nope"])), {
    ok: false,
    code: 2,
    message: "unknown command"
  });
});

test("parseArgs rejects unknown flags, attached values, and missing values", () => {
  assert.deepEqual(parseArgs(argv(["serve", "--port=4873"])), {
    ok: false,
    code: 2,
    message: "unknown flag --port=4873"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--"])), {
    ok: false,
    code: 2,
    message: "unknown flag --"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--port"])), {
    ok: false,
    code: 2,
    message: "missing value for --port"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--port", "--host"])), {
    ok: false,
    code: 2,
    message: "missing value for --port"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--name", "alice"])), {
    ok: false,
    code: 2,
    message: "unknown flag --name"
  });
});

test("parseArgs accepts flags and positionals in either order", () => {
  const parsed = parseArgs(argv(["--out", "dest", "install", "citation-researcher@1.0.0"]));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "install");
  assert.deepEqual(parsed.positionals, ["citation-researcher@1.0.0"]);
  assert.equal(parsed.flags.out, "dest");
});

test("parseArgs rejects a second positional and empty required flags", () => {
  assert.equal(parseArgs(argv(["search", "one", "two"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["publish", "a", "b"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["serve", "extra"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["adduser", "--password", "secret"])).message, "--name is required");
  assert.equal(parseArgs(argv(["login", "--name", "", "--password", "secret"])).message, "--name is required");
  assert.equal(parseArgs(argv(["adduser", "--name", "alice", "--password", ""])).message, "--password is required");
  assert.equal(parseArgs(argv(["publish", "--token", ""])).message, "--token is required");
  assert.equal(parseArgs(argv(["search"])).message, "search text is required");
  assert.equal(parseArgs(argv(["view"])).message, "name is required");
  assert.equal(parseArgs(argv(["install", "--out", "dest"])).message, "version is required");
  assert.equal(parseArgs(argv(["install", "citation-researcher@1.0.0"])).message, "--out is required");
});

test("parseArgs defaults and checks serve host and port", () => {
  const defaults = parseArgs(argv(["serve"]));
  assert.equal(defaults.ok, true);
  assert.equal(defaults.flags.host, "127.0.0.1");
  assert.equal(defaults.flags.port, 4873);
  const ephemeral = parseArgs(argv(["serve", "--port", "0", "--host", "localhost"]));
  assert.equal(ephemeral.flags.host, "localhost");
  assert.equal(ephemeral.flags.port, 0);
  assert.equal(parseArgs(argv(["serve", "--host", "127.0.0.1:4873"])).message, "invalid --host");
  assert.equal(parseArgs(argv(["serve", "--port", "65536"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["serve", "--port", "08"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["serve", "--port", "-1"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["publish"])).ok, true);
  assert.deepEqual(parseArgs(argv(["publish"])).positionals, []);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test registry/test/cli.test.js`

Expected: FAIL. Node reports that `../src/cli.js` cannot be found, or that it does not provide `parseArgs`.

- [ ] **Step 3: Write minimal implementation**

Create `registry/src/cli.js`:

```javascript
const COMMANDS = {
  serve: { flags: new Set(["data", "host", "port"]), maxPositionals: 0 },
  adduser: { flags: new Set(["name", "password", "registry"]), maxPositionals: 0 },
  login: { flags: new Set(["name", "password", "registry"]), maxPositionals: 0 },
  publish: { flags: new Set(["registry", "token"]), maxPositionals: 1 },
  install: { flags: new Set(["out", "registry"]), maxPositionals: 1 },
  search: { flags: new Set(["registry"]), maxPositionals: 1 },
  view: { flags: new Set(["registry"]), maxPositionals: 1 }
};

export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length < 2) {
    return { ok: false, code: 2, message: "missing subcommand" };
  }
  const args = argv.slice(2);
  if (args.length === 0) return { ok: false, code: 2, message: "missing subcommand" };
  const command = args[0];
  const spec = COMMANDS[command];
  if (!spec) return { ok: false, code: 2, message: "unknown command" };
  const positionals = [];
  const flags = {};
  for (let index = 1; index < args.length; index += 1) {
    const token = args[index];
    if (token.startsWith("--")) {
      const name = token.slice(2);
      if (name.length === 0 || !spec.flags.has(name)) {
        return { ok: false, code: 2, message: `unknown flag --${name}` };
      }
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { ok: false, code: 2, message: `missing value for --${name}` };
      }
      flags[name] = value;
      index += 1;
      continue;
    }
    positionals.push(token);
    if (positionals.length > spec.maxPositionals) {
      return { ok: false, code: 2, message: "unexpected argument" };
    }
  }
  if (command === "adduser" || command === "login") {
    if (!flags.name) return { ok: false, code: 2, message: "--name is required" };
    if (!flags.password) return { ok: false, code: 2, message: "--password is required" };
  }
  if (command === "install" && !flags.out) {
    return { ok: false, code: 2, message: "--out is required" };
  }
  if (command === "install" && positionals.length !== 1) {
    return { ok: false, code: 2, message: "version is required" };
  }
  if (command === "search" && (positionals.length !== 1 || positionals[0] === "")) {
    return { ok: false, code: 2, message: "search text is required" };
  }
  if (command === "view" && (positionals.length !== 1 || positionals[0] === "")) {
    return { ok: false, code: 2, message: "name is required" };
  }
  if (Object.hasOwn(flags, "token") && flags.token === "") {
    return { ok: false, code: 2, message: "--token is required" };
  }
  if (command === "serve") {
    const host = flags.host === undefined ? "127.0.0.1" : flags.host;
    if (!/^[A-Za-z0-9.]+$/.test(host)) {
      return { ok: false, code: 2, message: "invalid --host" };
    }
    const portText = flags.port === undefined ? "4873" : flags.port;
    if (!/^(0|[1-9][0-9]*)$/.test(portText)) {
      return { ok: false, code: 2, message: "invalid --port" };
    }
    const port = Number(portText);
    if (port > 65535) return { ok: false, code: 2, message: "invalid --port" };
    flags.host = host;
    flags.port = port;
  }
  return { ok: true, command, positionals, flags };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/cli.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add registry/src/cli.js registry/test/cli.test.js
git commit -m "feat: parse manifold-registry arguments"
```

---

### Task 2: Registry URL and package spec

**Files:**
- Modify: `registry/src/cli.js`
- Modify: `registry/test/cli.test.js`

**Interfaces:**
- Consumes: nothing from Task 1
- Produces:
  - `resolveRegistry(flags, env) -> { ok: true, registry } | { ok: false, code: 2, message }`
    - Order: `flags.registry` when the key is present, else a non-empty `env.MANIFOLD_REGISTRY`, else `http://127.0.0.1:4873`.
    - Protocol is `http:` or `https:`. No username, password, query, or hash. The path is empty or only slashes. Trailing slashes are removed. Any other shape is `invalid registry URL`.
  - `parsePackageSpec(spec, { versionRequired }) -> { ok: true, name, version } | { ok: false, code: 2, message }`
    - A spec that starts with `@` splits at the second `@`. Any other spec splits at the first `@`.
    - `version` is omitted when there is no `@version`. `versionRequired: true` then returns `version is required`. An empty version (`name@`) returns `version is required`.
    - `latest` is allowed and is not checked as semver. Every other version must match `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$` or the message is `invalid version`.
    - A name that contains `/` or `@` uses `^(@?[A-Za-z0-9_.-]+/)?[A-Za-z0-9][A-Za-z0-9_.-]*$`. Any other name uses `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. A name that contains `..` is `invalid name`.

- [ ] **Step 1: Write the failing test**

Add `parsePackageSpec` and `resolveRegistry` to the import in `registry/test/cli.test.js`, and append:

```javascript
import { parseArgs, parsePackageSpec, resolveRegistry } from "../src/cli.js";

test("resolveRegistry applies flag, env, then the loopback default", () => {
  assert.deepEqual(resolveRegistry({}, {}), { ok: true, registry: "http://127.0.0.1:4873" });
  assert.deepEqual(resolveRegistry({}, { MANIFOLD_REGISTRY: "" }), {
    ok: true,
    registry: "http://127.0.0.1:4873"
  });
  assert.deepEqual(resolveRegistry({}, { MANIFOLD_REGISTRY: "http://127.0.0.1:9/" }), {
    ok: true,
    registry: "http://127.0.0.1:9"
  });
  assert.deepEqual(
    resolveRegistry({ registry: "https://127.0.0.1:9///" }, { MANIFOLD_REGISTRY: "http://127.0.0.1:1" }),
    { ok: true, registry: "https://127.0.0.1:9" }
  );
  for (const raw of [
    "ftp://127.0.0.1",
    "http://user:secret@127.0.0.1",
    "http://127.0.0.1:4873/extra",
    "http://127.0.0.1:4873?q=1",
    "http://127.0.0.1:4873#frag",
    "not a url"
  ]) {
    assert.equal(resolveRegistry({ registry: raw }, {}).message, "invalid registry URL", raw);
  }
  assert.equal(resolveRegistry({}, { MANIFOLD_REGISTRY: "http://127.0.0.1/nope" }).message, "invalid registry URL");
});

test("parsePackageSpec splits scoped names at the second @", () => {
  assert.deepEqual(parsePackageSpec("citation-researcher@1.0.0", { versionRequired: true }), {
    ok: true,
    name: "citation-researcher",
    version: "1.0.0"
  });
  assert.deepEqual(parsePackageSpec("citation-researcher@latest", { versionRequired: true }), {
    ok: true,
    name: "citation-researcher",
    version: "latest"
  });
  assert.deepEqual(parsePackageSpec("citation-researcher", { versionRequired: false }), {
    ok: true,
    name: "citation-researcher",
    version: undefined
  });
  assert.deepEqual(parsePackageSpec("@manifold/hooks@1.0.0", { versionRequired: true }), {
    ok: true,
    name: "@manifold/hooks",
    version: "1.0.0"
  });
  assert.deepEqual(parsePackageSpec("@manifold/hooks", { versionRequired: false }), {
    ok: true,
    name: "@manifold/hooks",
    version: undefined
  });
  assert.equal(parsePackageSpec("@manifold/hooks@1.0.0+build.1", { versionRequired: true }).version, "1.0.0+build.1");
  assert.equal(parsePackageSpec("citation-researcher@", { versionRequired: false }).message, "version is required");
  assert.equal(parsePackageSpec("citation-researcher", { versionRequired: true }).message, "version is required");
  assert.equal(parsePackageSpec("@manifold/hooks", { versionRequired: true }).message, "version is required");
  assert.equal(parsePackageSpec("citation-researcher@1.0", { versionRequired: true }).message, "invalid version");
  assert.equal(parsePackageSpec("Citation", { versionRequired: false }).message, "invalid name");
  assert.equal(parsePackageSpec("@scope/foo..bar@1.0.0", { versionRequired: true }).message, "invalid name");
});
```

Keep a single import line. Do not import `parseArgs` twice.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "resolveRegistry|parsePackageSpec" registry/test/cli.test.js`

Expected: FAIL. `cli.js` does not provide `resolveRegistry` or `parsePackageSpec`.

- [ ] **Step 3: Write minimal implementation**

Append to `registry/src/cli.js`:

```javascript
const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export function resolveRegistry(flags, env) {
  let raw = "http://127.0.0.1:4873";
  if (flags && Object.hasOwn(flags, "registry")) raw = flags.registry;
  else if (env && typeof env.MANIFOLD_REGISTRY === "string" && env.MANIFOLD_REGISTRY !== "") {
    raw = env.MANIFOLD_REGISTRY;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.pathname !== "" && url.pathname !== "/" && !/^\/+$/.test(url.pathname)) {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  return { ok: true, registry: url.href.replace(/\/+$/, "") };
}

function validCommandName(name) {
  if (typeof name !== "string" || name.length === 0 || name.includes("..")) return false;
  if (name.includes("/") || name.includes("@")) return LIBRARY_NAME.test(name);
  return AGENT_NAME.test(name);
}

export function parsePackageSpec(spec, options) {
  const versionRequired = Boolean(options && options.versionRequired);
  let name = spec;
  let version;
  if (spec.startsWith("@")) {
    const at = spec.indexOf("@", 1);
    if (at !== -1) {
      name = spec.slice(0, at);
      version = spec.slice(at + 1);
    }
  } else {
    const at = spec.indexOf("@");
    if (at !== -1) {
      name = spec.slice(0, at);
      version = spec.slice(at + 1);
    }
  }
  if (version === "") return { ok: false, code: 2, message: "version is required" };
  if (versionRequired && version === undefined) {
    return { ok: false, code: 2, message: "version is required" };
  }
  if (!validCommandName(name)) return { ok: false, code: 2, message: "invalid name" };
  if (version !== undefined && version !== "latest" && !SEMVER.test(version)) {
    return { ok: false, code: 2, message: "invalid version" };
  }
  return { ok: true, name, version };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/cli.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add registry/src/cli.js registry/test/cli.test.js
git commit -m "feat: resolve registry URLs and package specs"
```

---

### Task 3: Auth file and data directory

**Files:**
- Modify: `registry/src/cli.js`
- Modify: `registry/test/cli.test.js`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `findRepoRoot(cwd, scriptDir) -> string | null`. Walk upward from `cwd`, then from `scriptDir`, for a directory that contains `spec/schema/manifest.schema.json`.
  - `authFilePath(cwd, env, scriptDir) -> { ok: true, file } | { ok: false, code: 2, message: "repo root not found" }`
    - A non-empty `env.MANIFOLD_REGISTRY_AUTH` is `path.resolve(cwd, value)`.
    - Otherwise `<repo>/registry/data/auth.json`. `serve --data` and `MANIFOLD_REGISTRY_DATA` do not move this file.
  - `writeAuth(file, { registry, name, token }) -> { ok: true } | { ok: false, code: 2, message }`
    - File text is `JSON.stringify({ registry, name, token }, null, 2) + "\n"` with that key order.
    - Write `auth.json.tmp` beside it with mode `0600`, `chmod` `0600`, `rename` over `auth.json`, then `chmod` `0600` again.
    - A symlink at `auth.json` returns `auth file is a symlink` and is not opened.
    - A parent directory created by this call is mode `0700`. An existing parent is left alone.
  - `readAuth(file, registry) -> { ok: true, name, token } | { ok: false, code: 2, message }`
    - Missing file: `not logged in`. Symlink: `auth file is a symlink`. `(mode & 0o077) !== 0`: `auth file mode`, and the file is not read.
    - The JSON must be an object with non-empty strings `registry`, `name`, and `token`. Otherwise `invalid JSON: auth.json`.
    - `registry` must equal the `registry` argument. Otherwise `auth registry mismatch`.
  - `resolveServeDataDir(cwd, env, scriptDir, dataFlag) -> { ok: true, dataDir } | { ok: false, code: 2, message: "repo root not found" }`
    - Order: `dataFlag` when it is a string (including `""`, resolved from `cwd`), else a non-empty `env.MANIFOLD_REGISTRY_DATA`, else `<repo>/registry/data`.
    - The returned path is absolute. This function does not create the directory and does not open sqlite.
    - `serve` passes this absolute path to `listen`. It does not call the server's `resolveDataDir`, because that helper uses the module directory and does not walk from `process.cwd()` first.

- [ ] **Step 1: Write the failing test**

Add the new names to the import in `registry/test/cli.test.js`. Add these imports too: `chmodSync`, `existsSync`, `lstatSync`, `mkdirSync`, `mkdtempSync`, `readFileSync`, `rmSync`, `symlinkSync`, `writeFileSync` from `node:fs`, `tmpdir` from `node:os`, `dirname` and `join` from `node:path`, and `fileURLToPath` from `node:url`. Append:

```javascript
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  authFilePath,
  findRepoRoot,
  parseArgs,
  parsePackageSpec,
  readAuth,
  resolveRegistry,
  resolveServeDataDir,
  writeAuth
} from "../src/cli.js";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "manifold-cli-"));
  tempDirs.push(dir);
  return dir;
}

function repoRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "spec", "schema", "manifest.schema.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("repo root not found");
    dir = parent;
  }
}

test("findRepoRoot walks cwd and then the bin directory", () => {
  const repo = repoRoot();
  assert.equal(findRepoRoot(repo, tempDir()), repo);
  assert.equal(findRepoRoot(tempDir(), join(repo, "registry", "bin")), repo);
  assert.equal(findRepoRoot(tempDir(), tempDir()), null);
});

test("authFilePath prefers MANIFOLD_REGISTRY_AUTH and otherwise uses the repo data dir", () => {
  const repo = repoRoot();
  const cwd = tempDir();
  const override = authFilePath(cwd, { MANIFOLD_REGISTRY_AUTH: "secret/auth.json" }, tempDir());
  assert.equal(override.file, join(cwd, "secret", "auth.json"));
  const fallback = authFilePath(tempDir(), {}, join(repo, "registry", "bin"));
  assert.equal(fallback.file, join(repo, "registry", "data", "auth.json"));
  const missing = authFilePath(tempDir(), { MANIFOLD_REGISTRY_AUTH: "" }, tempDir());
  assert.equal(missing.message, "repo root not found");
});

test("writeAuth creates a 0600 file and a 0700 parent", () => {
  const dir = tempDir();
  const file = join(dir, "data", "auth.json");
  const written = writeAuth(file, {
    registry: "http://127.0.0.1:9",
    name: "alice",
    token: "tok"
  });
  assert.deepEqual(written, { ok: true });
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
  assert.equal(lstatSync(join(dir, "data")).mode & 0o777, 0o700);
  assert.equal(
    readFileSync(file, "utf8"),
    `${JSON.stringify({ registry: "http://127.0.0.1:9", name: "alice", token: "tok" }, null, 2)}\n`
  );
  const read = readAuth(file, "http://127.0.0.1:9");
  assert.deepEqual(read, { ok: true, name: "alice", token: "tok" });
  assert.equal(readAuth(file, "http://127.0.0.1:4873").message, "auth registry mismatch");
});

test("writeAuth refuses a symlink and readAuth refuses a loose mode", () => {
  const dir = tempDir();
  const target = join(dir, "target.json");
  writeFileSync(target, "keep\n");
  const link = join(dir, "auth.json");
  symlinkSync(target, link);
  assert.equal(writeAuth(link, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" }).message, "auth file is a symlink");
  assert.equal(readFileSync(target, "utf8"), "keep\n");
  const loose = join(dir, "loose.json");
  writeFileSync(loose, "{}\n", { mode: 0o644 });
  chmodSync(loose, 0o644);
  assert.equal(readAuth(loose, "http://127.0.0.1:9").message, "auth file mode");
  assert.equal(readAuth(join(dir, "missing.json"), "http://127.0.0.1:9").message, "not logged in");
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{}\n", { mode: 0o600 });
  chmodSync(bad, 0o600);
  assert.equal(readAuth(bad, "http://127.0.0.1:9").message, "invalid JSON: auth.json");
});

test("an existing auth parent keeps its mode", () => {
  const dir = tempDir();
  const parent = join(dir, "data");
  mkdirSync(parent, { mode: 0o755 });
  chmodSync(parent, 0o755);
  const file = join(parent, "auth.json");
  assert.equal(writeAuth(file, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" }).ok, true);
  assert.equal(lstatSync(parent).mode & 0o777, 0o755);
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
});

test("resolveServeDataDir returns an absolute path and does not create it", () => {
  const repo = repoRoot();
  const cwd = tempDir();
  assert.equal(resolveServeDataDir(cwd, {}, tempDir(), "var/lib").dataDir, join(cwd, "var", "lib"));
  assert.equal(
    resolveServeDataDir(cwd, { MANIFOLD_REGISTRY_DATA: "from-env" }, tempDir(), undefined).dataDir,
    join(cwd, "from-env")
  );
  const fallback = resolveServeDataDir(tempDir(), {}, join(repo, "registry", "bin"), undefined);
  assert.equal(fallback.dataDir, join(repo, "registry", "data"));
  assert.equal(resolveServeDataDir(tempDir(), {}, tempDir(), undefined).message, "repo root not found");
});
```

`test.after` is `import test from "node:test"`, so call `test.after`, not a named `after` import, unless you add that import. One `test.after` is enough for the file.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "findRepoRoot|authFilePath|writeAuth|resolveServeDataDir" registry/test/cli.test.js`

Expected: FAIL. The new exports are missing.

- [ ] **Step 3: Write minimal implementation**

Add these imports at the top of `registry/src/cli.js`:

```javascript
import { chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
```

Append:

```javascript
function failure(code, message) {
  return { ok: false, code, message };
}

export function findRepoRoot(cwd, scriptDir) {
  const fromCwd = walkForRepo(resolve(cwd));
  if (fromCwd) return fromCwd;
  if (!scriptDir) return null;
  return walkForRepo(resolve(scriptDir));
}

function walkForRepo(start) {
  let dir = start;
  for (;;) {
    try {
      lstatSync(join(dir, "spec", "schema", "manifest.schema.json"));
      return dir;
    } catch {
      // keep walking
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function authFilePath(cwd, env, scriptDir) {
  if (env && typeof env.MANIFOLD_REGISTRY_AUTH === "string" && env.MANIFOLD_REGISTRY_AUTH !== "") {
    return { ok: true, file: resolve(cwd, env.MANIFOLD_REGISTRY_AUTH) };
  }
  const root = findRepoRoot(cwd, scriptDir);
  if (!root) return failure(2, "repo root not found");
  return { ok: true, file: join(root, "registry", "data", "auth.json") };
}

export function resolveServeDataDir(cwd, env, scriptDir, dataFlag) {
  if (typeof dataFlag === "string") return { ok: true, dataDir: resolve(cwd, dataFlag) };
  if (env && typeof env.MANIFOLD_REGISTRY_DATA === "string" && env.MANIFOLD_REGISTRY_DATA !== "") {
    return { ok: true, dataDir: resolve(cwd, env.MANIFOLD_REGISTRY_DATA) };
  }
  const root = findRepoRoot(cwd, scriptDir);
  if (!root) return failure(2, "repo root not found");
  return { ok: true, dataDir: join(root, "registry", "data") };
}

export function writeAuth(file, record) {
  let existing = null;
  try {
    existing = lstatSync(file);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${file}`);
  }
  if (existing && existing.isSymbolicLink()) return failure(2, "auth file is a symlink");
  const dir = dirname(file);
  try {
    const dirStat = lstatSync(dir);
    if (dirStat.isSymbolicLink()) return failure(2, "auth file is a symlink");
    if (!dirStat.isDirectory()) return failure(2, `unreadable path: ${dir}`);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${dir}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  const tmp = `${file}.tmp`;
  try {
    const tmpStat = lstatSync(tmp);
    if (tmpStat.isSymbolicLink()) return failure(2, "auth file is a symlink");
    unlinkSync(tmp);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${tmp}`);
  }
  const body = `${JSON.stringify({
    registry: record.registry,
    name: record.name,
    token: record.token
  }, null, 2)}\n`;
  let fd;
  try {
    fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(fd, body);
  } catch {
    return failure(2, `unreadable path: ${file}`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  try {
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  } catch {
    return failure(2, `unreadable path: ${file}`);
  }
  return { ok: true };
}

export function readAuth(file, registry) {
  let st;
  try {
    st = lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return failure(2, "not logged in");
    return failure(2, `unreadable path: ${file}`);
  }
  if (st.isSymbolicLink()) return failure(2, "auth file is a symlink");
  if (!st.isFile()) return failure(2, `unreadable path: ${file}`);
  if ((st.mode & 0o077) !== 0) return failure(2, "auth file mode");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return failure(2, "invalid JSON: auth.json");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return failure(2, "invalid JSON: auth.json");
  }
  const { registry: fileRegistry, name, token } = parsed;
  if (
    typeof fileRegistry !== "string" || fileRegistry === "" ||
    typeof name !== "string" || name === "" ||
    typeof token !== "string" || token === ""
  ) {
    return failure(2, "invalid JSON: auth.json");
  }
  if (fileRegistry !== registry) return failure(2, "auth registry mismatch");
  return { ok: true, name, token };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/cli.test.js`

Expected: PASS. The test must not create `registry/data/auth.json`.

- [ ] **Step 5: Commit**

```bash
git add registry/src/cli.js registry/test/cli.test.js
git commit -m "feat: store the registry auth file"
```

---

### Task 4: Pack a directory

**Files:**
- Create: `registry/src/pack.js`
- Create: `registry/test/pack.test.js`

**Interfaces:**
- Consumes: `packUstar(entries)`, `sriSha512(gzipBytes)`, and `inspectTarball(gzipBytes)` from `registry/src/tarball.js`. `entries` are `{ name, bytes?, mode? }`. A directory name ends in `/` and has no `bytes`. A file `mode` is `0o644` or `0o755`. Do not create that module and do not write ustar headers in `pack.js`.
- Produces: `packDirectory(dir) -> { ok: true, kind: "agent" | "library", document, gzip } | { ok: false, code: 2 | 3, message }`
  - `dir` is an absolute or relative path. The source tree is not modified.
  - `gzip` is the `Buffer` returned by `packUstar`.
  - `document` is the publish object. `dist.integrity` is `sriSha512(gzip)`. `dist.tarball` is `gzip.toString("base64")`. `agent: true` includes `manifest` and omits nothing else from the key list below. `agent: false` has no `manifest` key.
  - Agent key order: `name`, `version`, `description`, `author`, `license`, `keywords`, `readme`, `agent`, `manifest`, `dist`. `dist` key order: `integrity`, `tarball`.
  - Library key order: `name`, `version`, `description`, `author`, `license`, `keywords`, `readme`, `agent`, `dist`.
  - Walk with `lstat`. A symlink is exit 3 `symlink: <relative path>` (`symlink: .` when the root itself is a symlink). Skip any path segment named `node_modules` or `.git`. Other dotfiles are included. Fifos, sockets, and devices are exit 3 `unsupported entry: <relative path>`.
  - Sort by the raw relative path with `Buffer.compare` on the UTF-8 bytes, then pass directories to `packUstar` as `<relative>/`.
  - Root `manifest.json` means agent, even when `package.json` is also present. Root `package.json` and no root `manifest.json` means library. Neither is exit 3 `missing manifest.json or package.json`. Nested copies of those files do not choose the name.
  - Invalid JSON is exit 2 `invalid JSON: manifest.json` or `invalid JSON: package.json`. Unreadable files and directories are exit 2 `unreadable path: <path>`.
  - `README.md` is optional. A regular file is fatal-UTF-8 text, or exit 3 `README.md is not utf-8`. Absence stores `readme: ""`.
  - Agent `name` uses the agent pattern and rejects `..`, or exit 3 `manifest name is invalid`. `version` uses the semver pattern, or `manifest version is invalid`. `description`, `author`, and `license` are strings of length 1 through 4096 with no control characters. A missing or empty string is `manifest <field> is required`. A control character or a string longer than 4096 is `manifest <field> is invalid`.
  - When root `package.json` exists, its `name` and `version` must be `===` to the manifest, or exit 3 `package.json name disagrees with manifest` / `package.json version disagrees with manifest`. The tarball entry is the raw file bytes. `keywords`: a string array is used as-is; a missing key becomes `["agent"]`; any other shape is exit 3 `package.json keywords`.
  - When the agent has no `package.json`, the tarball gains `package.json` whose bytes are `JSON.stringify({ name, version, description, author, license, type: "module" }, null, 2) + "\n"` in that key order. Publish `keywords` are `["agent"]`.
  - Library `name` uses the library pattern and rejects `..`, or `package name is invalid`. `version` uses the semver pattern, or `package version is invalid`. `description` and `license` are strings or, when absent, `""`. `author` is a string, or `{ "name": "<string>" }`, or `""` when absent. `keywords` is a string array or `[]` when absent. A present field of the wrong shape, a control character, or length above 4096 is exit 3 `package.json description`, `package.json license`, `package.json author`, or `package.json keywords`.
  - A path that does not fit the ustar name field (100 bytes) plus prefix field (155 bytes), split on `/`, is exit 3 `path too long: <relative path>`. Gzip longer than `20 * 1024 * 1024` bytes is exit 3 `tarball exceeds 20 MiB`.
  - `packDirectory` calls `inspectTarball` on the gzip bytes. `tarball too large` from that call becomes `tarball exceeds 20 MiB`. Any other throw uses `err.message`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/pack.test.js`:

```javascript
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import test from "node:test";
import { packDirectory } from "../src/pack.js";

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "manifold-pack-"));
  tempDirs.push(dir);
  return dir;
}

function repoRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "spec", "schema", "manifest.schema.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("repo root not found");
    dir = parent;
  }
}

function fieldString(buf) {
  const nul = buf.indexOf(0);
  return buf.subarray(0, nul === -1 ? buf.length : nul).toString("utf8");
}

function listEntries(gzip) {
  const tar = gunzipSync(gzip);
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const block = tar.subarray(offset, offset + 512);
    offset += 512;
    if (block.every((byte) => byte === 0)) break;
    const name = fieldString(block.subarray(0, 100));
    const prefix = fieldString(block.subarray(345, 500));
    const size = Number.parseInt(fieldString(block.subarray(124, 136)).trim() || "0", 8);
    entries.push({
      name: prefix ? `${prefix}/${name}` : name,
      mode: Number.parseInt(fieldString(block.subarray(100, 108)).trim() || "0", 8) & 0o777,
      typeflag: String.fromCharCode(block[156]),
      bytes: Buffer.from(tar.subarray(offset, offset + size))
    });
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

function normalizedNames(entries) {
  return entries.map((entry) => (entry.name.endsWith("/") ? entry.name.slice(0, -1) : entry.name));
}

function entryNamed(entries, name) {
  return entries.find((entry) => entry.name === name || entry.name === `${name}/`);
}

function writeAgent(dir, fields = {}) {
  const manifest = {
    name: "citation-researcher",
    version: "1.0.0",
    description: "Answer a question with citation-backed findings.",
    author: "manifold",
    license: "MIT",
    ...fields.manifest
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  if (fields.packageJson !== null) {
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      ...(fields.packageJson ?? {})
    }));
  }
}

const SYNTHESIZED = [
  "{",
  '  "name": "citation-researcher",',
  '  "version": "1.0.0",',
  '  "description": "Answer a question with citation-backed findings.",',
  '  "author": "manifold",',
  '  "license": "MIT",',
  '  "type": "module"',
  "}",
  ""
].join("\n");

const HOOKS_PATHS = [
  "README.md",
  "package.json",
  "src",
  "src/check-output.js",
  "src/compact.js",
  "src/constants.js",
  "src/event.js",
  "src/index.js",
  "src/log-tool.js",
  "src/redact-secrets.js",
  "src/redact.js",
  "src/schema.js",
  "test",
  "test/check-output.test.js",
  "test/compact.test.js",
  "test/event.test.js",
  "test/index.test.js",
  "test/log-tool.test.js",
  "test/redact-secrets.test.js"
];

test("an agent with no package.json gains that file only inside the tarball", () => {
  const repo = repoRoot();
  const dir = tempDir();
  cpSync(join(repo, "citation-researcher"), dir, { recursive: true });
  unlinkSync(join(dir, "package.json"));
  chmodSync(join(dir, "fixtures", "fake-model"), 0o755);
  chmodSync(join(dir, "tools", "citations", "run"), 0o755);
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(existsSync(join(dir, "package.json")), false);
  const entries = listEntries(packed.gzip);
  assert.equal(entryNamed(entries, "package.json").bytes.toString("utf8"), SYNTHESIZED);
  assert.equal(entryNamed(entries, "fixtures/fake-model").mode, 0o755);
  assert.equal(entryNamed(entries, "tools/citations/run").mode, 0o755);
  const integrity = `sha512-${createHash("sha512").update(packed.gzip).digest("base64")}`;
  assert.equal(packed.document.dist.integrity, integrity);
  assert.equal(packed.document.dist.tarball, packed.gzip.toString("base64"));
  assert.equal(packed.document.keywords.length, 1);
  assert.equal(packed.document.keywords[0], "agent");
});

test("the real citation-researcher directory keeps its package.json bytes", () => {
  const repo = repoRoot();
  const dir = join(repo, "citation-researcher");
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(packed.kind, "agent");
  assert.equal(packed.document.agent, true);
  assert.equal(packed.document.description, "Answer a question with citation-backed findings.");
  assert.deepEqual(packed.document.keywords, ["agent"]);
  assert.equal(packed.document.manifest.model.id, "gpt-4o-mini");
  assert.deepEqual(Object.keys(packed.document), [
    "name", "version", "description", "author", "license", "keywords", "readme", "agent", "manifest", "dist"
  ]);
  const entries = listEntries(packed.gzip);
  assert.deepEqual(
    entryNamed(entries, "package.json").bytes,
    readFileSync(join(dir, "package.json"))
  );
  assert.equal(entryNamed(entries, "fixtures/package.json") !== undefined, true);
  assert.equal(packed.document.name, "citation-researcher");
});

test("hooks packs the library tree, including test, with empty author and keywords", () => {
  const dir = join(repoRoot(), "hooks");
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(packed.kind, "library");
  assert.equal(packed.document.name, "@manifold/hooks");
  assert.equal(packed.document.version, "1.0.0");
  assert.equal(packed.document.agent, false);
  assert.equal(packed.document.author, "");
  assert.deepEqual(packed.document.keywords, []);
  assert.equal("manifest" in packed.document, false);
  assert.equal(packed.document.readme, readFileSync(join(dir, "README.md"), "utf8"));
  const entries = listEntries(packed.gzip);
  assert.deepEqual(normalizedNames(entries), HOOKS_PATHS);
  assert.equal(entryNamed(entries, "manifest.json"), undefined);
  for (const entry of entries) {
    const name = entry.name.endsWith("/") ? entry.name.slice(0, -1) : entry.name;
    if (name === "src" || name === "test") {
      assert.equal(entry.mode, 0o755, name);
      assert.equal(entry.typeflag, "5", name);
    } else {
      assert.equal(entry.mode, 0o644, name);
    }
  }
});

test("pack refusals", () => {
  const disagree = tempDir();
  writeAgent(disagree, { packageJson: { version: "9.9.9" } });
  const disagreed = packDirectory(disagree);
  assert.equal(disagreed.ok, false);
  assert.equal(disagreed.code, 3);
  assert.equal(disagreed.message, "package.json version disagrees with manifest");

  const missingAuthor = tempDir();
  writeAgent(missingAuthor, { manifest: { author: "" }, packageJson: null });
  assert.equal(packDirectory(missingAuthor).message, "manifest author is required");

  const linked = tempDir();
  writeFileSync(join(linked, "manifest.json"), "{}");
  symlinkSync("manifest.json", join(linked, "link"));
  const linkResult = packDirectory(linked);
  assert.equal(linkResult.code, 3);
  assert.equal(linkResult.message, "symlink: link");

  const skipped = tempDir();
  writeFileSync(join(skipped, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "Sample",
    license: "MIT"
  }));
  mkdirSync(join(skipped, "node_modules"));
  writeFileSync(join(skipped, "node_modules", "left.js"), "nope");
  mkdirSync(join(skipped, ".git"));
  writeFileSync(join(skipped, ".git", "config"), "nope");
  writeFileSync(join(skipped, ".hidden"), "keep");
  const skipResult = packDirectory(skipped);
  assert.equal(skipResult.ok, true, skipResult.message);
  const names = normalizedNames(listEntries(skipResult.gzip));
  assert.equal(names.includes("node_modules"), false);
  assert.equal(names.includes("node_modules/left.js"), false);
  assert.equal(names.includes(".git"), false);
  assert.equal(names.includes(".git/config"), false);
  assert.equal(names.includes(".hidden"), true);

  const pipeDir = tempDir();
  writeFileSync(join(pipeDir, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  execFileSync("mkfifo", [join(pipeDir, "pipe")]);
  assert.equal(packDirectory(pipeDir).message, "unsupported entry: pipe");

  const empty = tempDir();
  writeFileSync(join(empty, "README.md"), "hi\n");
  assert.equal(packDirectory(empty).message, "missing manifest.json or package.json");

  const badJson = tempDir();
  writeFileSync(join(badJson, "package.json"), "{");
  assert.equal(packDirectory(badJson).message, "invalid JSON: package.json");
  assert.equal(packDirectory(badJson).code, 2);

  const badReadme = tempDir();
  writeFileSync(join(badReadme, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  writeFileSync(join(badReadme, "README.md"), Buffer.from([0xff, 0xfe]));
  assert.equal(packDirectory(badReadme).message, "README.md is not utf-8");

  const controls = tempDir();
  writeFileSync(join(controls, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "hello\n",
    license: "MIT"
  }));
  assert.equal(packDirectory(controls).message, "package.json description");

  const authorObj = tempDir();
  writeFileSync(join(authorObj, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    author: { name: "Ada" }
  }));
  const authored = packDirectory(authorObj);
  assert.equal(authored.ok, true, authored.message);
  assert.equal(authored.document.author, "Ada");
  assert.equal(authored.document.description, "");
  assert.deepEqual(authored.document.keywords, []);

  const longDir = tempDir();
  writeFileSync(join(longDir, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  const longName = "a".repeat(101);
  writeFileSync(join(longDir, longName), "x");
  assert.equal(packDirectory(longDir).message, `path too long: ${longName}`);

  const bare = tempDir();
  writeAgent(bare, { packageJson: null });
  const barePacked = packDirectory(bare);
  assert.equal(barePacked.ok, true, barePacked.message);
  assert.equal(barePacked.document.readme, "");
  assert.equal(existsSync(join(bare, "package.json")), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test registry/test/pack.test.js`

Expected: FAIL. `../src/pack.js` cannot be found, or it does not provide `packDirectory`.

- [ ] **Step 3: Write minimal implementation**

Create `registry/src/pack.js`:

```javascript
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { inspectTarball, packUstar, sriSha512 } from "./tarball.js";

const MAX_BYTES = 20 * 1024 * 1024;
const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

function failure(code, message) {
  return { ok: false, code, message };
}

function isCleanText(value, min, max) {
  if (typeof value !== "string") return false;
  if (value.length < min || value.length > max) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function relPosix(root, abs) {
  return relative(root, abs).split(sep).join("/");
}

function ustarNameFits(name) {
  if (Buffer.byteLength(name) <= 100) return true;
  for (let index = 0; index < name.length; index += 1) {
    if (name[index] !== "/") continue;
    const prefix = name.slice(0, index);
    const rest = name.slice(index + 1);
    if (rest.length > 0 && Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return true;
  }
  return false;
}

function readJson(abs, label) {
  let bytes;
  try {
    bytes = readFileSync(abs);
  } catch {
    return failure(2, `unreadable path: ${abs}`);
  }
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return failure(2, `invalid JSON: ${label}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return failure(2, `invalid JSON: ${label}`);
  }
  return { ok: true, value, bytes };
}

function walk(root) {
  const found = [];
  function visit(dir) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return failure(2, `unreadable path: ${dir}`);
    }
    for (const name of names) {
      const abs = join(dir, name);
      const rel = relPosix(root, abs);
      if (rel.split("/").some((part) => part === "node_modules" || part === ".git")) continue;
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        return failure(2, `unreadable path: ${abs}`);
      }
      if (st.isSymbolicLink()) return failure(3, `symlink: ${rel}`);
      if (st.isDirectory()) {
        found.push({ rel, abs, directory: true, mode: 0o755 });
        const child = visit(abs);
        if (!child.ok) return child;
        continue;
      }
      if (st.isFile()) {
        found.push({ rel, abs, directory: false, mode: (st.mode & 0o100) !== 0 ? 0o755 : 0o644 });
        continue;
      }
      return failure(3, `unsupported entry: ${rel}`);
    }
    return { ok: true };
  }
  const visited = visit(root);
  if (!visited.ok) return visited;
  found.sort((left, right) => Buffer.compare(Buffer.from(left.rel), Buffer.from(right.rel)));
  return { ok: true, found };
}

function requiredText(value, field) {
  if (typeof value !== "string" || value.length < 1) return failure(3, `manifest ${field} is required`);
  if (!isCleanText(value, 1, 4096)) return failure(3, `manifest ${field} is invalid`);
  return { ok: true, value };
}

function libraryString(pkg, key) {
  if (!Object.hasOwn(pkg, key)) return { ok: true, value: "" };
  if (!isCleanText(pkg[key], 0, 4096)) return failure(3, `package.json ${key}`);
  return { ok: true, value: pkg[key] };
}

function libraryAuthor(pkg) {
  if (!Object.hasOwn(pkg, "author")) return { ok: true, value: "" };
  const author = pkg.author;
  if (typeof author === "string") {
    if (!isCleanText(author, 0, 4096)) return failure(3, "package.json author");
    return { ok: true, value: author };
  }
  if (author && typeof author === "object" && !Array.isArray(author) && typeof author.name === "string") {
    if (!isCleanText(author.name, 0, 4096)) return failure(3, "package.json author");
    return { ok: true, value: author.name };
  }
  return failure(3, "package.json author");
}

function keywordList(pkg, fallback) {
  if (!pkg || !Object.hasOwn(pkg, "keywords")) return { ok: true, value: fallback };
  if (!Array.isArray(pkg.keywords) || !pkg.keywords.every((item) => typeof item === "string")) {
    return failure(3, "package.json keywords");
  }
  return { ok: true, value: pkg.keywords };
}

function validAgentName(name) {
  return typeof name === "string" && !name.includes("..") && AGENT_NAME.test(name);
}

function validLibraryName(name) {
  return typeof name === "string" && !name.includes("..") && LIBRARY_NAME.test(name);
}

function thrownMessage(err) {
  return err && typeof err.message === "string" && err.message !== "" ? err.message : "invalid tarball";
}

export function packDirectory(dir) {
  let rootStat;
  try {
    rootStat = lstatSync(dir);
  } catch {
    return failure(2, `unreadable path: ${dir}`);
  }
  if (rootStat.isSymbolicLink()) return failure(3, "symlink: .");
  if (!rootStat.isDirectory()) return failure(2, `unreadable path: ${dir}`);
  const walked = walk(dir);
  if (!walked.ok) return walked;
  const manifestEntry = walked.found.find((entry) => entry.rel === "manifest.json" && !entry.directory);
  const packageEntry = walked.found.find((entry) => entry.rel === "package.json" && !entry.directory);
  const readmeEntry = walked.found.find((entry) => entry.rel === "README.md" && !entry.directory);
  if (!manifestEntry && !packageEntry) return failure(3, "missing manifest.json or package.json");

  let readme = "";
  if (readmeEntry) {
    let readmeBytes;
    try {
      readmeBytes = readFileSync(readmeEntry.abs);
    } catch {
      return failure(2, `unreadable path: ${readmeEntry.abs}`);
    }
    try {
      readme = new TextDecoder("utf-8", { fatal: true }).decode(readmeBytes);
    } catch {
      return failure(3, "README.md is not utf-8");
    }
  }

  let kind;
  let document;
  let synthesized = null;
  if (manifestEntry) {
    kind = "agent";
    const manifestJson = readJson(manifestEntry.abs, "manifest.json");
    if (!manifestJson.ok) return manifestJson;
    const manifest = manifestJson.value;
    if (!validAgentName(manifest.name)) return failure(3, "manifest name is invalid");
    if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) {
      return failure(3, "manifest version is invalid");
    }
    const description = requiredText(manifest.description, "description");
    if (!description.ok) return description;
    const author = requiredText(manifest.author, "author");
    if (!author.ok) return author;
    const license = requiredText(manifest.license, "license");
    if (!license.ok) return license;
    let packageValue = null;
    if (packageEntry) {
      const packageJson = readJson(packageEntry.abs, "package.json");
      if (!packageJson.ok) return packageJson;
      packageValue = packageJson.value;
      if (packageValue.name !== manifest.name) return failure(3, "package.json name disagrees with manifest");
      if (packageValue.version !== manifest.version) return failure(3, "package.json version disagrees with manifest");
    }
    const keywords = keywordList(packageValue, ["agent"]);
    if (!keywords.ok) return keywords;
    if (!packageEntry) {
      synthesized = Buffer.from(`${JSON.stringify({
        name: manifest.name,
        version: manifest.version,
        description: description.value,
        author: author.value,
        license: license.value,
        type: "module"
      }, null, 2)}\n`);
    }
    document = {
      name: manifest.name,
      version: manifest.version,
      description: description.value,
      author: author.value,
      license: license.value,
      keywords: keywords.value,
      readme,
      agent: true,
      manifest,
      dist: { integrity: "", tarball: "" }
    };
  } else {
    kind = "library";
    const packageJson = readJson(packageEntry.abs, "package.json");
    if (!packageJson.ok) return packageJson;
    const pkg = packageJson.value;
    if (!validLibraryName(pkg.name)) return failure(3, "package name is invalid");
    if (typeof pkg.version !== "string" || !SEMVER.test(pkg.version)) {
      return failure(3, "package version is invalid");
    }
    const description = libraryString(pkg, "description");
    if (!description.ok) return description;
    const license = libraryString(pkg, "license");
    if (!license.ok) return license;
    const author = libraryAuthor(pkg);
    if (!author.ok) return author;
    const keywords = keywordList(pkg, []);
    if (!keywords.ok) return keywords;
    document = {
      name: pkg.name,
      version: pkg.version,
      description: description.value,
      author: author.value,
      license: license.value,
      keywords: keywords.value,
      readme,
      agent: false,
      dist: { integrity: "", tarball: "" }
    };
  }

  const entries = [];
  for (const item of walked.found) {
    const tarName = item.directory ? `${item.rel}/` : item.rel;
    if (!ustarNameFits(tarName)) return failure(3, `path too long: ${item.rel}`);
    if (item.directory) {
      entries.push({ name: tarName, mode: 0o755 });
      continue;
    }
    let bytes;
    try {
      bytes = readFileSync(item.abs);
    } catch {
      return failure(2, `unreadable path: ${item.abs}`);
    }
    entries.push({ name: tarName, bytes, mode: item.mode });
  }
  if (synthesized) {
    if (!ustarNameFits("package.json")) return failure(3, "path too long: package.json");
    entries.push({ name: "package.json", bytes: synthesized, mode: 0o644 });
    entries.sort((left, right) => {
      const a = left.name.endsWith("/") ? left.name.slice(0, -1) : left.name;
      const b = right.name.endsWith("/") ? right.name.slice(0, -1) : right.name;
      return Buffer.compare(Buffer.from(a), Buffer.from(b));
    });
  }

  let gzip;
  try {
    gzip = packUstar(entries);
  } catch (err) {
    const message = thrownMessage(err);
    if (message === "tarball too large") return failure(3, "tarball exceeds 20 MiB");
    return failure(3, message);
  }
  if (!Buffer.isBuffer(gzip)) gzip = Buffer.from(gzip);
  if (gzip.length > MAX_BYTES) return failure(3, "tarball exceeds 20 MiB");
  let integrity;
  try {
    integrity = sriSha512(gzip);
  } catch (err) {
    return failure(3, thrownMessage(err));
  }
  try {
    inspectTarball(gzip);
  } catch (err) {
    const message = thrownMessage(err);
    if (message === "tarball too large") return failure(3, "tarball exceeds 20 MiB");
    return failure(3, message);
  }
  document.dist = { integrity, tarball: gzip.toString("base64") };
  return { ok: true, kind, document, gzip };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/pack.test.js`

Expected: PASS when `registry/src/tarball.js` exports `packUstar`, `sriSha512`, and `inspectTarball`, and `packUstar` writes `entry.mode` into the ustar mode field. Directory entries are names ending in `/` at mode `0o755`. If that module is not implemented yet, the failure is `Cannot find module './tarball.js'` imported from `registry/src/pack.js`. Do not satisfy this task by adding a ustar writer.

- [ ] **Step 5: Commit**

```bash
git add registry/src/pack.js registry/test/pack.test.js
git commit -m "feat: pack agent and library directories"
```

---

### Task 5: Extract a tarball

**Files:**
- Modify: `registry/src/pack.js`
- Modify: `registry/test/pack.test.js`

**Interfaces:**
- Consumes: `MAX_BYTES` (`20 * 1024 * 1024`) and `failure` from Task 4. This task does not call `packUstar` except in the round-trip test, which goes through `packDirectory`.
- Produces:
  - `checkOutDir(outDir) -> { ok: true, exists } | { ok: false, code: 2, message }`
    - Symlink: `out is a symlink`. Not a directory: `out is not a directory`. `readdir` is not empty: `out is not empty`. Missing: `{ ok: true, exists: false }`. Empty directory: `{ ok: true, exists: true }`.
  - `extractTarball(gzip, outDir) -> { ok: true } | { ok: false, code: 2 | 3, message }`
    - `outDir` is absolute. `checkOutDir` runs before inflate. The directory is created only after every header is accepted. A missing `--out` that fails a header check stays missing. An empty directory that fails stays empty.
    - Gzip bytes or the inflated tar longer than `MAX_BYTES` is exit 3 `tarball exceeds 20 MiB`. `gunzipSync` uses `{ maxOutputLength: MAX_BYTES }`. `ERR_BUFFER_TOO_LARGE` is the same message. Any other gunzip failure, or a buffer that does not start with `0x1f 0x8b`, is exit 3 `not a gzip tarball`.
    - A bad checksum, a bad ustar magic (bytes 257–261 must be `ustar`, byte 262 must be NUL or space), or a truncated payload is exit 3 `bad tar checksum`. The archive ends at the first all-zero 512-byte header.
    - Typeflag `1` or `2`: exit 3 `link entry: <name>`. Any typeflag other than `0`, NUL, and `5`: exit 3 `unsupported entry: <name>`.
    - A name that contains `\`, starts with `/`, or has a segment that is empty, `.`, or `..` is exit 3 `path escapes --out: <name>`. A directory name may end with one `/`; strip that one slash before the segment check. The same message is used when `path.resolve(outReal, ...segments)` is not `outReal` and does not start with `outReal + path.sep`.
    - `outReal` is `realpathSync` after the empty directory exists. Files are opened with `O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW`. Mode is `0o755` when the tar mode has owner-execute (`0o100`), otherwise `0o644`. Directories are `0o755`. `chmod` after create so umask cannot clear those bits. A symlink parent is exit 3 `symlink in --out: <relative>`.

- [ ] **Step 1: Write the failing test**

Add `checkOutDir` and `extractTarball` to the import from `../src/pack.js`. Add `gzipSync` from `node:zlib` beside `gunzipSync`. Append to `registry/test/pack.test.js`:

```javascript
import { gunzipSync, gzipSync } from "node:zlib";
import { checkOutDir, extractTarball, packDirectory } from "../src/pack.js";

function writeOctal(block, offset, length, value) {
  const text = value.toString(8).padStart(length - 1, "0");
  block.write(text, offset, length - 1, "binary");
  block[offset + length - 1] = 0;
}

function headerSum(block) {
  let sum = 0;
  for (let index = 0; index < 512; index += 1) sum += index >= 148 && index < 156 ? 0x20 : block[index];
  return sum;
}

function tarHeader({ name, size, typeflag, mode }) {
  const block = Buffer.alloc(512);
  Buffer.from(name).copy(block, 0);
  writeOctal(block, 100, 8, mode);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeOctal(block, 124, 12, size);
  writeOctal(block, 136, 12, 0);
  block.fill(0x20, 148, 156);
  block[156] = typeflag;
  block.write("ustar\0", 257, "binary");
  block.write("00", 263, "binary");
  const sum = headerSum(block);
  block.write(sum.toString(8).padStart(6, "0"), 148, "binary");
  block[154] = 0;
  block[155] = 0x20;
  return block;
}

function gzipEntries(entries) {
  const parts = [];
  for (const entry of entries) {
    const payload = entry.bytes ?? Buffer.alloc(0);
    const size = entry.typeflag === 0x35 ? 0 : payload.length;
    parts.push(tarHeader({
      name: entry.name,
      size,
      typeflag: entry.typeflag,
      mode: entry.mode ?? 0o644
    }));
    if (size > 0) {
      parts.push(payload);
      const pad = (512 - (size % 512)) % 512;
      if (pad) parts.push(Buffer.alloc(pad));
    }
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts), { level: 9, mtime: 0 });
}

test("extract refuses escapes before creating --out", () => {
  const parent = tempDir();
  for (const name of ["../escape", "foo/../../escape", "/tmp/escape", "foo//bar"]) {
    const gzip = gzipEntries([{ name, typeflag: 0x30, bytes: Buffer.from("x") }]);
    const out = join(parent, `out-${Buffer.from(name).toString("hex").slice(0, 8)}`);
    const result = extractTarball(gzip, out);
    assert.equal(result.ok, false);
    assert.equal(result.code, 3);
    assert.equal(result.message, `path escapes --out: ${name}`);
    assert.equal(existsSync(out), false);
  }
  assert.equal(existsSync(join(parent, "escape")), false);
  const empty = join(parent, "empty");
  mkdirSync(empty);
  const again = extractTarball(
    gzipEntries([{ name: "../escape", typeflag: 0x30, bytes: Buffer.alloc(0) }]),
    empty
  );
  assert.equal(again.message, "path escapes --out: ../escape");
  assert.deepEqual(readdirSync(empty), []);
});

test("extract refuses link and pax entries and a bad out directory", () => {
  const parent = tempDir();
  const link = extractTarball(
    gzipEntries([{ name: "link", typeflag: 0x32, mode: 0o777, bytes: Buffer.alloc(0) }]),
    join(parent, "link-out")
  );
  assert.equal(link.message, "link entry: link");
  assert.equal(existsSync(join(parent, "link-out")), false);
  const pax = extractTarball(
    gzipEntries([{ name: "pax", typeflag: 0x78, bytes: Buffer.from("x") }]),
    join(parent, "pax-out")
  );
  assert.equal(pax.message, "unsupported entry: pax");
  assert.equal(extractTarball(Buffer.from("hello"), join(parent, "ng")).message, "not a gzip tarball");
  const fileOut = join(parent, "afile");
  writeFileSync(fileOut, "x");
  assert.equal(extractTarball(Buffer.from("hello"), fileOut).message, "out is not a directory");
  const target = join(parent, "target");
  mkdirSync(target);
  const linkOut = join(parent, "symlink-out");
  symlinkSync(target, linkOut);
  assert.equal(extractTarball(Buffer.from("hello"), linkOut).message, "out is a symlink");
  writeFileSync(join(target, "x"), "x");
  assert.equal(checkOutDir(target).message, "out is not empty");
});

test("extract rejects a bad checksum and a gzip larger than 20 MiB", () => {
  const parent = tempDir();
  const good = gzipEntries([{ name: "README.md", typeflag: 0x30, bytes: Buffer.from("hi\n") }]);
  const raw = gunzipSync(good);
  raw[0] ^= 0xff;
  const bad = gzipSync(raw);
  const out = join(parent, "bad");
  assert.equal(extractTarball(bad, out).message, "bad tar checksum");
  assert.equal(existsSync(out), false);
  assert.equal(
    extractTarball(Buffer.alloc(20 * 1024 * 1024 + 1), join(parent, "big")).message,
    "tarball exceeds 20 MiB"
  );
});

test("round trip keeps file bytes and owner-execute", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "Sample",
    license: "MIT"
  }));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "run"), "#!/bin/sh\n");
  chmodSync(join(dir, "bin", "run"), 0o755);
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  const out = join(dir, "out");
  const extracted = extractTarball(packed.gzip, out);
  assert.equal(extracted.ok, true, extracted.message);
  assert.equal(readFileSync(join(out, "bin", "run"), "utf8"), "#!/bin/sh\n");
  assert.equal(lstatSync(join(out, "bin", "run")).mode & 0o777, 0o755);
  assert.equal(lstatSync(join(out, "package.json")).mode & 0o777, 0o644);
});
```

Add `readdirSync` to the `node:fs` import if it is not already there.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "extract|round trip" registry/test/pack.test.js`

Expected: FAIL. `pack.js` does not provide `extractTarball` or `checkOutDir`.

- [ ] **Step 3: Write minimal implementation**

Add `chmodSync`, `closeSync`, `constants`, `mkdirSync`, `openSync`, `realpathSync`, `rmSync`, and `writeFileSync` to the `node:fs` import. Add `resolve` to the `node:path` import. Add `import { gunzipSync } from "node:zlib";`. Add `const BLOCK = 512;` next to `MAX_BYTES`. Append:

```javascript
function cString(buf) {
  const nul = buf.indexOf(0);
  const slice = nul === -1 ? buf : buf.subarray(0, nul);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(slice);
  } catch {
    return null;
  }
}

function parseOctal(buf) {
  const text = cString(buf);
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  if (!/^[0-7]+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 8);
}

function headerChecksum(block) {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : block[index];
  }
  return sum;
}

function readHeader(block) {
  if (block.length < BLOCK) return failure(3, "bad tar checksum");
  if (block.every((byte) => byte === 0)) return { ok: true, end: true };
  const recorded = parseOctal(block.subarray(148, 156));
  if (recorded === null || recorded !== headerChecksum(block)) return failure(3, "bad tar checksum");
  if (block.subarray(257, 262).toString("binary") !== "ustar") return failure(3, "bad tar checksum");
  if (block[262] !== 0 && block[262] !== 0x20) return failure(3, "bad tar checksum");
  const nameField = cString(block.subarray(0, 100));
  const prefixField = cString(block.subarray(345, 500));
  if (nameField === null || prefixField === null) return failure(3, "bad tar checksum");
  const size = parseOctal(block.subarray(124, 136));
  const mode = parseOctal(block.subarray(100, 108));
  if (size === null || mode === null) return failure(3, "bad tar checksum");
  return {
    ok: true,
    end: false,
    name: prefixField === "" ? nameField : `${prefixField}/${nameField}`,
    typeflag: block[156],
    size,
    mode
  };
}

function classifyEntry(parsed) {
  const flag = parsed.typeflag;
  if (flag === 0x31 || flag === 0x32) return failure(3, `link entry: ${parsed.name}`);
  if (flag !== 0x30 && flag !== 0x00 && flag !== 0x35) {
    return failure(3, `unsupported entry: ${parsed.name}`);
  }
  const directory = flag === 0x35;
  let pathName = parsed.name;
  if (directory && pathName.endsWith("/")) pathName = pathName.slice(0, -1);
  if (pathName.includes("\\") || pathName.startsWith("/") || parsed.name.startsWith("/")) {
    return failure(3, `path escapes --out: ${parsed.name}`);
  }
  const segments = pathName.split("/");
  if (segments.length === 0 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return failure(3, `path escapes --out: ${parsed.name}`);
  }
  return { ok: true, directory, segments, displayName: parsed.name, mode: parsed.mode, size: parsed.size };
}

function parseTar(tar) {
  const entries = [];
  let offset = 0;
  let sawEnd = false;
  while (offset + BLOCK <= tar.length) {
    const header = readHeader(tar.subarray(offset, offset + BLOCK));
    offset += BLOCK;
    if (!header.ok) return header;
    if (header.end) {
      sawEnd = true;
      break;
    }
    const kind = classifyEntry(header);
    if (!kind.ok) return kind;
    if (kind.directory && header.size !== 0) return failure(3, `unsupported entry: ${header.name}`);
    if (offset + header.size > tar.length) return failure(3, "bad tar checksum");
    const bytes = Buffer.from(tar.subarray(offset, offset + header.size));
    const padded = Math.ceil(header.size / BLOCK) * BLOCK;
    if (header.size !== 0 && offset + padded > tar.length) return failure(3, "bad tar checksum");
    offset += padded;
    entries.push({ ...kind, bytes });
  }
  if (!sawEnd) return failure(3, "bad tar checksum");
  return { ok: true, entries };
}

export function checkOutDir(outDir) {
  let st;
  try {
    st = lstatSync(outDir);
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true, exists: false };
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (st.isSymbolicLink()) return failure(2, "out is a symlink");
  if (!st.isDirectory()) return failure(2, "out is not a directory");
  let names;
  try {
    names = readdirSync(outDir);
  } catch {
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (names.length !== 0) return failure(2, "out is not empty");
  return { ok: true, exists: true };
}

function insideRoot(root, segments) {
  const target = resolve(root, ...segments);
  return target === root || target.startsWith(root + sep);
}

function assertParents(outReal, segments) {
  for (let index = 0; index < segments.length; index += 1) {
    const rel = segments.slice(0, index + 1).join("/");
    const abs = join(outReal, ...segments.slice(0, index + 1));
    let st;
    try {
      st = lstatSync(abs);
    } catch (err) {
      if (err.code === "ENOENT") return null;
      return failure(2, `unreadable path: ${abs}`);
    }
    if (st.isSymbolicLink()) return failure(3, `symlink in --out: ${rel}`);
    if (!st.isDirectory()) return failure(3, `unsupported entry: ${rel}`);
  }
  return null;
}

export function extractTarball(gzip, outDir) {
  const bytes = Buffer.isBuffer(gzip) ? gzip : Buffer.from(gzip);
  if (bytes.length > MAX_BYTES) return failure(3, "tarball exceeds 20 MiB");
  const checked = checkOutDir(outDir);
  if (!checked.ok) return checked;
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return failure(3, "not a gzip tarball");
  let tar;
  try {
    tar = gunzipSync(bytes, { maxOutputLength: MAX_BYTES });
  } catch (err) {
    if (err && err.code === "ERR_BUFFER_TOO_LARGE") return failure(3, "tarball exceeds 20 MiB");
    return failure(3, "not a gzip tarball");
  }
  if (tar.length > MAX_BYTES) return failure(3, "tarball exceeds 20 MiB");
  const parsed = parseTar(tar);
  if (!parsed.ok) return parsed;
  const planned = resolve(outDir);
  for (const entry of parsed.entries) {
    if (!insideRoot(planned, entry.segments)) return failure(3, `path escapes --out: ${entry.displayName}`);
  }
  if (!checked.exists) mkdirSync(outDir, { recursive: true, mode: 0o755 });
  let outReal;
  try {
    outReal = realpathSync(outDir);
  } catch {
    return failure(2, `unreadable path: ${outDir}`);
  }
  for (const entry of parsed.entries) {
    if (!insideRoot(outReal, entry.segments)) {
      if (!checked.exists) rmSync(outDir, { recursive: true, force: true });
      return failure(3, `path escapes --out: ${entry.displayName}`);
    }
  }
  for (const entry of parsed.entries) {
    const target = resolve(outReal, ...entry.segments);
    const parentError = assertParents(outReal, entry.segments.slice(0, -1));
    if (parentError) return parentError;
    if (entry.segments.length > 1) {
      mkdirSync(join(outReal, ...entry.segments.slice(0, -1)), { recursive: true, mode: 0o755 });
    }
    if (entry.directory) {
      mkdirSync(target, { recursive: true, mode: 0o755 });
      chmodSync(target, 0o755);
      continue;
    }
    const mode = (entry.mode & 0o100) !== 0 ? 0o755 : 0o644;
    let fd;
    try {
      fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
    } catch (err) {
      if (err && err.code === "ELOOP") return failure(3, `symlink in --out: ${entry.displayName}`);
      return failure(3, `unsupported entry: ${entry.displayName}`);
    }
    try {
      writeFileSync(fd, entry.bytes);
    } finally {
      closeSync(fd);
    }
    chmodSync(target, mode);
  }
  return { ok: true };
}
```

`readdirSync` is already imported from Task 4. Do not import `registry/src/server.js`. Do not listen on a socket in this file.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/pack.test.js`

Expected: PASS, with the same `tarball.js` requirement as Task 4. The escape, link, pax, checksum, and size tests do not need `packUstar`. The round trip does. Pack tests must not start a server.

- [ ] **Step 5: Commit**

```bash
git add registry/src/pack.js registry/test/pack.test.js
git commit -m "feat: extract a registry tarball into an empty directory"
```

---

### Task 6: HTTP commands

**Files:**
- Modify: `registry/src/cli.js`
- Modify: `registry/test/cli.test.js`

**Interfaces:**
- Consumes: `parseArgs`, `parsePackageSpec`, `resolveRegistry`, `authFilePath`, `readAuth`, `writeAuth`, `resolveServeDataDir` from earlier tasks. `packDirectory` from `registry/src/pack.js`, loaded with `await import("./pack.js")` only after `publish` has resolved the token. `extractTarball` from that same module, loaded only after `install` has checked `--out`, downloaded `dist.tarball`, and matched `dist.integrity`. `checkInstallOut` in `cli.js` uses the same messages as `checkOutDir`. `listen` from `./server.js`, loaded only inside `serve`.
- Produces:
  - `formatListenLine({ url, host, port, close }) -> string`. Compact JSON plus a newline, key order `ok`, `host`, `port`, `url`. `url` has trailing slashes removed. `ok` is `true`. This function does not call `close`.
  - `runCli({ argv, env, cwd, scriptDir, fetch, stdout, stderr }) -> Promise<number>`. The number is the exit code. `stdout` and `stderr` are objects with `write(string)`. Omitted `fetch` is `globalThis.fetch`. Omitted streams are `process.stdout` and `process.stderr`.
  - `adduser` `POST /v1/users` with `{ name, password }` and `content-type: application/json`. Success status `201`. Empty stdout.
  - `login` `POST /v1/login`. The JSON object must have non-empty string `token` and string `name` equal to `--name`. Otherwise exit 1 `bad login response` and the auth file is not written. On success, `writeAuth` for the resolved registry URL, including a non-default URL. Empty stdout.
  - `publish` `PUT /v1/packages/<encodePackageName(name)>` with `content-type: application/json` and `Authorization: Bearer <token>`. The body is `JSON.stringify(document)` from `packDirectory`. Token comes from `--token` or the auth file. Success status `201`. Empty stdout. No other command sends `Authorization`.
  - `search` `GET /v1/packages?q=<encodeURIComponent(text)>`. Status `200`. `body.packages` must be an array, or exit 1 `bad search response`. Stdout is `JSON.stringify(body) + "\n"`.
  - `view` `GET /v1/packages/<encodePackageName(name)>` or, when a version is present, that path plus `/<encodeURIComponent(version)>`. Status `200`. The body must be a JSON object, or exit 1 `bad view response`. Stdout is `JSON.stringify(body) + "\n"`. `@` is not percent-encoded in the package name. `1.0.0+build.1` is sent as `1.0.0%2Bbuild.1`.
  - `install` checks the package spec first, then `checkOutDir`, then `GET`s the version document. It does not build a filename. It downloads `dist.tarball` resolved against the registry origin. The URL must be same-origin, have no username, password, query, or hash, and its pathname must start with `/v1/packages/`. Otherwise exit 1 `bad version document`. `dist.integrity` must match `^sha512-[A-Za-z0-9+/]+={0,2}$` and decode to 64 bytes. `name` must equal the request. A concrete version must equal the document `version`. `latest` requires the document `version` to match the semver pattern. The byte response `content-type` must start with `application/gzip`. Integrity uses `timingSafeEqual` on the UTF-8 of the two `sha512-...` strings after a length check. A mismatch is exit 1 `integrity mismatch` and writes nothing under `--out`. A body longer than 20 MiB is exit 3 `tarball exceeds 20 MiB`.
  - `fetch` is called with `redirect: "error"` and `signal: AbortSignal.timeout(30000)`. A throw whose `name` is `TimeoutError` prints `request timed out`. Any other throw prints `request failed`. An HTTP status other than the success status prints the string `error` when the body is `{ "error": "<message>" }`, otherwise `HTTP <status>`.
  - `serve` calls `listen({ dataDir, host, port })` with the absolute data directory. It writes `formatListenLine` and does not call `close` or `process.exit`. A missing `./server.js` is exit 1 `request failed`.

- [ ] **Step 1: Write the failing test**

Add `formatListenLine` and `runCli` to the import from `../src/cli.js`. Append:

```javascript
function capture() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
    },
    text() {
      return chunks.join("");
    }
  };
}

function jsonResponse({ status = 200, json, body, headers = {} }) {
  const payload = body ?? Buffer.from(JSON.stringify(json ?? {}));
  const headerMap = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    headers: { get(name) { return headerMap.get(name.toLowerCase()) ?? ""; } },
    async text() { return Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload); },
    async json() { return JSON.parse(await this.text()); },
    async arrayBuffer() {
      const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
  };
}

test("formatListenLine prints the bound host, port, and url", () => {
  const line = formatListenLine({
    url: "http://127.0.0.1:9/",
    host: "127.0.0.1",
    port: 9,
    close() {}
  });
  assert.equal(line, '{"ok":true,"host":"127.0.0.1","port":9,"url":"http://127.0.0.1:9"}\n');
});

test("adduser and login talk only to the registry and login always writes the auth file", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.redirect, "error");
    assert.equal(init.signal instanceof AbortSignal, true);
    assert.equal(init.headers.authorization, undefined);
    if (url.endsWith("/v1/users")) {
      assert.equal(init.body, JSON.stringify({ name: "alice", password: "secret" }));
      return jsonResponse({ status: 201, json: { name: "alice" } });
    }
    return jsonResponse({ status: 200, json: { token: "tok", name: "alice" } });
  };
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const stdout = capture();
  const stderr = capture();
  const env = { MANIFOLD_REGISTRY_AUTH: auth };
  const added = await runCli({
    argv: ["node", "manifold-registry", "adduser", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9"],
    env,
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout,
    stderr
  });
  assert.equal(added, 0);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "");
  const logged = await runCli({
    argv: ["node", "manifold-registry", "login", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9/"],
    env,
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(logged, 0);
  assert.equal(JSON.parse(readFileSync(auth, "utf8")).registry, "http://127.0.0.1:9");
  const badStdout = capture();
  const badStderr = capture();
  const bad = await runCli({
    argv: ["node", "manifold-registry", "login", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9"],
    env: { MANIFOLD_REGISTRY_AUTH: join(cwd, "other.json") },
    cwd,
    scriptDir: cwd,
    fetch: async () => jsonResponse({ status: 200, json: { token: "", name: "alice" } }),
    stdout: badStdout,
    stderr: badStderr
  });
  assert.equal(bad, 1);
  assert.equal(badStdout.text(), "");
  assert.equal(badStderr.text(), "bad login response\n");
  assert.equal(existsSync(join(cwd, "other.json")), false);
  assert.equal(stderr.text().includes("secret"), false);
});

test("search and view print the JSON object and encode the path", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.includes("?")) return jsonResponse({ status: 200, json: { packages: [{ name: "citation-researcher" }] } });
    return jsonResponse({ status: 200, json: { name: "@manifold/hooks", version: "1.0.0" } });
  };
  const stdout = capture();
  const code = await runCli({
    argv: ["node", "bin", "search", "hello world", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout,
    stderr: capture()
  });
  assert.equal(code, 0);
  assert.equal(stdout.text(), '{"packages":[{"name":"citation-researcher"}]}\n');
  assert.equal(seen[0].url, "http://127.0.0.1:9/v1/packages?q=hello%20world");
  assert.equal(seen[0].init.headers, undefined);
  const viewOut = capture();
  const viewed = await runCli({
    argv: ["node", "bin", "view", "@manifold/hooks@1.0.0+build.1", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout: viewOut,
    stderr: capture()
  });
  assert.equal(viewed, 0);
  assert.equal(seen[1].url, "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/1.0.0%2Bbuild.1");
  assert.equal(viewOut.text(), '{"name":"@manifold/hooks","version":"1.0.0"}\n');
  const plain = await runCli({
    argv: ["node", "bin", "view", "citation-researcher", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(plain, 0);
  assert.equal(seen[2].url, "http://127.0.0.1:9/v1/packages/citation-researcher");
  const bad = capture();
  const failed = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: async () => jsonResponse({ status: 200, json: { packages: "nope" } }),
    stdout: bad,
    stderr: capture()
  });
  assert.equal(failed, 1);
  assert.equal(bad.text(), "");
});

test("install downloads dist.tarball and does not invent @manifold-hooks", async () => {
  const seen = [];
  const gzip = Buffer.from("gzip-bytes");
  const integrity = `sha512-${createHash("sha512").update(gzip).digest("base64")}`;
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.endsWith("/latest")) {
      return jsonResponse({
        status: 200,
        json: {
          name: "@manifold/hooks",
          version: "1.0.0",
          dist: {
            integrity,
            tarball: "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz"
          }
        }
      });
    }
    return jsonResponse({
      status: 200,
      body: gzip,
      headers: { "content-type": "application/gzip" }
    });
  };
  const cwd = tempDir();
  const out = join(cwd, "out");
  const result = await runCli({
    argv: ["node", "bin", "install", "@manifold/hooks@latest", "--out", out, "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(seen[0], "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/latest");
  assert.equal(seen[1], "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
  assert.equal(seen.some((url) => url.includes("@manifold-hooks") || url.includes("%40manifold-hooks")), false);
  assert.notEqual(result, 0);
  const stderr = capture();
  const stdout = capture();
  const mismatch = await runCli({
    argv: ["node", "bin", "install", "citation-researcher@1.0.0", "--out", join(cwd, "missing"), "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async (url) => {
      if (url.endsWith(".tgz")) {
        return jsonResponse({ status: 200, body: Buffer.from("other"), headers: { "content-type": "application/gzip" } });
      }
      return jsonResponse({
        status: 200,
        json: {
          name: "citation-researcher",
          version: "1.0.0",
          dist: { integrity, tarball: "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz" }
        }
      });
    },
    stdout,
    stderr
  });
  assert.equal(mismatch, 1);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "integrity mismatch\n");
  assert.equal(existsSync(join(cwd, "missing")), false);
  let fetches = 0;
  const foreignErr = capture();
  const foreign = await runCli({
    argv: ["node", "bin", "install", "citation-researcher@1.0.0", "--out", join(cwd, "foreign"), "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async (url) => {
      fetches += 1;
      assert.equal(url.startsWith("http://127.0.0.1:9/"), true);
      return jsonResponse({
        status: 200,
        json: {
          name: "citation-researcher",
          version: "1.0.0",
          dist: { integrity, tarball: "https://example.com/evil.tgz" }
        }
      });
    },
    stdout: capture(),
    stderr: foreignErr
  });
  assert.equal(foreign, 1);
  assert.equal(fetches, 1);
  assert.equal(foreignErr.text(), "bad version document\n");
  assert.equal(existsSync(join(cwd, "foreign")), false);
});

test("publish uses the auth token and surfaces the server error string", async () => {
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  writeAuth(auth, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" });
  chmodSync(auth, 0o644);
  const stderr = capture();
  const loose = await runCli({
    argv: ["node", "bin", "publish", "--registry", "http://127.0.0.1:9"],
    env: { MANIFOLD_REGISTRY_AUTH: auth },
    cwd,
    scriptDir: cwd,
    fetch: () => { throw new Error("token must not be sent"); },
    stdout: capture(),
    stderr
  });
  assert.equal(loose, 2);
  assert.equal(stderr.text(), "auth file mode\n");
  const httpErr = capture();
  const httpCode = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async () => jsonResponse({ status: 404, json: { error: "package not found" } }),
    stdout: capture(),
    stderr: httpErr
  });
  assert.equal(httpCode, 1);
  assert.equal(httpErr.text(), "package not found\n");
  const timedErr = capture();
  const timed = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async () => { throw Object.assign(new Error("slow"), { name: "TimeoutError" }); },
    stdout: capture(),
    stderr: timedErr
  });
  assert.equal(timed, 1);
  assert.equal(timedErr.text(), "request timed out\n");
});

test("install without a version does not fetch", async () => {
  const stdout = capture();
  const stderr = capture();
  const code = await runCli({
    argv: ["node", "bin", "install", "citation-researcher", "--out", "dest"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: () => { throw new Error("fetch should not be called"); },
    stdout,
    stderr
  });
  assert.equal(code, 2);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "version is required\n");
});
```

Add `createHash` from `node:crypto` to the test imports. The mismatch, foreign-URL, auth-mode, search, view, adduser, and login tests never import `registry/src/pack.js`. The first install test does import it after the URL list is recorded, and a missing `./tarball.js` becomes exit 3 `invalid tarball` rather than a thrown module error.

The first install assertion expects a non-zero code because `gzip-bytes` is not a gzip ustar. The important assertions are the two URLs. Do not change the test to accept `@manifold-hooks-1.0.0.tgz`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "formatListenLine|adduser and login|search and view|dist.tarball|publish uses the auth|without a version" registry/test/cli.test.js`

Expected: FAIL. `runCli` or `formatListenLine` is not exported.

- [ ] **Step 3: Write minimal implementation**

Add `createHash` and `timingSafeEqual` from `node:crypto` to the imports in `registry/src/cli.js`. Add `readdirSync` to the existing `node:fs` import. Append:

```javascript
const REQUEST_TIMEOUT_MS = 30000;

export function formatListenLine(running) {
  return `${JSON.stringify({
    ok: true,
    host: running.host,
    port: running.port,
    url: String(running.url).replace(/\/+$/, "")
  })}\n`;
}

function encodePackageName(name) {
  return name.replaceAll("/", "%2F");
}

async function callFetch(fetchImpl, url, init) {
  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    return { ok: true, response };
  } catch (err) {
    if (err && err.name === "TimeoutError") return failure(1, "request timed out");
    return failure(1, "request failed");
  }
}

async function httpFailure(response) {
  let message = `HTTP ${response.status}`;
  try {
    const body = JSON.parse(await response.text());
    if (body && typeof body === "object" && typeof body.error === "string") message = body.error;
  } catch {
    // Keep HTTP <status> when the body is not the error object.
  }
  return failure(1, message);
}

function resolveDistTarball(registry, tarball) {
  if (typeof tarball !== "string" || tarball.length === 0) return null;
  let base;
  let url;
  try {
    base = new URL(`${registry}/`);
    url = new URL(tarball, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  if (!url.pathname.startsWith("/v1/packages/")) return null;
  return url.href;
}

function acceptableVersionDocument(body, spec) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
  if (body.name !== spec.name || typeof body.version !== "string") return false;
  if (spec.version === "latest") {
    if (!SEMVER.test(body.version)) return false;
  } else if (body.version !== spec.version) return false;
  if (body.dist === null || typeof body.dist !== "object" || Array.isArray(body.dist)) return false;
  if (typeof body.dist.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(body.dist.integrity)) return false;
  const digest = Buffer.from(body.dist.integrity.slice("sha512-".length), "base64");
  if (digest.length !== 64) return false;
  return typeof body.dist.tarball === "string";
}

function integrityMatches(bytes, expected) {
  const actual = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const left = Buffer.from(actual);
  const right = Buffer.from(String(expected));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function adduserCommand(ctx, flags) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: flags.name, password: flags.password })
  });
  if (!call.ok) return call;
  if (call.response.status !== 201) return httpFailure(call.response);
  return { ok: true };
}

async function loginCommand(ctx, flags) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: flags.name, password: flags.password })
  });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad login response");
  }
  if (
    body === null || typeof body !== "object" || Array.isArray(body) ||
    typeof body.token !== "string" || body.token === "" ||
    typeof body.name !== "string" || body.name === "" ||
    body.name !== flags.name
  ) {
    return failure(1, "bad login response");
  }
  const located = authFilePath(ctx.cwd, ctx.env, ctx.scriptDir);
  if (!located.ok) return located;
  return writeAuth(located.file, { registry: resolved.registry, name: flags.name, token: body.token });
}

async function publishCommand(ctx, flags, positionals) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  let token = flags.token;
  if (token === undefined) {
    const located = authFilePath(ctx.cwd, ctx.env, ctx.scriptDir);
    if (!located.ok) return located;
    const auth = readAuth(located.file, resolved.registry);
    if (!auth.ok) return auth;
    token = auth.token;
  }
  const { packDirectory } = await import("./pack.js");
  const packed = packDirectory(resolve(ctx.cwd, positionals[0] ?? "."));
  if (!packed.ok) return packed;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/packages/${encodePackageName(packed.document.name)}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify(packed.document)
  });
  if (!call.ok) return call;
  if (call.response.status !== 201) return httpFailure(call.response);
  return { ok: true };
}

async function searchCommand(ctx, flags, positionals) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/packages?q=${encodeURIComponent(positionals[0])}`, {
    method: "GET"
  });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad search response");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.packages)) {
    return failure(1, "bad search response");
  }
  return { ok: true, stdout: `${JSON.stringify(body)}\n` };
}

async function viewCommand(ctx, flags, positionals) {
  const spec = parsePackageSpec(positionals[0], { versionRequired: false });
  if (!spec.ok) return spec;
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  let path = `/v1/packages/${encodePackageName(spec.name)}`;
  if (spec.version !== undefined) path += `/${encodeURIComponent(spec.version)}`;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}${path}`, { method: "GET" });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad view response");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return failure(1, "bad view response");
  return { ok: true, stdout: `${JSON.stringify(body)}\n` };
}

async function installCommand(ctx, flags, positionals) {
  const spec = parsePackageSpec(positionals[0], { versionRequired: true });
  if (!spec.ok) return spec;
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const outDir = resolve(ctx.cwd, flags.out);
  const outCheck = checkInstallOut(outDir);
  if (!outCheck.ok) return outCheck;
  const docUrl = `${resolved.registry}/v1/packages/${encodePackageName(spec.name)}/${encodeURIComponent(spec.version)}`;
  const docCall = await callFetch(ctx.fetchImpl, docUrl, { method: "GET" });
  if (!docCall.ok) return docCall;
  if (docCall.response.status !== 200) return httpFailure(docCall.response);
  let document;
  try {
    document = await docCall.response.json();
  } catch {
    return failure(1, "bad version document");
  }
  if (!acceptableVersionDocument(document, spec)) return failure(1, "bad version document");
  const tarballUrl = resolveDistTarball(resolved.registry, document.dist.tarball);
  if (!tarballUrl) return failure(1, "bad version document");
  const byteCall = await callFetch(ctx.fetchImpl, tarballUrl, { method: "GET" });
  if (!byteCall.ok) return byteCall;
  if (byteCall.response.status !== 200) return httpFailure(byteCall.response);
  const contentType = byteCall.response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("application/gzip")) return failure(1, `HTTP ${byteCall.response.status}`);
  const gzip = Buffer.from(await byteCall.response.arrayBuffer());
  if (gzip.length > 20 * 1024 * 1024) return failure(3, "tarball exceeds 20 MiB");
  if (!integrityMatches(gzip, document.dist.integrity)) return failure(1, "integrity mismatch");
  let extractTarball;
  try {
    ({ extractTarball } = await import("./pack.js"));
  } catch {
    return failure(3, "invalid tarball");
  }
  return extractTarball(gzip, outDir);
}

function checkInstallOut(outDir) {
  let st;
  try {
    st = lstatSync(outDir);
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true };
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (st.isSymbolicLink()) return failure(2, "out is a symlink");
  if (!st.isDirectory()) return failure(2, "out is not a directory");
  let names;
  try {
    names = readdirSync(outDir);
  } catch {
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (names.length !== 0) return failure(2, "out is not empty");
  return { ok: true };
}

async function serveCommand(ctx, flags, stdout) {
  const data = resolveServeDataDir(ctx.cwd, ctx.env, ctx.scriptDir, flags.data);
  if (!data.ok) return data;
  let listen;
  try {
    ({ listen } = await import("./server.js"));
  } catch {
    return failure(1, "request failed");
  }
  if (typeof listen !== "function") return failure(1, "request failed");
  let running;
  try {
    running = await listen({ dataDir: data.dataDir, host: flags.host, port: flags.port });
  } catch {
    return failure(1, "request failed");
  }
  stdout.write(formatListenLine(running));
  return { ok: true };
}

export async function runCli(options) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const ctx = {
    env: options.env ?? process.env,
    cwd: options.cwd ?? process.cwd(),
    scriptDir: options.scriptDir ?? import.meta.dirname,
    fetchImpl: options.fetch ?? globalThis.fetch
  };
  const parsed = parseArgs(options.argv);
  if (!parsed.ok) {
    stderr.write(`${parsed.message}\n`);
    return parsed.code;
  }
  let result;
  if (parsed.command === "serve") result = await serveCommand(ctx, parsed.flags, stdout);
  else if (parsed.command === "adduser") result = await adduserCommand(ctx, parsed.flags);
  else if (parsed.command === "login") result = await loginCommand(ctx, parsed.flags);
  else if (parsed.command === "publish") result = await publishCommand(ctx, parsed.flags, parsed.positionals);
  else if (parsed.command === "install") result = await installCommand(ctx, parsed.flags, parsed.positionals);
  else if (parsed.command === "search") result = await searchCommand(ctx, parsed.flags, parsed.positionals);
  else result = await viewCommand(ctx, parsed.flags, parsed.positionals);
  if (!result.ok) {
    stderr.write(`${result.message}\n`);
    return result.code;
  }
  if (result.stdout) stdout.write(result.stdout);
  return 0;
}
```

Add `readdirSync` to the `node:fs` import in `registry/src/cli.js`. `checkInstallOut` is the pre-download `--out` check. It is not an export. Its messages match `checkOutDir`: `out is a symlink`, `out is not a directory`, `out is not empty`. `extractTarball` repeats that check before it writes. `publish` imports `./pack.js` only after the auth file is accepted, so a loose auth file does not load it and does not send the token. `install` imports `./pack.js` only after integrity matches, so the mock-fetch URL tests do not need `registry/src/tarball.js`. Do not log `flags.password`, the token, or the `authorization` header. The first install test feeds bytes that are not a gzip ustar, so the result is non-zero after the URL list is recorded. Leave `assert.notEqual(result, 0)` in place. Do not construct `@manifold-hooks-1.0.0.tgz`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/cli.test.js`

Expected: PASS for the mock-fetch tests, including the `dist.tarball` URL assertions, without `registry/src/server.js`. Login must write `registry` as `http://127.0.0.1:9` even though that is not the default registry. Stdout of the failed commands stays empty. A successful `extractTarball` still needs `registry/src/tarball.js`, and the spawn tests in Task 7 cover that path.

- [ ] **Step 5: Commit**

```bash
git add registry/src/cli.js registry/test/cli.test.js
git commit -m "feat: call the registry HTTP API from the CLI"
```

---

### Task 7: Executable and fake registry

**Files:**
- Create: `registry/bin/manifold-registry`
- Modify: `registry/test/cli.test.js`

**Interfaces:**
- Consumes: `runCli` from `registry/src/cli.js`. The bin passes `scriptDir: import.meta.dirname` (the `registry/bin` directory), `process.argv`, `process.env`, `process.cwd()`, and `globalThis.fetch`.
- Produces: an executable whose first line is `#!/usr/bin/env node` and whose mode is `0755`. After `runCli` returns, the process exits with that code, except a successful `serve` (`argv[2] === "serve"` and code `0`), which does not call `process.exit`. The listen socket keeps the process in the foreground.
- The spawn tests do not import `registry/src/server.js` except for the `serve` test, which dynamic-imports it only to decide whether `listen` exists. Every other HTTP test speaks to the fake server below. Search matches a lowercase substring of `name`, `description`, and `keywords`, which is the contract's search rule: `agent` finds `citation-researcher`, and `hooks` finds `@manifold/hooks`. The CLI prints that array unchanged. The fake's version document uses this key order: `name`, `version`, `description`, `author`, `license`, `keywords`, `readme`, `agent`, then `manifest` only when `agent` is true, then `created`, then `dist`. `dist.tarball` is `/v1/packages/<name with / replaced by %2F>/-/<filename>`. `filename` is the segment after the only `/`, or the whole name, then `-${version}.tgz`. `@manifold/hooks` at `1.0.0` is `hooks-1.0.0.tgz`. The bytes served at that path are the decoded publish `dist.tarball`. The fake does not build `@manifold-hooks-1.0.0.tgz`.

- [ ] **Step 1: Write the failing test**

Add `spawn` from `node:child_process`, `createHash` from `node:crypto` if it is not already imported, and `createServer` from `node:http`. Append to `registry/test/cli.test.js`. `tempDir` and `repoRoot` are already in this file.

```javascript
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";

function binPath() {
  return join(repoRoot(), "registry", "bin", "manifold-registry");
}

function spawnEnv(extra = {}) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? tmpdir(),
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    ...extra
  };
}

function runBin(args, { cwd, env } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [binPath(), ...args], {
      cwd: cwd ?? repoRoot(),
      env: spawnEnv(env),
      stdio: ["ignore", "pipe", "pipe"]
    });
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`timed out: ${args.join(" ")}`));
    }, 20000);
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8")
      });
    });
  });
}

function readLine(stream, ms) {
  return new Promise((resolveLine, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("timed out waiting for listen line")), ms);
    function onData(chunk) {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1) {
        clearTimeout(timer);
        stream.off("data", onData);
        resolveLine(buf.slice(0, nl + 1));
      }
    }
    stream.on("data", onData);
  });
}

function tarballFilename(name, version) {
  const base = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
  return `${base}-${version}.tgz`;
}

function encodeName(name) {
  return name.replaceAll("/", "%2F");
}

function tarballPath(name, version) {
  return `/v1/packages/${encodeName(name)}/-/${encodeURIComponent(tarballFilename(name, version))}`;
}

function versionDocument(json) {
  const doc = {
    name: json.name,
    version: json.version,
    description: json.description,
    author: json.author,
    license: json.license,
    keywords: json.keywords,
    readme: json.readme,
    agent: json.agent
  };
  if (json.agent === true) doc.manifest = json.manifest;
  doc.created = "2026-12-14T00:00:00.000Z";
  doc.dist = {
    integrity: json.dist.integrity,
    tarball: tarballPath(json.name, json.version)
  };
  return doc;
}

function latestRow(pkg) {
  const rows = [...pkg.versions.values()];
  rows.sort((left, right) => (left.doc.version < right.doc.version ? 1 : left.doc.version > right.doc.version ? -1 : 0));
  return rows[0];
}

function startFake() {
  const users = new Map();
  const tokens = new Map();
  const packages = new Map();
  const requests = [];
  const server = createServer(async (req, res) => {
    const raw = req.url ?? "/";
    const qIndex = raw.indexOf("?");
    const path = qIndex === -1 ? raw : raw.slice(0, qIndex);
    const query = qIndex === -1 ? "" : raw.slice(qIndex + 1);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({
      method: req.method,
      url: raw,
      hasAuthorization: typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
    });
    const parts = path.split("/").filter((part) => part !== "");
    function send(status, value, type = "application/json; charset=utf-8") {
      const payload = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
      res.writeHead(status, { "content-type": type, "content-length": String(payload.length) });
      res.end(payload);
    }
    try {
      if (req.method === "POST" && path === "/v1/users") {
        const json = JSON.parse(body.toString("utf8"));
        if (users.has(json.name)) return send(409, { error: "user exists" });
        users.set(json.name, json.password);
        return send(201, { name: json.name });
      }
      if (req.method === "POST" && path === "/v1/login") {
        const json = JSON.parse(body.toString("utf8"));
        if (users.get(json.name) !== json.password) return send(401, { error: "invalid login" });
        const token = `${json.name}-${"x".repeat(40)}`.slice(0, 43);
        tokens.set(token, json.name);
        return send(200, { token, name: json.name });
      }
      if (req.method === "PUT" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 3) {
        const name = decodeURIComponent(parts[2]);
        const header = req.headers.authorization ?? "";
        const user = tokens.get(header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "");
        if (!user) return send(401, { error: "authentication required" });
        const json = JSON.parse(body.toString("utf8"));
        if (json.name !== name) return send(400, { error: "name mismatch" });
        const gzip = Buffer.from(json.dist.tarball, "base64");
        const actual = `sha512-${createHash("sha512").update(gzip).digest("base64")}`;
        if (actual !== json.dist.integrity) return send(400, { error: "integrity mismatch" });
        let pkg = packages.get(name);
        if (!pkg) {
          pkg = { owner: user, versions: new Map(), updated: "2026-12-14T00:00:00.000Z" };
          packages.set(name, pkg);
        }
        if (pkg.owner !== user) return send(403, { error: "not the owner" });
        if (pkg.versions.has(json.version)) return send(409, { error: "version exists" });
        const doc = versionDocument(json);
        pkg.versions.set(json.version, { doc, gzip });
        return send(201, doc);
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 2) {
        const q = (new URLSearchParams(query).get("q") ?? "").toLowerCase();
        const list = [];
        for (const [name, pkg] of packages) {
          const doc = latestRow(pkg).doc;
          const hay = [name, doc.description, ...(doc.keywords ?? [])].join("\n").toLowerCase();
          if (q !== "" && !hay.includes(q)) continue;
          list.push({
            name,
            description: doc.description,
            version: doc.version,
            keywords: doc.keywords,
            updated: pkg.updated
          });
        }
        return send(200, { packages: list });
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 3) {
        const name = decodeURIComponent(parts[2]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "package not found" });
        const doc = latestRow(pkg).doc;
        return send(200, { name, latest: doc.version, versions: [...pkg.versions.keys()], document: doc });
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 4 && parts[3] !== "-") {
        const name = decodeURIComponent(parts[2]);
        const version = decodeURIComponent(parts[3]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "package not found" });
        const key = version === "latest" ? latestRow(pkg).doc.version : version;
        const row = pkg.versions.get(key);
        if (!row) return send(404, { error: "version not found" });
        return send(200, row.doc);
      }
      if (req.method === "GET" && parts.length === 5 && parts[3] === "-") {
        const name = decodeURIComponent(parts[2]);
        const filename = decodeURIComponent(parts[4]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "tarball not found" });
        for (const row of pkg.versions.values()) {
          if (tarballFilename(name, row.doc.version) === filename) {
            return send(200, row.gzip, "application/gzip");
          }
        }
        return send(404, { error: "tarball not found" });
      }
      return send(404, { error: "not found" });
    } catch {
      return send(400, { error: "invalid json" });
    }
  });
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolveListen({
        url: `http://127.0.0.1:${port}`,
        requests,
        close() {
          return new Promise((done) => server.close(() => done()));
        }
      });
    });
  });
}

test("the bin is an executable node script", () => {
  const text = readFileSync(binPath(), "utf8");
  assert.equal(text.startsWith("#!/usr/bin/env node\n"), true);
  assert.equal(lstatSync(binPath()).mode & 0o111, 0o111);
});

test("argv failures exit 2 with empty stdout", async () => {
  const cwd = tempDir();
  const cases = [
    [],
    ["nope"],
    ["serve", "--port=4873"],
    ["install", "citation-researcher", "--out", join(cwd, "out")],
    ["install", "@manifold/hooks", "--out", join(cwd, "out")]
  ];
  for (const args of cases) {
    const result = await runBin(args, { cwd });
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.equal(result.stderr.endsWith("\n"), true);
    assert.equal(result.stderr.slice(0, -1).includes("\n"), false);
  }
});

test("publish, search, view, and install against the fake registry", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const repo = repoRoot();
  try {
    const env = { MANIFOLD_REGISTRY_AUTH: auth };
    const added = await runBin(
      ["adduser", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(added.code, 0);
    assert.equal(added.stdout, "");
    assert.equal(added.stderr, "");
    const logged = await runBin(
      ["login", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(logged.code, 0);
    assert.equal(logged.stdout, "");
    assert.equal(logged.stderr.includes("secret"), false);
    assert.equal(lstatSync(auth).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(auth, "utf8")).registry, fake.url);
    const agent = await runBin(
      ["publish", join(repo, "citation-researcher"), "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(agent.code, 0, agent.stderr);
    assert.equal(agent.stdout, "");
    const hooks = await runBin(["publish", join(repo, "hooks"), "--registry", fake.url], { cwd, env });
    assert.equal(hooks.code, 0, hooks.stderr);
    assert.equal(hooks.stdout, "");
    const putUrls = fake.requests.filter((request) => request.method === "PUT").map((request) => request.url);
    assert.equal(putUrls.includes("/v1/packages/citation-researcher"), true);
    assert.equal(putUrls.includes("/v1/packages/@manifold%2Fhooks"), true);
    assert.equal(putUrls.some((url) => url.includes("%40manifold")), false);
    assert.equal(fake.requests.filter((request) => request.method === "PUT").every((request) => request.hasAuthorization), true);
    const found = await runBin(["search", "agent", "--registry", fake.url], { cwd, env });
    assert.equal(found.code, 0, found.stderr);
    const agentNames = JSON.parse(found.stdout).packages.map((item) => item.name);
    assert.equal(agentNames.includes("citation-researcher"), true);
    const hooksFound = await runBin(["search", "hooks", "--registry", fake.url], { cwd, env });
    assert.equal(hooksFound.code, 0, hooksFound.stderr);
    const hooksNames = JSON.parse(hooksFound.stdout).packages.map((item) => item.name);
    assert.equal(hooksNames.includes("@manifold/hooks"), true);
    const viewed = await runBin(["view", "@manifold/hooks@1.0.0", "--registry", fake.url], { cwd, env });
    assert.equal(viewed.code, 0, viewed.stderr);
    const hooksDoc = JSON.parse(viewed.stdout);
    assert.equal(hooksDoc.name, "@manifold/hooks");
    assert.equal(hooksDoc.dist.tarball, "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
    assert.equal("manifest" in hooksDoc, false);
    const out = join(cwd, "installed");
    const installed = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(installed.code, 0, installed.stderr);
    assert.equal(installed.stdout, "");
    assert.deepEqual(
      readFileSync(join(out, "manifest.json")),
      readFileSync(join(repo, "citation-researcher", "manifest.json"))
    );
    const hooksOut = join(cwd, "hooks-out");
    const hooksInstall = await runBin(
      ["install", "@manifold/hooks@1.0.0", "--out", hooksOut, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(hooksInstall.code, 0, hooksInstall.stderr);
    const downloads = fake.requests.filter((request) => request.method === "GET" && request.url.includes("/-/"));
    assert.equal(downloads.some((request) => request.url === "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz"), true);
    assert.equal(downloads.some((request) => request.url.includes("@manifold-hooks") || request.url.includes("%40manifold-hooks")), false);
    const again = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(again.code, 2);
    assert.equal(again.stdout, "");
    assert.equal(again.stderr, "out is not empty\n");
    const repeat = await runBin(
      ["publish", join(repo, "citation-researcher"), "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(repeat.code, 1);
    assert.equal(repeat.stdout, "");
    assert.equal(repeat.stderr, "version exists\n");
    const bob = await runBin(
      ["adduser", "--name", "bob", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(bob.code, 0);
    assert.equal((await runBin(
      ["login", "--name", "bob", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    )).code, 0);
    const next = tempDir();
    writeFileSync(join(next, "manifest.json"), JSON.stringify({
      name: "citation-researcher",
      version: "1.0.1",
      description: "Answer a question with citation-backed findings.",
      author: "manifold",
      license: "MIT"
    }));
    const owned = await runBin(["publish", next, "--registry", fake.url], { cwd, env });
    assert.equal(owned.code, 1);
    assert.equal(owned.stdout, "");
    assert.equal(owned.stderr, "not the owner\n");
    assert.equal(owned.stderr.includes("secret"), false);
  } finally {
    await fake.close();
  }
});

test("publish --token does not read the auth file", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const dir = tempDir();
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    license: "MIT"
  }));
  try {
    assert.equal((await runBin(
      ["adduser", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd }
    )).code, 0);
    assert.equal((await runBin(
      ["login", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env: { MANIFOLD_REGISTRY_AUTH: auth } }
    )).code, 0);
    const token = JSON.parse(readFileSync(auth, "utf8")).token;
    rmSync(auth);
    const published = await runBin(
      ["publish", dir, "--registry", fake.url, "--token", token],
      { cwd }
    );
    assert.equal(published.code, 0, published.stderr);
    assert.equal(published.stdout, "");
    assert.equal(existsSync(auth), false);
  } finally {
    await fake.close();
  }
});

test("a loose auth file is not sent", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  try {
    writeFileSync(auth, `${JSON.stringify({ registry: fake.url, name: "alice", token: "tok" }, null, 2)}\n`, { mode: 0o644 });
    chmodSync(auth, 0o644);
    const result = await runBin(["publish", cwd, "--registry", fake.url], {
      cwd,
      env: { MANIFOLD_REGISTRY_AUTH: auth }
    });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "auth file mode\n");
    assert.equal(fake.requests.some((request) => request.method === "PUT"), false);
  } finally {
    await fake.close();
  }
});

test("install rejects an integrity mismatch and leaves --out missing", async () => {
  const integrity = `sha512-${createHash("sha512").update("other").digest("base64")}`;
  const server = createServer((req, res) => {
    if ((req.url ?? "").endsWith("/1.0.0")) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        name: "citation-researcher",
        version: "1.0.0",
        dist: {
          integrity,
          tarball: "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz"
        }
      }));
      return;
    }
    res.writeHead(200, { "content-type": "application/gzip" });
    res.end(Buffer.from("not-those-bytes"));
  });
  const url = await new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => resolveListen(`http://127.0.0.1:${server.address().port}`));
  });
  const cwd = tempDir();
  const out = join(cwd, "out");
  try {
    const result = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", url],
      { cwd }
    );
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "integrity mismatch\n");
    assert.equal(existsSync(out), false);
  } finally {
    await new Promise((done) => server.close(() => done()));
  }
});

test("serve prints the listen line when server.js exports listen", async (t) => {
  let serverMod;
  try {
    serverMod = await import("../src/server.js");
  } catch {
    t.skip("registry/src/server.js is not implemented yet");
    return;
  }
  if (typeof serverMod.listen !== "function") {
    t.skip("listen is not exported yet");
    return;
  }
  const data = tempDir();
  const child = spawn(process.execPath, [binPath(), "serve", "--data", data, "--host", "127.0.0.1", "--port", "0"], {
    env: spawnEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    const line = await readLine(child.stdout, 5000);
    const parsed = JSON.parse(line);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.host, "127.0.0.1");
    assert.equal(parsed.url, `http://127.0.0.1:${parsed.port}`);
    const response = await fetch(`${parsed.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "alice", password: "test-password" })
    });
    assert.equal(response.status, 201);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolveClose) => child.on("close", resolveClose));
  }
});
```

Keep a single import for each module. `createHash` may already be imported from Task 6; do not import it twice.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "the bin is an executable" registry/test/cli.test.js`

Expected: FAIL because `registry/bin/manifold-registry` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `registry/bin/manifold-registry`:

```javascript
#!/usr/bin/env node
import { runCli } from "../src/cli.js";

const code = await runCli({
  argv: process.argv,
  env: process.env,
  cwd: process.cwd(),
  scriptDir: import.meta.dirname,
  fetch: globalThis.fetch,
  stdout: process.stdout,
  stderr: process.stderr
});

if (process.argv[2] !== "serve" || code !== 0) {
  process.exit(code);
}
```

Then:

```bash
chmod 0755 registry/bin/manifold-registry
```

Do not create `registry/package.json`. Do not create `registry/lib/`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test registry/test/cli.test.js`

Expected: PASS. `serve` is skipped when `registry/src/server.js` cannot be imported, and it is exercised when `listen` is exported. The publish and install cases need `registry/src/tarball.js` from Task 4. The fake registry binds `127.0.0.1` on port `0` only. No test writes `registry/data/`.

Run: `node --test registry/test/pack.test.js`

Expected: PASS, still with no listening socket.

- [ ] **Step 5: Commit**

```bash
chmod 0755 registry/bin/manifold-registry
git add registry/bin/manifold-registry registry/test/cli.test.js
git commit -m "feat: add the manifold-registry executable"
```

---
