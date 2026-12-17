# Shared contract

This file wins when it disagrees with `docs/research/`. Research notes still supply the behavior this file does not restate. Do not edit `spec/`.

## Stack

Plain JavaScript, ESM, Node `>=22`. No TypeScript and no compile step. The image base is `node:22-bookworm-slim`. Each Node project has its own `package.json` and installs with `npm install --prefix <dir>`. Tests are `node --test`. Tests do not open a network connection and do not call a model provider.

## Process boundary

Image tag `citation-researcher:1.0.0`. Workdir `/app`. Start command, with no extra arguments and no caller-supplied environment:

```text
manifold --manifest manifest.json
```

Stdin is one JSON document, `{"question":"<non-empty string>"}`. Stdout on exit 0 is one compact JSON object and a newline, and nothing else:

```json
{"answer":"<non-empty string>","citations":["<non-empty string>"]}
```

Any other exit leaves stdout empty. Diagnostics go to stderr.

The only build directory is `bootloader/dist/<manifest.name>/`. There is no `citation-researcher/build/`.

## Bootloader

CLI name `manifold-bootloader`. Subcommands `validate` and `build`. Flags, exit codes 0–5, repo discovery, and `build` stdout fields `ok`, `name`, `version`, `out`, `cwd`, `command`, `image`, and `engine` are the ones in `docs/research/bootloader.md` sections 4 CLI through Engine selection.

Additions:

- `build` stdout also includes `env`. When `fixtures/fake-model` was copied, `env.MANIFOLD_MODEL_CMD` is the absolute path of that file inside `out`. Otherwise `env` is `{}`.
- The harness file that must exist is `runtime/bin/manifold`. The bootloader does not compile it. If `runtime/package.json` has dependencies, `runtime/node_modules` must already exist or `build` exits 3.
- Hooks copy: a pin of npm `@manifold/hooks` `1.0.0` copies the sibling `hooks/` tree to `node_modules/@manifold/hooks`. The package has no dependencies.
- From the manifest directory, `build` copies `manifest.json` byte for byte, the parent directory of each local tool `usage` file, and `fixtures/` when that directory exists. It does not copy `test/` or the project `README.md`.
- `bin/manifold` is the shell wrapper in the bootloader research. Before `exec`, if `MANIFOLD_MODEL_CMD` is unset and `$ROOT/fixtures/fake-model` exists, the wrapper exports `MANIFOLD_MODEL_CMD` to that absolute path.
- Dockerfile: `FROM node:22-bookworm-slim`, `WORKDIR /app`, `ENV NODE_PATH=/app/node_modules`, `USER node`, `ENTRYPOINT ["/app/bin/manifold"]`, `CMD ["--manifest", "manifest.json"]`. When `fixtures/fake-model` exists, also `ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model`. The image copies each staged tool directory and a `./` prompt file, not only `tools/`.

`validate` accepts both files in `spec/example/`. `build` of either exits 4. The runnable manifest is `citation-researcher/manifest.json`.

## Runtime

Package `@manifold/runtime`, private, ESM. Bin `manifold` points at `./bin/manifold`, shebang `#!/usr/bin/env node`. Dependency: Ajv 8, Draft 2020-12, `strict: false`.

argv, exit codes, opening messages, loop, repair messages, model request and response, and local-tool spawn are `docs/research/runtime.md` sections 4.2 through 4.8 and 4.10, with these replacements:

- No TypeScript, no `dist/`, no `src/cli.ts`. Implementation lives in `runtime/bin/manifold` and `runtime/src/*.js`.
- Hooks are not a subprocess. The harness imports `{ hooks, HOOK_EVENTS } from "@manifold/hooks"` and calls `hooks[id](event)`. The event and result objects, the call order, and the `hooks.log` rule are `docs/research/hooks.md` section 4, from "When the runtime calls" through "Shared rejection behavior". The runtime applies `messages`, `tool.arguments`, `log`, and `output`. The functions do not.
- Ajv validates a candidate first. `check-output` runs only after Ajv accepts it. Stdout is `result.output`. `ok: false` from any hook fails that attempt as the hooks note describes.
- Model command: `MANIFOLD_MODEL_CMD` or `--model-cmd`. There is no `MANIFOLD_FAKE_MODEL`. Missing both exits 2 before the loop. The image default is set by the bootloader, not by the workflow caller.
- Workdir inside the image is `/app`, not `/work`.

Local tool: resolve `usage` from the manifest directory. Spawn `<that directory>/run` with empty argv, cwd that directory, stdin `JSON.stringify(arguments) + "\n"`, stdout one JSON value. A missing `run` file becomes the synthetic error in the runtime note. Skills, package tools, and MCP are not executed. Their result is `{ "error": "unsupported tool kind", "kind": "<skill|package|mcp>" }`.

## Hooks

`docs/research/hooks.md` is the package contract, including `package.json`, the export map, `hooks[id]`, the event, the result, and the four behaviors. No `./hook` bin and no subprocess wrapper. The package has no dependencies.

## Citation researcher

`citation-researcher/manifest.json` is the runnable manifest. `runtime` is omitted. Two goals, `model.id` `gpt-4o-mini`, `policy.maxSteps` 8, `policy.toolChoice` `auto`, input `{question}`, output `{answer, citations}`, and the four `@manifold/hooks@1.0.0` hooks. No agents, no config, no provider tools, no skill.

The only tool:

```json
{
  "citations": {
    "description": "Search local fixture files and return citation paths a person can open.",
    "usage": "./tools/citations/README.md",
    "progress": "query"
  }
}
```

`tools/citations/run` is an executable Node script. It reads one JSON object from stdin and uses `query`. It searches `fixtures/*.md` next to the manifest. Match rules are `docs/research/citation-researcher.md` section "Tool citations" items 1–6. Stdout is `{"matches":[{"citation":"fixtures/<file>.md","excerpt":"<line>"}]}` with `citation` then `excerpt`, then a newline. `citation` paths use forward slashes and are relative to the manifest directory. Exit 0 when `fixtures/` was readable, including zero matches. The README is human text. The harness does not parse it.

`fixtures/compact.md` is the line `The compact hook runs on before_model.`

`fixtures/redact.md` is the line `The redact-secrets hook runs on before_tool.`

`fixtures/fake-model` is an executable Node script. It speaks the runtime model protocol (`docs/research/runtime.md` section 4.7), not a Python protocol. When the request messages contain no `role: "tool"` message, it returns one tool call named `citations` whose `arguments.query` is `input.question` parsed from the user message content. Otherwise it parses the last tool message content as JSON. `answer` is the first match `excerpt`, or `No citation matched the question.` when `matches` is empty. `citations` is every match `citation` in order. The response `message.content` is `JSON.stringify` of `{answer, citations}`.

Golden stdin `{"question":"What does the compact hook do?"}` yields stdout:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

## Workflow

Windmill CE is the caller. One flow, `f/manifold/citation_researcher`, runs:

```text
docker run --rm -i citation-researcher:1.0.0
```

No extra arguments and no environment. Stdin is `{"question":"<string>"}`. The flow result is the parsed stdout. The test copies that result to `workflow/runs/latest.json`.

The workflow test does not build the agent. It tags a fixture image `citation-researcher:1.0.0` for the run and restores any previous tag. The fixture reads stdin, requires a non-empty string `question`, and writes `{"answer":"fixture","citations":["fixture"]}`. Compose, login, and the flow document are `docs/research/workflow.md` section 4. Pin the Windmill image by the digest the test pulled. Do not leave the tag floating at `:main`.
