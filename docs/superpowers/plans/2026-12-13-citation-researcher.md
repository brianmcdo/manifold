# Citation researcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the runnable citation-researcher manifest, the local `citations` tool, the two fixture lines, and a Node fake model that turns the golden question into the golden citation.

**Architecture:** `citation-researcher/manifest.json` is the contract's runnable manifest: `runtime` omitted, one local tool, four `@manifold/hooks@1.0.0` hooks. `tools/citations/run` reads a JSON `query` from stdin and searches `fixtures/*.md` next to the manifest. `fixtures/fake-model` speaks the runtime model protocol: with no `role: "tool"` message it calls `citations`, and after a tool message it returns `{answer, citations}` as `message.content`. Unit tests spawn those two programs directly. One integration test builds with the bootloader into a temp directory and runs `bin/manifold` on the golden question.

**Tech Stack:** Plain JavaScript, ESM, Node `>=22`, `node --test`. No TypeScript, no compile step, no npm dependencies, no network, no model provider.

## Global Constraints

- Repository root for every command: `/home/brian/Development/manifold-manifest`.
- Plain JavaScript, ESM, Node `>=22`. No TypeScript and no compile step. Tests are `node --test`. Tests do not open a network connection and do not call a model provider.
- Do not edit `spec/`. Do not commit. Do not create `citation-researcher/build/`. The only build directory in the repo contract is `bootloader/dist/<manifest.name>/`, and this plan's integration test passes `--out` to a temp directory instead of writing that default.
- Do not implement the research note's Python tool, `citations.py`, `fake-model.py`, `MANIFOLD_FAKE_MODEL`, `test/run.sh`, `test/question.json`, or `test/expected.json`. Leave `citation-researcher/README.md` unchanged.
- `tools/citations/run` and `fixtures/fake-model` are executable Node scripts (`#!/usr/bin/env node`, mode `0755`). The harness spawns each with empty argv. The tool's stdin is `JSON.stringify(arguments) + "\n"`. The model adapter's stdin is one request JSON document and a newline.
- The bootloader copies `manifest.json`, the parent directory of each local tool `usage` file (`tools/citations/`), and `fixtures/`. It does not copy the project `package.json`. Each copied program directory has its own `package.json` with `"type": "module"` so the extensionless script stays ESM inside the built tree.
- Tool stdout is one JSON object and a newline, key `matches`, then each match's `citation`, then `excerpt`. `citation` is `fixtures/<basename>` with forward slashes, relative to the manifest directory. Exit 0 when `fixtures/` was readable, including zero matches. Exit 1 and write no stdout when `query` is missing or `fixtures/` cannot be read. Stderr is one line on failure and empty on success.
- Match rules, applied only to `fixtures/*.md` (not recursive; other files ignored):
  1. Tokens are regex `[A-Za-z0-9]+`, lowercased, minus this stoplist: `what`, `does`, `the`, `do`, `with`, `from`, `that`, `this`, `and`, `for`, `how`, `when`, `where`, `which`, `who`, `why`, `can`, `are`, `was`, `has`.
  2. No tokens left means `{"matches":[]}`.
  3. A file matches when every remaining token is a case-insensitive substring of the file text.
  4. `excerpt` is the first line (split on `\n`, strip a trailing `\r`) that contains every remaining token, case-insensitively. If the file matches and no one line contains every token, `excerpt` is the first non-empty line (a line that still has characters after the trailing `\r` is removed).
  5. `citation` is `fixtures/<basename>`. Matches are sorted by that path, ascending, by UTF-16 code unit (`<`), not by locale.
  6. Encode with `JSON.stringify`. Do not concatenate JSON strings.
- Fake model, runtime protocol (`docs/research/runtime.md` section 4.7): stdout is `{"message":{...}}` and a newline. When `messages` contains no `role: "tool"` message, return one tool call named `citations` whose `arguments.query` is `input.question` parsed from the first `role: "user"` message content. Otherwise parse the last tool message `content` as JSON. `answer` is the first match `excerpt`, or `No citation matched the question.` when `matches` is empty. `citations` is every match `citation` in order. `message.content` is `JSON.stringify` of `{answer, citations}` with those keys in that order. Omit `toolCalls` on that final message.
- `fixtures/compact.md` is the line `The compact hook runs on before_model.` plus a newline.
- `fixtures/redact.md` is the line `The redact-secrets hook runs on before_tool.` plus a newline.
- Golden stdin bytes are `{"question":"What does the compact hook do?"}\n`.
- Golden stdout bytes, and nothing else, are `{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}\n`.
- The manifest file is the JSON below plus one trailing newline. It has these keys and no others. `runtime`, `agents`, `config`, `title`, and `icon` are absent. `model` has only `id`. `policy` has only `maxSteps` and `toolChoice`.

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

---

## File structure

- `citation-researcher/package.json` — private ESM package, `"type": "module"`, `engines.node` `>=22`, no dependencies. `npm test` runs the three unit files and does not spawn the bootloader.
- `citation-researcher/manifest.json` — the runnable manifest, exact bytes from Global Constraints.
- `citation-researcher/tools/citations/README.md` — human description of `citations`. The harness does not parse it.
- `citation-researcher/tools/citations/package.json` — `{"type":"module"}` so the copied `run` stays ESM. The bootloader copies this directory because it is the parent of `usage`.
- `citation-researcher/tools/citations/run` — the tool. Resolves `fixtures/` from its own path (`../../fixtures`), not from `process.cwd()`.
- `citation-researcher/fixtures/compact.md` — one sentence, the golden excerpt.
- `citation-researcher/fixtures/redact.md` — one sentence, not a match for the golden tokens `compact` and `hook`.
- `citation-researcher/fixtures/package.json` — `{"type":"module"}` so the copied fake model stays ESM.
- `citation-researcher/fixtures/fake-model` — the model adapter.
- `citation-researcher/test/manifest.test.js` — byte checks for the manifest, the two lines, and the README.
- `citation-researcher/test/citations.test.js` — spawns `run`. No bootloader.
- `citation-researcher/test/fake-model.test.js` — spawns `fake-model`. No bootloader.
- `citation-researcher/test/golden.test.js` — one integration test. Temp `--out`. Not part of `npm test`.

### Task 1: Manifest and fixture sources

**Files:**
- Create: `citation-researcher/package.json`
- Create: `citation-researcher/manifest.json`
- Create: `citation-researcher/tools/citations/README.md`
- Create: `citation-researcher/fixtures/compact.md`
- Create: `citation-researcher/fixtures/redact.md`
- Test: `citation-researcher/test/manifest.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `citation-researcher/manifest.json` bytes equal to `MANIFEST` in the test. `fixtures/compact.md` bytes are `The compact hook runs on before_model.\n`. `fixtures/redact.md` bytes are `The redact-secrets hook runs on before_tool.\n`. `package.json` is `"type": "module"` so later tests can `import`. The README is human text and is not a program.

- [ ] **Step 1: Write the failing test**

Create `citation-researcher/test/manifest.test.js`:

```javascript
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MANIFEST = `{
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
`;

test("manifest.json matches the contract", async () => {
  const bytes = await readFile(path.join(project, "manifest.json"), "utf8");
  assert.equal(bytes, MANIFEST);
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.runtime, undefined);
  assert.equal(manifest.agents, undefined);
  assert.equal(manifest.config, undefined);
  assert.equal(Object.keys(manifest.tools).join(","), "citations");
  assert.deepEqual(
    manifest.hooks.map((hook) => `${hook.id} ${hook.on}`),
    [
      "compact before_model",
      "redact-secrets before_tool",
      "log-tool after_tool",
      "check-output before_return",
    ],
  );
});

test("fixture lines are the compact and redact sentences", async () => {
  const compact = await readFile(path.join(project, "fixtures", "compact.md"), "utf8");
  const redact = await readFile(path.join(project, "fixtures", "redact.md"), "utf8");
  assert.equal(compact, "The compact hook runs on before_model.\n");
  assert.equal(redact, "The redact-secrets hook runs on before_tool.\n");
});

test("citations README is human text", async () => {
  const readme = await readFile(
    path.join(project, "tools", "citations", "README.md"),
    "utf8",
  );
  assert.match(readme, /citations/);
  assert.match(readme, /query/);
  assert.match(readme, /excerpt/);
  assert.match(readme, /fixtures\//);
  assert.match(readme, /does not parse/i);
  assert.doesNotMatch(readme, /python3/);
  assert.doesNotMatch(readme, /MANIFOLD_FAKE_MODEL/);
  assert.doesNotMatch(readme, /citation-researcher\/build/);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test citation-researcher/test/manifest.test.js`

Expected: exit code 1. The failure text includes `ENOENT` and `manifest.json`.

- [ ] **Step 3: Write the manifest, package, README, and fixture lines**

Create `citation-researcher/package.json`:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "test": "node --test test/manifest.test.js"
  }
}
```

Create `citation-researcher/manifest.json` with the exact `MANIFEST` string from the test, including its trailing newline. The JSON is:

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

Create `citation-researcher/fixtures/compact.md` with exactly:

```text
The compact hook runs on before_model.
```

Create `citation-researcher/fixtures/redact.md` with exactly:

```text
The redact-secrets hook runs on before_tool.
```

Each fixture file is that sentence plus one newline and no other bytes.

Create `citation-researcher/tools/citations/README.md`:

```markdown
# citations

Search the markdown files in `fixtures/` and return paths a person can open.

The harness does not parse this file. It spawns `run` in this directory with empty argv. Stdin is one JSON object and a newline. The object has a string `query`.

Stdout on success is one JSON object and a newline. It has `matches`. Each match has `citation`, then `excerpt`. A citation looks like `fixtures/compact.md`. Paths use forward slashes and are relative to the manifest directory.

Tokens are the `[A-Za-z0-9]+` runs in `query`, lowercased, minus the stoplist (`what`, `does`, `the`, `do`, `with`, `from`, `that`, `this`, `and`, `for`, `how`, `when`, `where`, `which`, `who`, `why`, `can`, `are`, `was`, `has`). No tokens left means no matches. A file matches when every remaining token is a case-insensitive substring of its text. The excerpt is the first line that contains every remaining token, or the first non-empty line when the file matches but no single line contains them all. Matches are sorted by citation path.

The process exits 0 when `fixtures/` was readable, including when nothing matched. It exits 1, with empty stdout and one stderr line, when `query` is missing or `fixtures/` cannot be read.
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test citation-researcher/test/manifest.test.js`

Expected: exit code 0. The summary contains `ℹ pass 3` and `ℹ fail 0`.

### Task 2: Citations tool

**Files:**
- Create: `citation-researcher/tools/citations/run`
- Create: `citation-researcher/tools/citations/package.json`
- Modify: `citation-researcher/package.json`
- Test: `citation-researcher/test/citations.test.js`

**Interfaces:**
- Consumes: `fixtures/compact.md` and `fixtures/redact.md` from Task 1, at `../../fixtures` relative to this script. Project `package.json` `"type": "module"`.
- Produces: executable `citation-researcher/tools/citations/run`. Stdin is one JSON object; the script uses string `query` and ignores other keys. Stdout on exit 0 is `JSON.stringify({ matches }) + "\n"` where each match is `{ citation, excerpt }` in that key order. `citation` is `fixtures/<file>.md`. Exit 1 with stdout `""` and stderr `query is missing\n` when `query` is not a string. Exit 1 with stdout `""` and stderr `fixtures/ is missing\n` when that directory cannot be read, including when the stoplist removes every token. The harness cwd is this script's directory; the script still finds fixtures from `import.meta.url`.

- [ ] **Step 1: Write the failing test**

Create `citation-researcher/test/citations.test.js`:

```javascript
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runPath = path.join(project, "tools", "citations", "run");
const COMPACT = "The compact hook runs on before_model.";
const REDACT = "The redact-secrets hook runs on before_tool.";

function spawnText(command, args, { cwd, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end(input ?? "");
  });
}

function runTool(input, script = runPath) {
  return spawnText(process.execPath, [script], {
    cwd: path.dirname(script),
    input,
  });
}

function expectOk(result, matches) {
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, `${JSON.stringify({ matches })}\n`);
}

function expectFail(result, line) {
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `${line}\n`);
}

async function withCopy(files, fn) {
  const root = await mkdtemp(path.join(tmpdir(), "citations-"));
  try {
    const toolDir = path.join(root, "tools", "citations");
    await mkdir(toolDir, { recursive: true });
    await writeFile(path.join(toolDir, "package.json"), "{\"type\":\"module\"}\n");
    await copyFile(runPath, path.join(toolDir, "run"));
    await chmod(path.join(toolDir, "run"), 0o755);
    for (const [rel, text] of Object.entries(files)) {
      const dest = path.join(root, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, text);
    }
    await fn(path.join(toolDir, "run"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("golden query returns compact.md from an executable ESM tool", async () => {
  const info = await stat(runPath);
  assert.ok(info.mode & 0o111);
  const pkg = await readFile(
    path.join(project, "tools", "citations", "package.json"),
    "utf8",
  );
  assert.equal(pkg, "{\"type\":\"module\"}\n");
  const result = await runTool(
    `${JSON.stringify({ query: "What does the compact hook do?" })}\n`,
  );
  expectOk(result, [{ citation: "fixtures/compact.md", excerpt: COMPACT }]);
});

test("hook matches both fixture files in path order", async () => {
  const result = await runTool(`${JSON.stringify({ query: "hook", extra: true })}\n`);
  expectOk(result, [
    { citation: "fixtures/compact.md", excerpt: COMPACT },
    { citation: "fixtures/redact.md", excerpt: REDACT },
  ]);
});

test("a stoplist-only query returns no matches", async () => {
  const result = await runTool(
    `${JSON.stringify({ query: "what does the do with from that this and for how when where which who why can are was has" })}\n`,
  );
  expectOk(result, []);
});

test("an unknown token returns no matches", async () => {
  const result = await runTool(`${JSON.stringify({ query: "zzzz" })}\n`);
  expectOk(result, []);
});

test("a missing query exits 1 with empty stdout", async () => {
  expectFail(await runTool("{}\n"), "query is missing");
  expectFail(await runTool(""), "query is missing");
  expectFail(await runTool(`${JSON.stringify({ query: 1 })}\n`), "query is missing");
});

test("a quoted query still matches compact and hook", async () => {
  const result = await runTool(
    `${JSON.stringify({ query: "the \"compact\" hook" })}\n`,
  );
  expectOk(result, [{ citation: "fixtures/compact.md", excerpt: COMPACT }]);
});

test("orders paths and picks excerpts by the match rules", async () => {
  await withCopy(
    {
      "fixtures/m.md": "sortme middle\n",
      "fixtures/a.md": "sortme first\n",
      "fixtures/skip.py": "sortme\n",
      "fixtures/skip.sh": "sortme\n",
      "fixtures/wrap.md": "alpha only\r\nbeta only\r\n",
      "fixtures/cr.md": "gamma token\r\n",
      "fixtures/sub.md": "compaction count\n",
    },
    async (script) => {
      expectOk(await runTool(`${JSON.stringify({ query: "sortme" })}\n`, script), [
        { citation: "fixtures/a.md", excerpt: "sortme first" },
        { citation: "fixtures/m.md", excerpt: "sortme middle" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "alpha beta" })}\n`, script), [
        { citation: "fixtures/wrap.md", excerpt: "alpha only" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "gamma" })}\n`, script), [
        { citation: "fixtures/cr.md", excerpt: "gamma token" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "compact" })}\n`, script), [
        { citation: "fixtures/sub.md", excerpt: "compaction count" },
      ]);
    },
  );
});

test("a missing fixtures directory exits 1 even when no tokens remain", async () => {
  await withCopy({}, async (script) => {
    expectFail(
      await runTool(`${JSON.stringify({ query: "what does the" })}\n`, script),
      "fixtures/ is missing",
    );
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test citation-researcher/test/citations.test.js`

Expected: exit code 1. The failure text includes `ENOENT` and `tools/citations/run`.

- [ ] **Step 3: Write the tool**

Create `citation-researcher/tools/citations/package.json` with exactly these bytes, including the trailing newline:

```json
{"type":"module"}
```

Create `citation-researcher/tools/citations/run`:

```javascript
#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const STOP = new Set([
  "what",
  "does",
  "the",
  "do",
  "with",
  "from",
  "that",
  "this",
  "and",
  "for",
  "how",
  "when",
  "where",
  "which",
  "who",
  "why",
  "can",
  "are",
  "was",
  "has",
]);

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(scriptDir, "../../fixtures");

function fail(line) {
  process.stderr.write(`${line}\n`);
  process.exitCode = 1;
}

function tokensOf(query) {
  return (query.match(/[A-Za-z0-9]+/g) ?? [])
    .map((token) => token.toLowerCase())
    .filter((token) => !STOP.has(token));
}

function lineHasTokens(line, tokens) {
  const lower = line.toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    input = null;
  }
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    typeof input.query !== "string"
  ) {
    fail("query is missing");
    return;
  }

  let entries;
  try {
    entries = await readdir(fixturesDir, { withFileTypes: true });
  } catch {
    fail("fixtures/ is missing");
    return;
  }

  const tokens = tokensOf(input.query);
  const matches = [];
  if (tokens.length > 0) {
    const names = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name);
    for (const name of names) {
      const text = await readFile(path.join(fixturesDir, name), "utf8");
      if (!tokens.every((token) => text.toLowerCase().includes(token))) continue;
      const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
      const hit = lines.find((line) => lineHasTokens(line, tokens));
      const fallback = lines.find((line) => line.length > 0);
      matches.push({
        citation: `fixtures/${name}`,
        excerpt: hit ?? fallback ?? "",
      });
    }
    matches.sort((left, right) =>
      left.citation < right.citation ? -1 : left.citation > right.citation ? 1 : 0,
    );
  }

  process.stdout.write(`${JSON.stringify({ matches })}\n`);
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
```

Replace `citation-researcher/package.json` with:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "test": "node --test test/manifest.test.js test/citations.test.js"
  }
}
```

Run: `chmod 755 citation-researcher/tools/citations/run`

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test citation-researcher/test/manifest.test.js citation-researcher/test/citations.test.js`

Expected: exit code 0. The summary contains `ℹ pass 11` and `ℹ fail 0`. The golden query's stdout is `{"matches":[{"citation":"fixtures/compact.md","excerpt":"The compact hook runs on before_model."}]}\n`.

### Task 3: Fake model

**Files:**
- Create: `citation-researcher/fixtures/fake-model`
- Create: `citation-researcher/fixtures/package.json`
- Modify: `citation-researcher/package.json`
- Test: `citation-researcher/test/fake-model.test.js`

**Interfaces:**
- Consumes: the tool stdout shape from Task 2, `{"matches":[{"citation":"fixtures/<file>.md","excerpt":"<line>"}]}`. The runtime puts `JSON.stringify` of that value in the last `role: "tool"` message's `content` string. This program does not read fixture files and does not spawn the tool.
- Produces: executable `citation-researcher/fixtures/fake-model`. Stdin is one model-request JSON document. Stdout is `JSON.stringify({ message }) + "\n"` and stderr is empty on success. No `role: "tool"` message: `message` is `{ role: "assistant", content: "", toolCalls: [{ name: "citations", arguments: { query } }] }` and `query` is the `question` string parsed from the first user message `content`. Otherwise `message` is `{ role: "assistant", content }` with no `toolCalls` key. `content` is `JSON.stringify({ answer, citations })`. Empty `matches` uses answer `No citation matched the question.` and `citations` `[]`. A non-empty `matches` array uses the first excerpt and every citation in array order. Invalid stdin exits 1 with stdout `""` and stderr `request is not JSON\n`.

- [ ] **Step 1: Write the failing test**

Create `citation-researcher/test/fake-model.test.js`:

```javascript
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelPath = path.join(project, "fixtures", "fake-model");
const COMPACT = "The compact hook runs on before_model.";
const REDACT = "The redact-secrets hook runs on before_tool.";
const QUESTION = "What does the compact hook do?";

function spawnText(command, args, { cwd, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end(input ?? "");
  });
}

function ask(request) {
  return spawnText(process.execPath, [modelPath], {
    cwd: project,
    input: `${JSON.stringify(request)}\n`,
  });
}

function request(messages) {
  return {
    model: {
      id: "gpt-4o-mini",
      fallback: [],
      images: false,
      providerTools: [],
    },
    policy: {
      toolChoice: "auto",
      parallelToolCalls: false,
      maxSteps: 8,
    },
    step: 1,
    messages,
    tools: [
      {
        name: "citations",
        description: "Search local fixture files and return citation paths a person can open.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          additionalProperties: true,
        },
      },
    ],
  };
}

function user(question) {
  return { role: "user", content: JSON.stringify({ question }) };
}

const opening = [
  {
    role: "system",
    content:
      "Return findings a person can verify from the citations.\nProduce an answer a later step can check.",
  },
  {
    role: "system",
    content:
      "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.",
  },
  user(QUESTION),
];

function toolMessage(matches, id) {
  return {
    role: "tool",
    name: "citations",
    toolCallId: id,
    content: JSON.stringify({ matches }),
  };
}

function expectMessage(result, message) {
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, `${JSON.stringify({ message })}\n`);
}

test("the first turn calls citations with the user question", async () => {
  const info = await stat(modelPath);
  assert.ok(info.mode & 0o111);
  const pkg = await readFile(path.join(project, "fixtures", "package.json"), "utf8");
  assert.equal(pkg, "{\"type\":\"module\"}\n");
  const result = await ask(request(opening));
  expectMessage(result, {
    role: "assistant",
    content: "",
    toolCalls: [{ name: "citations", arguments: { query: QUESTION } }],
  });
});

test("query is the user question unchanged", async () => {
  const question = "Where is the redact hook?";
  const result = await ask(request([opening[0], user(question)]));
  expectMessage(result, {
    role: "assistant",
    content: "",
    toolCalls: [{ name: "citations", arguments: { query: question } }],
  });
});

test("a tool match becomes answer and citations", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage([{ citation: "fixtures/compact.md", excerpt: COMPACT }], "c1_0"),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: COMPACT,
      citations: ["fixtures/compact.md"],
    }),
  });
});

test("empty matches return the no-citation answer", async () => {
  const result = await ask(request([...opening, toolMessage([], "c1_0")]));
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: "No citation matched the question.",
      citations: [],
    }),
  });
});

test("citations keep match order and the answer is the first excerpt", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage(
        [
          { citation: "fixtures/redact.md", excerpt: REDACT },
          { citation: "fixtures/compact.md", excerpt: COMPACT },
        ],
        "c1_0",
      ),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: REDACT,
      citations: ["fixtures/redact.md", "fixtures/compact.md"],
    }),
  });
});

test("the last tool message wins", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage([{ citation: "fixtures/redact.md", excerpt: REDACT }], "c1_0"),
      toolMessage([{ citation: "fixtures/compact.md", excerpt: COMPACT }], "c2_0"),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: COMPACT,
      citations: ["fixtures/compact.md"],
    }),
  });
});

test("invalid stdin exits 1 with empty stdout", async () => {
  const result = await spawnText(process.execPath, [modelPath], {
    cwd: project,
    input: "nope",
  });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "request is not JSON\n");
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test citation-researcher/test/fake-model.test.js`

Expected: exit code 1. The failure text includes `ENOENT` and `fixtures/fake-model`.

- [ ] **Step 3: Write the fake model**

Create `citation-researcher/fixtures/package.json` with exactly these bytes, including the trailing newline:

```json
{"type":"module"}
```

Create `citation-researcher/fixtures/fake-model`:

```javascript
#!/usr/bin/env node
import process from "node:process";

function fail(line) {
  process.stderr.write(`${line}\n`);
  process.exitCode = 1;
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  let request;
  try {
    request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    request = null;
  }
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    fail("request is not JSON");
    return;
  }

  const messages = Array.isArray(request.messages) ? request.messages : [];
  const toolMessages = messages.filter((message) => message && message.role === "tool");
  let message;
  if (toolMessages.length === 0) {
    const user = messages.find((item) => item && item.role === "user");
    if (!user || typeof user.content !== "string") {
      fail("user message is missing");
      return;
    }
    let input;
    try {
      input = JSON.parse(user.content);
    } catch {
      fail("user content is not JSON");
      return;
    }
    if (!input || typeof input.question !== "string") {
      fail("question is missing");
      return;
    }
    message = {
      role: "assistant",
      content: "",
      toolCalls: [
        {
          name: "citations",
          arguments: { query: input.question },
        },
      ],
    };
  } else {
    const last = toolMessages[toolMessages.length - 1];
    if (typeof last.content !== "string") {
      fail("tool content is not JSON");
      return;
    }
    let payload;
    try {
      payload = JSON.parse(last.content);
    } catch {
      fail("tool content is not JSON");
      return;
    }
    if (!payload || !Array.isArray(payload.matches)) {
      fail("matches is missing");
      return;
    }
    const matches = payload.matches;
    const answer =
      matches.length === 0 ? "No citation matched the question." : matches[0].excerpt;
    const citations = matches.map((match) => match.citation);
    message = {
      role: "assistant",
      content: JSON.stringify({ answer, citations }),
    };
  }

  process.stdout.write(`${JSON.stringify({ message })}\n`);
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
```

Replace `citation-researcher/package.json` with:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "test": "node --test test/manifest.test.js test/citations.test.js test/fake-model.test.js"
  }
}
```

Run: `chmod 755 citation-researcher/fixtures/fake-model`

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `npm test --prefix citation-researcher`

Expected: exit code 0. The summary contains `ℹ pass 18` and `ℹ fail 0`. `fixtures/package.json` is not a match for any `*.md` search, so the citations tests stay green. The golden tool-result stdout is one line whose `message.content` parses to `{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}`.

### Task 4: Golden question integration

**Files:**
- Test: `citation-researcher/test/golden.test.js`

**Interfaces:**
- Consumes: Task 1 manifest, Task 2 `tools/citations/run`, Task 3 `fixtures/fake-model`. Bootloader CLI, from the repo root: `node bootloader/bin/manifold-bootloader build --manifest <file> --repo <dir> --out <dir> --engine dir`. Success stdout is one JSON object with `ok`, `name`, `version`, `out`, `cwd`, `command`, `image`, `engine`, and `env`. For this manifest `engine` is `dir`, `image` is null, and `env.MANIFOLD_MODEL_CMD` is the absolute path of `<out>/fixtures/fake-model`. `command` is `[<out>/bin/manifold, "--manifest", "manifest.json"]`. The wrapper exports `MANIFOLD_MODEL_CMD` when it is unset and `<out>/fixtures/fake-model` exists. This test does not set that variable.
- Produces: a test that fails with a named reason until `bootloader/bin/manifold-bootloader` and `runtime/bin/manifold` exist, and that passes with the golden stdout once the bootloader, runtime, and hooks packages implement the contract. No product code in this task.

- [ ] **Step 1: Write the integration test**

Create `citation-researcher/test/golden.test.js`:

```javascript
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const bootloader = path.join(repoRoot, "bootloader", "bin", "manifold-bootloader");
const manifest = path.join(repoRoot, "citation-researcher", "manifest.json");
const localBuild = path.join(repoRoot, "citation-researcher", "build");
const GOLDEN_IN = '{"question":"What does the compact hook do?"}\n';
const GOLDEN_OUT =
  '{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}\n';

function spawnText(command, args, { cwd, input, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end(input ?? "");
  });
}

test("golden question through a dir build", async () => {
  try {
    await access(bootloader);
  } catch {
    assert.fail(`bootloader is not built: ${bootloader}`);
  }

  const out = await mkdtemp(path.join(tmpdir(), "citation-researcher-"));
  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.MANIFOLD_FAKE_MODEL;
  try {
    const built = await spawnText(
      process.execPath,
      [
        bootloader,
        "build",
        "--manifest",
        manifest,
        "--repo",
        repoRoot,
        "--out",
        out,
        "--engine",
        "dir",
      ],
      { cwd: repoRoot },
    );
    assert.equal(
      built.code,
      0,
      `bootloader build failed (${built.code}): ${built.stderr}`,
    );
    const info = JSON.parse(built.stdout);
    assert.equal(info.ok, true);
    assert.equal(info.name, "citation-researcher");
    assert.equal(info.version, "1.0.0");
    assert.equal(info.engine, "dir");
    assert.equal(info.image, null);
    assert.equal(path.resolve(info.out), path.resolve(out));
    assert.equal(
      path.resolve(info.env.MANIFOLD_MODEL_CMD),
      path.join(path.resolve(info.out), "fixtures", "fake-model"),
    );
    await access(path.join(out, "bin", "manifold"));
    await access(path.join(out, "tools", "citations", "run"));
    await access(path.join(out, "fixtures", "compact.md"));
    await access(path.join(out, "fixtures", "fake-model"));

    const ran = await spawnText(info.command[0], info.command.slice(1), {
      cwd: info.cwd,
      env,
      input: GOLDEN_IN,
    });
    assert.equal(ran.code, 0, ran.stderr);
    assert.equal(ran.stdout, GOLDEN_OUT);
  } finally {
    await rm(out, { recursive: true, force: true });
  }

  await assert.rejects(() => access(localBuild), { code: "ENOENT" });
});
```

Do not add this file to the `package.json` `test` script.

- [ ] **Step 2: Run the integration test and confirm the clear failure**

Run: `node --test citation-researcher/test/golden.test.js`

Expected while this repo has no bootloader or runtime yet: exit code 1, and the message contains `bootloader is not built:` followed by the absolute path of `bootloader/bin/manifold-bootloader`.

Expected once `bootloader/bin/manifold-bootloader` exists and `runtime/bin/manifold` does not: exit code 1, and the message contains `bootloader build failed (3)` with stderr `runtime/bin/manifold not found`. Exit 3 with stderr `runtime/node_modules not found` means the runtime dependencies are not installed yet. Exit 3 when `hooks/package.json` is not yet `@manifold/hooks` at `1.0.0` is the same kind of clear failure: the assertion message contains `bootloader build failed (3)` and the bootloader's stderr. After a build exit 0, harness exit 2 means `bin/manifold` has not exported `MANIFOLD_MODEL_CMD` to `<out>/fixtures/fake-model`. A hook error on the schema-valid golden object is a hooks failure. Do not set `MANIFOLD_MODEL_CMD` in this test, and do not change the answer to satisfy a hook.

Expected once the bootloader, `runtime/bin/manifold`, and the hooks package implement the contract: exit code 0, and harness stdout is exactly `{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}\n`.

This task is done when the result is one of those expected failures, or the pass. Do not add a stand-in bootloader, runtime, or hooks package under `citation-researcher/`. If the bootloader exists and `build` exits 1 or 4, the manifest from Task 1 does not match the schema; fix that manifest and run this test again. If `build` exits 0 and `bin/manifold` exits non-zero because the tool or the fake model misbehaves, fix Task 2 or Task 3 and run this test again.

- [ ] **Step 3: Re-run the unit tests**

Run: `npm test --prefix citation-researcher`

Expected: exit code 0. The summary contains `ℹ pass 18` and `ℹ fail 0`. `citation-researcher/build/` does not exist.
