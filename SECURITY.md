# Security backlog

Review of bootloader, runtime, hooks, citation-researcher, workflow, and registry. Citation researcher had none. The earlier registry findings (symlink follows on the database and tarball path, a stale `.partial` blocking publish, `serve` exiting when flags come first, and extract leaving a partial tree) are fixed.

The high items below are fixed. The remaining rows are residuals, not open copies of those bugs.

## Fixed

| ID | What changed |
| --- | --- |
| BL-1 | Agent trees (tool directories, the prompt file, `fixtures/`, `hooks/`) refuse symlinks. `chmod` is not called on a symlink. `runtime/` is copied with verbatim symlinks, and `runtime/bin/manifold` is chmod'd only when its real path stays inside the staged runtime directory. |
| BL-2 | `stage` deletes the output directory only when `manifest.name` is kebab-case and the directory is neither the filesystem root nor the repo root. |
| BL-3 | A symlink in `hooks/` fails the build before the integrity digest is recorded. |
| BL-4 | `build-info.json` records `runtime.path` as `runtime`. The image does not contain the host path. |
| BL-5 | The generated image sets `USER node`. |
| RT-1 | A `./` or `../` prompt is read only when its real path stays inside the manifest directory. |
| RT-2 | The model process and each tool process get an allowlist: `PATH`, `HOME`, `TMPDIR`, `TMP`, `TEMP`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `NODE_PATH`, `USER`, `LOGNAME`, `SHELL`. |
| RT-4 | After `before_return`, the candidate is checked against `output` again. A hook cannot replace it with a value the schema rejects. |
| RT-5 | A tool `usage` path and its `run` file must stay inside the manifest directory after symlink resolution. |
| RT-6 | Model and tool stdout are capped at 8 MiB. Omitting `policy.maxSteps` is still unlimited, which the spec requires. There is no wall-clock timeout in this harness. |
| HK-1 | `compact` redacts kept message text and tool arguments with the configured secrets. |
| HK-2 | An object key equal to a configured secret is replaced with `[REDACTED]`. |
| HK-3 | A sensitive key redacts the whole value, including arrays and nested objects. |
| HK-4 | `sk-proj-` and `sk-ant-` keys match the `sk-` pattern. |
| HK-5 | The key list includes `x-api-key`, `secret_key`, `client_secret`, `aws_secret_access_key`, and `private_key`. |
| HK-7 | `log-tool` redacts `tool` and `callId` as well as `arguments` and `result`. |
| HK-8 | Assigning `__proto__` sets an own property. It does not change `Object.prototype`. |
| HK-9 | An `additionalProperties` rejection does not include the property name. |
| WF-2 | Compose has no `changeme`. `POSTGRES_PASSWORD` is required. This Windmill image has no admin-password environment variable. The test logs in once with the image bootstrap password, replaces it, and then runs the flow. |
| WF-3 | `postgres:16` is pinned by digest. |

## Residual

| ID | Location | What remains |
| --- | --- | --- |
| WF-1 | `workflow/docker-compose.yml` | The worker does not mount the host socket. `workflow/docker-proxy.mjs` accepts only `docker run --rm -i citation-researcher:1.0.0` and rejects privileged mode, host mounts, extra capabilities, command overrides, and other images. That container still runs on the host daemon. A bug in the proxy would expose the host socket, because the proxy container mounts it. |
| HK-6 | `hooks/src/redact.js` | Assignment text covers `Authorization: Bearer`, whitespace around `=`, and quoted values. Configured secrets are still matched case-sensitively, and encoded values are not decoded. |
| RT-3 | `runtime/src/schema.js` | Ajv stays `strict: false`, which `docs/swarm/01-contract.md` requires. The bootloader already checks `input` and `output` against the Draft 2020-12 meta-schema. `format` is an annotation in that draft unless a format vocabulary is asserted. |
| RT-4 | `runtime/src/loop.js` | The second schema check does not stop a hook from writing extra bytes to the process stdout. Hooks are in-process functions. |
