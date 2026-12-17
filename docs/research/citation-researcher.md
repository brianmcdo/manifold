# Citation researcher

Runnable manifest: `citation-researcher/manifest.json`. `spec/example/` stays the specimen and is not the file the bootloader builds.

This manifest follows the full specimen (`spec/example/manifest.full.json`): same identity, both goals, `model.id` `gpt-4o-mini`, the full input and output schemas, the four hooks, `maxSteps` 8, and `toolChoice` `auto`. It drops `runtime` and every pin that needs GitHub, a published npm package, OAuth, or a live model. One local tool, `citations`, reads markdown files baked into the image and returns those paths. The image command is still `manifold --manifest manifest.json`. The workflow starts image `citation-researcher:1.0.0` (workdir `/app`) or, when no container engine is present, the directory `citation-researcher/build/`.

Sources: `docs/swarm/00-brief.md`, `docs/swarm/01-contract.md`, `spec/README.md`, `spec/schema/manifest.schema.json`, `spec/example/manifest.json`, `spec/example/manifest.full.json`, `citation-researcher/README.md`.

## 1. What v1 does

A reader validates `citation-researcher/manifest.json`, builds an image (and always a local directory), runs that agent against an injected fake model, and gets JSON a person can check by opening the cited files. The four hooks in the manifest run on that path because the bootloader installs them and the harness invokes them. The workflow starts that same image, passes a question, and keeps the JSON result.

The agent takes `{"question":"<non-empty string>"}` and returns `{"answer":"<non-empty string>","citations":["fixtures/<file>.md", ...]}`. Each citation is a path relative to the manifest directory. The file is in the repo under `citation-researcher/fixtures/` and is copied into the image. The answer text is a line from the cited file.

The golden question used by the test is `What does the compact hook do?`. The fake model calls `citations` with that question, the tool matches `fixtures/compact.md`, and the harness prints:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

`fixtures/redact.md` is a second source that mentions a hook and must not be cited for that question.

## 2. What v1 does not do

Child agents, OAuth, remote MCP, registry publishing, and a live model are out of v1. This manifest does not fetch a skill, clone a harness, or install a package from a registry.

Dropped from the full specimen so a local build does not need GitHub, npm publish, OAuth, or a live model:

- `title`, `icon`
- `model.fallback`, `model.images`, `model.reasoning`, `model.providerTools` (`web_search` would be a live provider tool)
- `runtime` (git pin `manifold/runtime` at `c0ffee…0001`). The bootloader supplies the sibling `runtime/` harness. The image command stays the one the brief fixes for a git pin: executable `manifold`, args `--manifest manifest.json`
- The figure sentence in the prompt. v1 fixtures are one-line text files
- `policy.parallelToolCalls`, `policy.history`, `policy.pastTools`, `policy.code`, `policy.files` (schema defaults). Fixtures are files the bootloader copies into the image, not a host mount and not the filesystem MCP
- Tool `search` (local usage path the specimen does not implement)
- Tool `web` (npm `@manifold/search`)
- Tool `wikipedia-research` (GitHub skill `joshuaroll/wikipedia-research-skill` at `c0ffee…0002`)
- Tool `workspace` (npm MCP, stdio, `FILE_TOKEN`)
- Tool `docs` (HTTPS MCP, OAuth, `DOCS_TOKEN`)
- Tool `submit` (`stop: true`). The loop ends when the model returns JSON that validates against `output`
- `agents` (`citation-checker`, `source-finder`, `style-checker`)
- `config` (`WIKI_LANG`, `DOCS_TOKEN`, `FILE_TOKEN`, `EXTRA_SOURCES`). No required secret

The short specimen is the wrong base: it has no `input` schema and no hooks. The workflow sends `{question}`, and the v1 bar runs the four hooks. Both of those exist on the full specimen.

Also out of scope: editing `spec/`, choosing Windmill or n8n, publishing `@manifold/hooks`, and calling `gpt-4o-mini`.

## 3. Stack, and why

The manifest is JSON. It is the contract the bootloader already validates.

The tool and the fake model are Python 3, standard library only (`json` and file reads). No pip install and no npm install. Shell is a poor JSON writer, and the schema gives a local tool a `usage` path rather than a package ecosystem, so the tool cannot be an npm pin. Python 3 is on a normal developer machine and is one interpreter the image must include.

The test driver is a POSIX shell script. It uses `python3` from the standard library to compare JSON. It does not import a JSON Schema package. Schema validation of the manifest is the bootloader's job (`spec/README.md`: the bootloader validates `input` and `output` against the Draft 2020-12 meta-schema).

The image userspace the bootloader must include, besides `manifold`, is `python3` on `PATH`. BusyBox or distroless with only the harness binary cannot run the tool.

## 4. Exact interfaces other projects rely on

### Runnable manifest

Path, from the repo root: `citation-researcher/manifest.json`.

`$schema` is `../spec/schema/manifest.schema.json` (the specimen's `../schema/manifest.schema.json` is correct only for files inside `spec/example/`). The bootloader validates the source file against `spec/schema/manifest.schema.json`. `$schema` is an editor hint. The runtime does not open that path inside the image.

```json
{
  "$schema": "../spec/schema/manifest.schema.json",
  "name": "citation-researcher",
  "description": "Answer a question with citation-backed findings.",
  "version": "1.0.0",
  "author": "manifold",
  "license": "MIT",
  "goals": [
    "Return findings a person can verify from the citations.",
    "Produce an answer a later step can check."
  ],
  "model": {
    "id": "gpt-4o-mini"
  },
  "prompt": "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.",
  "input": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": false,
    "required": ["question"],
    "properties": {
      "question": { "type": "string", "minLength": 1 }
    }
  },
  "output": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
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
  "policy": {
    "maxSteps": 8,
    "toolChoice": "auto"
  },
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
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_model"
    },
    {
      "id": "redact-secrets",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_tool"
    },
    {
      "id": "log-tool",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "after_tool"
    },
    {
      "id": "check-output",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_return"
    }
  ]
}
```

`input` and `output` match the full specimen, including the inner `$schema`. Hook ids, package, and events match the full specimen and the brief. `integrity` is omitted. The brief says a local build uses sibling folders as the stand-in for registry pins: `@manifold/hooks@1.0.0` resolves to `hooks/`, and the bootloader records a digest of that directory. It does not contact the npm registry.

`runtime` is absent. The bootloader copies the sibling `runtime/` harness. The process command, in the image and in the local build, is:

```text
manifold --manifest manifest.json
```

That is argv `["manifold", "--manifest", "manifest.json"]`. The workflow does not append arguments. A container `ENTRYPOINT` of that argv with an empty `CMD` keeps extra `docker run` arguments from replacing it; the workflow passes no arguments.

### Tool `citations`

The schema has no argv field on a local tool (`spec/schema/manifest.schema.json` `localTool`: `description`, `usage`, optional `progress`, optional `stop`). The harness does not parse the README. For this tool it uses the argv below. `progress` names the single argument: `query`.

- Tool name: `citations`
- Usage path: `./tools/citations/README.md`
- Working directory: the directory that contains `manifest.json` (`/app` in the image, `citation-researcher/build` locally)
- argv: `["python3", "tools/citations/citations.py", "<query>"]`
- `<query>` is one argv element, the string argument `query`. The harness execs this directly. It does not join the argv into a shell string
- stdin: unused
- stdout: one compact JSON object, UTF-8, single trailing newline, no other bytes. Key order is `matches`, then each match's `citation`, then `excerpt`
- stderr: one line on failure, unused on success
- exit 0 when `fixtures/` was readable, including when nothing matched. exit 1 when `query` is missing or `fixtures/` is missing. stdout is empty on exit 1

Match rules, applied only to `fixtures/*.md` (not recursive, shell scripts and Python files ignored):

1. Tokens are regex `[A-Za-z0-9]+`, lowercased, minus this stoplist: `what`, `does`, `the`, `do`, `with`, `from`, `that`, `this`, `and`, `for`, `how`, `when`, `where`, `which`, `who`, `why`, `can`, `are`, `was`, `has`.
2. No tokens left means `{"matches":[]}`.
3. A file matches when every remaining token is a case-insensitive substring of the file text.
4. `excerpt` is the first line (split on `\n`, strip a trailing `\r`) that contains every remaining token. If the file matches and no one line contains every token, `excerpt` is the first non-empty line.
5. `citation` is `fixtures/<basename>`. Matches are sorted by that path, ascending.
6. Encode with a JSON serializer. Do not concatenate strings.

Zero matches:

```json
{"matches":[]}
```

The golden question's tokens after the stoplist are `compact` and `hook`. `fixtures/compact.md` is the line `The compact hook runs on before_model.` and matches. `fixtures/redact.md` is the line `The redact-secrets hook runs on before_tool.` and does not.

### Caller I/O

The harness reads one JSON document from stdin and writes one JSON document to stdout. Logs, hook messages, and tool traces go to stderr. stdout is empty unless the run exits 0.

Stdin (the full specimen's `input`):

```json
{"question":"What does the compact hook do?"}
```

Stdout on success (the full specimen's `output`), compact, keys `answer` then `citations`, one trailing newline:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

Exit 0 means stdout validates against `output`. A non-zero exit means the caller ignores stdout.

`maxSteps` counts model turns. The golden path uses two: one tool call, then the final object. There is no `stop` tool.

### Fake model

Tests and the workflow set:

```text
MANIFOLD_FAKE_MODEL=fixtures/fake-model.py
```

The path is relative to the manifest directory. When the variable is set, the harness runs that program for every model turn and does not open a network connection for `model.id`. When it is unset, the harness would call `gpt-4o-mini`. v1 runs always set it. A network failure fails closed: non-zero exit, empty stdout.

Each turn, the harness execs:

```text
["python3", "fixtures/fake-model.py"]
```

No further arguments. It writes one JSON document to the program's stdin and closes stdin. It reads one JSON document from stdout. The program exits 0. A non-zero exit fails the run.

Request:

```json
{
  "goals": ["Return findings a person can verify from the citations.", "Produce an answer a later step can check."],
  "prompt": "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.",
  "input": {"question": "What does the compact hook do?"},
  "tools": [{"name": "citations", "description": "Search local fixture files and return citation paths a person can open."}],
  "tool_results": []
}
```

`tool_results` is `[]` on the first turn. After the tool runs, the next request's `tool_results` is one object: `name`, `arguments` (`{"query":"<question>"}`), and `stdout` (the tool's stdout bytes as a string).

Response, one of these two objects.

Continue the loop:

```json
{"tool_calls":[{"name":"citations","arguments":{"query":"What does the compact hook do?"}}]}
```

End the loop. The harness runs `before_return`, validates `output` against the manifest, and on success copies `output` to its own stdout:

```json
{"output":{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}}
```

`fixtures/fake-model.py` behavior:

- `tool_results` missing or empty: one tool call, name `citations`, `query` set to `input.question` unchanged.
- Otherwise: parse `tool_results[0].stdout` as JSON. `answer` is the first match's `excerpt`. `citations` is every match's `citation` in order. If `matches` is empty, `answer` is `No citation matched the question.` and `citations` is `[]`.

Hooks run around this: `compact` before each model exec, `redact-secrets` before the tool exec, `log-tool` after it, `check-output` before the harness returns. They must leave the tool name `citations`, the question, and a schema-valid final object intact.

### Build outputs and start

Bootloader invocation, from the repo root. `<bootloader>` is the bootloader project's executable; this project does not name that binary. The only manifest argument is this path:

```text
<bootloader> citation-researcher/manifest.json
```

Success exits 0, validates the manifest (including the Draft 2020-12 meta-schema check of `input` and `output`), writes the local layout, and tags the image when a container engine is available.

Image: `citation-researcher:1.0.0`. Workdir: `/app`. Layout:

```text
/app/manifest.json
/app/manifold
/app/tools/citations/README.md
/app/tools/citations/citations.py
/app/fixtures/compact.md
/app/fixtures/redact.md
/app/fixtures/fake-model.py
```

`manifold` is the default harness from `runtime/`, on `PATH` and at `/app/manifold`. Hooks from `hooks/` are installed where that harness loads `@manifold/hooks` ids `compact`, `redact-secrets`, `log-tool`, and `check-output`.

The bootloader copies `manifest.json`, the directory `tools/citations/`, and the directory `fixtures/` into that root. It does not copy `citation-researcher/build/` into itself and it does not copy `citation-researcher/test/`.

Local layout, always written, same relative paths, gitignored by the repo's `build/` rule:

```text
citation-researcher/build/
```

Workflow, engine present. No extra arguments. stdin is the question document. The caller keeps stdout only after exit 0:

```text
docker run --rm -i -e MANIFOLD_FAKE_MODEL=fixtures/fake-model.py -w /app citation-researcher:1.0.0
```

`docker` stands for the engine the bootloader used. The image name, workdir, env, stdin, and stdout are the contract.

Workflow, no engine. Process cwd is the build directory:

```text
cd citation-researcher/build && MANIFOLD_FAKE_MODEL=fixtures/fake-model.py ./manifold --manifest manifest.json
```

The test uses this second command and does not require a container engine. The workflow uses the image when the engine is present and this directory otherwise.

## 5. Files to create

Implementation creates these. None of them exist yet. `spec/` is not edited.

- `citation-researcher/manifest.json` — the JSON in section 4
- `citation-researcher/tools/citations/README.md` — human copy of the tool contract (name, usage path, argv, stdout). The harness does not parse it
- `citation-researcher/tools/citations/citations.py` — the tool, Python 3 stdlib
- `citation-researcher/fixtures/compact.md` — one line: `The compact hook runs on before_model.`
- `citation-researcher/fixtures/redact.md` — one line: `The redact-secrets hook runs on before_tool.`
- `citation-researcher/fixtures/fake-model.py` — the injected model, Python 3 stdlib
- `citation-researcher/test/question.json` — `{"question":"What does the compact hook do?"}` plus a trailing newline
- `citation-researcher/test/expected.json` — the success stdout bytes from section 4
- `citation-researcher/test/run.sh` — the test command in section 6
- `citation-researcher/README.md` — replace the "still open" sentence with the manifest path, the image name, and the local build directory

Generated, not committed: `citation-researcher/build/`.

## 6. How it is tested, with the test commands

From the repo root:

```text
./citation-researcher/test/run.sh
```

The script does two checks. It does not call `gpt-4o-mini` and it does not need a container engine.

**Validate.** Run the bootloader with the manifest path:

```text
<bootloader> citation-researcher/manifest.json
```

Exit 0 means `citation-researcher/manifest.json` validates against `spec/schema/manifest.schema.json`, and `input` and `output` validate as Draft 2020-12 schemas. The same command must have written `citation-researcher/build/` with the layout in section 4. The script fails if `citation-researcher/build/manifold` or `citation-researcher/build/fixtures/compact.md` is missing.

**Fake model.** From the build directory, feed the golden question:

```text
cd citation-researcher/build && MANIFOLD_FAKE_MODEL=fixtures/fake-model.py ./manifold --manifest manifest.json < ../test/question.json
```

`python3` (stdlib `json` only) then asserts all of the following. Any miss fails the script:

- The harness exited 0
- stdout parses as one JSON object whose keys are exactly `answer` and `citations`
- `answer` equals `The compact hook runs on before_model.`
- `citations` equals `["fixtures/compact.md"]`
- That object equals `citation-researcher/test/expected.json`
- `citation-researcher/build/fixtures/compact.md` exists and its text contains `answer`
- `citations` does not include `fixtures/redact.md`

Those assertions are the output schema (required keys, no extra properties, non-empty strings) plus the rule that a citation is a real file. The golden object is valid against the specimen's `output` schema. An empty `citations` array would be schema-valid and still fails this test.

## 7. Dependencies on the other four projects

**Bootloader.** Accepts `citation-researcher/manifest.json` as the manifest to validate and build. Does not build `spec/example/manifest.json` or `spec/example/manifest.full.json`. Treats omitted `runtime` as "copy `runtime/` and start `manifold --manifest manifest.json`". Resolves `@manifold/hooks@1.0.0` with no `integrity` to the sibling `hooks/` directory and does not contact npm. Copies `tools/citations/` and `fixtures/` into image workdir `/app` and into `citation-researcher/build/`. Puts `python3` on `PATH` in both. Tags `citation-researcher:1.0.0` when an engine is present. Preserves enough of the tree that `python3 tools/citations/citations.py` and `python3 fixtures/fake-model.py` run with cwd `/app` or `citation-researcher/build`.

**Runtime.** The `manifold` binary reads stdin, writes stdout, and honors `MANIFOLD_FAKE_MODEL` with the turn JSON in section 4. It execs the `citations` argv from the manifest directory. It runs the four hooks by id. It validates the final object against `output` and prints that object only on exit 0. It sends goals, then the prompt, then the input, in that order (`spec/README.md`). With `MANIFOLD_FAKE_MODEL` set it does not call the network for `gpt-4o-mini`.

**Hooks.** Package ecosystem `npm`, name `@manifold/hooks`, version `1.0.0`, ids `compact`, `redact-secrets`, `log-tool`, `check-output` on `before_model`, `before_tool`, `after_tool`, `before_return`. On this agent's golden path they pass the question, the `citations` tool call, and the final object through. `check-output` accepts the specimen output schema.

**Workflow.** Starts `citation-researcher:1.0.0` with workdir `/app`, or `citation-researcher/build/` with `./manifold --manifest manifest.json` when no engine is present. Sets `MANIFOLD_FAKE_MODEL=fixtures/fake-model.py`. Passes no extra arguments. Writes the question JSON to stdin. Keeps stdout only when the exit code is 0. Uses nothing else in the repo (`workflow/README.md`). The golden body is `citation-researcher/test/question.json`; any other schema-valid question is allowed, and cited paths are still `fixtures/*.md` files.

## 8. Risks

- The schema cannot store argv. A harness that only execs a package bin, or that tries to read `./tools/citations/README.md` as a program, will not run `citations`. The argv in section 4 is the contract.
- Omitted `runtime` can be misread as "no start command". The start command is `manifold --manifest manifest.json`. Omitted `runtime` means the bits come from sibling `runtime/`, not from GitHub.
- `$schema` inside the image does not resolve. Validators must use `spec/schema/manifest.schema.json` on the source manifest. The copied manifest's `$schema` string `../spec/schema/manifest.schema.json` is wrong relative to `citation-researcher/build/manifest.json` (`../spec/` from `build/` is `citation-researcher/spec/`).
- `policy.files` stays at the default `false`. If the harness treats that as "tool processes cannot read image files", `citations` cannot open `fixtures/`. Those reads are image content. They are not a host mount and they do not use `FILE_TOKEN`.
- The image needs `python3`. A distroless image that contains only `manifold` fails the tool and the fake model.
- Hooks that rewrite the question, drop the tool call, or reject a schema-valid `{answer, citations}` fail the golden run. This project does not reimplement the hooks.
- `MANIFOLD_FAKE_MODEL` unset makes the harness call `gpt-4o-mini`. The workflow example that only passes stdin will not complete v1 without a live model.
- Keyword match is the whole retrieval method. A question whose tokens all sit in the stoplist returns no citation. The golden question is the one the test and the workflow demo should send.
- `check-output` and the harness both look at the final object. A double rejection (hook rejects what schema accepts) fails a valid answer.
- Copying the whole `citation-researcher/` directory into `/app` would nest `build/` inside the build. Copy only `manifest.json`, `tools/citations/`, and `fixtures/`.
