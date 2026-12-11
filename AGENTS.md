## Learned User Preferences

- Distill one isolated agent into a JSON manifest, and leave providers, threads, credentials, storage, and sandboxes with the host.
- Name MCP protocol, auth, and config as expectations the host must supply. The manifest holds no tokens or secrets.
- Use `agents` for subagents: child manifests the parent hands work to. A tool or skill is a capability the model calls.
- Keep `example/manifest.json` short enough to read at a glance. Keep `example/manifest.full.json` filled with every field and each tool kind, including subagents, hooks, and config.

## Learned Workspace Facts

- Manifold specifies a small, isolated, reusable, portable agent. Input is unstructured unless `input` is a JSON Schema. Output is a required JSON Schema, and the run ends when the result validates. Omitted `context` closes caller history and earlier tool results.
- `schema/manifest.schema.json` is the contract. `example/manifest.json` is the short citation-researcher. `example/manifest.full.json` is the full specimen. Both must validate against that schema. `README.md` is the field guide.
- A tool is a local `usage` note, a pinned package (`npm`, `pypi`, `cargo`, `conan`, or `composer`), a skill (`source` as a git forge pin or a package pin, plus `skill`), or an MCP server (`stdio` or `streamable-http`).
- An optional `runtime.source` pin is the runtime or harness. It uses the same git or package source as a skill or child agent. Omit it and the host chooses the harness.
- A child agent is pinned by `source` (git forge pin or package pin), runs in its own context, and returns its own validated output. A git pin is `forge` (`github`, `gitlab`, or `bitbucket`), `repo` (two or more path segments), and `ref`, with `host` only for a private forge. The host chooses https or ssh. `blocking` waits for the child's output. `maxInstances` caps concurrent instances.
- Hooks are pinned packages (`ecosystem`, `name`, `version`) on `before_model`, `before_tool`, `after_tool`, or `before_return`.
