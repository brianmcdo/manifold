# Security backlog

Open findings from the review of bootloader, runtime, hooks, citation-researcher, and workflow. Citation researcher had none. The registry review findings (symlink follows on the database and tarball path, a stale `.partial` blocking publish, `serve` exiting when flags come first, and extract leaving a partial tree) are fixed and are not listed here.

Line numbers are the code as reviewed. Each item is still open.

## High

| ID | Location | Concern |
| --- | --- | --- |
| BL-1 | `bootloader/lib/bootloader.js:393` | Staging follows symlinks from the manifest tree. `chmod` and `writeFileSync` then change mode or overwrite the link target outside the manifest directory. The same pattern is at `:403`, `:406`, `:437`, and `:438`. |
| RT-1 | `runtime/src/messages.js:17` | A prompt that starts with `./` or `../` is read with no directory containment. The bytes are sent to the model. A symlink at that path is followed. |
| RT-2 | `runtime/src/model.js:74` | The model process is spawned without an `env` of its own, so it inherits the parent environment, including hook secrets. `runtime/src/tools.js:34` does the same for every tool. Stderr is inherited. |
| HK-1 | `hooks/src/compact.js:25` | `compact` copies tool results and other transcript text through to the model. It does not redact, even when `event.secrets` is present. |
| HK-2 | `hooks/src/redact.js:131` | Object keys are copied unchanged. A configured secret used as a key is not redacted in tool arguments or in `hooks.log`. |
| HK-3 | `hooks/src/redact.js:127` | A sensitive key redacts only a string value. Arrays are walked with no owning key, and nested objects are walked under the child key, so `password` or `token` wrapped in an array or object is missed. |
| HK-4 | `hooks/src/redact.js:16` | The `sk-` pattern requires 20 alphanumerics immediately after `sk-`. Keys such as `sk-proj-` and `sk-ant-` are kept. |
| WF-1 | `workflow/docker-compose.yml:45` | The Windmill worker bind-mounts the host Docker socket and runs jobs as root. A job can start a privileged container and get root on the host. |
| WF-2 | `workflow/docker-compose.yml:6` | The Windmill admin password and the Postgres password are the public default `changeme`. `workflow/test/workflow.test.js:185` logs in with that password. Any local client that can open `127.0.0.1:8000` can take the admin workspace and use WF-1. |

## Medium

| ID | Location | Concern |
| --- | --- | --- |
| BL-2 | `bootloader/bin/manifold-bootloader:70` | The default output directory is `bootloader/dist/<manifest.name>`. `stage` removes it recursively (`bootloader/lib/bootloader.js:385`) before `name` is checked as a single path segment. An absolute name or `..` can delete another directory. |
| BL-3 | `bootloader/lib/bootloader.js:218` | Hook integrity hashing skips anything that is not a regular file. Symlinks are still copied into `node_modules/@manifold/hooks`, so a digest can match a tree that contains host links. |
| RT-3 | `runtime/src/schema.js:7` | Ajv is created with `strict: false` and `validateSchema: false`, and no formats are registered. `format` and unknown keywords do not fail closed. |
| RT-4 | `runtime/src/loop.js:104` | `before_return` runs after Ajv accepts the candidate, and the hook's `output` is what gets written. There is no second schema check. A hook can also write extra bytes to the process stdout. |
| RT-5 | `runtime/src/tools.js:17` | The tool path jail is a lexical prefix. It does not resolve symlinks, so a `usage` path can point at a `run` file outside the manifest directory. |
| HK-5 | `hooks/src/redact.js:3` | The key rule is a short name list. Fields such as `x-api-key`, `secret_key`, `client_secret`, and `aws_secret_access_key` are not covered unless the value matches another pattern. |
| HK-6 | `hooks/src/redact.js:18` | Assignment matching misses JSON-in-a-string, values that contain whitespace, `Authorization` headers, and secrets that are encoded or changed in case. Configured secrets are matched by case-sensitive split. |
| HK-7 | `hooks/src/log-tool.js:41` | `tool` and `callId` are copied into the log record. Only `arguments` and `result` are redacted. The model chooses both fields. |
| WF-3 | `workflow/docker-compose.yml:4` | `postgres:16` is a floating tag. The Windmill image is digest-pinned. The database sits on the same network as the admin API from WF-2. |

## Low

| ID | Location | Concern |
| --- | --- | --- |
| BL-4 | `bootloader/lib/bootloader.js:425` | `build-info.json` records the absolute host path of the runtime directory. The Dockerfile copies that file into the image (`:469`). |
| BL-5 | `bootloader/lib/bootloader.js:467` | The generated image is `FROM node:22-bookworm-slim` with no `USER`. The entrypoint runs as root. |
| RT-6 | `runtime/src/model.js:75` | Model and tool stdout are concatenated with no size limit and no timeout. If `policy.maxSteps` is omitted, `runtime/src/loop.js:72` leaves it null and the loop does not stop. |
| HK-8 | `hooks/src/redact.js:131` | Assigning a JSON own property named `__proto__` sets the prototype of the returned object. It does not write `Object.prototype`. |
| HK-9 | `hooks/src/schema.js:326` | An `additionalProperties` rejection includes the raw property name. The runtime writes that message to stderr. |
