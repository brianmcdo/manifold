## Learned User Preferences

- Distill one isolated agent into a JSON manifest, and leave providers, threads, credentials, storage, and sandboxes with the bootloader.
- Name MCP protocol, auth, and config as expectations the bootloader must supply. The manifest holds no tokens or secrets.
- Use `agents` for child manifests. The bootloader builds each child into its own container, and the workflow engine runs that container as its own step. A tool or skill is a capability the model calls.
- Keep `example/manifest.json` short enough to read at a glance. Keep `example/manifest.full.json` filled with every field and each tool kind, including child images, hooks, and config.

## Learned Workspace Facts

- Manifold specifies a small, isolated, reusable, portable agent. A bootloader builds one container from a manifest, and a workflow engine calls it once. Omitted optional fields take that bootloader's defaults. Input is unstructured unless `input` is a JSON Schema. Output is a required JSON Schema, and the run ends when the result validates. Omitted `context` closes caller history and earlier caller tool results. The current run's tool results stay.
- `schema/manifest.schema.json` is the contract. `example/manifest.json` is the short citation-researcher. `example/manifest.full.json` is the full specimen. Both must validate against that schema. `README.md` is the overview of scope and intent. `docs/manifest.md` is the field guide. `docs/bootloader.md` is what a bootloader implements. `docs/decisions/` records why. `input` and `output` are Draft 2020-12 JSON Schemas. Config names are the environment variables the bootloader injects.
- A tool is a local `usage` note, a pinned package (`npm`, `pypi`, `cargo`, `conan`, or `composer`), a skill (`source` as a git forge pin or a package pin, plus `skill`), or an MCP server (`stdio` or `streamable-http`). Every package pin in one manifest uses the same ecosystem.
- An optional `runtime` pin is the harness. It uses the same git or package source as a skill or child agent. A git runtime sets `command`, the executable the image starts. Omit `runtime` and the bootloader chooses the harness.
- A child agent is pinned by `source` (git forge pin or package pin). The bootloader builds it as its own container, and the workflow engine runs it as its own step after the parent. It runs in its own context and returns its own validated output. A git pin is `forge` (`github`, `gitlab`, or `bitbucket`), `repo` (two or more path segments), and `ref` (a lowercase commit SHA), with `host` only for a private forge. `path` overrides the default `manifest.json` at the repository root. The bootloader chooses https or ssh.
- Hooks are pinned packages (`ecosystem`, `name`, `version`) on `before_model`, `before_tool`, `after_tool`, or `before_return`.
