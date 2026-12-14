# Bootloader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement `manifold-bootloader` so it validates both specimen manifests and stages `bootloader/dist/<name>/` for the citations manifest, copying each local tool's parent directory and `fixtures/`, with the model command defaulted in the wrapper and the image.

**Architecture:** `bootloader/bin/manifold-bootloader` is the only parser of `process.argv`. `bootloader/lib/bootloader.js` validates with Ajv, rejects features v1 does not build, and copies the harness, the hooks package, tool directories, and fixtures into the dist directory before writing the wrapper, Dockerfile, and build record. The suite passes `--runtime` and `--hooks` to trees under `bootloader/test/fixtures`, so it does not need `runtime/` or `hooks/` to be finished.

**Tech Stack:** Node.js `>=22`, plain JavaScript ESM, Ajv `8.20.0` (`ajv/dist/2020.js`, Draft 2020-12, `{ strict: false, allErrors: true }`), `node --test`. Image base `node:22-bookworm-slim`. No TypeScript and no compile step.

## Global Constraints

- `docs/swarm/01-contract.md` wins over `docs/research/bootloader.md`. Do not edit `spec/`. Do not create `citation-researcher/manifest.json` or a `wikipedia-research` tool. The suite's runnable manifest is `bootloader/test/fixtures/agent/manifest.json`, and its only tool id is `citations` with `usage` `./tools/citations/README.md`.
- Plain JavaScript, ESM, Node `>=22`. Install with `npm install --prefix bootloader`. Tests are `node --test`. Tests do not open a network connection and do not call a model provider.
- Package `@manifold/bootloader`, private, version `1.0.0`, `"type": "module"`, engines `node >= 22`, one dependency `ajv` at `8.20.0`. Bin `manifold-bootloader` points at `./bin/manifold-bootloader`. That file starts with `#!/usr/bin/env node` and is mode `0755`. Tests invoke it with `process.execPath`.
- CLI, from the repo root:

```text
node bootloader/bin/manifold-bootloader validate --manifest <file> [--schema <file>] [--repo <dir>]
node bootloader/bin/manifold-bootloader build --manifest <file> [--schema <file>] [--repo <dir>] [--runtime <dir>] [--hooks <dir>] [--out <dir>] [--tag <name>] [--engine auto|docker|podman|dir]
```

- Flags: `--manifest` both, required. `--schema` both, default `<repo>/spec/schema/manifest.schema.json`. `--repo` both, default discovered. `--runtime` build, default `<repo>/runtime`. `--hooks` build, default `<repo>/hooks`. `--out` build, default `<repo>/bootloader/dist/<manifest.name>`. `--tag` build, default `<manifest.name>:<manifest.version>` with `+` replaced by `-`. `--engine` build, default `auto`. No positional arguments. A repeated flag keeps its last value. Unknown flags, a missing `--manifest`, a missing subcommand, and an `--engine` value outside `auto|docker|podman|dir` exit 2. Paths resolve from the process cwd. `--runtime` and `--hooks` replace those two directories only. They do not change the schema path.
- Repo discovery, in order: `--repo` when passed (the directory must contain `spec/schema/manifest.schema.json`); else walk upward from `process.cwd()` for that file; else walk upward from the directory of the `manifold-bootloader` script; else exit 2.
- Exit codes: `0` validate passed, or build wrote the dist directory (and tagged an image when the selected engine is `docker` or `podman`). `1` schema validation failed, `input` or `output` failed the Draft 2020-12 meta-schema, or a set hook `integrity` does not match the local digest. `2` bad arguments, unreadable path, invalid JSON, repo root not found, or a `usage` / `./` prompt path escapes the manifest directory. `3` a required local file is missing or the hooks package identity is wrong. `4` the manifest is schema-valid and uses a feature v1 does not build. `5` `--engine docker` or `--engine podman` was asked for and that engine is missing, its `info` command fails, or the image build failed. The dist directory is already written. Stdout is empty.
- `validate` uses only 0, 1, and 2. Schema errors go to stderr, one per line: `<instancePath>: <message>`. Success writes no stdout. Exits 1–4 happen before `--out` is replaced. Exit 0 is the only code that prints stdout JSON. Diagnostics go to stderr. Successful build stdout is one compact JSON object and a newline:

```json
{"ok":true,"name":"<name>","version":"<version>","out":"<absolute out>","cwd":"<absolute out>","command":["<absolute out>/bin/manifold","--manifest","manifest.json"],"image":null,"engine":"dir","env":{}}
```

- `env` is `{"MANIFOLD_MODEL_CMD":"<absolute out>/fixtures/fake-model"}` when `fixtures/fake-model` was copied. Otherwise `env` is `{}`. `cwd` is the directory the harness sees. `command` is the local command. When an image was tagged, `image` is the tag and `engine` is `docker` or `podman`. When the engine is `dir`, `image` is null.
- The only build directory is `bootloader/dist/<manifest.name>/`. There is no `citation-researcher/build/`. The image tag for the runnable manifest is `citation-researcher:1.0.0`.
- Schema validation uses Ajv Draft 2020-12 against `spec/schema/manifest.schema.json`. Construct Ajv from `ajv/dist/2020.js` with `{ strict: false, allErrors: true }`. Also validate `input` and `output`, when present, with `ajv.validateSchema`. Prefix those instance paths with `/input` or `/output`. `validate` accepts both files in `spec/example/`. `build` of either exits 4.
- From the manifest directory, `build` copies `manifest.json` byte for byte, the parent directory of each local tool `usage` file, and `fixtures/` when that directory exists. It does not copy `test/` or the project `README.md`. It does not rewrite `$schema` and it does not insert an omitted `runtime`.
- The harness file that must exist is `runtime/bin/manifold`. The bootloader does not compile it and does not run `npm install` inside it. If `runtime/package.json` has a non-empty `dependencies` or `optionalDependencies` object and `runtime/node_modules` is missing, `build` exits 3 with stderr `runtime/node_modules not found`. A missing `runtime/bin/manifold` exits 3 with stderr `runtime/bin/manifold not found`. The runtime copy includes `node_modules` and excludes every directory named `.git`, and the copy of `runtime/bin/manifold` is mode `0755`.
- An omitted `runtime` uses the `--runtime` directory (default `<repo>/runtime`). A git pin is accepted only when `source.forge` is `github`, `source.repo` is `manifold/runtime`, `source.host` is omitted or `github.com`, `command` is `manifold`, and `args` is exactly `["--manifest", "manifest.json"]`. `ref` is not compared. `runtime.kind` is `default` when `runtime` is omitted and `local-git` when that pin is used. Any other runtime exits 4.
- Hooks: every hook package must be `ecosystem` `npm`, `name` `@manifold/hooks`, `version` `1.0.0`. Any other package exits 4. A manifest with no hooks does not read the hooks directory. Otherwise `<hooks>/package.json` must parse and say `"name": "@manifold/hooks"` and `"version": "1.0.0"`; otherwise exit 3. Non-empty `dependencies` or `optionalDependencies` exit 4. Copy the tree once to `node_modules/@manifold/hooks`, excluding directories named `node_modules` or `.git`.
- `build` exits 4 when `prompt` starts with `../`, `agents` has any entry, `config` has any entry, `model.providerTools` is a non-empty array, or a tool has `type`, `package`, `source`, or `protocol`. A `prompt` that starts with `./` is copied as that file. A local `usage` file must stay inside the manifest directory. A missing usage file exits 3. An escaping path exits 2.
- Digest of the hooks tree after those exclusions: collect regular files, sort relative POSIX paths by UTF-8 byte order, SHA-256 the concatenation of UTF-8 path, `0x00`, raw bytes, `0x00` for each file. `integrity` is `sha256-` plus standard base64. A hook `integrity` that differs exits 1 before `--out` is replaced. A matching value is stored unchanged. When every hook omits `integrity`, store the computed digest. `packages` is `[]` when no hooks are pinned. `resolved` is `file:hooks`.
- `build-info.json` is pretty-printed with two spaces and a trailing newline:

```json
{
  "bootloader": "1.0.0",
  "name": "<manifest.name>",
  "version": "<manifest.version>",
  "runtime": {
    "kind": "default",
    "path": "<absolute runtime dir>",
    "command": "manifold",
    "args": ["--manifest", "manifest.json"]
  },
  "packages": [],
  "tools": [],
  "engine": "dir"
}
```

- `bin/manifold` is mode `0755` and is this wrapper. Before `exec`, if `MANIFOLD_MODEL_CMD` is unset or empty and `$ROOT/fixtures/fake-model` exists, the wrapper exports `MANIFOLD_MODEL_CMD` to that absolute path:

```sh
#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
if [ -d "$ROOT/node_modules" ]; then
  NODE_PATH="$ROOT/node_modules${NODE_PATH:+:$NODE_PATH}"
  export NODE_PATH
fi
if [ -z "${MANIFOLD_MODEL_CMD:-}" ] && [ -f "$ROOT/fixtures/fake-model" ]; then
  MANIFOLD_MODEL_CMD="$ROOT/fixtures/fake-model"
  export MANIFOLD_MODEL_CMD
fi
exec "$ROOT/runtime/bin/manifold" "$@"
```

- Dockerfile lines, in this order. Omit `COPY node_modules`, `COPY tools`, and `COPY fixtures` when that directory was not written. Always emit `ENV NODE_PATH=/app/node_modules`. When `fixtures/fake-model` exists, also emit `ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model` immediately after `ENV NODE_PATH`:

```dockerfile
FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
COPY node_modules /app/node_modules
COPY tools /app/tools
COPY fixtures /app/fixtures
ENV NODE_PATH=/app/node_modules
ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
```

- `--engine auto`: `docker` on `PATH` and `docker info` exits 0, else `podman` on `PATH` and `podman info` exits 0, else `dir`. `--engine dir` never calls an engine. Image command, with cwd `<out>`: `docker build -t <tag> -f Dockerfile .` or the same with `podman`. The suite must not run that command against a real daemon.
- Library exports used across tasks: `parseArgs(argv)`, `findRepo(startDir)`, `imageTag(name, version)`, `validateManifest(manifest, schema)`, `assertBuildable(manifest)`, `localDigest(dir)`, `stage(options)`, `selectEngine(requested, env)`, `buildImage({ engine, outDir, tag, env })`, `wrapperScript()`, `dockerfile(flags)`. `stage` options are `{ manifestPath, schemaPath, repo, runtimeDir, hooksDir, outDir, tag, engine }`. On success `stage` returns `{ ok: true, buildInfo, env, hasTools, hasFixtures, hasFakeModel, hasNodeModules }`. Failures return `{ ok: false, code, message }` and do not replace `outDir`.

## File map

- `bootloader/package.json` — package manifest and the `manifold-bootloader` bin.
- `bootloader/bin/manifold-bootloader` — argv, repo discovery, exit codes, stdout JSON.
- `bootloader/lib/bootloader.js` — validation, staging, wrapper, Dockerfile, engine selection.
- `bootloader/test/cli.test.js` — arguments and `findRepo`.
- `bootloader/test/validate.test.js` — Ajv validate, including `spec/example/manifest.json`.
- `bootloader/test/buildable.test.js` — exit 4, including `build` of `spec/example/manifest.json`.
- `bootloader/test/stage.test.js` — copy, digest, and fixture `--runtime` / `--hooks`.
- `bootloader/test/layout.test.js` — wrapper, Dockerfile, and `env`.
- `bootloader/test/engine.test.js` — engine selection without a running daemon.
- `bootloader/test/fixtures/runtime-ok/` — harness stand-in.
- `bootloader/test/fixtures/hooks-ok/` — `@manifold/hooks@1.0.0` stand-in.
- `bootloader/test/fixtures/agent/` — citations manifest, tool directory, and fixtures.

---

### Task 1: CLI arguments and repo discovery

**Files:**
- Create: `bootloader/package.json`
- Create: `bootloader/bin/manifold-bootloader`
- Create: `bootloader/lib/bootloader.js`
- Test: `bootloader/test/cli.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `parseArgs(argv) -> { ok: true, command: "validate"|"build", flags: Record<string, string> } | { ok: false, code: 2, message: string }`. `findRepo(startDir) -> string | null`. `imageTag(name, version) -> string` (`+` replaced by `-`).

- [ ] **Step 1: Write the failing test**

Create `bootloader/test/cli.test.js`:

```js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findRepo, imageTag, parseArgs } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

test("missing subcommand exits 2", () => {
  const result = run([]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "missing subcommand\n");
});

test("missing --manifest exits 2", () => {
  const result = run(["validate"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "--manifest is required\n");
});

test("unknown flag exits 2", () => {
  const result = run(["validate", "--manifest", "manifest.json", "--nope", "1"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "unknown flag --nope\n");
});

test("validate rejects --runtime", () => {
  const result = run(["validate", "--manifest", "manifest.json", "--runtime", "runtime"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "unknown flag --runtime\n");
});

test("positional argument exits 2", () => {
  const result = run(["validate", "manifest.json"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "positional arguments are not accepted\n");
});

test("invalid --engine exits 2", () => {
  const result = run(["build", "--manifest", "manifest.json", "--engine", "kvm"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "invalid --engine\n");
});

test("--repo without the schema exits 2", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-repo-"));
  const result = run(["validate", "--manifest", "manifest.json", "--repo", empty]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "repo root not found\n");
});

test("findRepo walks upward and returns null outside a repo", () => {
  assert.equal(findRepo(path.join(repo, "bootloader", "test")), repo);
  assert.equal(findRepo(repo), repo);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  assert.equal(findRepo(outside), null);
});

test("imageTag replaces + with -", () => {
  assert.equal(imageTag("citation-researcher", "1.0.0"), "citation-researcher:1.0.0");
  assert.equal(imageTag("citation-researcher", "1.0.0+build.1"), "citation-researcher:1.0.0-build.1");
});

test("parseArgs keeps build flags", () => {
  const parsed = parseArgs([
    "node",
    "manifold-bootloader",
    "build",
    "--manifest",
    "manifest.json",
    "--engine",
    "dir",
    "--runtime",
    "rt",
    "--hooks",
    "hk",
    "--out",
    "out",
    "--tag",
    "citation-researcher:1.0.0",
    "--schema",
    "schema.json",
    "--repo",
    "repo",
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "build");
  assert.deepEqual(parsed.flags, {
    manifest: "manifest.json",
    engine: "dir",
    runtime: "rt",
    hooks: "hk",
    out: "out",
    tag: "citation-researcher:1.0.0",
    schema: "schema.json",
    repo: "repo",
  });
});

test("a repeated flag keeps the last value", () => {
  const parsed = parseArgs([
    "node",
    "manifold-bootloader",
    "build",
    "--manifest",
    "first.json",
    "--manifest",
    "second.json",
    "--runtime",
    "one",
    "--runtime",
    "two",
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.flags.manifest, "second.json");
  assert.equal(parsed.flags.runtime, "two");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/cli.test.js`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `bootloader/lib/bootloader.js`.

- [ ] **Step 3: Write the implementation**

Create `bootloader/package.json`:

```json
{
  "name": "@manifold/bootloader",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "bin": {
    "manifold-bootloader": "./bin/manifold-bootloader"
  },
  "dependencies": {
    "ajv": "8.20.0"
  }
}
```

Create `bootloader/lib/bootloader.js`:

```js
import fs from "node:fs";
import path from "node:path";

const VALIDATE_FLAGS = new Set(["manifest", "schema", "repo"]);
const BUILD_FLAGS = new Set([
  "manifest",
  "schema",
  "repo",
  "runtime",
  "hooks",
  "out",
  "tag",
  "engine",
]);

export function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0];
  if (command !== "validate" && command !== "build") {
    return { ok: false, code: 2, message: "missing subcommand" };
  }
  const flags = {};
  const allowed = command === "validate" ? VALIDATE_FLAGS : BUILD_FLAGS;
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--") || token === "--") {
      return { ok: false, code: 2, message: "positional arguments are not accepted" };
    }
    const key = token.slice(2);
    if (!allowed.has(key)) {
      return { ok: false, code: 2, message: `unknown flag --${key}` };
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { ok: false, code: 2, message: `missing value for --${key}` };
    }
    flags[key] = value;
    i += 1;
  }
  if (!flags.manifest) return { ok: false, code: 2, message: "--manifest is required" };
  if (flags.engine !== undefined && !["auto", "docker", "podman", "dir"].includes(flags.engine)) {
    return { ok: false, code: 2, message: "invalid --engine" };
  }
  return { ok: true, command, flags };
}

export function findRepo(startDir) {
  let dir = path.resolve(startDir);
  const root = path.parse(dir).root;
  for (;;) {
    if (fs.existsSync(path.join(dir, "spec", "schema", "manifest.schema.json"))) return dir;
    if (dir === root) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function imageTag(name, version) {
  return `${name}:${version.replaceAll("+", "-")}`;
}
```

Create `bootloader/bin/manifold-bootloader`:

```js
#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findRepo, parseArgs } from "../lib/bootloader.js";

function fail(code, message) {
  if (message) process.stderr.write(`${message}\n`);
  process.exit(code);
}

const parsed = parseArgs(process.argv);
if (!parsed.ok) fail(parsed.code, parsed.message);

const schemaRel = path.join("spec", "schema", "manifest.schema.json");
let repo;
if (parsed.flags.repo) {
  repo = path.resolve(process.cwd(), parsed.flags.repo);
  if (!fs.existsSync(path.join(repo, schemaRel))) fail(2, "repo root not found");
} else {
  repo = findRepo(process.cwd()) ?? findRepo(path.dirname(fileURLToPath(import.meta.url)));
  if (!repo) fail(2, "repo root not found");
}

fail(2, parsed.command === "validate" ? "validate is not wired" : "build is not wired");
```

```bash
chmod 755 bootloader/bin/manifold-bootloader
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/cli.test.js`

Expected: PASS

---

### Task 2: Schema validation

**Files:**
- Modify: `bootloader/lib/bootloader.js`
- Modify: `bootloader/bin/manifold-bootloader`
- Test: `bootloader/test/validate.test.js`

**Interfaces:**
- Consumes: `parseArgs`, `findRepo` from Task 1.
- Produces: `readJsonFile(file) -> { ok: true, bytes: Buffer, value: any } | { ok: false, code: 2, message: string }`. `validateManifest(manifest, schema) -> { ok: true } | { ok: false, errors: [{ instancePath: string, message: string }] }`. `resolveRepo(flags) -> { ok: true, repo: string } | { ok: false, code: 2, message: string }` implemented in the CLI.

- [ ] **Step 1: Write the failing test**

Create `bootloader/test/validate.test.js`:

```js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const specimen = path.join(repo, "spec/example/manifest.json");
const specimenFull = path.join(repo, "spec/example/manifest.full.json");
const schemaPath = path.join(repo, "spec/schema/manifest.schema.json");

function run(args, cwd = repo) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
  });
}

test("validate spec/example/manifest.json", () => {
  const result = run(["validate", "--manifest", specimen]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

test("validate spec/example/manifest.full.json", () => {
  const result = run(["validate", "--manifest", specimenFull]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

test("validateManifest accepts spec/example/manifest.json", () => {
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(specimen, "utf8"));
  assert.deepEqual(validateManifest(manifest, schema), { ok: true });
});

test("missing name exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object" },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^: must have required property 'name'$/m);
});

test("output required string exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object", required: "answer" },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^\/output\/required: must be array$/m);
});

test("output that fails the Draft 2020-12 meta-schema exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object", minLength: true },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^\/output\/minLength: must be integer$/m);
});

test("invalid JSON exits 2", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, "{");
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `invalid JSON: ${file}\n`);
});

test("unreadable manifest exits 2", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "missing.json");
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `unreadable path: ${file}\n`);
});

test("repo discovery walks up from the CLI when cwd has no schema", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-"));
  const result = run(["validate", "--manifest", specimen], outside);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});

test("validate from a nested cwd finds the repo", () => {
  const result = run(["validate", "--manifest", specimen], path.join(repo, "bootloader"));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/validate.test.js`

Expected: FAIL with `does not provide an export named 'validateManifest'`.

- [ ] **Step 3: Write the implementation**

```bash
npm install --prefix bootloader
```

Add these exports to `bootloader/lib/bootloader.js`. Keep `parseArgs`, `findRepo`, and `imageTag`.

```js
import Ajv from "ajv/dist/2020.js";

export function readJsonFile(file) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return { ok: false, code: 2, message: `unreadable path: ${file}` };
  }
  try {
    return { ok: true, bytes, value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    return { ok: false, code: 2, message: `invalid JSON: ${file}` };
  }
}

export function validateManifest(manifest, schema) {
  const ajv = new Ajv({ strict: false, allErrors: true });
  const validate = ajv.compile(schema);
  const errors = [];
  if (!validate(manifest)) {
    for (const err of validate.errors ?? []) {
      errors.push({ instancePath: err.instancePath, message: err.message });
    }
  }
  if (manifest && typeof manifest === "object") {
    for (const key of ["input", "output"]) {
      const candidate = manifest[key];
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
      const metaOk = ajv.validateSchema(candidate);
      if (!metaOk) {
        for (const err of ajv.errors ?? []) {
          errors.push({
            instancePath: `/${key}${err.instancePath ?? ""}`,
            message: err.message,
          });
        }
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true };
}
```

Replace `bootloader/bin/manifold-bootloader` with:

```js
#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findRepo, parseArgs, readJsonFile, validateManifest } from "../lib/bootloader.js";

function fail(code, message) {
  if (message) process.stderr.write(`${message}\n`);
  process.exit(code);
}

function resolveRepo(flags) {
  const schemaRel = path.join("spec", "schema", "manifest.schema.json");
  if (flags.repo) {
    const repo = path.resolve(process.cwd(), flags.repo);
    if (!fs.existsSync(path.join(repo, schemaRel))) {
      return { ok: false, code: 2, message: "repo root not found" };
    }
    return { ok: true, repo };
  }
  const repo = findRepo(process.cwd()) ?? findRepo(path.dirname(fileURLToPath(import.meta.url)));
  if (!repo) return { ok: false, code: 2, message: "repo root not found" };
  return { ok: true, repo };
}

const parsed = parseArgs(process.argv);
if (!parsed.ok) fail(parsed.code, parsed.message);

const located = resolveRepo(parsed.flags);
if (!located.ok) fail(located.code, located.message);

const manifestPath = path.resolve(process.cwd(), parsed.flags.manifest);
const schemaPath = path.resolve(
  process.cwd(),
  parsed.flags.schema ?? path.join(located.repo, "spec", "schema", "manifest.schema.json"),
);
const manifestFile = readJsonFile(manifestPath);
if (!manifestFile.ok) fail(manifestFile.code, manifestFile.message);
const schemaFile = readJsonFile(schemaPath);
if (!schemaFile.ok) fail(schemaFile.code, schemaFile.message);

const validated = validateManifest(manifestFile.value, schemaFile.value);
if (!validated.ok) {
  for (const err of validated.errors) {
    process.stderr.write(`${err.instancePath}: ${err.message}\n`);
  }
  process.exit(1);
}

if (parsed.command === "validate") process.exit(0);
fail(2, "build is not wired");
```

```bash
chmod 755 bootloader/bin/manifold-bootloader
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/validate.test.js`

Expected: PASS

---

### Task 3: Reject manifests v1 does not build

**Files:**
- Modify: `bootloader/lib/bootloader.js`
- Modify: `bootloader/bin/manifold-bootloader`
- Test: `bootloader/test/buildable.test.js`

**Interfaces:**
- Consumes: `validateManifest`, `readJsonFile`, `parseArgs`, `findRepo`.
- Produces: `assertBuildable(manifest) -> { ok: true } | { ok: false, code: 4, message: string }`. Internal `isGitStandIn(runtime) -> boolean`. Exit 4 stderr is the `message` plus a newline. `build` validates before `assertBuildable` and does not replace `--out` on exits 1–4.

- [ ] **Step 1: Write the failing test**

Create `bootloader/test/buildable.test.js`:

```js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertBuildable } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const specimen = path.join(repo, "spec/example/manifest.json");
const specimenFull = path.join(repo, "spec/example/manifest.full.json");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function baseManifest() {
  return {
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question. Use tools. Return only the output schema.",
    input: {
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: { question: { type: "string", minLength: 1 } },
    },
    output: {
      type: "object",
      additionalProperties: false,
      required: ["answer", "citations"],
      properties: {
        answer: { type: "string", minLength: 1 },
        citations: { type: "array", items: { type: "string", minLength: 1 } },
      },
    },
    tools: {
      citations: {
        description: "Search local fixture files and return citation paths a person can open.",
        usage: "./tools/citations/README.md",
        progress: "query",
      },
    },
  };
}

function buildManifest(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-buildable-"));
  const manifest = baseManifest();
  mutate(manifest);
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify(manifest)}\n`);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    file,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
  ]);
  return { result, out };
}

test("build spec/example/manifest.json exits 4", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    specimen,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
  ]);
  assert.equal(result.status, 4);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "skill tools are not built in v1: wikipedia-research\n");
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  const manifest = JSON.parse(fs.readFileSync(specimen, "utf8"));
  assert.deepEqual(assertBuildable(manifest), {
    ok: false,
    code: 4,
    message: "skill tools are not built in v1: wikipedia-research",
  });
});

test("build spec/example/manifest.full.json exits 4", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    specimenFull,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  assert.equal(result.status, 4);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "provider tools are not built in v1\n");
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

test("build of a schema failure exits 1 and keeps --out", () => {
  const { result, out } = buildManifest((manifest) => {
    delete manifest.name;
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /must have required property 'name'/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

const cases = [
  [
    "agents",
    (manifest) => {
      manifest.agents = {
        checker: {
          description: "Check citations.",
          source: {
            forge: "github",
            repo: "manifold/checker",
            ref: "c0ffee0000000000000000000000000000000003",
          },
        },
      };
    },
    "agents are not built in v1",
  ],
  [
    "config",
    (manifest) => {
      manifest.config = [{
        name: "WIKI_LANG",
        type: "text",
        required: false,
        description: "Wikipedia language code.",
      }];
    },
    "config is not built in v1",
  ],
  [
    "provider tools",
    (manifest) => {
      manifest.model.providerTools = ["web_search"];
    },
    "provider tools are not built in v1",
  ],
  [
    "hook package",
    (manifest) => {
      manifest.hooks = [{
        id: "compact",
        package: { ecosystem: "npm", name: "@other/hooks", version: "1.0.0" },
        on: "before_model",
      }];
    },
    "hook package must be npm @manifold/hooks@1.0.0",
  ],
  [
    "package tool",
    (manifest) => {
      manifest.tools = {
        web: {
          description: "Search the web for information",
          package: { ecosystem: "npm", name: "@manifold/search", version: "1.2.0" },
        },
      };
    },
    "package tools are not built in v1: web",
  ],
  [
    "mcp tool",
    (manifest) => {
      manifest.tools = {
        workspace: {
          type: "mcp",
          description: "Read files in the workspace.",
          protocol: "stdio",
          package: {
            ecosystem: "npm",
            name: "@modelcontextprotocol/server-filesystem",
            version: "2.4.3",
          },
        },
      };
    },
    "mcp tools are not built in v1: workspace",
  ],
  [
    "git runtime repo",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          repo: "other/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "manifest.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "package runtime",
    (manifest) => {
      manifest.runtime = {
        source: { ecosystem: "npm", name: "@manifold/runtime", version: "1.0.0" },
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "runtime host",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          host: "gitlab.example.com",
          repo: "manifold/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "manifest.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "runtime args",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          repo: "manifold/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "other.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "parent prompt",
    (manifest) => {
      manifest.prompt = "../secret";
    },
    "prompt path must not start with ../",
  ],
];

for (const [label, mutate, message] of cases) {
  test(`build exits 4 for ${label}`, () => {
    const { result, out } = buildManifest(mutate);
    assert.equal(result.status, 4);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, `${message}\n`);
    assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  });
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/buildable.test.js`

Expected: FAIL with `does not provide an export named 'assertBuildable'`.

- [ ] **Step 3: Write the implementation**

Add to `bootloader/lib/bootloader.js`:

```js
function isGitStandIn(runtime) {
  const source = runtime && runtime.source;
  if (!source || typeof source !== "object") return false;
  if (source.ecosystem !== undefined) return false;
  if (source.forge !== "github" || source.repo !== "manifold/runtime") return false;
  if (source.host !== undefined && source.host !== "github.com") return false;
  if (runtime.command !== "manifold" || !Array.isArray(runtime.args)) return false;
  return runtime.args.length === 2
    && runtime.args[0] === "--manifest"
    && runtime.args[1] === "manifest.json";
}

function localToolRejection(id, tool) {
  if (!tool || typeof tool !== "object") return `tool is not a local usage file: ${id}`;
  if (tool.type === "skill" || (tool.source && tool.skill)) {
    return `skill tools are not built in v1: ${id}`;
  }
  if (tool.type === "mcp" || tool.protocol) return `mcp tools are not built in v1: ${id}`;
  if (tool.package || tool.source || tool.type) return `package tools are not built in v1: ${id}`;
  if (typeof tool.usage === "string" && /^\.\/.+/.test(tool.usage)) return null;
  return `tool is not a local usage file: ${id}`;
}

export function assertBuildable(manifest) {
  if (typeof manifest.prompt === "string" && manifest.prompt.startsWith("../")) {
    return { ok: false, code: 4, message: "prompt path must not start with ../" };
  }
  if (manifest.runtime !== undefined && !isGitStandIn(manifest.runtime)) {
    return { ok: false, code: 4, message: "runtime must be omitted or the manifold/runtime git pin" };
  }
  const providerTools = manifest.model && manifest.model.providerTools;
  if (Array.isArray(providerTools) && providerTools.length > 0) {
    return { ok: false, code: 4, message: "provider tools are not built in v1" };
  }
  if (manifest.agents && typeof manifest.agents === "object" && Object.keys(manifest.agents).length > 0) {
    return { ok: false, code: 4, message: "agents are not built in v1" };
  }
  if (Array.isArray(manifest.config) && manifest.config.length > 0) {
    return { ok: false, code: 4, message: "config is not built in v1" };
  }
  for (const hook of manifest.hooks ?? []) {
    const pkg = hook.package ?? {};
    if (pkg.ecosystem !== "npm" || pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
      return { ok: false, code: 4, message: "hook package must be npm @manifold/hooks@1.0.0" };
    }
  }
  for (const [id, tool] of Object.entries(manifest.tools ?? {})) {
    const message = localToolRejection(id, tool);
    if (message) return { ok: false, code: 4, message };
  }
  return { ok: true };
}
```

In `bootloader/bin/manifold-bootloader`, import `assertBuildable` and replace `fail(2, "build is not wired")` with:

```js
const decision = assertBuildable(manifestFile.value);
if (!decision.ok) fail(decision.code, decision.message);
fail(2, "build did not stage");
```

Do not resolve `runtime/` or `hooks/` before `assertBuildable` returns `{ ok: true }`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/buildable.test.js`

Expected: PASS

---

### Task 4: Stage the dist directory

**Files:**
- Create: `bootloader/test/fixtures/runtime-ok/package.json`
- Create: `bootloader/test/fixtures/runtime-ok/bin/manifold`
- Create: `bootloader/test/fixtures/runtime-ok/src/keep.js`
- Create: `bootloader/test/fixtures/runtime-ok/node_modules/left-pad/index.js`
- Create: `bootloader/test/fixtures/runtime-ok/.git/HEAD`
- Create: `bootloader/test/fixtures/hooks-ok/package.json`
- Create: `bootloader/test/fixtures/hooks-ok/index.js`
- Create: `bootloader/test/fixtures/hooks-ok/extra.js`
- Create: `bootloader/test/fixtures/hooks-ok/node_modules/ignored.txt`
- Create: `bootloader/test/fixtures/hooks-ok/.git/HEAD`
- Create: `bootloader/test/fixtures/agent/manifest.json`
- Create: `bootloader/test/fixtures/agent/README.md`
- Create: `bootloader/test/fixtures/agent/notes.txt`
- Create: `bootloader/test/fixtures/agent/test/skip.txt`
- Create: `bootloader/test/fixtures/agent/fixtures/fake-model`
- Create: `bootloader/test/fixtures/agent/fixtures/compact.md`
- Create: `bootloader/test/fixtures/agent/tools/citations/README.md`
- Create: `bootloader/test/fixtures/agent/tools/citations/run`
- Create: `bootloader/test/fixtures/agent/tools/citations/note.txt`
- Modify: `bootloader/lib/bootloader.js`
- Modify: `bootloader/bin/manifold-bootloader`
- Test: `bootloader/test/stage.test.js`

**Interfaces:**
- Consumes: `assertBuildable`, `isGitStandIn`, `imageTag`, `readJsonFile`.
- Produces: `localDigest(dir) -> string` using default skips `.git` and `node_modules`. `resolveRuntime(manifest, runtimeDir)`, `resolveHooks(manifest, hooksDir)`, and `stage(options)` as specified in Global Constraints. `stage` copies tool parent directories and `fixtures/`, computes `env`, and writes `build-info.json`. It does not write `bin/manifold` or `Dockerfile` yet.

- [ ] **Step 1: Write the fixtures and the failing test**

`bootloader/test/fixtures/runtime-ok/package.json`:

```json
{
  "name": "@manifold/runtime",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "left-pad": "1.3.0"
  }
}
```

`bootloader/test/fixtures/runtime-ok/bin/manifold`:

```js
#!/usr/bin/env node
const payload = {
  cwd: process.cwd(),
  argv: process.argv.slice(2),
  modelCmd: process.env.MANIFOLD_MODEL_CMD ?? null,
  nodePath: process.env.NODE_PATH ?? null,
};
process.stdout.write(`${JSON.stringify(payload)}\n`);
```

`bootloader/test/fixtures/runtime-ok/src/keep.js`:

```js
export const keep = true;
```

`bootloader/test/fixtures/runtime-ok/node_modules/left-pad/index.js` contains `keep\n`.

`bootloader/test/fixtures/runtime-ok/.git/HEAD` contains `ref: refs/heads/main\n`.

`bootloader/test/fixtures/hooks-ok/package.json`:

```json
{
  "name": "@manifold/hooks",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./index.js"
  }
}
```

`bootloader/test/fixtures/hooks-ok/index.js`:

```js
export const hooks = {};
export const HOOK_EVENTS = [];
```

`bootloader/test/fixtures/hooks-ok/extra.js`:

```js
export const extra = true;
```

`bootloader/test/fixtures/hooks-ok/node_modules/ignored.txt` contains `do not copy\n`.

`bootloader/test/fixtures/hooks-ok/.git/HEAD` contains `ref: refs/heads/main\n`.

`bootloader/test/fixtures/agent/manifest.json`:

```json
{
  "$schema": "../../../../spec/schema/manifest.schema.json",
  "name": "citation-researcher",
  "description": "Answer a question with citation-backed findings.",
  "version": "1.0.0",
  "author": "manifold",
  "license": "MIT",
  "goals": [
    "Return findings a person can verify from the citations.",
    "Produce an answer a later step can check."
  ],
  "model": { "id": "gpt-4o-mini" },
  "prompt": "Research the question. Use tools. Return only the output schema.",
  "input": {
    "type": "object",
    "additionalProperties": false,
    "required": ["question"],
    "properties": {
      "question": { "type": "string", "minLength": 1 }
    }
  },
  "output": {
    "type": "object",
    "additionalProperties": false,
    "required": ["answer", "citations"],
    "properties": {
      "answer": { "type": "string", "minLength": 1 },
      "citations": {
        "type": "array",
        "items": { "type": "string", "minLength": 1 }
      }
    }
  },
  "policy": { "maxSteps": 8, "toolChoice": "auto" },
  "tools": {
    "citations": {
      "description": "Search local fixture files and return citation paths a person can open.",
      "usage": "./tools/citations/README.md",
      "progress": "query"
    }
  },
  "hooks": [
    {
      "id": "compact",
      "package": { "ecosystem": "npm", "name": "@manifold/hooks", "version": "1.0.0" },
      "on": "before_model"
    },
    {
      "id": "redact-secrets",
      "package": { "ecosystem": "npm", "name": "@manifold/hooks", "version": "1.0.0" },
      "on": "before_tool"
    },
    {
      "id": "log-tool",
      "package": { "ecosystem": "npm", "name": "@manifold/hooks", "version": "1.0.0" },
      "on": "after_tool"
    },
    {
      "id": "check-output",
      "package": { "ecosystem": "npm", "name": "@manifold/hooks", "version": "1.0.0" },
      "on": "before_return"
    }
  ]
}
```

`bootloader/test/fixtures/agent/README.md`, `notes.txt`, and `test/skip.txt` each contain `do not copy\n`.

`bootloader/test/fixtures/agent/tools/citations/README.md` contains `Search local fixture files and return citation paths a person can open.\n`.

`bootloader/test/fixtures/agent/tools/citations/note.txt` contains `neighbor\n`.

`bootloader/test/fixtures/agent/tools/citations/run`:

```js
#!/usr/bin/env node
process.stdout.write("{}\n");
```

`bootloader/test/fixtures/agent/fixtures/fake-model`:

```js
#!/usr/bin/env node
process.stdout.write("model\n");
```

`bootloader/test/fixtures/agent/fixtures/compact.md` contains `The compact hook runs on before_model.\n`.

```bash
chmod 755 bootloader/test/fixtures/runtime-ok/bin/manifold
chmod 755 bootloader/test/fixtures/agent/tools/citations/run
chmod 755 bootloader/test/fixtures/agent/fixtures/fake-model
```

End every fixture file with a single trailing newline. `left-pad/index.js`, both `.git/HEAD` files, `ignored.txt`, `README.md`, `notes.txt`, `test/skip.txt`, `note.txt`, `citations/README.md`, and `compact.md` are the one-line bodies named above plus that newline.

Create `bootloader/test/stage.test.js`:

```js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localDigest } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const agentDir = path.join(here, "fixtures/agent");
const runtimeDir = path.join(here, "fixtures/runtime-ok");
const hooksDir = path.join(here, "fixtures/hooks-ok");
const manifestPath = path.join(agentDir, "manifest.json");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function digestDir(dir) {
  const root = path.resolve(dir);
  const files = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  walk(root);
  files.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const hash = crypto.createHash("sha256");
  for (const rel of files) {
    hash.update(rel, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(path.join(root, ...rel.split("/"))));
    hash.update(Buffer.from([0]));
  }
  return `sha256-${hash.digest("base64")}`;
}

function copyAgent(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-agent-"));
  fs.cpSync(agentDir, dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  mutate(manifest);
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return file;
}

function build(manifestFile, extra = []) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    manifestFile,
    "--runtime",
    runtimeDir,
    "--hooks",
    hooksDir,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
    ...extra,
  ]);
  return { result, out: path.resolve(out) };
}

test("localDigest matches the hooks tree algorithm", () => {
  assert.equal(localDigest(hooksDir), digestDir(hooksDir));
});

test("build --engine dir copies the citations tool directory and fixtures", () => {
  const { result, out } = build(manifestPath);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const body = JSON.parse(result.stdout);
  assert.equal(result.stdout, `${JSON.stringify(body)}\n`);
  assert.deepEqual(Object.keys(body).sort(), [
    "command",
    "cwd",
    "engine",
    "env",
    "image",
    "name",
    "ok",
    "out",
    "version",
  ]);
  assert.equal(body.ok, true);
  assert.equal(body.name, "citation-researcher");
  assert.equal(body.version, "1.0.0");
  assert.equal(body.out, out);
  assert.equal(body.cwd, out);
  assert.deepEqual(body.command, [path.join(out, "bin", "manifold"), "--manifest", "manifest.json"]);
  assert.equal(body.image, null);
  assert.equal(body.engine, "dir");
  assert.deepEqual(body.env, {
    MANIFOLD_MODEL_CMD: path.join(out, "fixtures", "fake-model"),
  });
  assert.equal(fs.existsSync(path.join(out, "keep.txt")), false);
  assert.deepEqual(fs.readFileSync(path.join(out, "manifest.json")), fs.readFileSync(manifestPath));
  const copied = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.equal("runtime" in copied, false);
  assert.equal(copied.tools.citations.usage, "./tools/citations/README.md");
  assert.equal(
    fs.readFileSync(path.join(out, "tools/citations/README.md"), "utf8"),
    "Search local fixture files and return citation paths a person can open.\n",
  );
  assert.equal(fs.readFileSync(path.join(out, "tools/citations/note.txt"), "utf8"), "neighbor\n");
  assert.equal(fs.readFileSync(path.join(out, "tools/citations/run"), "utf8"), fs.readFileSync(path.join(agentDir, "tools/citations/run"), "utf8"));
  assert.equal(fs.readFileSync(path.join(out, "fixtures/compact.md"), "utf8"), "The compact hook runs on before_model.\n");
  assert.equal(fs.existsSync(path.join(out, "fixtures/fake-model")), true);
  assert.equal(fs.existsSync(path.join(out, "README.md")), false);
  assert.equal(fs.existsSync(path.join(out, "notes.txt")), false);
  assert.equal(fs.existsSync(path.join(out, "test")), false);
  assert.equal(fs.readFileSync(path.join(out, "runtime/src/keep.js"), "utf8"), "export const keep = true;\n");
  assert.equal(fs.readFileSync(path.join(out, "runtime/node_modules/left-pad/index.js"), "utf8"), "keep\n");
  assert.equal(fs.existsSync(path.join(out, "runtime/.git")), false);
  assert.equal(fs.existsSync(path.join(out, "node_modules/left-pad")), false);
  assert.equal(
    fs.readFileSync(path.join(out, "node_modules/@manifold/hooks/extra.js"), "utf8"),
    "export const extra = true\n",
  );
  assert.equal(fs.existsSync(path.join(out, "node_modules/@manifold/hooks/node_modules")), false);
  assert.equal(fs.existsSync(path.join(out, "node_modules/@manifold/hooks/.git")), false);
  assert.equal((fs.statSync(path.join(out, "runtime/bin/manifold")).mode & 0o111) !== 0, true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.bootloader, "1.0.0");
  assert.equal(info.name, "citation-researcher");
  assert.equal(info.version, "1.0.0");
  assert.equal(info.runtime.kind, "default");
  assert.equal(info.runtime.path, path.resolve(runtimeDir));
  assert.equal(info.runtime.command, "manifold");
  assert.deepEqual(info.runtime.args, ["--manifest", "manifest.json"]);
  assert.equal(info.engine, "dir");
  assert.deepEqual(info.tools, [{ id: "citations", usage: "./tools/citations/README.md" }]);
  assert.deepEqual(info.packages, [{
    ecosystem: "npm",
    name: "@manifold/hooks",
    version: "1.0.0",
    resolved: "file:hooks",
    integrity: digestDir(hooksDir),
  }]);
});

test("default --out is bootloader/dist/<name>", () => {
  const expected = path.join(repo, "bootloader/dist/citation-researcher");
  fs.rmSync(expected, { recursive: true, force: true });
  try {
    const result = run([
      "build",
      "--manifest",
      manifestPath,
      "--runtime",
      runtimeDir,
      "--hooks",
      hooksDir,
      "--engine",
      "dir",
    ]);
    assert.equal(result.status, 0, result.stderr);
    const body = JSON.parse(result.stdout);
    assert.equal(body.out, expected);
    assert.equal(body.cwd, expected);
  } finally {
    fs.rmSync(expected, { recursive: true, force: true });
  }
});

test("empty agents, config, and providerTools still build", () => {
  const file = copyAgent((manifest) => {
    manifest.agents = {};
    manifest.config = [];
    manifest.model.providerTools = [];
  });
  const { result } = build(file);
  assert.equal(result.status, 0, result.stderr);
});

test("git runtime stand-in reports local-git and does not compare ref", () => {
  const file = copyAgent((manifest) => {
    manifest.runtime = {
      source: {
        forge: "github",
        host: "github.com",
        repo: "manifold/runtime",
        ref: "c0ffee0000000000000000000000000000000001",
      },
      command: "manifold",
      args: ["--manifest", "manifest.json"],
    };
  });
  const { result, out } = build(file);
  assert.equal(result.status, 0, result.stderr);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.runtime.kind, "local-git");
  assert.equal(info.runtime.path, path.resolve(runtimeDir));
  assert.deepEqual(info.runtime.args, ["--manifest", "manifest.json"]);
});

test("a prompt file is copied and a missing usage file exits 3", () => {
  const promptFile = copyAgent((manifest) => {
    manifest.prompt = "./prompt.txt";
  });
  fs.writeFileSync(path.join(path.dirname(promptFile), "prompt.txt"), "instructions\n");
  const copied = build(promptFile);
  assert.equal(copied.result.status, 0, copied.result.stderr);
  assert.equal(fs.readFileSync(path.join(copied.out, "prompt.txt"), "utf8"), "instructions\n");

  const missing = copyAgent((manifest) => {
    manifest.tools.citations.usage = "./tools/missing/README.md";
  });
  const failed = build(missing);
  assert.equal(failed.result.status, 3);
  assert.equal(failed.result.stdout, "");
  assert.equal(failed.result.stderr, "usage file not found: ./tools/missing/README.md\n");
  assert.equal(fs.readFileSync(path.join(failed.out, "keep.txt"), "utf8"), "old");
});

test("an escaping usage path exits 2", () => {
  const file = copyAgent((manifest) => {
    manifest.tools.citations.usage = "./../../secret.md";
  });
  const { result, out } = build(file);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /usage path escapes the manifest directory: \.\/\.\.\/\.\.\/secret\.md/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

test("missing runtime/bin/manifold exits 3", () => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-rt-"));
  fs.writeFileSync(path.join(runtime, "package.json"), "{}\n");
  const { result } = build(manifestPath, ["--runtime", runtime]);
  assert.equal(result.status, 3);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "runtime/bin/manifold not found\n");
});

test("runtime dependencies without node_modules exit 3", () => {
  for (const key of ["dependencies", "optionalDependencies"]) {
    const runtime = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-rt-"));
    fs.mkdirSync(path.join(runtime, "bin"));
    fs.writeFileSync(path.join(runtime, "bin/manifold"), "#!/bin/sh\nexit 0\n");
    fs.writeFileSync(path.join(runtime, "package.json"), `${JSON.stringify({ [key]: { "left-pad": "1.3.0" } })}\n`);
    const { result, out } = build(manifestPath, ["--runtime", runtime]);
    assert.equal(result.status, 3, key);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "runtime/node_modules not found\n");
    assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  }
});

test("hooks package identity exits 3 and hook dependencies exit 4", () => {
  const badName = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.cpSync(hooksDir, badName, { recursive: true });
  const namePkg = JSON.parse(fs.readFileSync(path.join(badName, "package.json"), "utf8"));
  namePkg.name = "@manifold/other";
  fs.writeFileSync(path.join(badName, "package.json"), `${JSON.stringify(namePkg)}\n`);
  const named = build(manifestPath, ["--hooks", badName]);
  assert.equal(named.result.status, 3);
  assert.equal(named.result.stderr, "hooks package must be @manifold/hooks@1.0.0\n");
  assert.equal(fs.readFileSync(path.join(named.out, "keep.txt"), "utf8"), "old");

  const badDeps = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.cpSync(hooksDir, badDeps, { recursive: true });
  const depsPkg = JSON.parse(fs.readFileSync(path.join(badDeps, "package.json"), "utf8"));
  depsPkg.dependencies = { "left-pad": "1.3.0" };
  fs.writeFileSync(path.join(badDeps, "package.json"), `${JSON.stringify(depsPkg)}\n`);
  const deps = build(manifestPath, ["--hooks", badDeps]);
  assert.equal(deps.result.status, 4);
  assert.equal(deps.result.stdout, "");
  assert.equal(deps.result.stderr, "hooks dependencies are not installed by the bootloader\n");
  assert.equal(fs.readFileSync(path.join(deps.out, "keep.txt"), "utf8"), "old");
});

test("hook integrity must match localDigest", () => {
  const digest = digestDir(hooksDir);
  const match = copyAgent((manifest) => {
    manifest.hooks[0].package.integrity = digest;
  });
  const ok = build(match);
  assert.equal(ok.result.status, 0, ok.result.stderr);
  const info = JSON.parse(fs.readFileSync(path.join(ok.out, "build-info.json"), "utf8"));
  assert.equal(info.packages[0].integrity, digest);

  const mismatch = copyAgent((manifest) => {
    manifest.hooks[0].package.integrity = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  });
  const bad = build(mismatch);
  assert.equal(bad.result.status, 1);
  assert.equal(bad.result.stdout, "");
  assert.match(bad.result.stderr, /^integrity does not match: compact$/m);
  assert.equal(fs.readFileSync(path.join(bad.out, "keep.txt"), "utf8"), "old");
});

test("a manifest with no hooks does not read hooks/", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-plain-"));
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "plain-agent",
    description: "No local fixtures.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Answer.",
    output: { type: "object", additionalProperties: false },
  })}\n`);
  const missingHooks = path.join(os.tmpdir(), "manifold-hooks-missing-not-created");
  const { result, out } = build(file, ["--hooks", missingHooks]);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, {});
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.deepEqual(info.packages, []);
  assert.deepEqual(info.tools, []);
  assert.equal(fs.existsSync(path.join(out, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(out, "fixtures")), false);
  assert.equal(fs.existsSync(path.join(out, "tools")), false);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/stage.test.js`

Expected: FAIL with `does not provide an export named 'localDigest'`.

- [ ] **Step 3: Write the implementation**

Add to `bootloader/lib/bootloader.js`. Put `import crypto from "node:crypto";` with the imports at the top of the file.

```js
import crypto from "node:crypto";

function nonEmpty(value) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).length > 0;
}

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function copyTree(src, dest, skipDirNames) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    filter(source) {
      const rel = path.relative(src, source);
      if (!rel) return true;
      return !rel.split(path.sep).some((part) => skipDirNames.includes(part));
    },
  });
}

function resolveInside(root, requestPath, label) {
  const abs = path.resolve(root, requestPath);
  if (!inside(root, abs)) {
    return { ok: false, code: 2, message: `${label} path escapes the manifest directory: ${requestPath}` };
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return { ok: false, code: 3, message: `${label} file not found: ${requestPath}` };
  }
  let real;
  let realRoot;
  try {
    real = fs.realpathSync(abs);
    realRoot = fs.realpathSync(root);
  } catch {
    return { ok: false, code: 2, message: `unreadable path: ${requestPath}` };
  }
  if (!inside(realRoot, real)) {
    return { ok: false, code: 2, message: `${label} path escapes the manifest directory: ${requestPath}` };
  }
  return { ok: true, abs, real };
}

export function localDigest(dir, skipDirNames = [".git", "node_modules"]) {
  const root = path.resolve(dir);
  const files = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (skipDirNames.includes(entry.name)) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  walk(root);
  files.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const hash = crypto.createHash("sha256");
  for (const rel of files) {
    hash.update(rel, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(path.join(root, ...rel.split("/"))));
    hash.update(Buffer.from([0]));
  }
  return `sha256-${hash.digest("base64")}`;
}

export function resolveRuntime(manifest, runtimeDir) {
  const dir = path.resolve(runtimeDir);
  let kind = "default";
  if (manifest.runtime !== undefined) {
    if (!isGitStandIn(manifest.runtime)) {
      return { ok: false, code: 4, message: "runtime must be omitted or the manifold/runtime git pin" };
    }
    kind = "local-git";
  }
  const bin = path.join(dir, "bin", "manifold");
  if (!fs.existsSync(bin) || !fs.statSync(bin).isFile()) {
    return { ok: false, code: 3, message: "runtime/bin/manifold not found" };
  }
  const pkgPath = path.join(dir, "package.json");
  if (fs.existsSync(pkgPath)) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch {
      return { ok: false, code: 2, message: "runtime/package.json is not valid JSON" };
    }
    if ((nonEmpty(pkg.dependencies) || nonEmpty(pkg.optionalDependencies))
      && !fs.existsSync(path.join(dir, "node_modules"))) {
      return { ok: false, code: 3, message: "runtime/node_modules not found" };
    }
  }
  return {
    ok: true,
    kind,
    dir,
    command: "manifold",
    args: ["--manifest", "manifest.json"],
  };
}

export function resolveHooks(manifest, hooksDir) {
  const hooks = Array.isArray(manifest.hooks) ? manifest.hooks : [];
  if (hooks.length === 0) return { ok: true, copy: false };
  for (const hook of hooks) {
    const pkg = hook.package ?? {};
    if (pkg.ecosystem !== "npm" || pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
      return { ok: false, code: 4, message: "hook package must be npm @manifold/hooks@1.0.0" };
    }
  }
  const pkgPath = path.join(hooksDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return { ok: false, code: 3, message: "hooks/package.json not found" };
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return { ok: false, code: 3, message: "hooks/package.json not found" };
  }
  if (pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
    return { ok: false, code: 3, message: "hooks package must be @manifold/hooks@1.0.0" };
  }
  if (nonEmpty(pkg.dependencies) || nonEmpty(pkg.optionalDependencies)) {
    return { ok: false, code: 4, message: "hooks dependencies are not installed by the bootloader" };
  }
  return { ok: true, copy: true };
}

function planTools(manifest, manifestDir) {
  const tools = [];
  for (const [id, tool] of Object.entries(manifest.tools ?? {})) {
    const resolved = resolveInside(manifestDir, tool.usage, "usage");
    if (!resolved.ok) return resolved;
    const srcDir = path.dirname(resolved.abs);
    const relDir = path.relative(manifestDir, srcDir);
    if (!inside(manifestDir, srcDir) || relDir === "" || relDir.startsWith("..")) {
      return { ok: false, code: 2, message: `usage path escapes the manifest directory: ${tool.usage}` };
    }
    const realParent = fs.realpathSync(srcDir);
    if (!inside(fs.realpathSync(manifestDir), realParent)) {
      return { ok: false, code: 2, message: `usage path escapes the manifest directory: ${tool.usage}` };
    }
    tools.push({ id, usage: tool.usage, srcDir, relDir });
  }
  return { ok: true, tools };
}

function planPrompt(manifest, manifestDir) {
  if (typeof manifest.prompt !== "string" || !manifest.prompt.startsWith("./")) {
    return { ok: true, copy: false };
  }
  const resolved = resolveInside(manifestDir, manifest.prompt, "prompt");
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    copy: true,
    src: resolved.abs,
    rel: path.relative(manifestDir, resolved.abs),
  };
}

export function stage(options) {
  const manifestPath = path.resolve(options.manifestPath);
  const schemaPath = path.resolve(options.schemaPath);
  const outDir = path.resolve(options.outDir);
  const { repo, tag, engine } = options;
  const runtimeDir = path.resolve(options.runtimeDir);
  const hooksDir = path.resolve(options.hooksDir);
  if (!repo || !fs.existsSync(path.join(repo, "spec", "schema", "manifest.schema.json"))) {
    return { ok: false, code: 2, message: "repo root not found" };
  }
  if (!fs.existsSync(schemaPath)) {
    return { ok: false, code: 2, message: `unreadable path: ${schemaPath}` };
  }
  if (typeof tag !== "string" || tag.length === 0) {
    return { ok: false, code: 2, message: "invalid --tag" };
  }
  if (!["dir", "docker", "podman"].includes(engine)) {
    return { ok: false, code: 2, message: "invalid --engine" };
  }
  const manifestFile = readJsonFile(manifestPath);
  if (!manifestFile.ok) return manifestFile;
  const manifest = manifestFile.value;
  const decision = assertBuildable(manifest);
  if (!decision.ok) return decision;
  const runtime = resolveRuntime(manifest, runtimeDir);
  if (!runtime.ok) return runtime;
  const hooks = resolveHooks(manifest, hooksDir);
  if (!hooks.ok) return hooks;
  const manifestDir = path.dirname(manifestPath);
  const toolPlan = planTools(manifest, manifestDir);
  if (!toolPlan.ok) return toolPlan;
  const promptPlan = planPrompt(manifest, manifestDir);
  if (!promptPlan.ok) return promptPlan;

  let packages = [];
  if (hooks.copy) {
    const digest = localDigest(hooksDir);
    for (const hook of manifest.hooks) {
      if (hook.package.integrity !== undefined && hook.package.integrity !== digest) {
        return { ok: false, code: 1, message: `integrity does not match: ${hook.id}` };
      }
    }
    const recorded = manifest.hooks.find((hook) => hook.package.integrity)?.package.integrity ?? digest;
    packages = [{
      ecosystem: "npm",
      name: "@manifold/hooks",
      version: "1.0.0",
      resolved: "file:hooks",
      integrity: recorded,
    }];
  }

  const fixturesSrc = path.join(manifestDir, "fixtures");
  const hasFixtures = fs.existsSync(fixturesSrc) && fs.statSync(fixturesSrc).isDirectory();

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "manifest.json"), manifestFile.bytes);

  for (const tool of toolPlan.tools) {
    const destDir = path.join(outDir, tool.relDir);
    copyTree(tool.srcDir, destDir, []);
    const runFile = path.join(destDir, "run");
    if (fs.existsSync(runFile) && fs.statSync(runFile).isFile()) fs.chmodSync(runFile, 0o755);
  }
  if (promptPlan.copy) {
    const dest = path.join(outDir, promptPlan.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(promptPlan.src, dest);
  }
  if (hasFixtures) {
    copyTree(fixturesSrc, path.join(outDir, "fixtures"), []);
    const fakeDest = path.join(outDir, "fixtures", "fake-model");
    if (fs.existsSync(fakeDest)) fs.chmodSync(fakeDest, 0o755);
  }
  copyTree(runtime.dir, path.join(outDir, "runtime"), [".git"]);
  fs.chmodSync(path.join(outDir, "runtime", "bin", "manifold"), 0o755);
  if (hooks.copy) {
    copyTree(
      hooksDir,
      path.join(outDir, "node_modules", "@manifold", "hooks"),
      [".git", "node_modules"],
    );
  }

  const hasFakeModel = fs.existsSync(path.join(outDir, "fixtures", "fake-model"));
  const hasTools = toolPlan.tools.length > 0;
  const hasNodeModules = hooks.copy;
  const bootloaderPkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const buildInfo = {
    bootloader: bootloaderPkg.version,
    name: manifest.name,
    version: manifest.version,
    runtime: {
      kind: runtime.kind,
      path: runtime.dir,
      command: runtime.command,
      args: runtime.args,
    },
    packages,
    tools: toolPlan.tools.map((tool) => ({ id: tool.id, usage: tool.usage })),
    engine,
  };
  fs.writeFileSync(path.join(outDir, "build-info.json"), `${JSON.stringify(buildInfo, null, 2)}\n`);
  const env = {};
  if (hasFakeModel) env.MANIFOLD_MODEL_CMD = path.join(outDir, "fixtures", "fake-model");
  return { ok: true, buildInfo, env, hasTools, hasFixtures, hasFakeModel, hasNodeModules };
}
```

Replace the `build did not stage` tail of `bootloader/bin/manifold-bootloader` with this build path. Import `imageTag` and `stage`.

```js
const requested = parsed.flags.engine ?? "dir";
if (requested !== "dir") fail(2, "engine selection is not available");

const runtimeDir = path.resolve(process.cwd(), parsed.flags.runtime ?? path.join(located.repo, "runtime"));
const hooksDir = path.resolve(process.cwd(), parsed.flags.hooks ?? path.join(located.repo, "hooks"));
const outDir = path.resolve(
  process.cwd(),
  parsed.flags.out ?? path.join(located.repo, "bootloader", "dist", manifestFile.value.name),
);
const tag = parsed.flags.tag ?? imageTag(manifestFile.value.name, manifestFile.value.version);
const staged = stage({
  manifestPath,
  schemaPath,
  repo: located.repo,
  runtimeDir,
  hooksDir,
  outDir,
  tag,
  engine: "dir",
});
if (!staged.ok) fail(staged.code, staged.message);

const body = {
  ok: true,
  name: manifestFile.value.name,
  version: manifestFile.value.version,
  out: outDir,
  cwd: outDir,
  command: [path.join(outDir, "bin", "manifold"), "--manifest", "manifest.json"],
  image: null,
  engine: "dir",
  env: staged.env,
};
process.stdout.write(`${JSON.stringify(body)}\n`);
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/stage.test.js`

Expected: PASS

---

### Task 5: Wrapper, Dockerfile, and model command

**Files:**
- Modify: `bootloader/lib/bootloader.js` (`wrapperScript`, `dockerfile`, and the end of `stage`)
- Test: `bootloader/test/layout.test.js`

**Interfaces:**
- Consumes: `stage` success fields `hasTools`, `hasFixtures`, `hasFakeModel`, `hasNodeModules`, and `env`. The fixture harness prints `{ cwd, argv, modelCmd, nodePath }`.
- Produces: `wrapperScript() -> string` (the Global Constraints wrapper, trailing newline). `dockerfile({ hasNodeModules, hasTools, hasFixtures, hasFakeModel }) -> string` (the Global Constraints Dockerfile, trailing newline, conditional `COPY` and `ENV MANIFOLD_MODEL_CMD` lines). `stage` writes `bin/manifold` at mode `0755` and `Dockerfile` before it returns.

- [ ] **Step 1: Write the failing test**

Create `bootloader/test/layout.test.js`:

```js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const runtimeDir = path.join(here, "fixtures/runtime-ok");
const hooksDir = path.join(here, "fixtures/hooks-ok");
const manifestPath = path.join(here, "fixtures/agent/manifest.json");

const WRAPPER = `#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
if [ -d "$ROOT/node_modules" ]; then
  NODE_PATH="$ROOT/node_modules\${NODE_PATH:+:$NODE_PATH}"
  export NODE_PATH
fi
if [ -z "\${MANIFOLD_MODEL_CMD:-}" ] && [ -f "$ROOT/fixtures/fake-model" ]; then
  MANIFOLD_MODEL_CMD="$ROOT/fixtures/fake-model"
  export MANIFOLD_MODEL_CMD
fi
exec "$ROOT/runtime/bin/manifold" "$@"
`;

const FULL_DOCKERFILE = `FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
COPY node_modules /app/node_modules
COPY tools /app/tools
COPY fixtures /app/fixtures
ENV NODE_PATH=/app/node_modules
ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
`;

const PLAIN_DOCKERFILE = `FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
ENV NODE_PATH=/app/node_modules
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
`;

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function buildAgent() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-layout-"));
  const result = run([
    "build",
    "--manifest",
    manifestPath,
    "--runtime",
    runtimeDir,
    "--hooks",
    hooksDir,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  return { result, out: path.resolve(out) };
}

test("Dockerfile and wrapper default MANIFOLD_MODEL_CMD", () => {
  const { result, out } = buildAgent();
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, { MANIFOLD_MODEL_CMD: path.join(out, "fixtures", "fake-model") });
  assert.equal(fs.readFileSync(path.join(out, "Dockerfile"), "utf8"), FULL_DOCKERFILE);
  assert.equal(fs.readFileSync(path.join(out, "bin", "manifold"), "utf8"), WRAPPER);
  assert.equal((fs.statSync(path.join(out, "bin", "manifold")).mode & 0o111) !== 0, true);

  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.NODE_PATH;
  const started = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-")),
    env,
    encoding: "utf8",
  });
  assert.equal(started.status, 0, started.stderr);
  const payload = JSON.parse(started.stdout);
  assert.equal(payload.cwd, out);
  assert.deepEqual(payload.argv, ["--manifest", "manifest.json"]);
  assert.equal(payload.modelCmd, path.join(out, "fixtures", "fake-model"));
  assert.equal(payload.nodePath.split(":")[0], path.join(out, "node_modules"));

  const preset = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: os.tmpdir(),
    env: { ...env, MANIFOLD_MODEL_CMD: "/tmp/preset-model" },
    encoding: "utf8",
  });
  assert.equal(preset.status, 0, preset.stderr);
  assert.equal(JSON.parse(preset.stdout).modelCmd, "/tmp/preset-model");
});

test("a manifest without fixtures leaves env empty and omits the model ENV", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-plain-"));
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "plain-agent",
    description: "No local fixtures.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Answer.",
    output: { type: "object", additionalProperties: false },
  })}\n`);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-layout-"));
  const missingHooks = path.join(os.tmpdir(), "manifold-hooks-missing-not-created");
  const result = run([
    "build",
    "--manifest",
    file,
    "--runtime",
    runtimeDir,
    "--hooks",
    missingHooks,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, {});
  assert.equal(fs.readFileSync(path.join(out, "Dockerfile"), "utf8"), PLAIN_DOCKERFILE);
  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.NODE_PATH;
  const started = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-")),
    env,
    encoding: "utf8",
  });
  assert.equal(started.status, 0, started.stderr);
  const payload = JSON.parse(started.stdout);
  assert.equal(payload.cwd, path.resolve(out));
  assert.equal(payload.modelCmd, null);
  assert.equal(payload.nodePath, null);
});
```

The `\${...}` escapes in `WRAPPER` are JavaScript template-literal escapes. The file bytes contain `${NODE_PATH:+:$NODE_PATH}` and `${MANIFOLD_MODEL_CMD:-}`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/layout.test.js`

Expected: FAIL with `ENOENT` for `Dockerfile`.

- [ ] **Step 3: Write the implementation**

Add to `bootloader/lib/bootloader.js`:

```js
export function wrapperScript() {
  return [
    "#!/bin/sh",
    "set -eu",
    'ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)',
    'cd "$ROOT"',
    'if [ -d "$ROOT/node_modules" ]; then',
    '  NODE_PATH="$ROOT/node_modules${NODE_PATH:+:$NODE_PATH}"',
    "  export NODE_PATH",
    "fi",
    'if [ -z "${MANIFOLD_MODEL_CMD:-}" ] && [ -f "$ROOT/fixtures/fake-model" ]; then',
    '  MANIFOLD_MODEL_CMD="$ROOT/fixtures/fake-model"',
    "  export MANIFOLD_MODEL_CMD",
    "fi",
    'exec "$ROOT/runtime/bin/manifold" "$@"',
    "",
  ].join("\n");
}

export function dockerfile({ hasNodeModules, hasTools, hasFixtures, hasFakeModel }) {
  const lines = [
    "FROM node:22-bookworm-slim",
    "WORKDIR /app",
    "COPY manifest.json build-info.json /app/",
    "COPY bin /app/bin",
    "COPY runtime /app/runtime",
  ];
  if (hasNodeModules) lines.push("COPY node_modules /app/node_modules");
  if (hasTools) lines.push("COPY tools /app/tools");
  if (hasFixtures) lines.push("COPY fixtures /app/fixtures");
  lines.push("ENV NODE_PATH=/app/node_modules");
  if (hasFakeModel) lines.push("ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model");
  lines.push('ENTRYPOINT ["/app/bin/manifold"]');
  lines.push('CMD ["--manifest", "manifest.json"]');
  return `${lines.join("\n")}\n`;
}
```

In `wrapperScript`, the `NODE_PATH` and `MANIFOLD_MODEL_CMD` lines are single-quoted JavaScript strings so the shell `${...}` text is literal.

In `stage`, after `build-info.json` is written and before `return { ok: true, ... }`, insert:

```js
  fs.mkdirSync(path.join(outDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "bin", "manifold"), wrapperScript());
  fs.chmodSync(path.join(outDir, "bin", "manifold"), 0o755);
  fs.writeFileSync(
    path.join(outDir, "Dockerfile"),
    dockerfile({ hasNodeModules, hasTools, hasFixtures, hasFakeModel }),
  );
```

Leave the CLI stdout from Task 4 in place. `env` is already `staged.env`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/layout.test.js`

Expected: PASS

---

### Task 6: Engine selection

**Files:**
- Modify: `bootloader/lib/bootloader.js`
- Modify: `bootloader/bin/manifold-bootloader`
- Test: `bootloader/test/engine.test.js`

**Interfaces:**
- Consumes: `stage`, `imageTag`, and the dist layout from Task 5. `build-info.json` `engine` is the selected engine name even when the image build later exits 5.
- Produces: `selectEngine(requested, env = process.env) -> { ok: true, engine: "dir"|"docker"|"podman" } | { ok: false, code: 5, message: string }`. `dir` does not spawn. `docker` and `podman` call `[name, "info"]` and return `{ ok: false, code: 5, message: "<name> info failed" }` when `status !== 0`. `auto` tries `docker`, then `podman`, then `{ ok: true, engine: "dir" }`. `buildImage({ engine, outDir, tag, env = process.env })` runs `[engine, "build", "-t", tag, "-f", "Dockerfile", "."]` with `cwd` `outDir`. Success returns `{ ok: true, engine, image: tag }`. Failure returns `{ ok: false, code: 5, message }` and does not write process stdout. The CLI default `--engine` is `auto`.

- [ ] **Step 1: Write the failing test**

Create `bootloader/test/engine.test.js`:

```js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const runtimeDir = path.join(here, "fixtures/runtime-ok");
const hooksDir = path.join(here, "fixtures/hooks-ok");
const manifestPath = path.join(here, "fixtures/agent/manifest.json");

function run(args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

function buildArgs(engine, manifestFile = manifestPath) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-engine-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  return {
    out,
    args: [
      "build",
      "--manifest",
      manifestFile,
      "--runtime",
      runtimeDir,
      "--hooks",
      hooksDir,
      "--out",
      out,
      "--engine",
      engine,
      "--repo",
      repo,
    ],
  };
}

function fakeEngine(binName, infoStatus, buildStatus) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-bin-"));
  const log = path.join(dir, "calls.log");
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
if [ "$1" = "info" ]; then
  exit ${infoStatus}
fi
exit ${buildStatus}
`;
  fs.writeFileSync(path.join(dir, binName), script);
  fs.chmodSync(path.join(dir, binName), 0o755);
  return { dir, log };
}

function infoFailed(command) {
  const result = spawnSync(command, ["info"], { stdio: "ignore", timeout: 5000 });
  if (result.error && result.error.code === "ETIMEDOUT") return false;
  return result.status !== 0;
}

test("build skips docker and podman when docker info fails", () => {
  const engine = infoFailed("docker") && infoFailed("podman") ? "auto" : "dir";
  const { out, args } = buildArgs(engine);
  const result = run(args);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(result.stdout, `${JSON.stringify(body)}\n`);
  assert.equal(body.engine, "dir");
  assert.equal(body.image, null);
  assert.equal(body.out, path.resolve(out));
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.equal(fs.existsSync(path.join(out, "build-info.json")), true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.engine, "dir");
});

test("auto selects dir when docker info fails and does not build", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { out, args } = buildArgs("auto");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.engine, "dir");
  assert.equal(body.image, null);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.deepEqual(body.env, {
    MANIFOLD_MODEL_CMD: path.join(path.resolve(out), "fixtures", "fake-model"),
  });
  assert.equal(fs.readFileSync(fake.log, "utf8"), "info\n");
});

test("--engine dir never calls docker", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { args } = buildArgs("dir");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).engine, "dir");
  assert.equal(fs.existsSync(fake.log), false);
});

test("--engine docker exits 5 when docker info fails", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /docker info failed/);
  assert.equal(fs.existsSync(path.join(out, "keep.txt")), false);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.equal(fs.existsSync(path.join(out, "bin", "manifold")), true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.engine, "docker");
});

test("--engine podman exits 5 when podman info fails", () => {
  const fake = fakeEngine("podman", 1, 1);
  const { out, args } = buildArgs("podman");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /podman info failed/);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
});

test("docker build failure exits 5 after the dist directory is written", () => {
  const fake = fakeEngine("docker", 0, 1);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /docker build failed/);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.match(fs.readFileSync(fake.log, "utf8"), /^info\nbuild -t citation-researcher:1\.0\.0 -f Dockerfile \.\n$/);
});

test("a successful fake docker build records the tag and replaces +", () => {
  const fake = fakeEngine("docker", 0, 0);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.engine, "docker");
  assert.equal(body.image, "citation-researcher:1.0.0");
  assert.equal(body.out, path.resolve(out));
  assert.equal(
    fs.readFileSync(fake.log, "utf8"),
    "info\nbuild -t citation-researcher:1.0.0 -f Dockerfile .\n",
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-plus-"));
  fs.cpSync(path.dirname(manifestPath), dir, { recursive: true });
  const plusFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(plusFile, "utf8"));
  manifest.version = "1.0.0+build.1";
  fs.writeFileSync(plusFile, `${JSON.stringify(manifest)}\n`);
  const plusFake = fakeEngine("docker", 0, 0);
  const plus = buildArgs("auto", plusFile);
  const plusResult = run(plus.args, { PATH: plusFake.dir });
  assert.equal(plusResult.status, 0, plusResult.stderr);
  const plusBody = JSON.parse(plusResult.stdout);
  assert.equal(plusBody.image, "citation-researcher:1.0.0-build.1");
  assert.equal(plusBody.engine, "docker");
  assert.match(fs.readFileSync(plusFake.log, "utf8"), /build -t citation-researcher:1\.0\.0-build\.1 -f Dockerfile \./);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test bootloader/test/engine.test.js`

Expected: FAIL because `--engine auto` and `--engine docker` still hit `engine selection is not available` and exit 2 (`2 !== 0`).

- [ ] **Step 3: Write the implementation**

Add to `bootloader/lib/bootloader.js`. Put `import { spawnSync } from "node:child_process";` with the imports at the top of the file.

```js
import { spawnSync } from "node:child_process";

function engineReady(name, env) {
  const result = spawnSync(name, ["info"], { env, stdio: "ignore" });
  return result.status === 0;
}

export function selectEngine(requested, env = process.env) {
  if (requested === "dir") return { ok: true, engine: "dir" };
  if (requested === "docker" || requested === "podman") {
    if (!engineReady(requested, env)) {
      return { ok: false, code: 5, message: `${requested} info failed` };
    }
    return { ok: true, engine: requested };
  }
  if (engineReady("docker", env)) return { ok: true, engine: "docker" };
  if (engineReady("podman", env)) return { ok: true, engine: "podman" };
  return { ok: true, engine: "dir" };
}

export function buildImage({ engine, outDir, tag, env = process.env }) {
  const result = spawnSync(engine, ["build", "-t", tag, "-f", "Dockerfile", "."], {
    cwd: outDir,
    env,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const detail = `${result.stderr || result.error?.message || "build failed"}`.trim();
    return { ok: false, code: 5, message: `${engine} build failed: ${detail}` };
  }
  return { ok: true, engine, image: tag };
}
```

Add `buildImage`, `imageTag`, `selectEngine`, and `stage` to the existing import from `../lib/bootloader.js`. Replace the build tail of `bootloader/bin/manifold-bootloader` (the `requested !== "dir"` check through the stdout write) with:

```js
const requested = parsed.flags.engine ?? "auto";
const selected = selectEngine(requested);
const engine = selected.ok ? selected.engine : requested;
const runtimeDir = path.resolve(process.cwd(), parsed.flags.runtime ?? path.join(located.repo, "runtime"));
const hooksDir = path.resolve(process.cwd(), parsed.flags.hooks ?? path.join(located.repo, "hooks"));
const outDir = path.resolve(
  process.cwd(),
  parsed.flags.out ?? path.join(located.repo, "bootloader", "dist", manifestFile.value.name),
);
const tag = parsed.flags.tag ?? imageTag(manifestFile.value.name, manifestFile.value.version);
const staged = stage({
  manifestPath,
  schemaPath,
  repo: located.repo,
  runtimeDir,
  hooksDir,
  outDir,
  tag,
  engine,
});
if (!staged.ok) fail(staged.code, staged.message);
if (!selected.ok) fail(5, selected.message);

let image = null;
if (engine === "docker" || engine === "podman") {
  const built = buildImage({ engine, outDir, tag });
  if (!built.ok) fail(5, built.message);
  image = tag;
}

const body = {
  ok: true,
  name: manifestFile.value.name,
  version: manifestFile.value.version,
  out: outDir,
  cwd: outDir,
  command: [path.join(outDir, "bin", "manifold"), "--manifest", "manifest.json"],
  image,
  engine,
  env: staged.env,
};
process.stdout.write(`${JSON.stringify(body)}\n`);
```

Do not leave the `engine selection is not available` branch in the file. `fail` writes stderr only, so exit 5 keeps stdout empty. Stage still runs before that exit, using the requested engine name when `selectEngine` fails.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test bootloader/test/engine.test.js`

Expected: PASS

Run the whole suite from the repo root:

```bash
node --test bootloader/test/cli.test.js bootloader/test/validate.test.js bootloader/test/buildable.test.js bootloader/test/stage.test.js bootloader/test/layout.test.js bootloader/test/engine.test.js
```

Expected: PASS. The suite does not start a real `docker build` or `podman build`.
