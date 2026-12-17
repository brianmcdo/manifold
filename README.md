# Manifold

Manifold packages an agent as a `manifest.json` so another person, or another agent, can validate it, pin it, and run it. The file names the agent, pins the model the author validated, states the prompt, declares the JSON it accepts and returns, and lists the tools, hooks, and child agents it is built from.

This repository holds that spec and a minimal path that runs it. The path validates a manifest, stages a directory (and an image when Docker or Podman is available), runs the harness against a local model program, executes four hooks, and can hand the resulting JSON to a Windmill flow. Tests inject the model. They do not call a provider.

`spec/` is the contract. [`docs/swarm/01-contract.md`](docs/swarm/01-contract.md) is the shared implementation contract. Where a research note disagrees with that file, the contract file wins.

## Repository

| Path | Role |
| --- | --- |
| [`spec/`](spec/README.md) | Manifest schema and two specimen files. Valid means the file validates against the schema. |
| [`bootloader/`](bootloader/README.md) | Packager. `manifold-bootloader` validates a manifest and writes `bootloader/dist/<name>/`. |
| [`runtime/`](runtime/README.md) | Default harness. The image starts `manifold --manifest manifest.json`. |
| [`hooks/`](hooks/README.md) | `@manifold/hooks@1.0.0`. Four pure functions the harness calls in process. |
| [`citation-researcher/`](citation-researcher/README.md) | The runnable example. Answers a question from local fixture files and returns citations. |
| [`workflow/`](workflow/README.md) | One Windmill CE flow that starts image `citation-researcher:1.0.0` and keeps the JSON. |
| [`registry/`](registry/README.md) | Local package registry. Publish, search, and install agents and libraries. The bootloader does not call it. |
| [`docs/research/`](docs/research/bootloader.md) | Design notes for each project. |
| [`docs/swarm/`](docs/swarm/00-brief.md) | Brief, shared contract, and build reports. |
| [`docs/swarm/01-contract.md`](docs/swarm/01-contract.md) | How the five projects depend on each other. |

Sibling folders stand in for registry and git pins. A local build does not publish to npm or GitHub and does not clone a forge. [`registry/`](registry/README.md) is a separate local registry for publishing and installing those packages. The bootloader still copies sibling folders and does not download from it.

## Requirements

- Node.js 22 or newer, with npm. The image base is `node:22-bookworm-slim`.
- A shell that can run `node`.

Docker or Podman is optional. `--engine dir` writes a directory you can run with Node and does not call a daemon. The Windmill example needs a running Docker daemon.

## Run the example

Install the two packages that have dependencies. The bootloader copies `runtime/node_modules` into the build. If that directory is missing, `build` exits 3.

```sh
npm install --prefix runtime
npm install --prefix bootloader
```

Validate the specimens. Both are schema-valid. `validate` writes nothing on success.

```sh
node bootloader/bin/manifold-bootloader validate --manifest spec/example/manifest.json
node bootloader/bin/manifold-bootloader validate --manifest spec/example/manifest.full.json
```

`build` of either specimen exits 4. They name skills, child agents, config, or provider tools that this bootloader does not install. The file it builds is [`citation-researcher/manifest.json`](citation-researcher/manifest.json).

Stage a directory and skip the image. The default output is `bootloader/dist/citation-researcher/`.

```sh
node bootloader/bin/manifold-bootloader build \
  --manifest citation-researcher/manifest.json \
  --engine dir
```

Stdout is one JSON object. `engine` is `dir` and `image` is `null`. `command` is the staged wrapper plus `--manifest manifest.json`.

Ask the question the golden test uses. The wrapper changes to the staged directory, and when `MANIFOLD_MODEL_CMD` is unset it points that variable at `fixtures/fake-model`.

```sh
printf '%s\n' '{"question":"What does the compact hook do?"}' \
  | bootloader/dist/citation-researcher/bin/manifold --manifest manifest.json
```

Exit 0 prints one line:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

Any other exit leaves stdout empty. Diagnostics go to stderr.

### Image

Omit `--engine`, or pass `--engine auto`, when a daemon is up. The bootloader uses Docker when `docker info` exits 0, otherwise Podman when `podman info` exits 0, otherwise the directory only. A successful image build tags `citation-researcher:1.0.0`. Read `engine` and `image` from the JSON. Exit 0 with `"engine": "dir"` means the directory is ready and no tag was created.

```sh
node bootloader/bin/manifold-bootloader build \
  --manifest citation-researcher/manifest.json

printf '%s' '{"question":"What does the compact hook do?"}' \
  | docker run --rm -i citation-researcher:1.0.0
```

The container command is the image `ENTRYPOINT` and `CMD`: `manifold --manifest manifest.json`. Workdir is `/app`. The caller adds no arguments and no environment. `MANIFOLD_MODEL_CMD` is set in the image to `/app/fixtures/fake-model` because that fixture was copied.

`--engine docker` or `--engine podman` exits 5 when that engine is missing, its daemon is down, or `build` fails. The dist directory is already written. Stdout is empty.

### Windmill

[`workflow/docker-compose.yml`](workflow/docker-compose.yml) runs Postgres 16, a Windmill CE server on `127.0.0.1:8000`, and one worker. The server and worker are `ghcr.io/windmill-labs/windmill` pinned by digest. The worker mounts the host Docker socket and runs:

```sh
docker run --rm -i citation-researcher:1.0.0
```

The flow path is `f/manifold/citation_researcher`. Its input is `{"question":"<non-empty string>"}`. The flow result is the parsed stdout. The document is [`workflow/f/manifold/citation_researcher.flow/flow.yaml`](workflow/f/manifold/citation_researcher.flow/flow.yaml).

The workflow project does not build the agent. Its test tags a fixture image `citation-researcher:1.0.0` for the run, restores any previous tag, and writes the result to [`workflow/runs/latest.json`](workflow/runs/latest.json). To have the flow run this repository's agent, build and tag `citation-researcher:1.0.0` on the same Docker daemon first. Set `POSTGRES_PASSWORD` before `docker compose up`. The image seeds `admin@windmill.dev` from a bootstrap password; change it before running a flow. The worker does not mount the host Docker socket. It uses a proxy that accepts only `docker run --rm -i citation-researcher:1.0.0`. Details are in [`workflow/README.md`](workflow/README.md).

## How a run works

1. The bootloader validates `manifest.json` against [`spec/schema/manifest.schema.json`](spec/schema/manifest.schema.json), then checks that `input` and `output` are Draft 2020-12 schemas.
2. From the agent directory it copies `manifest.json` byte for byte, the parent directory of each local tool `usage` file, and `fixtures/` when that directory exists. The agent's `test/` directory and `README.md` stay where they are. The sibling `runtime/` tree is copied, including its `node_modules`, and directories named `.git` are left out. `@manifold/hooks` is copied to `node_modules/@manifold/hooks`. It writes `bin/manifold`, `Dockerfile`, and `build-info.json`.
3. The wrapper starts `runtime/bin/manifold --manifest manifest.json` with the working directory set to the directory that contains the manifest.
4. The harness reads one JSON document from stdin (or from `--input`). It sends goals, then the prompt, then the input, as messages.
5. On each step it runs `before_model` hooks, spawns the model program, and either accepts a final JSON object or runs tools. `before_tool` rewrites arguments. `after_tool` can return a log record, which the harness appends to `hooks.log`.
6. Ajv checks a candidate against `output`. `before_return` runs only after Ajv accepts it. Exit 0 writes the candidate after that hook, as compact JSON and a newline, and nothing else.

`policy.maxSteps` counts model calls. Hook and tool calls do not increment it. The engine's wall-clock timeout is separate. The citation-researcher manifest sets `maxSteps` to 8 and `toolChoice` to `auto`.

A tool with `stop: true` ends the loop. The harness validates that tool's stdout against `output` and does not call the model again. The example agent has no stop tool. Its loop ends when the model returns JSON that validates.

## The manifest

Required fields:

| Field | Meaning |
| --- | --- |
| `name` | Kebab-case identifier. Also the image name and the dist directory name. |
| `description`, `version`, `author`, `license` | Identity. `version` is semver. |
| `model` | At least `id`, the model the author validated. |
| `prompt` | Instruction text, or a path starting with `./` or `../`, resolved from the manifest file. |
| `output` | Draft 2020-12 JSON Schema. The shape a caller can build on. |

Optional sections, all present on [`spec/example/manifest.full.json`](spec/example/manifest.full.json):

- **Goals.** Ordered outcomes. The harness sends them as one system message before the prompt. Omit them when the prompt is the whole instruction.
- **Input.** JSON Schema for stdin. Omit it when the agent takes no structured input. Present input must validate or the harness exits 2 before the model starts.
- **Runtime.** The harness, as a git pin or a package pin, plus the command the image starts. Omit it and the bootloader uses this repo's `runtime/`.
- **Policy.** `maxSteps`, `toolChoice` (`auto`, `none`, `required`), `parallelToolCalls`, and caller-context flags `history`, `pastTools`, `code`, and `files`.
- **Tools.** A local `usage` path, a package, a skill, or an MCP server (stdio or HTTPS).
- **Agents.** Child manifests pinned to git or a package. The engine passes one property of this agent's output in as each child's input.
- **Hooks.** Packages on `before_model`, `before_tool`, `after_tool`, and `before_return`.
- **Config.** Text, secrets, and booleans the caller supplies as environment variables.

A manifest is valid when it validates against the schema. Read [`spec/README.md`](spec/README.md) before the schema. [`spec/example/manifest.json`](spec/example/manifest.json) is the short specimen. The full file fills every optional section.

### Dependencies

`agents`, skills, and the harness share two source shapes.

- A package: `ecosystem` (`npm`, `pypi`, `cargo`, `conan`, or `composer`), `name`, and an exact semver. `integrity` is an SRI digest (`sha256`, `sha384`, or `sha512`).
- A git pin: `forge` (`github`, `gitlab`, or `bitbucket`), `repo`, and `ref`. `ref` is a 40- or 64-character lowercase commit SHA. Omit `host` for github.com, gitlab.com, or bitbucket.org.

`path` selects the manifest inside an agent pin. It defaults to `manifest.json` at the root.

This bootloader does not contact a registry or a forge. Sibling folders stand in for the two pins it can build: omitted `runtime` (or the git pin `github` `manifold/runtime` with command `manifold` and args `["--manifest", "manifest.json"]`), and npm `@manifold/hooks@1.0.0`.

## Bootloader

Executable: `bootloader/bin/manifold-bootloader`. After `npm install --prefix bootloader`, the package bin name is `manifold-bootloader`.

```text
manifold-bootloader validate --manifest <file> [--schema <file>] [--repo <dir>]
manifold-bootloader build --manifest <file> [--schema <file>] [--repo <dir>] [--runtime <dir>] [--hooks <dir>] [--out <dir>] [--tag <name>] [--engine auto|docker|podman|dir]
```

There are no positional arguments. Paths resolve from the process cwd.

| Flag | Commands | Default |
| --- | --- | --- |
| `--manifest` | both | required |
| `--schema` | both | `<repo>/spec/schema/manifest.schema.json` |
| `--repo` | both | walk upward from cwd, then from the script, for `spec/schema/manifest.schema.json` |
| `--runtime` | build | `<repo>/runtime` |
| `--hooks` | build | `<repo>/hooks` |
| `--out` | build | `<repo>/bootloader/dist/<manifest.name>` |
| `--tag` | build | `<name>:<version>`, with `+` replaced by `-` |
| `--engine` | build | `auto` |

| Exit | Meaning |
| --- | --- |
| 0 | `validate` passed, or `build` wrote the dist directory. An image was tagged when the engine was `docker` or `podman`. |
| 1 | Schema validation failed, `input` or `output` failed the Draft 2020-12 meta-schema, or a set `integrity` does not match the local digest. |
| 2 | Bad arguments, unreadable path, invalid JSON, repo root not found, or a `usage` or `./` prompt path escapes the manifest directory. |
| 3 | A required local file is missing (`runtime/bin/manifold`, `runtime/node_modules` when the harness has dependencies, a `usage` file, or `hooks/package.json`), or `hooks/package.json` is not `@manifold/hooks` at `1.0.0`. |
| 4 | The manifest is schema-valid and uses a feature this bootloader does not install. A hooks package that declares dependencies also exits 4. |
| 5 | `--engine docker` or `--engine podman` was requested and that engine is missing, its daemon is down, or the image build failed. The dist directory is already written. |

`validate` uses only 0, 1, and 2. Schema errors go to stderr, one per line: `<instancePath>: <message>`.

`build` stdout, only on exit 0:

```json
{
  "ok": true,
  "name": "citation-researcher",
  "version": "1.0.0",
  "out": "/absolute/path/bootloader/dist/citation-researcher",
  "cwd": "/absolute/path/bootloader/dist/citation-researcher",
  "command": ["/absolute/path/bootloader/dist/citation-researcher/bin/manifold", "--manifest", "manifest.json"],
  "image": "citation-researcher:1.0.0",
  "engine": "docker",
  "env": { "MANIFOLD_MODEL_CMD": "/absolute/path/bootloader/dist/citation-researcher/fixtures/fake-model" }
}
```

`image` is `null` and `env` is `{}` when no image was tagged and `fixtures/fake-model` was not copied. `env.MANIFOLD_MODEL_CMD` is the absolute path inside `out` when that fixture was copied.

The Dockerfile is `FROM node:22-bookworm-slim`, `WORKDIR /app`, `ENV NODE_PATH=/app/node_modules`, `USER node`, `ENTRYPOINT ["/app/bin/manifold"]`, `CMD ["--manifest", "manifest.json"]`. It copies each staged tool directory and a `./` prompt file. When `fixtures/fake-model` exists, it also sets `ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model`.

`build` exits 4 for a prompt path that starts with `../`, a runtime pin other than the `manifold/runtime` git stand-in, any `model.providerTools` entry, any `agents` entry, any `config` entry, a hook package other than npm `@manifold/hooks@1.0.0`, a `@manifold/hooks` tree that declares dependencies, and any tool that is not a local `usage` file (`./…`). Skills, package tools, and MCP servers are in the schema. This bootloader refuses to install them. `validate` still accepts those manifests.

The bootloader does not compile the harness and does not run `npm install` inside the copy. Install `runtime/` first.

## Runtime

Package `@manifold/runtime`, private, ESM. Bin `manifold` is `runtime/bin/manifold` (`#!/usr/bin/env node`). Dependency: Ajv 8, Draft 2020-12, `strict: false`.

```text
manifold [--manifest <path>] [--input <path>] [--model-cmd <path>]
```

Space form and `=` form both work. There are no short flags and no positional arguments.

| Flag | Default |
| --- | --- |
| `--manifest` | `manifest.json` in the process cwd |
| `--input` | read stdin |
| `--model-cmd` | `MANIFOLD_MODEL_CMD` |

The model is a local program, spawned with empty argv. The harness writes one JSON request and a newline to its stdin and reads one JSON object from its stdout. Set `MANIFOLD_MODEL_CMD` or `--model-cmd` before the loop. Missing both exits 2. There is no provider client. `model.id` is sent to that program. It does not select an API.

Request fields the adapter can rely on: `model` (`id`, `fallback`, `images`, `providerTools`, and `reasoning` when the manifest sets it), `policy` (`toolChoice`, `parallelToolCalls`, and `maxSteps` when set), `step`, `messages`, and `tools`. Each offered tool is `{ name, description, parameters }`. `parameters.properties` contains the tool's `progress` name when the manifest sets `progress`.

The response is `{ "message": { "role": "assistant", "content": "", "toolCalls": [] } }`. `role` may be omitted and defaults to `assistant`. A non-empty `toolCalls` array is a tool turn. The harness does not parse `content` as output on that turn. Each call needs `name`. A missing `arguments` becomes `{}`. A missing or empty `id` becomes `c{step}_{index}`.

| Exit | Stdout | When |
| --- | --- | --- |
| 0 | one compact JSON value and a newline | `output` validated |
| 1 | empty | The loop started and failed: model error, hook rejection, `maxSteps` exhausted, stop tool failed, stop candidate rejected |
| 2 | empty | The loop did not start: bad argv, unreadable manifest, missing prompt file, bad input, missing or invalid config, missing model command, hooks package not resolvable |

Local tools are the kind v1 executes. `usage` is a path like `./tools/citations/README.md`, resolved from the manifest directory. The harness spawns `run` in that directory with empty argv, that directory as cwd, and stdin `JSON.stringify(arguments) + "\n"`. Stdout is one JSON value. A missing `run` file becomes `{ "error": "tool executable not found", "path": "<absolute path>" }`. Skills, package tools, and MCP are not executed. Their result is `{ "error": "unsupported tool kind", "kind": "<skill|package|mcp>" }`, and the loop can continue.

Hooks are not a subprocess. The harness imports `{ hooks }` from `@manifold/hooks` and calls `hooks[id](event)`. The functions return data. The harness applies returned messages, tool arguments, the log record, and output.

`config` names match `^[A-Z][A-Z0-9_]*$`. A required value that is unset or empty exits 2 before the model starts. Booleans must be the env strings `true` or `false`. The example agent declares no config.

## Hooks

One package, no dependencies, no CLI. The runtime calls `hooks[id](event)`.

| id | event | What it returns |
| --- | --- | --- |
| `compact` | `before_model` | A shorter transcript. System messages, the first user message, and the last message stay. |
| `redact-secrets` | `before_tool` | The tool call with secrets replaced by `[REDACTED]`. The tool still runs. |
| `log-tool` | `after_tool` | One log record. The runtime appends it as one JSON line to `hooks.log`. |
| `check-output` | `before_return` | A copy of the candidate, or a rejection. It checks a keyword subset, after Ajv has already accepted the value. |

The functions are synchronous and do not write files, read the environment, or use the network. The same input produces the same output. Event and result shapes are in [`docs/research/hooks.md`](docs/research/hooks.md).

## Citation researcher

Identity matches the specimen: name `citation-researcher`, version `1.0.0`, author `manifold`, license `MIT`. `runtime` is omitted, so the bootloader supplies the sibling harness. `model.id` is `gpt-4o-mini`. The prompt tells the model to research the question, use tools, and return only the output schema.

Stdin:

```json
{"question":"<non-empty string>"}
```

Stdout on exit 0:

```json
{"answer":"<non-empty string>","citations":["<non-empty string>"]}
```

The only tool is `citations`. [`citation-researcher/tools/citations/run`](citation-researcher/tools/citations/run) searches `fixtures/*.md` next to the manifest. Stdin is `{ "query": "<string>" }`. Stdout is `{ "matches": [{ "citation": "fixtures/<file>.md", "excerpt": "<line>" }] }`. Citation paths use forward slashes and are relative to the manifest directory. The match rules are in [`citation-researcher/tools/citations/README.md`](citation-researcher/tools/citations/README.md). The harness does not parse that README. It only spawns `run`.

`fixtures/fake-model` speaks the harness model protocol. With no tool message in the request, it calls `citations` and sets `arguments.query` from `input.question` in the user message. After a tool result, `answer` is the first match excerpt, or `No citation matched the question.` when `matches` is empty, and `citations` is every match path in order.

`fixtures/compact.md` is the line `The compact hook runs on before_model.` `fixtures/redact.md` is the line `The redact-secrets hook runs on before_tool.`

This folder has no `build/` directory. The build directory is `bootloader/dist/citation-researcher/`.

## Tests

From the repository root, `npm test` runs the offline suites. Tests use `node --test`. The harness, bootloader, hooks, and citation-researcher suites do not open a network connection and do not call a model provider.

```sh
npm test
```

That command runs, in order:

```sh
npm test --prefix runtime
node --test bootloader/test/*.test.js
npm test --prefix hooks
npm test --prefix citation-researcher
node --test citation-researcher/test/golden.test.js
npm test --prefix registry
```

`citation-researcher`'s `npm test` covers the manifest, the tool, and the fake model. The golden test is separate: it builds with `--engine dir` and runs the harness on the golden question. The bootloader package has no `test` script. Invoke `node --test` on its files as above.

`npm run test:workflow` runs `npm test --prefix workflow`. That suite needs a Docker daemon. When `docker info` fails, that test skips. It is not part of `npm test`.

## Further reading

| Document | Use it for |
| --- | --- |
| [`spec/README.md`](spec/README.md) | What a manifest means, and how one agent depends on another. |
| [`spec/schema/manifest.schema.json`](spec/schema/manifest.schema.json) | The schema. |
| [`docs/swarm/01-contract.md`](docs/swarm/01-contract.md) | Filenames, commands, JSON shapes, and the image contract the five projects share. |
| [`docs/research/`](docs/research/bootloader.md) | Per-project behavior the contract does not restate. |
| Project READMEs | The command and the boundary for that directory. |

Implementation projects leave `spec/` unchanged. The schema and the two examples stay the contract those projects implement.
