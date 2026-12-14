# Hooks

Research contract for the `@manifold/hooks` package. The specimen already pins it. This document decides the package layout and the JSON the runtime passes across the four events.

Sources, which stay unchanged:

- `spec/example/manifest.full.json` pins four hooks, all with `ecosystem: "npm"`, `name: "@manifold/hooks"`, `version: "1.0.0"`.
- `spec/schema/manifest.schema.json` defines a hook as `{ id, package, on }`. `on` is `before_model`, `before_tool`, `after_tool`, or `before_return`. There is no command, args, or config field.
- `hooks/` is the package root. A local build uses that sibling folder in place of a registry pin.

Fixed pairing:

| Manifest `id` | Manifest `on` | Function |
| --- | --- | --- |
| `compact` | `before_model` | Shrink the transcript the model is about to see. |
| `redact-secrets` | `before_tool` | Rewrite the current tool arguments. |
| `log-tool` | `after_tool` | Return one log record for the tool call that just finished. |
| `check-output` | `before_return` | Accept or reject the candidate output. |

## 1. What v1 does

One npm package, version `1.0.0`, exports four pure functions. The runtime imports the package, selects a function by manifest `id`, and calls it with one JSON object. The function returns one JSON object. The same keys exist on every call. Fields that do not apply to the event are `null`.

`compact` returns the messages to send. It keeps every `system` message, the first `user` message, and the last message. It replaces an oversized tool result with a placeholder, clears bulky tool-call arguments on older assistant messages, then drops the oldest unprotected messages until the transcript fits a fixed character budget.

`redact-secrets` returns the tool call to execute. String values in `arguments` become `[REDACTED]` when the object key is sensitive, when the string contains a configured secret of at least 8 characters, or when the string matches a fixed token pattern. The tool still runs.

`log-tool` returns a redacted log record for that call. The runtime appends the record as one JSON line to `hooks.log`. The function does not open a file.

`check-output` checks the candidate against the manifest `output` schema, using the keyword subset in section 4. A value that fails comes back as a rejection. A schema that uses any other keyword comes back as a rejection. A value that passes comes back as a deep copy.

Every function is synchronous, deterministic, and free of I/O. The same input produces the same output. The input object is left unchanged.

## 2. What v1 does not do

- No network, model call, summarizer, clock, randomness, or environment read.
- No CLI, HTTP server, or `bin` entry. The schema hook object has no command.
- No registry publish. `npm publish` is refused.
- No TypeScript build and no `dist/` tree.
- No full JSON Schema. `$ref`, combinators, and unknown keywords fail closed.
- No hook options in the manifest. Budgets and patterns are constants in this package.
- No redaction of the message transcript. Redaction covers tool arguments and the log record.
- No refusal of a tool call that contained a secret. The call proceeds with the rewritten arguments.
- No log file, stdout line, or timestamp inside the function. The runtime writes `hooks.log`.
- No enforcement of `policy.maxSteps`, tool routing, stop-tool handling, or prompt assembly.
- No child agents, OAuth, MCP, or image parts.
- No chaining of the four hooks inside the package. The runtime calls them one at a time.
- No second hook id and no caller-supplied hook code.

## 3. Stack, and why

Node.js 20 or newer, ECMAScript modules, plain JavaScript.

The pin is an npm package, so the runtime loads it with Node's package resolver. `"type": "module"` makes the sibling folder importable. Plain `.js` files are the package: a local build has no `tsc` step and no `dist/` output for the bootloader to miss. JSDoc on `run` is the type contract.

The test runner is `node:test` with `node:assert/strict`. Both ship with Node 20. The package has zero dependencies. A JSON Schema library would accept `$ref` and schemas this hook is required to reject, and it would be a dependency the image has to install. The subset validator is local code.

`package.json` sets `"private": true` so a publish attempt fails. The bootloader still installs the directory by path.

## 4. Exact interfaces other projects rely on

### Package identity and layout

`hooks/package.json`:

```json
{
  "name": "@manifold/hooks",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "license": "MIT",
  "description": "Pure hooks for the Manifold harness: compact, redact-secrets, log-tool, check-output.",
  "engines": { "node": ">=20" },
  "main": "./src/index.js",
  "exports": {
    ".": "./src/index.js",
    "./compact": "./src/compact.js",
    "./redact-secrets": "./src/redact-secrets.js",
    "./log-tool": "./src/log-tool.js",
    "./check-output": "./src/check-output.js"
  },
  "files": ["src", "README.md"],
  "scripts": { "test": "node --test" }
}
```

The export map is keyed by hook id. `./compact` is a key. `./before_model` is not. With `exports` set, Node refuses deep imports such as `@manifold/hooks/src/compact.js`.

Public root module, `hooks/src/index.js`:

```javascript
export const REDACTED = "[REDACTED]";

export const HOOK_EVENTS = Object.freeze({
  "compact": "before_model",
  "redact-secrets": "before_tool",
  "log-tool": "after_tool",
  "check-output": "before_return"
});

export const LIMITS = Object.freeze({
  toolResultChars: 2000,
  toolArgumentsChars: 500,
  transcriptChars: 24000,
  logFieldChars: 2000,
  minSecretLength: 8
});

export const hooks = Object.freeze({
  "compact": compact,
  "redact-secrets": redactSecrets,
  "log-tool": logTool,
  "check-output": checkOutput
});
```

`hooks[id]` is the function. Keys are the manifest ids, including the hyphens. There is no default export on the root. There is no camelCase alias.

Each id module exports the same function twice:

```javascript
/** @param {HookEvent} event @returns {HookResult} */
export function run(event) {}
export default run;
```

`import { hooks } from "@manifold/hooks"` and `import { run } from "@manifold/hooks/compact"` call the same function. Normative runtime selection is the root map, so one static import covers every id:

```javascript
import { hooks, HOOK_EVENTS } from "@manifold/hooks";

const fn = hooks[entry.id];
if (typeof fn !== "function") throw new Error(`unknown hook id ${entry.id}`);
if (HOOK_EVENTS[entry.id] !== entry.on) throw new Error(`hook ${entry.id} expects ${HOOK_EVENTS[entry.id]}`);
const result = fn(event);
```

`run` returns a plain object. It does not return a Promise and it does not throw for a malformed event. A throw is a package bug. The runtime may still catch and fail the run.

### How the bootloader installs it

For a local manifest pin `{ ecosystem: "npm", name: "@manifold/hooks", version: "1.0.0" }`, the bootloader makes Node resolve `@manifold/hooks` to the sibling `hooks/` directory. Copy or symlink that directory to `node_modules/@manifold/hooks` inside the image or the local harness process. The directory that Node loads contains this `package.json` and `src/`.

The specimen omits `integrity`. The bootloader may hash the installed directory for its own image record. This package does not check that hash.

A registry fetch of `@manifold/hooks@1.0.0` is the wrong install. The package is not published.

### When the runtime calls

The runtime reads `manifest.hooks` in array order. `on` decides the moment. `id` decides the function. One event may have several hooks; the runtime calls each matching entry in order and threads the replacement forward. This package does not see the other entries.

At the start of a run the runtime creates or truncates `hooks.log` in the harness process working directory.

1. `before_model`. Call `hooks[id]`. On success, replace the transcript with `result.messages`. Then call the model with that transcript.
2. `before_tool`, once per tool call, in the order the model emitted the calls, before that call executes. On success, execute the tool with `result.tool.arguments`.
3. `after_tool`, once per completed tool call, in that same emission order. On success, if `result.log` is an object, append `JSON.stringify(result.log) + "\n"` to `hooks.log` using UTF-8.
4. `before_return`, after the runtime has chosen the candidate output. The stop tool's payload is already in `output` when the runtime uses a stop tool. On success, the value returned to the caller is `result.output`.

`ok: false` from any of the four stops the run. The runtime does not call the model on a failed `before_model`, does not execute the tool on a failed `before_tool`, and does not emit a successful agent result on a failed `before_return`.

The runtime also validates the candidate with its own Draft 2020-12 validator. That validator runs first. If it fails, the runtime does not call `check-output`. If it passes, the runtime calls `check-output`. Both must pass. A schema this hook rejects still fails the run after the runtime's validator has accepted it.

`step` is a 1-based count of model calls. The runtime increments it for each model call. `before_tool` and `after_tool` use the step of the model call that emitted the tool call. `before_return` uses the step that produced the candidate. This package does not read `policy.maxSteps`.

### Event

Every call receives every key. `null` means the field does not apply. The runtime builds this object. It is not the manifest hook entry. The manifest entry's `package` field is not part of the event.

```json
{
  "hook": { "id": "compact", "on": "before_model" },
  "agent": { "name": "citation-researcher", "version": "1.0.0" },
  "step": 1,
  "messages": [],
  "tool": null,
  "output": null,
  "outputSchema": null,
  "secrets": []
}
```

| Field | Type | When it is set |
| --- | --- | --- |
| `hook.id` | string | Always. The manifest id. |
| `hook.on` | string | Always. The manifest event. |
| `agent.name` | string | Always. Manifest `name`. Non-empty. |
| `agent.version` | string | Always. Manifest `version`. Non-empty. |
| `step` | integer `>= 1` | Always. |
| `messages` | array or `null` | Array on `before_model`. `null` on the other three. |
| `tool` | object or `null` | Object on `before_tool` and `after_tool`. `null` otherwise. |
| `output` | any JSON value or `null` | Candidate on `before_return`. `null` otherwise. JSON `null` is a real candidate and is checked against the schema. |
| `outputSchema` | object or `null` | The manifest `output` value on `before_return`. `null` otherwise. |
| `secrets` | array | Always, including events that ignore it. Empty when the manifest has no secret config. |

`secrets` entries are only manifest config items with `type: "secret"`:

```json
{ "name": "FILE_TOKEN", "value": "file-token-value" }
```

`name` and `value` are strings. The runtime resolves the value before the call. Text and boolean config are omitted. The function does not read `process.env`.

A message has all four keys:

```json
{
  "role": "system",
  "content": "Return findings a person can verify from the citations.",
  "toolCallId": null,
  "toolCalls": []
}
```

- `role` is `system`, `user`, `assistant`, or `tool`.
- `content` is a string. Length uses `String.length` (UTF-16 code units). The runtime flattens provider content parts to a string before the call. Image bytes do not enter the hook.
- `toolCallId` is a non-empty string on `role: "tool"` and `null` on every other role.
- `toolCalls` is an array, empty except on `assistant`. Each item is `{ "id": string, "name": string, "arguments": <json> }`. `id` and `name` are non-empty. `arguments` is already parsed JSON. The runtime does not call the hook with a JSON string in `arguments`.

The runtime owns prompt assembly. The hook assumes instructions live in `system` messages and the caller input lives in a `user` message. It does not receive `goals`, `prompt`, or `input` as separate fields.

A tool object has all five keys:

```json
{
  "name": "search",
  "callId": "call_1",
  "arguments": { "query": "manifold" },
  "result": null,
  "isError": false
}
```

- `name` and `callId` are non-empty strings.
- `arguments` is any JSON value.
- On `before_tool`, `result` is `null` and `isError` is `false`.
- On `after_tool`, `result` is the tool payload, which may be JSON `null`, and `isError` is `true` when the tool failed. `arguments` are the values the tool actually received, after redaction.

The event is JSON data: acyclic, no `undefined`, no functions, no dates. The runtime can pass it through `JSON.parse(JSON.stringify(event))`.

### Result

Every return has every key.

```json
{
  "ok": true,
  "messages": null,
  "tool": null,
  "output": null,
  "log": null,
  "error": null
}
```

On success, `error` is `null` and the hook fills only the fields it owns:

| Hook | Field the runtime applies |
| --- | --- |
| `compact` | `messages`, the full array to send, even when nothing was dropped. |
| `redact-secrets` | `tool`, the call to execute. `name`, `callId`, `result`, and `isError` are copies. `arguments` may differ. |
| `log-tool` | `log`, the record to append. `tool` stays `null`. |
| `check-output` | `output`, a deep copy of the candidate. v1 does not rewrite it. |

On failure, `ok` is `false`, `error` is `{ "code": string, "message": string }`, and `messages`, `tool`, `output`, and `log` are `null`. The runtime applies none of those four fields. `message` is one line and does not contain a secret value, a rejected string, or a stack.

`error.code` is one of:

| Code | Meaning |
| --- | --- |
| `hook_mismatch` | `hook.id` or `hook.on` does not match the function. Message: `compact expects before_model` (the function's own id and event). |
| `invalid_event` | A required field is missing or has the wrong type. Message names the field: `messages must be an array`. The first bad field wins. |
| `invalid_schema` | `outputSchema` is not an object, or a `pattern` does not compile. |
| `unsupported_schema` | The schema contains a keyword outside the subset. |
| `output_rejected` | The candidate failed a supported keyword. |

Returned `messages`, `tool`, `output`, and `log` are deep copies. The runtime may mutate them later.

### compact

Runs only for `compact` / `before_model`. A valid transcript returns `ok: true` and a new messages array. Exceeding the budget after protected messages are kept is still success. The runtime sends `result.messages` as-is, including a transcript that still dangles a `toolCallId` after an older tool message was dropped.

Character counts are `String.length` of the relevant string, or `JSON.stringify(value).length` where noted. `JSON.stringify` key order is the order the runtime passed.

Steps, in order:

1. Copy the messages.
2. For every `tool` message whose `content.length` is greater than `LIMITS.toolResultChars` (2000), set `content` to `[compacted tool result omitted]`. Keep `toolCallId`. This includes the last message when it is a tool message.
3. For every `assistant` message that is not the last message, for each tool call whose `JSON.stringify(arguments).length` is greater than `LIMITS.toolArgumentsChars` (500), set that call's `arguments` to `{}`. Keep `id` and `name`.
4. While `JSON.stringify(messages).length` is greater than `LIMITS.transcriptChars` (24000), delete the oldest droppable message. A message is droppable when it is not `system`, it is not the first `user` message, and it is not the last message. If none are droppable, stop and return what remains.

Protected messages stay whole. `compact` does not insert a summary message, does not reorder, and does not call a model.

`before_model` input sketch:

```json
{
  "hook": { "id": "compact", "on": "before_model" },
  "agent": { "name": "citation-researcher", "version": "1.0.0" },
  "step": 2,
  "messages": [],
  "tool": null,
  "output": null,
  "outputSchema": null,
  "secrets": [{ "name": "FILE_TOKEN", "value": "file-token-value" }]
}
```

`compact` ignores `secrets`, `tool`, `output`, and `outputSchema` after the shape check.

### redact-secrets

Runs only for `redact-secrets` / `before_tool`. A valid event returns `ok: true` and a new `tool`. The runtime invokes the tool with `result.tool.arguments`.

Walk `arguments` depth-first. Leave numbers, booleans, and `null` as they are. Object keys stay as they are, except that a key can force its string value to be replaced. Arrays keep their order.

For each string:

1. If the owning object key matches `/^(api[_-]?key|secret|token|password|passwd|pwd|authorization|access[_-]?token|refresh[_-]?token)$/i`, replace the whole value with `[REDACTED]`.
2. Otherwise replace configured secrets, then patterns.

Configured secrets: entries whose `value.length` is at least `LIMITS.minSecretLength` (8). Match the value as a case-sensitive substring. Replace longer secrets before shorter ones so a prefix secret does not leave a tail. The replacement is the exact string `[REDACTED]`. Do not scan the inserted placeholder for secrets.

Then apply these patterns in order. Replace each match with `[REDACTED]`. Patterns use JavaScript regular expressions. The implementation creates them per call, or resets `lastIndex`, so a repeated call cannot skip a match.

```javascript
/AKIA[0-9A-Z]{16}/g
/ghp_[A-Za-z0-9]{36}/g
/github_pat_[A-Za-z0-9_]{20,}/g
/xox[baprs]-[A-Za-z0-9-]{10,}/g
/sk-[A-Za-z0-9]{20,}/g
/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g
/(?:api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*\S+/gi
```

The assignment pattern is case-insensitive. The others are case-sensitive.

Input:

```json
{
  "hook": { "id": "redact-secrets", "on": "before_tool" },
  "agent": { "name": "citation-researcher", "version": "1.0.0" },
  "step": 1,
  "messages": null,
  "tool": {
    "name": "search",
    "callId": "call_1",
    "arguments": {
      "query": "docs for AKIAIOSFODNN7EXAMPLE",
      "token": "file-token-value"
    },
    "result": null,
    "isError": false
  },
  "output": null,
  "outputSchema": null,
  "secrets": [{ "name": "FILE_TOKEN", "value": "file-token-value" }]
}
```

`result.tool.arguments`:

```json
{
  "query": "docs for [REDACTED]",
  "token": "[REDACTED]"
}
```

`token` is replaced because the key matches. The query is replaced because it matches the `AKIA` pattern. A query that also contained `file-token-value` would lose that substring because the secret is at least 8 characters.

### log-tool

Runs only for `log-tool` / `after_tool`. A valid event returns `ok: true` even when `tool.isError` is `true`. Tool failure is `log.ok: false`. It does not fail the hook and it does not tell the runtime to stop.

`result.log` has exactly these keys, in this order:

```json
{
  "event": "after_tool",
  "hook": "log-tool",
  "agent": "citation-researcher",
  "step": 1,
  "tool": "search",
  "callId": "call_1",
  "ok": true,
  "arguments": { "query": "manifold" },
  "result": { "titles": ["Manifold"] }
}
```

- `event` is `after_tool`. `hook` is `log-tool`.
- `agent` is `event.agent.name`. `step` is `event.step`.
- `tool` is `event.tool.name`. `callId` is `event.tool.callId`.
- `ok` is `true` when `isError` is `false`.
- `arguments` and `result` pass through the same redaction as `redact-secrets`, using `event.secrets`.
- After redaction, if `JSON.stringify(field).length` is greater than `LIMITS.logFieldChars` (2000), that field becomes the string `[log truncated]`. The type change is part of the contract.
- There is no time field.

The runtime writes the line. The function does not create `hooks.log`, does not write stdout, and does not import `node:fs`.

Example line the runtime appends for the object above:

```json
{"event":"after_tool","hook":"log-tool","agent":"citation-researcher","step":1,"tool":"search","callId":"call_1","ok":true,"arguments":{"query":"manifold"},"result":{"titles":["Manifold"]}}
```

### check-output

Runs only for `check-output` / `before_return`. `outputSchema` is the manifest `output` object. The specimen is:

```json
{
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
}
```

`$schema` may be present. It is ignored. The function does not fetch it.

Supported schema values:

- A boolean schema. `true` accepts any value. `false` rejects with `schema false`.
- An object schema whose keywords are in the lists below.

Ignored annotation keywords: `$schema`, `$id`, `$comment`, `title`, `description`, `default`, `examples`, `deprecated`, `readOnly`, `writeOnly`.

Implemented keywords: `type`, `const`, `enum`, `minLength`, `maxLength`, `pattern`, `minimum`, `maximum`, `minItems`, `maxItems`, `items`, `required`, `properties`, `additionalProperties`.

Any other keyword, at any depth, fails the whole call with `unsupported_schema` before the value is judged. The walk is depth-first and follows object key order. The message is `unsupported $ref at #/properties/answer` (keyword, then a JSON pointer; `#` for the root). This includes `$ref`, `$defs`, `definitions`, `oneOf`, `anyOf`, `allOf`, `not`, `if`, `then`, `else`, `unevaluatedProperties`, `unevaluatedItems`, `prefixItems`, `contains`, `minContains`, `maxContains`, `format`, `uniqueItems`, `multipleOf`, `exclusiveMinimum`, `exclusiveMaximum`, `patternProperties`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `contentMediaType`, `contentEncoding`, `minProperties`, `maxProperties`, and any keyword not listed here.

`pattern` is compiled with `new RegExp(pattern)` and no flags. A pattern that does not compile is `invalid_schema`. `items` must be a schema object or a boolean. An array `items` value is `unsupported_schema`.

Type names: `object`, `array`, `string`, `number`, `integer`, `boolean`, `null`. `type` may be one name or an array of names. `object` is a non-null non-array object. `integer` is a finite JSON number for which `Number.isInteger` is true. Strings are not coerced to numbers.

Check order at a node. The first failure wins. Its message does not include the rejected value.

1. `type`, if present. Message: `answer: type string` or `(root): type object`.
2. `const`, then `enum`, using deep JSON equality. Object key order does not matter. Array order does. Message: `answer: const` or `answer: enum`.
3. If the value is a string: `minLength`, `maxLength`, `pattern`. Message: `answer: minLength 1`.
4. If the value is a number: `minimum`, `maximum`. Message: `count: minimum 0`.
5. If the value is an array: `minItems`, `maxItems`, then `items` for index `0`, `1`, `2`, and so on. Message: `citations.0: minLength 1`.
6. If the value is an object: `required` in array order (`answer: required`), then `properties` in schema key order, then extra keys. `additionalProperties: false` rejects the first extra key in `Object.keys` order with `(root): additionalProperties source`. `additionalProperties: true` or an omitted keyword allows extra keys unchecked. An object schema validates each extra key against that schema.

A boolean `false` schema fails with `citations.0: schema false`.

Success returns `ok: true` and `output` set to a deep copy. The specimen `{ "answer": "Yes.", "citations": ["https://en.wikipedia.org/wiki/Manifold"] }` succeeds. `{ "answer": "", "citations": ["https://en.wikipedia.org/wiki/Manifold"] }` returns `output_rejected` and `answer: minLength 1`. An extra property returns `output_rejected`. A schema with `$ref` returns `unsupported_schema` and `output: null`.

The runtime's successful caller-facing result is `result.output`. A rejection means the workflow does not receive that candidate as a successful result.

### Shared rejection behavior

`hook_mismatch` is checked before field validation. `invalid_event` reports one field. Codes are the stable contract. Tests assert the code, and they assert the exact `output_rejected` and `unsupported_schema` messages defined above.

There is no module-level mutable state. `LIMITS`, `HOOK_EVENTS`, and `hooks` are frozen.

## 5. Files to create

The implementer creates these under `hooks/`. This research pass creates none of them.

| File | Role |
| --- | --- |
| `hooks/package.json` | Name, version, private flag, ESM, export map, `npm test` script. |
| `hooks/src/index.js` | `hooks`, `HOOK_EVENTS`, `LIMITS`, `REDACTED`. |
| `hooks/src/event.js` | Shape checks and the `{ ok, messages, tool, output, log, error }` builders. |
| `hooks/src/redact.js` | Shared walk used by `redact-secrets` and `log-tool`. |
| `hooks/src/compact.js` | `run` for `compact`. |
| `hooks/src/redact-secrets.js` | `run` for `redact-secrets`. |
| `hooks/src/log-tool.js` | `run` for `log-tool`. |
| `hooks/src/schema.js` | Subset validator. |
| `hooks/src/check-output.js` | `run` for `check-output`. |
| `hooks/test/index.test.js` | Export keys, pairing, and a frozen input. |
| `hooks/test/compact.test.js` | Keep, replace, clear, drop. |
| `hooks/test/redact-secrets.test.js` | Keys, secrets, patterns, nesting. |
| `hooks/test/log-tool.test.js` | Record shape, redaction, truncation, no file. |
| `hooks/test/check-output.test.js` | Specimen accept and reject, unsupported schema. |

`hooks/README.md` already exists. The implementation updates it so it names `@manifold/hooks@1.0.0`, the four ids, and this document. Library code does not read `spec/`. Tests may read `spec/example/manifest.full.json` to assert the four pins.

No `tsconfig`, lockfile, dependency, or bin script.

## 6. How it is tested, with the test commands

From `hooks/`:

```sh
npm test
```

That script runs `node --test`. The direct command is:

```sh
node --test
```

Working directory is `hooks/`. `node:test` discovers `hooks/test/*.test.js`. Tests import `../src/` by relative path so they run before the package is linked into `node_modules`. One test reads `package.json` and asserts the `exports` keys are `.`, `./compact`, `./redact-secrets`, `./log-tool`, and `./check-output`.

Minimum cases:

- Root `hooks` has exactly the four ids, each a function, and `HOOK_EVENTS` matches the specimen's `hooks` array.
- Each `run` leaves a recursively frozen input intact and returns an equal result on a second call.
- Source files do not import `node:fs`, `node:http`, `node:https`, `node:net`, or `node:dns`.
- `compact` keeps a `system` message, the first `user` message, and the last message; replaces tool `content` longer than 2000 with `[compacted tool result omitted]`; sets non-final arguments to `{}` when their JSON exceeds 500 characters; drops an older middle message once the JSON exceeds 24000 characters; returns success when protected messages alone exceed 24000.
- `redact-secrets` replaces a sensitive key's string, an 8-character secret substring, a shorter secret left intact, the `AKIA` example `AKIAIOSFODNN7EXAMPLE`, a nested array string, and does not rename keys.
- `log-tool` deep-equals the nine-key record, sets `log.ok` from `isError` while the hook's `ok` stays `true`, redacts a secret inside `result`, turns a field whose JSON exceeds 2000 characters into `[log truncated]`, and does not create a file in a temporary working directory.
- `check-output` accepts the specimen object, rejects an empty `answer` with `answer: minLength 1`, rejects an extra property, rejects `$ref` with `unsupported_schema`, and does not coerce `"1"` into a number.

Tests use fixture strings. They do not call a model, bind a port, or resolve a host.

The runtime's own test imports `@manifold/hooks` by package name after the bootloader has linked `hooks/`. That import is outside this package's unit tests.

## 7. Dependencies on the other four projects

This package imports none of them. They depend on this contract.

**Bootloader**, which runs before a reader can execute the hooks. When the pin is npm `@manifold/hooks` at `1.0.0`, install the sibling `hooks/` directory so `import { hooks } from "@manifold/hooks"` resolves. Do not fetch the name from the registry. The image does not need a compile step. `src/` and `package.json` are the installed artifact.

**Runtime**, the only caller. It builds the event, selects `hooks[entry.id]`, applies `messages`, `tool.arguments`, and `output`, and appends `log` to `hooks.log`. It flattens message content to a string and parses tool arguments before the call. It validates `output` with a full Draft 2020-12 validator and then calls `check-output`. It treats every `ok: false` as a failed run.

**Citation-researcher.** The full manifest pins these four hooks. The agent project does not wrap them. Its output schema uses only keywords `check-output` implements, so a valid `{ answer, citations }` candidate passes the hook.

**Workflow.** It does not import the package. A run the hook rejects fails in the harness, and the workflow does not keep the rejected candidate as the JSON result. A run the hook accepts yields `result.output`.

The spec is the pin and the event names. Implementation does not edit `spec/`.

## 8. Risks

- The runtime has to be able to import an ESM module. A harness that only spawns executables has nothing to spawn. The schema gives hooks no command.
- `private: true` blocks `npm publish`. Directory install and `npm pack` of the local folder still work. A registry-only installer will not find `1.0.0`.
- Secrets shorter than 8 characters are not substring-matched. A short `password` field is still replaced when the key matches the sensitive-key expression. A short secret buried in a `query` string is not.
- Substring replacement misses encoded secrets and can replace a secret that sits inside a longer token. The placeholder is always `[REDACTED]`, so the log does not say which rule matched.
- `compact` can drop a tool result whose assistant `toolCalls` entry remains, and it can leave a protected system or user message far above 24000 characters. The runtime sends that array unchanged.
- `check-output` rejects `$ref`, `oneOf`, `anyOf`, and `allOf` after a full validator may have accepted them. Any manifest that pins this package and uses those keywords in `output` fails the run. The specimen does not use them.
- `pattern` is a JavaScript regular expression, which is not the full JSON Schema regular-expression dialect.
- Log truncation changes `arguments` or `result` from an object to the string `[log truncated]`. The runtime writes the record as JSON and does not require those two fields to stay objects.
- `hooks.log` order follows the runtime's call order. Parallel tool execution still has to invoke `log-tool` in model emission order if the file is going to be stable.
- Passing secret values in the event keeps them in memory for the call. Error messages and log records have to stay free of those values. Tests cover that with a fixture secret.
- Two exports point at each function: the root map and the id subpath. Tests lock both to the same `run`.
