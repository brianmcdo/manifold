# Runtime

The harness the image starts. v1 is a Node.js program named `manifold`. It reads a manifest, sends goals, then the prompt, then the input to a fake model process, offers the manifest tools, runs hooks as Node subprocesses, and writes the output JSON when it validates. This file is the contract for bootloader, hooks, citation-researcher, and workflow.

## 1. What v1 does

A reader runs `manifold` against a local manifest and a local model program. The process:

1. Loads the manifest and the prompt (inline text, or a file when the prompt starts with `./` or `../`).
2. Reads the caller’s input JSON from stdin or `--input`.
3. Checks required `config` values in the environment.
4. Builds the opening messages in order: goals, prompt, input.
5. Loops. Each step runs `before_model`, calls the model program, and either executes tool calls (`before_tool`, the tool, `after_tool`) or treats the assistant text as a candidate result.
6. On a candidate, runs `before_return`, validates against `output`, and on success writes that JSON to stdout and exits 0.
7. Stops the loop at `policy.maxSteps` when that field is set.
8. Executes local tools by spawning the `run` file next to the tool’s `usage` document.
9. Honors a tool with `stop: true`: that tool’s JSON result is the candidate, and the loop does not take another model step.
10. Lists every manifest tool on the model request so the model can see the name and description.

The default image command, including when the manifest omits `runtime`, is:

```text
manifold --manifest manifest.json
```

Tests inject the model with `--model-cmd` or `MANIFOLD_MODEL_CMD`. The harness has no network client.

## 2. What v1 does not do

- Call a model provider, honor `model.fallback`, or open a socket. `model.id`, `images`, `reasoning`, and `providerTools` are copied onto the model request and otherwise unused.
- Execute `skill`, `package`, or `mcp` tools. Those entries are still listed for the model. A call to one returns an error result to the model. The Wikipedia skill in the specimen is in this group.
- Clone git pins, install npm packages, or speak MCP (stdio or streamable HTTP). OAuth is out. Child `agents` are out: this process never starts another manifest.
- Publish `@manifold/runtime` to a registry.
- Enforce `policy.history`, `policy.pastTools`, `policy.code`, or `policy.files`. Those keys are container and product flags. The harness ignores them. There is no sandbox inside the process.
- Run tool calls concurrently. `policy.parallelToolCalls` is copied to the model request. The harness runs calls one at a time, in the order the model returned them.
- Stream tokens, emit progress events, or keep a hook process alive between events. `progress` only adds a string property to the tool parameters shown to the model.
- Apply a hidden step cap when `maxSteps` is omitted. The engine’s wall-clock timeout is the backstop.
- Retry after a stop tool. A normal assistant JSON candidate may be repaired on later steps. A stop-tool candidate is final.
- Read `spec/schema/manifest.schema.json` at runtime. The bootloader validates the manifest. The harness checks the fields it consumes and validates `input` and `output` as Draft 2020-12 schemas.

## 3. Stack, and why

**Node.js 24 and TypeScript, ESM.** The hook package is npm (`@manifold/hooks`). The image already needs Node to run that package. The harness uses the same runtime so the bootloader has one toolchain and one base image. The package bin name is `manifold`, which is the executable the specimen pins.

**Hooks are a subprocess, not an in-process import.** The language matches the hook package, and the call is still a process boundary. The harness stdout is the workflow result. `log-tool` has to write logs somewhere. A child process keeps the hook’s stdout as the JSON return value and its stderr as the log. An in-process `import()` would let `console.log` in a hook append bytes to the result. The bootloader does not call hooks. It installs the package into the image workdir. The harness spawns it.

**One runtime dependency: Ajv 8, Draft 2020-12 build.** It validates `input` and `output` offline. The harness strips a top-level `$schema` before compile and does not fetch meta-schemas. `format` is not enforced.

**The model is a second subprocess.** Tests and the image point `MANIFOLD_MODEL_CMD` at a local executable. The harness spawns that path with an empty argv, writes a request JSON to its stdin, and reads one response JSON from its stdout. No shell.

Rejected alternative: a Go or Rust binary named `manifold`. The hook package would still need Node, so the bootloader would carry two toolchains. Matching npm is the smaller build.

## 4. Exact interfaces other projects rely on

### 4.1 Where the bootloader finds this project

Repository root is the directory that contains `spec/schema/manifest.schema.json` and `runtime/package.json`. The local harness is that `runtime/` directory. A local build uses the sibling folder in place of the git pin `manifold/runtime`. The bootloader does not clone that pin for a local run.

Build and install:

```text
npm --prefix runtime install
npm --prefix runtime run build
```

`npm run build` is `tsc -p tsconfig.json && chmod +x dist/cli.js`.

The image has Node 24 on `PATH`. Installing this folder (`npm install` of `runtime/` into a prefix whose `bin` is on `PATH`) exposes the command `manifold`. The bin entry is `./dist/cli.js` with shebang `#!/usr/bin/env node`.

Package identity:

```json
{
  "name": "@manifold/runtime",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "bin": { "manifold": "./dist/cli.js" },
  "engines": { "node": ">=24" }
}
```

`private` is intentional. v1 does not publish the package. The bootloader installs the folder.

Direct invocation without a global install is `node runtime/dist/cli.js`.

### 4.2 argv

```text
manifold [--manifest <path>] [--input <path>] [--model-cmd <path>]
```

Space form and `=` form are both accepted (`--manifest path` and `--manifest=path`). There are no short flags and no positional arguments. An unknown flag, or a flag missing its value, exits 2.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--manifest` | `manifest.json` in the process cwd | Manifest file. Relative paths resolve from cwd. |
| `--input` | read stdin | Input JSON file. When set, stdin is not read. |
| `--model-cmd` | env `MANIFOLD_MODEL_CMD` | Executable path of the model adapter. Overrides the env var. |

The pinned and default image args stay `--manifest manifest.json`. The default path exists so a package pin that omits `args` still finds `manifest.json` in the workdir. The bootloader should pass the flag anyway.

### 4.3 Environment and config

| Name | Required | Meaning |
| --- | --- | --- |
| `MANIFOLD_MODEL_CMD` | yes, unless `--model-cmd` is set | Filesystem path of the model executable. Empty argv. No shell parsing. A wrapper script is the way to add arguments. |
| Each `config[].name` | when `config[].required` is true | Caller-supplied value. Docker `-e` is the image form. |

`config` names match `^[A-Z][A-Z0-9_]*$`. The harness reads only those names. Rules:

- Unset or `""` and `required: true` → exit 2 before the model starts. This includes `DOCS_TOKEN` and `FILE_TOKEN` on the full specimen, even though v1 never opens those MCP servers.
- Unset or `""` and `required: false` → omit the key from the hook `config` object.
- `type: text` or `type: secret` → the string value.
- `type: boolean` → the env value `true` or `false` only. Any other value exits 2. Hooks see a JSON boolean. Local tools inherit the raw environment, so they see the strings `"true"` and `"false"`.

The harness does not prompt, does not load a dotenv file, and does not add config values to model messages.

Missing model command exits 2 before any hook or model spawn.

### 4.4 Process model, cwd, and exit codes

Start the process with **cwd = the manifest directory**. Prompt paths and local tools resolve from the manifest file’s directory. Hook packages resolve from cwd. Those are the same directory when the bootloader uses the default args.

| Exit | Stdout | When |
| --- | --- | --- |
| 0 | one compact JSON value and a single trailing newline | `output` validated |
| 1 | empty | The loop started and failed: model adapter error, hook process error, invalid hook JSON, `maxSteps` exhausted, stop tool failed, stop candidate rejected |
| 2 | empty | The loop did not start: bad argv, manifest unreadable, missing prompt file, bad input, missing or invalid config, model command missing, hook package not resolvable |

Stderr is diagnostic. Other projects do not parse it. On exit 0, stdout contains nothing except `JSON.stringify(output) + "\n"`.

Subprocess stdio:

| Child | Stdin | Stdout | Stderr | cwd | argv |
| --- | --- | --- | --- | --- | --- |
| Model | request JSON + `\n` | response JSON | inherited | process cwd | empty |
| Hook | request JSON + `\n` | response JSON | inherited | process cwd | empty |
| Local tool | arguments JSON + `\n` | result JSON | inherited | directory of `usage` | empty |

Children inherit the harness environment unchanged. Each hook event spawns a new process. Nothing is cached between events.

### 4.5 Loop order

`step` counts model spawns. The first model call is step 1. Hook spawns and tool spawns do not increment it. When `policy.maxSteps` is set, the harness refuses another model call once `step` would exceed it (exit 1, empty stdout). When `maxSteps` is omitted, it keeps going until a candidate is accepted or the engine kills the process.

`policy.toolChoice` defaults to `auto`.

Opening messages, in this order, skipping a part the manifest omits:

1. **Goals**, if `goals` is present: one `system` message. Content is the goal strings joined by `\n`, in array order, with no bullets and no extra wrapper. Two goals become `First goal.\nSecond goal.`.
2. **Prompt**: one `system` message. Content is the prompt string. If `prompt` starts with `./` or `../`, read that UTF-8 file from the manifest directory and use the file bytes as the content, including any trailing newline. Any other string is inline text. A missing file exits 2.
3. **Input**, if the caller supplied a JSON document: one `user` message. Content is `JSON.stringify` of the parsed value (compact, source key order).

Input rules:

- `--input` reads that file. Otherwise, if stdin is a TTY, input is absent. Otherwise read stdin to EOF.
- Empty or whitespace-only input is absent.
- Absent input and an `input` schema → exit 2.
- Absent input and no `input` schema → omit the user message. The short specimen has no `input` schema, so an empty stdin runs with goals and prompt only.
- Present input is parsed as one JSON value. Malformed JSON exits 2.
- When an `input` schema exists, the parsed value must validate. Failure exits 2 and does not start the model.
- When no `input` schema exists, any JSON value is accepted and still becomes the user message.

Then:

```text
step = 0
loop:
  if maxSteps is set and step >= maxSteps: exit 1
  step += 1
  run every before_model hook, manifest order
  spawn the model
  append the assistant message

  if the assistant message has toolCalls:
    if toolChoice is none: exit 1
    for each call, in order:
      run every before_tool hook
      on a hook error: result = { "error": "<text>" }, do not spawn the tool
      else: spawn a local tool, or synthesize an unsupported-kind error
      run every after_tool hook
      if this tool has stop: true and it produced a value:
        candidate = the result after after_tool
        stop the tool loop (do not run later calls)
        go to return
      if this tool has stop: true and it did not produce a value:
        exit 1
      append the tool message
    go to loop

  else:
    if toolChoice is required:
      append user message "tool call required"
      go to loop
    parse assistant content as one JSON value
    if content is empty or not JSON:
      append a user message (see below)
      go to loop
    candidate = parsed value
    go to return

return:
  run every before_return hook
  if a hook sets a non-empty error:
    if this candidate came from a stop tool: exit 1
    else: append that error string as a user message and go to loop
  if a hook set output: candidate = that value
  validate candidate against output
  if valid: write JSON to stdout, exit 0
  if invalid and this candidate came from a stop tool: exit 1
  if invalid: append a user message and go to loop
```

Repair user messages, content exactly:

| Cause | User message content |
| --- | --- |
| Empty assistant content | `output is not JSON: empty content` |
| Content is not one JSON value | `output is not JSON: ` plus the parser message |
| `toolChoice` is `required` and the model called nothing | `tool call required` |
| `before_return` error on a non-stop candidate | the hook’s error string, unchanged |
| Schema validation failed on a non-stop candidate | `output schema validation failed: ` plus the Ajv message |

The assistant message that failed stays in the history, then the user message. `before_return` runs only for a parsed candidate or a successful stop-tool result. It does not run for parse failures, `tool call required`, or a stop tool that never produced a value.

`toolChoice: none` sends `"tools": []` and exits 1 if the model returns any tool call.

Schema repair retries while steps remain. A stop tool does not retry: invalid output, a `before_return` error, a hook rejection, a missing `run`, or a non-zero tool exit all end the process with exit 1 after `after_tool` has seen the failure (except schema and `before_return` failures, which happen after `after_tool` and `before_return`).

### 4.6 Message and tool-call shapes

Hooks and the model adapter use these objects. `arguments` is a JSON object, never a JSON string.

```json
{ "role": "system", "content": "Return findings a person can verify from the citations." }
```

```json
{ "role": "user", "content": "{\"question\":\"What is a manifold?\"}" }
```

```json
{
  "role": "assistant",
  "content": "",
  "toolCalls": [
    { "id": "call_1", "name": "echo", "arguments": { "query": "manifold" } }
  ]
}
```

Omit `toolCalls` when the assistant is not calling tools.

```json
{
  "role": "tool",
  "name": "echo",
  "toolCallId": "call_1",
  "content": "{\"ok\":true}"
}
```

`content` on a tool message is `JSON.stringify` of the result value.

Model adapter response:

```json
{
  "message": {
    "role": "assistant",
    "content": "{\"answer\":\"yes\",\"citations\":[\"https://example.com\"]}"
  }
}
```

`role` may be omitted and defaults to `assistant`. Any other role exits 1. `content` may be omitted and defaults to `""`. Each tool call needs `name`. A missing `arguments` becomes `{}`. A missing or empty `id` becomes `c{step}_{index}` with `index` starting at 0 (`c1_0`). A non-object `arguments` exits 1.

For the short citation-researcher specimen, a one-step success sends this `messages` array on the first model request when stdin is `{"question":"What is a manifold?"}`:

```json
[
  {
    "role": "system",
    "content": "Return findings a person can verify from the citations."
  },
  {
    "role": "system",
    "content": "Research the question. Use tools. Return only the output schema."
  },
  {
    "role": "user",
    "content": "{\"question\":\"What is a manifold?\"}"
  }
]
```

The full specimen’s goals message is the two goal strings joined by one newline.

### 4.7 Fake model adapter

Spawn `MANIFOLD_MODEL_CMD` (or `--model-cmd`). Write one JSON document and a newline. Read stdout as one JSON document. Non-zero exit, a spawn failure after the loop has started, or a body that is not a JSON object with a `message` object: exit 1.

Request:

```json
{
  "model": {
    "id": "gpt-4o-mini",
    "fallback": [],
    "images": false,
    "providerTools": []
  },
  "policy": {
    "toolChoice": "auto",
    "parallelToolCalls": false
  },
  "step": 1,
  "messages": [],
  "tools": []
}
```

Field rules:

- `model.id` is the manifest value.
- `model.fallback` is the manifest array, or `[]` when omitted.
- `model.images` is the manifest boolean, or `false`.
- `model.providerTools` is the manifest array, or `[]`.
- `model.reasoning` is included only when the manifest sets it, as a number.
- `policy.toolChoice` is `auto`, `none`, or `required`.
- `policy.parallelToolCalls` is always present. Omitted in the manifest means `false`.
- `policy.maxSteps` is included only when the manifest sets it.
- `tools` is the offered tool list in manifest key order. It is `[]` when `toolChoice` is `none` or the manifest has no tools.

Each offered tool:

```json
{
  "name": "wikipedia-research",
  "description": "Citation-backed Wikipedia extraction.",
  "parameters": {
    "type": "object",
    "properties": { "topic": { "type": "string" } },
    "additionalProperties": true
  }
}
```

`name` is the manifest key. `description` is the manifest description. `parameters.properties` contains only the `progress` name when the tool sets `progress`, and that property is `{ "type": "string" }`. Omit `properties` when there is no `progress`. Do not send `stop`, source, package, protocol, or URL.

The adapter returns either a final `content` string or `toolCalls`. When `toolCalls` is non-empty, the harness treats the turn as tool calls and does not parse `content` as output.

A test double is a local executable. It reads stdin, optionally records the request, and writes the response. The harness ships that double only under `runtime/test/fixtures/`. The image does not get a default model. Citation-researcher and the bootloader set `MANIFOLD_MODEL_CMD` to their own executable.

### 4.8 Tools

v1 executes one kind: a **local** tool. A local tool has `description` and `usage` (a path matching `^\./.+`) and no `type`.

Resolve `usage` from the manifest directory. The executable is `run` in that file’s directory. For `"usage": "./tools/search/README.md"` the harness spawns `<manifest-dir>/tools/search/run`. The resolved `usage` path and `run` path must stay inside the manifest directory; a path that escapes exits 2 when the tool is called.

`run` is spawned directly (no shell), with argv empty, cwd set to its directory, stdin `JSON.stringify(arguments) + "\n"`, and stdout one JSON value. Exit 0 and JSON stdout produce that value. The smallest `run`:

```javascript
#!/usr/bin/env node
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
process.stdout.write(JSON.stringify({ ok: true, query: args.query ?? null }) + "\n");
```

Synthetic results, used as the tool result and as the tool message body:

| Situation | Result |
| --- | --- |
| `before_tool` returned a non-empty `error` | `{ "error": "<hook text>" }` |
| No `run` file | `{ "error": "tool executable not found", "path": "<absolute path>" }` |
| Non-zero exit | `{ "error": "tool failed", "status": <number> }` |
| Stdout is not one JSON value | `{ "error": "tool returned non-json" }` |
| Name is not a manifest key | `{ "error": "unknown tool", "name": "<name>" }` |
| Kind is skill, package, or mcp | `{ "error": "unsupported tool kind", "kind": "skill" }` |

`kind` is `skill`, `package`, or `mcp`. A tool with `type: "skill"` is `skill`. A tool with `type: "mcp"` is `mcp`. A tool with `package` and `description` and no `type` is `package`.

For a non-stop tool these results are appended as tool messages and the loop continues. `after_tool` still runs. For a stop tool, any of these failures exits 1 after `after_tool`. A successful stop tool does not append a tool message and does not call the model again. Its result value, after `after_tool`, is the candidate passed to `before_return` and then to `output` validation. The candidate is the tool’s stdout value, not the model’s arguments, unless `run` copies the arguments through.

### 4.9 Hooks

The runtime calls a hook only because the manifest lists it. It does not special-case the ids `compact`, `redact-secrets`, `log-tool`, or `check-output`. Those ids are passed through so the hook package can dispatch.

**Resolution.** For a hook entry `{ id, package, on }`, resolve Node subpath `<package.name>/hook` from the process cwd (`node_modules` in the workdir or a parent). Spawn:

```text
process.execPath <absolute path from that resolve>
```

with empty argv. For the specimen, the resolved module is `@manifold/hooks/hook`. Failure to resolve exits 2 before the loop if it happens on the first lookup; a later lookup failure exits 1. The practical rule for the bootloader: install the package before start, in the workdir.

The hooks package `package.json` must include:

```json
{
  "name": "@manifold/hooks",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": "./src/index.js",
    "./hook": "./src/hook.js"
  }
}
```

`./hook` is the file Node executes. The harness does not import `.` and does not call a function named `handle`. A `handle` export may exist so the hooks package can unit-test itself. The wrapper below is the shape that satisfies the harness.

**Wrapper behavior** (`src/hook.js`):

1. Read all of stdin and `JSON.parse` it.
2. Dispatch on `request.hook.id` and `request.hook.on`.
3. Write `JSON.stringify(response) + "\n"` to stdout. That is the only stdout write. `{}` is the no-change response.
4. Write logs with `console.error` or another stderr write.
5. On success, exit 0. On a thrown error, write the message to stderr, write nothing to stdout, and exit 1.

```javascript
import { handle } from "./index.js";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
try {
  const response = await handle(request);
  process.stdout.write(JSON.stringify(response ?? {}) + "\n");
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
```

A non-zero exit or a stdout that is not one JSON object fails the run (exit 1). Arrays, numbers, strings, and `null` are invalid responses. Extra keys are ignored. The harness awaits hooks in manifest order. Each hook sees the replacements from the previous hook on that event.

**Common request fields**, present on every event:

```json
{
  "hook": { "id": "compact", "on": "before_model" },
  "step": 1,
  "config": {}
}
```

`hook.id` and `hook.on` are the manifest entry. `step` is the model step that is about to run (`before_model`) or that produced this call or candidate (the other events). `config` is the filtered config object from section 4.3. Secrets are included so `redact-secrets` can see them. The object does not contain the rest of the environment.

**`before_model`.** All hooks with `on: "before_model"`.

```json
{
  "hook": { "id": "compact", "on": "before_model" },
  "step": 1,
  "config": { "WIKI_LANG": "en", "EXTRA_SOURCES": false },
  "messages": [],
  "tools": []
}
```

`messages` is the current transcript. `tools` is the same list about to be sent to the model, including `[]` when `toolChoice` is `none`.

Response: `{ "messages": [ ... ] }` replaces the transcript when the key is present. The value must be an array of message objects. `{}` leaves the transcript alone. An empty array is a legal replacement. The `error` key is ignored on this event. To abort the run, exit non-zero.

**`before_tool`.** Once per tool call, before spawn. Later hooks see already replaced arguments.

```json
{
  "hook": { "id": "redact-secrets", "on": "before_tool" },
  "step": 1,
  "config": { "FILE_TOKEN": "secret-token" },
  "call": {
    "id": "call_1",
    "name": "search",
    "arguments": { "query": "secret-token manifold" }
  }
}
```

Response:

- `{ "arguments": { "query": "[REDACTED] manifold" } }` replaces arguments when the key is present. The value must be an object. The spawn and later hooks see the new object.
- `{ "error": "blocked" }` skips the spawn when `error` is a non-empty string. `error` wins over `arguments`. Later `before_tool` hooks for this call are not run. The result is `{ "error": "blocked" }`. `after_tool` still runs.
- `{}` leaves arguments unchanged and the tool runs.

**`after_tool`.** Once per tool call, including skipped and failed calls. `call.arguments` is the arguments actually used. `result` is the JSON value from the tool, or the synthetic error object.

```json
{
  "hook": { "id": "log-tool", "on": "after_tool" },
  "step": 1,
  "config": { "FILE_TOKEN": "secret-token" },
  "call": {
    "id": "call_1",
    "name": "search",
    "arguments": { "query": "[REDACTED] manifold" }
  },
  "result": { "hits": [] }
}
```

Response: `{ "result": <any JSON value> }` replaces the result when the key is present, including when the value is `null`. `{}` keeps the result. The `error` key is ignored. The model’s tool message, or the stop-tool candidate, uses the result after the last `after_tool` hook.

**`before_return`.** Once per candidate, after a parsed assistant JSON or a successful stop tool, before schema validation.

```json
{
  "hook": { "id": "check-output", "on": "before_return" },
  "step": 2,
  "config": {},
  "output": {
    "answer": "A manifold is a space that looks locally like Euclidean space.",
    "citations": ["https://example.com/manifold"]
  }
}
```

Response:

- `{ "output": { } }` replaces the candidate when the key is present. Any JSON value. Later `before_return` hooks see it. Schema validation sees the final value.
- `{ "error": "citations must be urls" }` rejects when `error` is a non-empty string. `error` wins over `output`. Later `before_return` hooks do not run. Validation does not run. A non-stop candidate is sent back to the model as that string. A stop-tool candidate ends the run with exit 1.
- `{}` keeps the candidate and validation runs.

Message objects returned in `messages` use the shapes in section 4.6. `role` is one of `system`, `user`, `assistant`, `tool`. `content` is a string. `role: "tool"` requires non-empty `name` and `toolCallId`. A bad replacement exits 1.

Worked order when step 1 calls `echo` and step 2 returns the final JSON:

1. `before_model` for `compact` with the opening messages, step 1.
2. Model returns an `echo` tool call.
3. `before_tool` for `redact-secrets`, step 1.
4. Spawn `echo/run`.
5. `after_tool` for `log-tool` with the `run` result, step 1.
6. `before_model` for `compact` with the transcript including the tool message, step 2.
7. Model returns assistant JSON content.
8. `before_return` for `check-output` with the parsed value, step 2.
9. Validate. Write stdout. Exit 0.

`before_tool` and `after_tool` do not run on step 2. `before_return` does not run on step 1.

### 4.10 Output validation

Ajv 2020, `allErrors: true`, `strict: false`, `validateSchema: false`, formats off. Delete a top-level `$schema` on the schema object before compile so validation stays offline. Compile failure of `input` or `output` exits 2.

Success writes the candidate value:

```text
JSON.stringify(value) + "\n"
```

Key order is the object’s own key order. No pretty-printing. The workflow parses this whole stdout as one JSON value.

### 4.11 Image contract

```text
WORKDIR /work
ENTRYPOINT ["manifold"]
CMD ["--manifest", "manifest.json"]
ENV MANIFOLD_MODEL_CMD=/work/model
```

`/work/manifest.json` is the agent manifest. `/work/node_modules/@manifold/hooks` exists when the manifest lists hooks. Local `run` files sit at the paths `usage` implies, next to the manifest. `/work/model` is an executable the image or the caller supplies. Required config vars are in the container environment.

Workflow invocation:

```text
docker run --rm -i \
  -e MANIFOLD_MODEL_CMD=/work/model \
  citation-researcher \
  < question.json
```

`question.json` is a JSON document, for the full specimen `{"question":"..."}`. `-i` is required so stdin is the pipe. Exit 0 means stdout is the result. Any other exit means failure and an empty stdout.

## 5. Files to create

Implementation stays inside `runtime/`. Do not edit `spec/`.

```text
runtime/package.json
runtime/package-lock.json
runtime/tsconfig.json
runtime/src/cli.ts          argv, stdin/stdout, exit codes, shebang
runtime/src/run.ts          message build and the loop
runtime/src/hooks.ts        resolve <name>/hook and spawn it
runtime/src/tools.ts        local run executables and synthetic errors
runtime/src/model.ts        spawn MANIFOLD_MODEL_CMD
runtime/src/schema.ts       Ajv 2020 input and output validation
runtime/src/types.ts        message, hook, and model JSON types
runtime/test/run.test.js
runtime/test/no-network.test.js
runtime/test/fixtures/model.js
runtime/test/fixtures/manifest.json
runtime/test/fixtures/hooks/package.json
runtime/test/fixtures/hooks/hook.js
runtime/test/fixtures/echo/README.md
runtime/test/fixtures/echo/run
runtime/test/fixtures/submit/README.md
runtime/test/fixtures/submit/run
```

`tsconfig.json` uses `rootDir: src`, `outDir: dist`, `module: NodeNext`, `target: ES2022`, `strict: true`. Tests stay JavaScript and spawn `node dist/cli.js`.

Update `runtime/README.md` during implementation so it names the `manifold` command, the argv/env contract, and the local folder the bootloader installs. This research file is not an implementation task.

`runtime/package.json` scripts:

```json
{
  "build": "tsc -p tsconfig.json && chmod +x dist/cli.js",
  "test": "npm run build && node --test test/*.test.js"
}
```

Runtime dependency: `ajv` `^8.17.1`. Dev dependencies: `typescript` and `@types/node` for Node 24. No model SDK, no MCP SDK, no dependency on `@manifold/hooks`.

## 6. How it is tested, with the test commands

From the repository root:

```text
npm --prefix runtime install
npm --prefix runtime test
```

That builds `dist/cli.js` and runs `node --test test/*.test.js`. Tests spawn the CLI. They do not import the loop. No test listens on a socket or calls a provider. The model double is `runtime/test/fixtures/model.js` (shebang `#!/usr/bin/env node`), passed with `--model-cmd`.

The fixture hook package is named `@manifold/hooks` and exports `./hook`. Each test workdir has `node_modules/@manifold/hooks` pointing at that fixture. The fixture appends each request JSON to the path in `MANIFOLD_HOOK_LOG` and returns `{}` unless `MANIFOLD_HOOK_RESPONSE` is a JSON object. Those two env names belong to the fixture, not to the harness.

The fixture model appends each request to `MANIFOLD_MODEL_LOG`. `MANIFOLD_FAKE_STEPS` is a JSON array of adapter responses, indexed by `step - 1`. When that env is unset, the model returns one assistant message whose content is `JSON.stringify` of:

```json
{ "answer": "ok", "citations": ["https://example.com/source"] }
```

Required cases:

1. **Order.** Goals system message, prompt system message, then user message `{"question":"What is a manifold?"}` on the first model request. `before_model` runs before that spawn. `before_return` runs before stdout. Exit 0. Parsed stdout equals the fixture output.
2. **Tool round trip.** Step 1 calls `echo`. `echo/run` receives the arguments on stdin. Hook log order is `before_model`, `before_tool`, `after_tool`, `before_model`, `before_return`. Step 2 returns the final JSON.
3. **Argument replace.** `before_tool` returns new `arguments`. `run` sees those arguments.
4. **Tool skip.** `before_tool` returns `{ "error": "blocked" }`. `run` is not spawned. `after_tool` sees `{ "error": "blocked" }`. A later step can still return valid output.
5. **Result replace.** `after_tool` returns `{ "result": { "replaced": true } }`. The next model request’s tool message content is `{"replaced":true}`.
6. **Compaction.** `before_model` returns a shorter `messages` array. The model request uses that array.
7. **check-output retry.** `before_return` returns `{ "error": "again" }` on step 1. Step 2’s model request ends with a user message `again`. Step 2 returns valid output. Exit 0.
8. **Schema retry.** First candidate fails `output`. The next user message starts with `output schema validation failed:`. A later valid candidate exits 0.
9. **maxSteps.** `maxSteps: 1` and an invalid candidate exits 1 with empty stdout. The model spawn count is 1.
10. **Stop success.** `submit/run` prints the output object. Exit 0. Stdout is that object. The model is spawned once.
11. **Stop failure.** `submit/run` prints `{}`. Exit 1. The model is not spawned again.
12. **Config.** Required `FILE_TOKEN` missing exits 2 and does not spawn the model.
13. **Bad input.** `{}` against a schema that requires `question` exits 2.
14. **No model.** Unset `MANIFOLD_MODEL_CMD` and no `--model-cmd` exits 2.
15. **Skill call.** The model request lists `wikipedia-research`. Calling it yields a tool message `{"error":"unsupported tool kind","kind":"skill"}`. A following final JSON can still exit 0.
16. **Prompt file.** `prompt` of `./prompt.txt` loads that file from the manifest directory.
17. **`--input`.** A valid file is the input even when stdin is the bytes `not json`.
18. **Default manifest path.** No `--manifest` flag loads `./manifest.json` from cwd.
19. **toolChoice none.** The model request has `"tools": []`.
20. **No network.** `no-network.test.js` fails if `package.json` `dependencies` lists anything other than `ajv`, or if any `src/**/*.ts` file imports `node:http`, `node:https`, `node:net`, `node:tls`, or `undici`.

The fixture manifest used by these tests includes goals, an inline prompt, the citation `input` and `output` shapes, `policy.maxSteps`, local `echo` and `submit` tools, the four specimen hook entries, and a required `FILE_TOKEN`. It is a test file. It is not a change to `spec/example`.

## 7. Dependencies on the other four projects

**Bootloader, earlier.** This harness does not need the bootloader to run its own tests. The bootloader needs this contract to build the image:

- Install sibling `runtime/` and put `manifold` on `PATH`. Node 24 is the image runtime.
- When the manifest omits `runtime`, the entrypoint is still `manifold` and the args are still `--manifest manifest.json`.
- Workdir is the manifest directory. Copy `manifest.json`, prompt files, and local `usage` / `run` trees there.
- `npm install` the sibling `hooks/` directory into that workdir when the manifest lists `@manifold/hooks`. Do not call the hooks during the build.
- Set `MANIFOLD_MODEL_CMD` to an executable shipped with the image or injected by the caller. The harness exits 2 without it.
- Put required config in the container environment. For the full specimen that is `DOCS_TOKEN` and `FILE_TOKEN`.
- Leave child agents, MCP servers, OAuth, and skill clones out of this image’s startup path. The harness will not run them.

**Hooks, later.** The hooks project implements `@manifold/hooks` version `1.0.0` with the `./hook` executable and the JSON in section 4.9. Dispatch inside the package:

| id | `on` | Reads | Returns |
| --- | --- | --- | --- |
| `compact` | `before_model` | `messages`, `tools` | `{ "messages": [...] }` or `{}` |
| `redact-secrets` | `before_tool` | `call`, `config` | `{ "arguments": {...} }` or `{}` |
| `log-tool` | `after_tool` | `call`, `result` | `{}`, and log on stderr |
| `check-output` | `before_return` | `output` | `{}`, `{ "output": ... }`, or `{ "error": "..." }` |

`log-tool` must not write stdout. The wrapper is the only stdout writer. The harness tests use a fixture package, so they do not import the sibling `hooks/` tree.

**Citation-researcher, later.** It builds an image with this harness, the hooks, and a manifest. The fake model must return an `output`-valid object (`answer`, `citations`) or call a local stop tool whose stdout is that object. The specimen skill `wikipedia-research` is listed to the model and is not executed. A live Wikipedia fetch is a local `run` the citation image would have to add; v1 does not clone `joshuaroll/wikipedia-research-skill`. The short specimen omits `input`, so a missing stdin still starts the loop. The runnable manifest should include the full specimen’s `input` schema if a missing question must fail the run. Using the full specimen also means setting `DOCS_TOKEN` and `FILE_TOKEN`.

**Workflow, later.** It starts that image and nothing else in this repo. It writes the question JSON to the container stdin, sets `MANIFOLD_MODEL_CMD` and any required config, waits for exit, and on exit 0 parses stdout as the result JSON. It does not pass the question as a raw string, an env var, or an image argument. It does not read stderr for the result. It does not expect child agents to have run inside the container.

There is no dependency the other way. The harness tests do not start Windmill, n8n, or the citation image.

## 8. Risks

- **No provider client.** An image that only sets `model.id` exits 2 as soon as it starts. The bootloader or citation-researcher must set `MANIFOLD_MODEL_CMD`. A wrapper script is required if the model program needs argv.
- **Hook export path.** A hooks package that only exports a function, or that logs with `console.log`, will not meet this harness. The spawn path is `<package.name>/hook`. Resolution starts at the process cwd, so installing the package next to a global `manifold` prefix and not in the workdir fails lookup.
- **Skill, package, and MCP calls.** The citation specimen’s only tool is a skill. If the fake model calls it, the result is `{"error":"unsupported tool kind","kind":"skill"}`. The run can still succeed on a later final JSON. It will not succeed *because* the skill ran.
- **Full-specimen config.** `DOCS_TOKEN` and `FILE_TOKEN` are required by the manifest. v1 never contacts those servers and still refuses to start without the variables.
- **Short specimen input.** With no `input` schema, empty stdin omits the question and the model only sees goals and prompt. A workflow that forgets `-i` can get a validated answer to the wrong question.
- **Stop versus repair.** `check-output` returning `error` retries when the candidate is assistant text, and fails the process when the candidate is a stop tool. Schema failure follows the same split. A stop tool’s candidate is its stdout JSON after `after_tool`, not the model’s arguments.
- **`maxSteps` omitted.** The short specimen has no cap. A model double that only returns tool calls runs until the engine’s wall-clock timeout. Tests and the runnable full manifest set `maxSteps`.
- **Serial tools.** `parallelToolCalls: true` does not start overlapping `run` processes. Results still come back in model order. Timing assumptions about parallelism will be wrong.
- **Permissions ignored.** `policy.files`, `policy.code`, `policy.history`, and `policy.pastTools` do not change harness behavior. The container is the sandbox. Local `run` executes with the harness’s uid and env.
- **Child agents ignored.** `citation-checker`, `source-finder`, and `style-checker` do not run in this process. Workflow code that expects one container to walk `agents` will only see the parent output.
- **Stdout is the result.** Any harness log on stdout breaks the workflow parse. Hook and tool stderr is inherited and may appear in container logs; it is not the result.
- **Inconsistent transcripts.** `compact` may return messages that drop a tool result and keep the assistant tool call. The harness does not repair that. The next model call receives the hook’s array.
- **Secrets in the hook process.** `config` on the JSON includes secret strings, and the child inherits the environment too. `log-tool` should log `call` and `result`, not `config` or `process.env`.
- **Ajv message text.** The prefix `output schema validation failed:` is stable. The text after it comes from Ajv and is not a cross-project contract.
- **One JSON value in memory.** Stdin, hook bodies, and tool stdout are buffered entirely. v1 is sized for a question and a short result, not a large file payload.
