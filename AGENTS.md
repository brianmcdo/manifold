## Learned User Preferences

- Distill one isolated agent into a JSON manifest. Adapt Standard Agent Spec ideas by simplifying them, and leave providers, threads, credentials, storage, and sandboxes with the host.
- Name MCP protocol, auth, and config as expectations the host must supply. The manifest holds no tokens or secrets.
- Use `agents` for subagents: child manifests the parent hands work to. A tool or skill is a capability the model calls.
- Keep `example/manifest.json` short enough to read at a glance. Keep `example/manifest.full.json` filled with every field and each tool kind, including subagents, hooks, and config.

## Learned Workspace Facts

- Agentz specifies a small, isolated, reusable, portable agent. Input is unstructured unless `input` is a JSON Schema. Output is a required JSON Schema, and the run ends when the result validates. Omitted `context` closes caller history and earlier tool results.
- `schema/manifest.schema.json` is the contract. `example/manifest.json` is the short citation-researcher. `example/manifest.full.json` is the full specimen. Both must validate against that schema. `README.md` is the field guide.
- A tool is a local `usage` note, a pinned package, a skill (`source` as `owner/repo`, `skill`, and `ref`), or an MCP server (`stdio` or `streamable-http`).
- A child agent is pinned by `source` and `ref`, runs in its own context, and returns its own validated output. `blocking` waits for that output. `maxInstances` caps concurrent instances.
- Hooks are pinned packages on `before_model`, `before_tool`, `after_tool`, or `before_return`.
