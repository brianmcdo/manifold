# Bootloader research

The bootloader is the packager. It validates a manifest against `spec/schema/manifest.schema.json` and writes a runnable layout. When `runtime` is omitted, that layout contains this repository's harness. When the manifest pins `@manifold/hooks`, the layout contains that package from the sibling `hooks/` folder. `spec/` stays the specimen. The bootloader never edits it.

## 1. What v1 does

A reader can validate either specimen and can build the citation-researcher manifest into a directory that runs the default harness. When `docker` or `podman` is usable, the same directory is the build context for an image.

v1 does six things:

1. **Validate.** `validate` checks the manifest against `spec/schema/manifest.schema.json` (Draft 2020-12) and checks `input` and `output` against the Draft 2020-12 meta-schema. Both checks are offline. `spec/example/manifest.json` and `spec/example/manifest.full.json` pass `validate`.
2. **Resolve the harness locally.** An omitted `runtime` uses `<repo>/runtime`. A git pin of `github` `manifold/runtime` uses that same directory. The harness executable is `manifold` and the arguments are `--manifest` `manifest.json`.
3. **Install the hooks package.** A hook whose package is npm `@manifold/hooks` version `1.0.0` is copied from `<repo>/hooks` into `node_modules/@manifold/hooks`. The four specimen hooks share that one package, so it is copied once. The bootloader records a sha256 digest of those bytes in the image.
4. **Install the citation-researcher tool.** The runnable manifest has one local tool. The bootloader copies its `usage` file into the layout at the same relative path.
5. **Write a tested directory** at `bootloader/dist/<name>/` with the layout in section 4. The run command is `bin/manifold --manifest manifest.json`.
6. **Build an image when an engine is usable.** The image tag is `<name>:<version>` (for the runnable manifest, `citation-researcher:1.0.0`). The container workdir is `/app`, `manifest.json` is `/app/manifest.json`, and the process is `manifold --manifest manifest.json`.

`build` prints one JSON object on stdout describing the directory, the command, and the engine. `validate` prints nothing on success.

The manifest citation-researcher hands to `build` is `citation-researcher/manifest.json`. It is new. `spec/example/` stays where it is.

## 2. What v1 does not do

These are out of v1. `validate` still accepts a specimen that contains them. `build` exits 4 when the manifest needs one of them.

- Publishing to npm, GitHub, or any registry. No login, no `npm publish`, no image push.
- Contacting a registry or a forge. Pins are not cloned and versions are not downloaded. The fake SHAs in the specimens (`c0ffee…`) are not resolved.
- Package runtimes, and any git runtime other than `github` + repo `manifold/runtime` + command `manifold` + args `["--manifest", "manifest.json"]`.
- Tool installs other than a local `usage` file. That excludes skills (git or package), package tools on npm, PyPI, Cargo, Conan, and Composer, MCP stdio, MCP streamable HTTP, and OAuth.
- The specimen skill `joshuaroll/wikipedia-research-skill`. The runnable manifest does not use it.
- Child agents, config entries (text, secret, or boolean), and provider tools (`model.providerTools`).
- Prompt files whose path starts with `../`.
- Integrity checks against a registry tarball. A pin that sets `integrity` is checked only against the local digest in section 4.
- Choosing https versus ssh, building child images, injecting secrets, filling omitted policy defaults, and rewriting the manifest.
- Passing the caller's question. The image command has no question argument and no question environment variable.
- Hook execution, model calls, and workflow orchestration.
- A TypeScript compile, a runtime install step, and lifecycle scripts (`prepare`, `preinstall`, `postinstall`).

`policy` is copied through unchanged. The harness applies policy. The bootloader does not.

## 3. Stack, and why

**Node.js 22 and plain JavaScript.** One file is the CLI, one file is the library, tests use `node --test`. There is no compile step. The only dependency is **Ajv 8**, loaded from `ajv/dist/2020.js`, constructed with `{ strict: false, allErrors: true }`.

**Schema validation.** The manifest's `$schema` is Draft 2020-12, and `input` / `output` must be validated against that meta-schema. `ajv/dist/2020.js` bundles the meta-schema for `https://json-schema.org/draft/2020-12/schema`, so both checks run without a network fetch. `strict: false` keeps Ajv from rejecting the manifest schema's open `jsonSchema` object.

**Local sibling resolution.** The hooks pin is an npm package name, `@manifold/hooks`. Node resolves that name from a `node_modules` directory next to the workdir. The bootloader copies the sibling folder to `node_modules/@manifold/hooks` and checks `package.json` `name` and `version` before the copy. That is the local stand-in for the registry pin. No `npm install` is required, because v1 hooks have no dependencies.

**Image build.** The bootloader writes a Dockerfile into the dist directory and, when an engine is selected, runs `docker build` or `podman build` with that directory as the context. The base image is `node:22-bookworm-slim`, which provides `node` so the harness can load `@manifold/hooks` with Node's resolver. When neither engine is usable, the dist directory is already the artifact and the build exits 0.

Host tools used by name from `PATH`: `node` (required), `docker` (optional), `podman` (optional). `npm` is not required.

## 4. Exact interfaces other projects rely on

### CLI

Executable name: `manifold-bootloader`.

From the repo root, after `npm install --prefix bootloader`:

```text
node bootloader/bin/manifold-bootloader validate --manifest <file> [--schema <file>] [--repo <dir>]
node bootloader/bin/manifold-bootloader build --manifest <file> [--schema <file>] [--repo <dir>] [--runtime <dir>] [--hooks <dir>] [--out <dir>] [--tag <name>] [--engine auto|docker|podman|dir]
```

`bootloader/package.json` maps the bin name `manifold-bootloader` to `./bin/manifold-bootloader`. The file starts with `#!/usr/bin/env node`.

| Flag | Commands | Default |
| --- | --- | --- |
| `--manifest` | both | required |
| `--schema` | both | `<repo>/spec/schema/manifest.schema.json` |
| `--repo` | both | discovered (below) |
| `--runtime` | build | `<repo>/runtime` |
| `--hooks` | build | `<repo>/hooks` |
| `--out` | build | `<repo>/bootloader/dist/<manifest.name>` |
| `--tag` | build | `<manifest.name>:<manifest.version>` with `+` replaced by `-` |
| `--engine` | build | `auto` |

There are no positional arguments. Unknown flags, a missing `--manifest`, and a missing subcommand exit 2. Paths are resolved from the process cwd.

Repo root discovery, in order:

1. `--repo` when it is passed.
2. Walk upward from `process.cwd()` for a directory that contains `spec/schema/manifest.schema.json`.
3. Walk upward from the directory of the `manifold-bootloader` script the same way.
4. Otherwise exit 2.

`--runtime` and `--hooks` replace those two directories only. They do not change the schema path.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | `validate` passed, or `build` wrote the dist directory. An image was also tagged when the selected engine was `docker` or `podman`. |
| 1 | The manifest failed schema validation, `input` or `output` failed the Draft 2020-12 meta-schema, or a set `integrity` does not match the local digest. |
| 2 | Bad arguments, unreadable path, invalid JSON, repo root not found, or a `usage` / `./` prompt path escapes the manifest directory. |
| 3 | A required local file is missing or the hooks package identity is wrong (see below). |
| 4 | The manifest is schema-valid and uses a feature section 2 excludes. |
| 5 | `--engine docker` or `--engine podman` was asked for and that engine is missing, its daemon is down, or the image build failed. The dist directory is already written. Stdout is empty. |

`validate` uses only 0, 1, and 2. Schema errors go to stderr, one per line: `<instancePath>: <message>`. Success writes no stdout.

Exits 1–4 happen before the dist directory is replaced, so an older `--out` is left as it was. Once the manifest is valid and v1-buildable, `build` deletes and recreates `--out`, then runs the engine. Exit 5 means that directory is runnable and the image was not tagged. Exit 0 is the only code that prints the stdout JSON.

### How a local build finds `runtime/` and `hooks/`

Harness directory:

- `--runtime <dir>` when passed.
- Otherwise `<repo>/runtime` when `runtime` is omitted.
- Otherwise `<repo>/runtime` when `runtime` is a git pin with `forge` `github`, repo `manifold/runtime`, command `manifold`, and args exactly `["--manifest", "manifest.json"]`. `ref` is accepted and not compared to a commit. `host`, when present, must be `github.com`.
- Otherwise exit 4.

The harness directory must contain `bin/manifold`. If that file is missing, exit 3 with stderr `runtime/bin/manifold not found`. The bootloader copies the tree and sets the executable bit on the copy. It does not compile the harness and it does not run `npm install` inside it.

If `<runtime>/package.json` has a non-empty `dependencies` or `optionalDependencies` object and `<runtime>/node_modules` is missing, exit 3 with stderr `runtime/node_modules not found`. The runtime project installs its own dependencies before `build`. The copy includes `node_modules` and excludes every directory named `.git`.

Hooks directory, only when the manifest has at least one hook:

- Every hook's package must be `ecosystem` `npm`, `name` `@manifold/hooks`, `version` `1.0.0`. Any other package exits 4.
- `--hooks <dir>` when passed, otherwise `<repo>/hooks`.
- `<hooks>/package.json` must exist, parse, and say `"name": "@manifold/hooks"` and `"version": "1.0.0"`. Otherwise exit 3.
- `dependencies` and `optionalDependencies` must be absent or empty. Otherwise exit 4. The copy excludes directories named `node_modules` or `.git`.

A manifest with no hooks does not read `hooks/`.

### Manifest citation-researcher hands over

Path: `citation-researcher/manifest.json`.

`spec/example/manifest.json` has no hooks and its tool is a git skill, so `build` exits 4. `spec/example/manifest.full.json` pins extra tools, agents, config, and provider tools, so `build` exits 4. Both still pass `validate`. The runnable file is the short specimen plus the question input and the four hooks, with `runtime` omitted and the skill replaced by a local tool.

`citation-researcher/manifest.json`:

```json
{
  "$schema": "../spec/schema/manifest.schema.json",
  "name": "citation-researcher",
  "description": "Answer a question with citation-backed findings.",
  "version": "1.0.0",
  "author": "manifold",
  "license": "MIT",
  "goals": ["Return findings a person can verify from the citations."],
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
  "tools": {
    "wikipedia-research": {
      "description": "Citation-backed Wikipedia extraction.",
      "usage": "./tools/wikipedia-research/README.md"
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

Citation-researcher also adds `citation-researcher/tools/wikipedia-research/README.md`. That file is the whole v1 tool payload. The bootloader copies that one file. It does not copy neighboring files.

`build` also accepts zero or more local tools (a tool object whose `usage` matches `^\./.+`). Each `usage` path is resolved from the manifest's directory, must stay inside that directory, and must be a regular file. A missing file exits 3. A tool with `type`, `package`, `source`, or `protocol` exits 4.

A `prompt` that starts with `./` is copied the same way. The specimens' inline prompt is copied only as part of `manifest.json`.

`build` exits 4 when `agents` has any entry, `config` has any entry, or `model.providerTools` is a non-empty array.

The file written to `manifest.json` in the layout is the exact input bytes. Omitted `runtime` is not filled in. `$schema` is not rewritten.

### Image and directory layout

Dist directory (`--out`, default `bootloader/dist/citation-researcher/`):

```text
manifest.json
build-info.json
Dockerfile
bin/manifold
runtime/                          copy of the harness tree, including node_modules, excluding .git
runtime/bin/manifold
node_modules/@manifold/hooks/     present when hooks are pinned
tools/wikipedia-research/README.md
```

`bin/manifold` is this wrapper, mode `0755`:

```sh
#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
if [ -d "$ROOT/node_modules" ]; then
  NODE_PATH="$ROOT/node_modules${NODE_PATH:+:$NODE_PATH}"
  export NODE_PATH
fi
exec "$ROOT/runtime/bin/manifold" "$@"
```

The wrapper changes to the dist root before exec, so the caller's cwd does not matter. The harness process sees cwd as the directory that contains `manifest.json`, and argv `--manifest` `manifest.json`. It opens `manifest.json` from that cwd.

Local command:

```text
bootloader/dist/citation-researcher/bin/manifold --manifest manifest.json
```

Image, built from that directory:

```dockerfile
FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
COPY node_modules /app/node_modules
COPY tools /app/tools
ENV NODE_PATH=/app/node_modules
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
```

`COPY node_modules` and `COPY tools` are omitted from the generated file when those directories were not written. The image therefore has:

| Path | Role |
| --- | --- |
| `/app` | workdir |
| `/app/manifest.json` | exact manifest bytes |
| `/app/build-info.json` | digest record |
| `/app/bin/manifold` | wrapper, the process the image starts |
| `/app/runtime/bin/manifold` | harness the wrapper execs |
| `/app/node_modules/@manifold/hooks` | hooks package, when pinned |
| `/app/tools/wikipedia-research/README.md` | local tool usage file |

Start contract when `runtime` is omitted, and when it is the `manifold/runtime` git stand-in: command `manifold`, args `--manifest` `manifest.json`. In the image that is `ENTRYPOINT ["/app/bin/manifold"]` and `CMD ["--manifest", "manifest.json"]`. A caller adds no arguments:

```text
docker run --rm -i citation-researcher:1.0.0
podman run --rm -i citation-researcher:1.0.0
```

Node resolves `@manifold/hooks` from `/app/node_modules` for a module loaded from `/app/runtime/`. `NODE_PATH` is set for CommonJS as well. The bootloader does not re-export the hooks and does not define their function signatures.

### Digest record

`build-info.json` is written into the dist root and into the image at `/app/build-info.json`:

```json
{
  "bootloader": "1.0.0",
  "name": "citation-researcher",
  "version": "1.0.0",
  "runtime": {
    "kind": "default",
    "path": "/absolute/path/runtime",
    "command": "manifold",
    "args": ["--manifest", "manifest.json"]
  },
  "packages": [
    {
      "ecosystem": "npm",
      "name": "@manifold/hooks",
      "version": "1.0.0",
      "resolved": "file:hooks",
      "integrity": "sha256-<base64>"
    }
  ],
  "tools": [
    { "id": "wikipedia-research", "usage": "./tools/wikipedia-research/README.md" }
  ],
  "engine": "dir"
}
```

`runtime.kind` is `default` when the manifest omits `runtime`, and `local-git` when the git stand-in was used. `path` is the absolute harness directory that was copied. `engine` is `dir`, `docker`, or `podman`. `packages` is `[]` when no hooks were pinned. `tools` lists every local tool that was copied.

Digest algorithm for a directory (used for the hooks tree after the `node_modules` and `.git` exclusions):

- Collect regular files.
- Sort relative POSIX paths by UTF-8 byte order.
- SHA-256 the concatenation of, for each file: UTF-8 path, `0x00`, raw bytes, `0x00`.
- `integrity` is `sha256-` plus the standard base64 of that digest.

When a hook package sets `integrity` and the value differs, exit 1. The specimen hooks omit `integrity`, so the field is computed and stored.

### `build` stdout

One JSON object, no other stdout. Logs go to stderr.

```json
{
  "ok": true,
  "name": "citation-researcher",
  "version": "1.0.0",
  "out": "/absolute/path/bootloader/dist/citation-researcher",
  "cwd": "/absolute/path/bootloader/dist/citation-researcher",
  "command": [
    "/absolute/path/bootloader/dist/citation-researcher/bin/manifold",
    "--manifest",
    "manifest.json"
  ],
  "image": null,
  "engine": "dir"
}
```

`cwd` is the directory the harness sees. `command` is the local command. When an image was tagged, `image` is the tag (`citation-researcher:1.0.0`) and `engine` is `docker` or `podman`. When the engine is `dir`, `image` is null.

### Engine selection

`--engine auto`:

1. `docker` is on `PATH` and `docker info` exits 0 → docker.
2. Else `podman` is on `PATH` and `podman info` exits 0 → podman.
3. Else `dir`. The dist directory is still written. Exit 0.

`--engine dir` never calls an engine. `--engine docker` and `--engine podman` exit 5 when that binary is missing, the info command fails, or `build -t <tag> -f Dockerfile <out>` fails.

Image command, context `<out>`:

```text
docker build -t citation-researcher:1.0.0 -f Dockerfile .
podman build -t citation-researcher:1.0.0 -f Dockerfile .
```

`bootloader/dist/` is already covered by the repo `.gitignore` entry `dist/`.

## 5. Files to create

Implementation creates these files and no others in the repo. The dist directory, `node_modules`, and the generated Dockerfile are build output.

```text
bootloader/package.json
bootloader/bin/manifold-bootloader
bootloader/lib/bootloader.js
bootloader/test/bootloader.test.js
bootloader/test/fixtures/runtime-ok/bin/manifold
bootloader/test/fixtures/hooks-ok/package.json
bootloader/test/fixtures/hooks-ok/index.js
bootloader/test/fixtures/agent/manifest.json
bootloader/test/fixtures/agent/tools/wikipedia-research/README.md
bootloader/test/fixtures/invalid.json
bootloader/test/fixtures/bad-output.json
bootloader/test/fixtures/skill.json
```

`package.json` is private, name `@manifold/bootloader`, version `1.0.0`, engines `node >= 22`, one dependency `ajv`, and the `manifold-bootloader` bin above.

`lib/bootloader.js` exports:

```text
findRepo(startDir) -> absolute path | null
validateManifest(manifest, schema) -> { ok: true } | { ok: false, errors: [{ instancePath, message }] }
assertBuildable(manifest) -> { ok: true } | { ok: false, code: 4, message }
localDigest(dir) -> "sha256-..."
stage(options) -> writes the dist directory and returns the build-info object
buildImage(options) -> { engine, image }
```

`stage` options are `{ manifestPath, schemaPath, repo, runtimeDir, hooksDir, outDir, tag, engine }`. The CLI is the only parser of `process.argv`. Tests call the exports and spawn the CLI.

The fixture harness `runtime-ok/bin/manifold` is a shell script that prints one JSON line of `{ cwd, argv }` and exits 0. The fixture hooks package is named `@manifold/hooks` at version `1.0.0` with an empty dependency list. The fixture manifest matches the citation-researcher shape in section 4, with `runtime` omitted.

Citation-researcher, in its own project, creates `citation-researcher/manifest.json` and `citation-researcher/tools/wikipedia-research/README.md`. The bootloader does not create those.

## 6. How it is tested, with the test commands

From the repo root:

```text
npm install --prefix bootloader
node --test bootloader/test/bootloader.test.js
```

The suite uses fixtures and the two specimens. It does not require `citation-researcher/manifest.json`, a live engine, or a network. Docker and podman are not invoked by the default suite.

Cases:

1. `validate` on `spec/example/manifest.json` and `spec/example/manifest.full.json` exits 0.
2. A missing `name`, and an `output` that is not a Draft 2020-12 schema (`"required": "answer"`), exit 1. Stderr contains the instance path.
3. Invalid JSON exits 2.
4. `build --engine dir` of the fixture agent, with `--runtime` and `--hooks` pointed at the fixtures, exits 0. The dist tree contains `manifest.json` (byte-identical to the input), `bin/manifold`, `runtime/bin/manifold`, `node_modules/@manifold/hooks/package.json`, `tools/wikipedia-research/README.md`, `build-info.json`, and `Dockerfile`. `build-info.json` `runtime.kind` is `default`, `runtime.command` is `manifold`, and `runtime.args` is `["--manifest", "manifest.json"]`.
5. Running `<out>/bin/manifold --manifest manifest.json` from a cwd that is not the dist root exits 0. The stub records cwd equal to the dist root and argv `["--manifest", "manifest.json"]` after the script path.
6. The same build with a manifest that pins the `manifold/runtime` git stand-in (command and args as in section 4) reports `runtime.kind` `local-git` and the same command and args.
7. A missing `bin/manifold` exits 3. A hooks `package.json` whose name is not `@manifold/hooks` exits 3. A missing usage file exits 3.
8. A skill tool, a non-empty `agents` object, a hook package other than `@manifold/hooks@1.0.0`, and a git runtime repo other than `manifold/runtime` each exit 4.
9. `build` of `spec/example/manifest.json` and of `spec/example/manifest.full.json` each exit 4.
10. A hook `integrity` that does not match `localDigest` exits 1. A matching integrity exits 0 and is stored unchanged.
11. `--engine docker` with `PATH` containing neither `docker` nor `podman` exits 5, stdout is empty, and the dist directory from the staged fixture is present. The test invokes the CLI with `process.execPath`, so Node itself stays available.
12. Stdout of a successful `build` parses as the JSON object in section 4, and `engine` is `dir` with `image` null.

After citation-researcher has added its manifest, this command is the integration check. It is not part of the bootloader unit suite until that file exists:

```text
node bootloader/bin/manifold-bootloader build --manifest citation-researcher/manifest.json --engine dir
bootloader/dist/citation-researcher/bin/manifold --manifest manifest.json
```

The second command succeeds once `runtime/bin/manifold` exists. Until the runtime project lands that file, the integration command exits 3. The unit suite stays green because it uses the fixture harness.

## 7. Dependencies on the other four projects

**Runtime.** Before a real `build`, `runtime/bin/manifold` exists and is the harness. If `runtime/package.json` lists dependencies, `runtime/node_modules` is already installed. The process is started as `manifold --manifest manifest.json` with cwd `/app` in the image and cwd `bootloader/dist/<name>/` locally. The harness reads `manifest.json` from that cwd. The bootloader does not add a question flag, a question environment variable, or a rewritten `model`. Loading `@manifold/hooks` is a Node resolution from `/app/node_modules` (local: `<dist>/node_modules`). The bootloader does not define how the question arrives or how the result is printed. Runtime and workflow share that channel. The bootloader's start command leaves stdin, stdout, and the environment available for it.

**Hooks.** `hooks/package.json` is exactly name `@manifold/hooks`, version `1.0.0`, with no dependencies and no install scripts. The bootloader copies the directory onto `node_modules/@manifold/hooks`. Export names and the four hook function signatures belong to the hooks project and the runtime. The ids and events the package must implement are the specimen's: `compact` / `before_model`, `redact-secrets` / `before_tool`, `log-tool` / `after_tool`, `check-output` / `before_return`.

**Citation-researcher.** It writes `citation-researcher/manifest.json` as in section 4 and `citation-researcher/tools/wikipedia-research/README.md`. It omits `runtime`. It does not point `build` at `spec/example/`. The resulting image tag is `citation-researcher:1.0.0`. The resulting directory is `bootloader/dist/citation-researcher/`.

**Workflow.** It starts the image with no extra arguments: `docker run --rm -i citation-researcher:1.0.0` or `podman run --rm -i citation-researcher:1.0.0`. When `build` reported `"engine": "dir"` and `"image": null`, it runs `bootloader/dist/citation-researcher/bin/manifold --manifest manifest.json` instead. It does not validate the manifest and it does not install hooks. The question and the JSON result use the channel runtime defines on stdin and stdout of that process.

Build order is unchanged: bootloader, then runtime, then hooks, then citation-researcher, then workflow. The bootloader unit suite does not import those projects. A full reader path needs their files to exist.

## 8. Risks

- **The git `ref` is not the bytes that get built.** v1 maps every `manifold/runtime` ref, including `c0ffee0000000000000000000000000000000001`, onto the working tree. A later fetch-by-SHA will build different code than a local build of the same manifest.
- **`auto` can succeed without an image.** A present `docker` binary with a stopped daemon falls through to `dir` and exits 0. Workflow must read `engine` and `image` from `build` stdout. Assuming the tag exists whenever `build` exits 0 will fail on a machine with no daemon.
- **Host `node_modules` are copied into the image.** They match the host platform. This repository's v1 target is Linux, which matches `node:22-bookworm-slim`. A macOS `node_modules` copied into that image will not run native addons.
- **Hooks must stay dependency-free.** A dependency added to `@manifold/hooks` makes `build` exit 4. Switching the copy to `npm install` would be a new design: lifecycle scripts and absolute symlinks break the image context.
- **The harness path is fixed.** Code that looks for `manifest.json` beside `runtime/bin/manifold` will not see it. The file is at the workdir root, opened relative to cwd.
- **Ajv `strict: false` is load-bearing.** Turning strict mode on is likely to reject the manifest schema's open `input` and `output` objects or the specimens' defaults. The meta-schema pass is what checks those two schemas.
- **`citation-researcher/manifest.json` does not exist yet.** Unit tests use fixtures. The integration command in section 6 exits 2 until citation-researcher adds the file, and exits 3 until runtime adds `bin/manifold`.
- **The base image pull needs network.** `--engine dir` does not. An explicit `--engine docker` or `--engine podman` that cannot run exits 5 after the dist directory is written, with empty stdout. The local command is `<out>/bin/manifold --manifest manifest.json`. `--engine auto` on a machine with no usable daemon writes that same directory and exits 0 with `"engine": "dir"`.
- **Tag characters.** A semver `+` build suffix is rewritten to `-` in the image tag only. The citation-researcher version `1.0.0` needs no rewrite, so the tag workflow uses is `citation-researcher:1.0.0`.
