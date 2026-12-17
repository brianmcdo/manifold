---
name: using-manifold
description: >-
  Use when validating, building, running, or authoring a Manifold agent in
  this repository: manifest.json, manifold-bootloader, the manifold harness,
  @manifold/hooks, citation-researcher, the local registry, or a Windmill
  flow that starts the image. Use when a manifest validates but build exits
  4, when stdout is empty, or when MANIFOLD_MODEL_CMD is missing.
---

# Using Manifold

Package an agent as `manifest.json`, stage it with `manifold-bootloader`, and run `manifold` against a local model program. Exit 0 prints one compact JSON value and a newline. Any other exit leaves stdout empty. Diagnostics go to stderr.

Repo editing rules, the evaluation, and the document order are in `AGENT.md` at the repository root. Leave `spec/` unchanged unless the task is the schema.

## Choose the operation

| Goal | Do this |
| --- | --- |
| Check a manifest against the schema | `validate` |
| Run the example agent on this machine | `build --engine dir`, then the staged `bin/manifold` |
| Produce an image tag | `build` with a Docker or Podman daemon up |
| Hand the JSON to Windmill | Build and tag `citation-researcher:1.0.0` on that daemon, then use `workflow/` |
| Store a package locally | `manifold-registry` |
| Change the harness, hooks, or bootloader | `AGENT.md`, then the package README |

`spec/example/manifest.json` and `spec/example/manifest.full.json` are schema-valid. `build` of either exits 4. The runnable manifest is `citation-researcher/manifest.json`.

## Install

Node.js 22 or newer. The registry package declares `>=22.13`.

```sh
npm install --prefix runtime
npm install --prefix bootloader
```

`build` copies `runtime/node_modules`. It does not run `npm install`. A missing `runtime/node_modules` exits 3.

## Validate

Paths resolve from the process cwd. There are no positional arguments.

```sh
node bootloader/bin/manifold-bootloader validate \
  --manifest citation-researcher/manifest.json
```

Exit 0 prints nothing. Exit 1 is a schema failure: stderr lines are `<instancePath>: <message>`. Exit 2 is a bad argument, unreadable file, or invalid JSON.

## Build and run the example

```sh
node bootloader/bin/manifold-bootloader build \
  --manifest citation-researcher/manifest.json \
  --engine dir
```

Stdout is one JSON object. `engine` is `dir` and `image` is `null`. `command` is the staged wrapper. When `fixtures/fake-model` was copied, `env.MANIFOLD_MODEL_CMD` is its absolute path inside `out`. The default directory is `bootloader/dist/citation-researcher/`.

```sh
printf '%s\n' '{"question":"What does the compact hook do?"}' \
  | bootloader/dist/citation-researcher/bin/manifold --manifest manifest.json
```

Exit 0 prints:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

The wrapper sets `MANIFOLD_MODEL_CMD` to `fixtures/fake-model` when that variable is unset and the fixture was copied. A run with neither `MANIFOLD_MODEL_CMD` nor `--model-cmd` exits 2 before the loop. `model.id` is sent to that program. It does not select an API.

Omit `--engine`, or pass `--engine auto`, to tag an image when `docker info` or `podman info` exits 0. Otherwise the directory is still written and `engine` is `dir`.

```sh
printf '%s' '{"question":"What does the compact hook do?"}' \
  | docker run --rm -i citation-researcher:1.0.0
```

The container command is `manifold --manifest manifest.json`. Workdir is `/app`. The caller adds no arguments and no environment.

## Author a manifest this bootloader can build

Required: `name` (kebab-case), `description`, `version` (semver), `author`, `license`, `model.id`, `prompt`, and `output` as a Draft 2020-12 JSON Schema. Add `input` when the agent reads structured stdin. The citation-researcher input is `{"question":"<non-empty string>"}`.

`build` exits 4 unless every item below holds:

- `runtime` is omitted, or it is the git pin `forge: github`, `repo: manifold/runtime`, `command: manifold`, `args: ["--manifest", "manifest.json"]`.
- `prompt` is inline text or a `./` path inside the manifest directory. A `../` prompt is refused.
- Every tool is a local `usage` path matching `./…`, resolved from the manifest directory. Skills, package tools, and MCP servers are refused.
- Every hook package is npm `@manifold/hooks@1.0.0`. The sibling `hooks/` tree declares no dependencies.
- `model.providerTools`, `agents`, and `config` are absent or empty.

Put an executable `run` in the directory that contains the tool's `usage` file. The harness spawns `run` with empty argv, that directory as cwd, and stdin `JSON.stringify(arguments) + "\n"`. Stdout is one JSON value. Citation paths in the example use forward slashes and are relative to the manifest directory.

The model program reads one JSON request plus a newline and writes one JSON object. A tool turn is `{ "message": { "role": "assistant", "content": "", "toolCalls": [{ "name": "citations", "arguments": { "query": "..." } }] } }`. A final turn puts the output object in `message.content` as a JSON string. `fixtures/fake-model` is the specimen of that protocol.

`policy.maxSteps` counts model calls. The example sets it to 8 and `toolChoice` to `auto`. A tool with `stop: true` ends the loop; this bootloader can stage one only when the tool is still a local `usage` file. The example has no stop tool.

Hooks the harness will call, if listed: `compact` on `before_model`, `redact-secrets` on `before_tool`, `log-tool` on `after_tool`, `check-output` on `before_return`. They are in-process imports of `@manifold/hooks`, not subprocesses.

## Registry

The registry is optional and separate. Start it, then publish from an agent directory (has `manifest.json`) or a library directory (has `package.json` and no root manifest).

```sh
node registry/bin/manifold-registry serve
node registry/bin/manifold-registry adduser --name <name> --password <password>
node registry/bin/manifold-registry login --name <name> --password <password>
node registry/bin/manifold-registry publish citation-researcher
node registry/bin/manifold-registry install citation-researcher@1.0.0 --out <empty-dir>
```

`serve` prints `{"ok":true,"host":"127.0.0.1","port":4873,"url":"http://127.0.0.1:4873"}` and stays in the foreground. `MANIFOLD_REGISTRY` overrides that URL. Installing from the registry does not make `manifold-bootloader build` fetch the package.

## Windmill

`workflow/docker-compose.yml` serves Windmill CE on `127.0.0.1:8000`. Set `POSTGRES_PASSWORD` first; compose has no default. The flow path is `f/manifold/citation_researcher`. Its input is `{"question":"<non-empty string>"}` and its result is the parsed stdout. Build and tag `citation-researcher:1.0.0` on the same Docker daemon before expecting the flow to run this repository's agent. The image seeds `admin@windmill.dev` from a bootstrap password; change it before running a flow. The worker does not mount the host Docker socket. It uses a proxy that accepts only `docker run --rm -i citation-researcher:1.0.0`. The residual risk is in `SECURITY.md`.

## Exit codes

| Code | `manifold-bootloader build` | `manifold` |
| --- | --- | --- |
| 0 | Dist directory written. Image tagged when the engine was `docker` or `podman`. | Output schema accepted. |
| 1 | Schema, Draft 2020-12 meta-schema, or integrity failure. | Loop started and failed. |
| 2 | Bad arguments, unreadable path, invalid JSON, or a path that escapes the manifest directory. | Loop did not start. |
| 3 | Required local file missing, or hooks package is not `@manifold/hooks@1.0.0`. | — |
| 4 | Schema-valid manifest uses a feature this bootloader does not install. | — |
| 5 | Requested Docker or Podman engine missing, daemon down, or image build failed. Dist is already written. | — |

## Tests

```sh
npm test --prefix runtime
node --test bootloader/test/*.test.js
npm test --prefix hooks
npm test --prefix citation-researcher
node --test citation-researcher/test/golden.test.js
npm test --prefix registry
```

`npm test --prefix workflow` needs Docker and skips when `docker info` fails. The golden test is the separate `citation-researcher` command. It builds with `--engine dir` and runs the harness on the golden question.

## Common mistakes

- Treating `spec/example/` as the agent to run. Validate those files. Build `citation-researcher/manifest.json`.
- Reading a non-zero exit as a JSON failure on stdout. Stdout is empty. Read stderr.
- Calling a model provider. Set `MANIFOLD_MODEL_CMD` or `--model-cmd` to a local program.
- Expecting `build` to clone a forge, contact the registry, or install skills, MCP servers, child agents, or config.
- Adding dependencies to `hooks/`. `build` exits 4.
- Looking for `citation-researcher/build/`. The staged tree is `bootloader/dist/citation-researcher/`.
