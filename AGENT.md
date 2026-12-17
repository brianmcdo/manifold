# Manifold

Manifold packages an agent as `manifest.json` so another person, or another agent, can validate it, pin it, and run it. This repository holds the schema and a minimal path that validates a manifest, stages a directory, runs the harness against a local model program, executes four hooks, and can hand the JSON to a Windmill flow.

Read this file before changing the repository. To validate, build, or run an agent, follow `.cursor/skills/using-manifold/SKILL.md`.

## Evaluation

The v1 bar in `docs/swarm/00-brief.md` is met for the local path. `citation-researcher` validates, stages with `--engine dir`, and returns the golden JSON when `fixtures/fake-model` is the model program. Docker or Podman is optional and tags `citation-researcher:1.0.0`. The Windmill flow `f/manifold/citation_researcher` keeps that stdout. Tests use `node --test` and inject the model. They do not call a provider.

The schema is wider than the bootloader. `validate` accepts `spec/example/manifest.json` and `spec/example/manifest.full.json`. `build` of either exits 4. The file this bootloader builds is `citation-researcher/manifest.json`. A schema-valid manifest is runnable only when `assertBuildable` in `bootloader/lib/bootloader.js` accepts it: omitted runtime, or the git stand-in `github` `manifold/runtime` with command `manifold` and args `["--manifest", "manifest.json"]`; local `./` tool `usage` files; hooks that are npm `@manifold/hooks@1.0.0` with no package dependencies; no `../` prompt, provider tools, child agents, or config.

`registry/` is a local publish, search, and install store on `127.0.0.1:4873`. The bootloader does not call it. A local build copies sibling folders. Sibling folders stand in for the two pins this bootloader installs: the default harness in `runtime/`, and `@manifold/hooks@1.0.0`.

How the projects depend on each other is the shared contract in `docs/swarm/01-contract.md`. The brief lists registry publishing as outside v1, and `registry/` is implemented. The bootloader boundary above is the one to trust. `spec/example/` describes a `citation-researcher` whose tool is a pinned Wikipedia skill. The runnable agent of the same name searches `fixtures/*.md` with `./tools/citations/run`.

`SECURITY.md` is the security review. The high items are fixed: staging refuses agent symlinks, prompt and tool paths must stay inside the manifest directory, model and tool processes get an allowlisted environment, redaction covers nested secret values, and the Windmill compose file does not ship `changeme` or give the worker the host Docker socket. What remains is listed there. A change that touches staging, prompt loading, process spawn, redaction, or the Windmill compose file should not widen those residuals.

## Authority

When two documents disagree, use the first source that applies:

1. `spec/schema/manifest.schema.json` is the manifest contract. Implementation work leaves `spec/` unchanged, including the two specimen files.
2. `docs/swarm/01-contract.md` wins over `docs/research/` for filenames, commands, JSON shapes, and the image contract.
3. The root `README.md` is the operator guide for the path the contract names.
4. `docs/research/` supplies behavior the contract does not restate.

Dated build plans were removed. They are not the current contract.

## Stack

Plain JavaScript, ESM, Node.js 22 or newer. `registry/package.json` declares `>=22.13`. There is no TypeScript and no compile step. The image base is `node:22-bookworm-slim`. Each directory that has a `package.json` installs on its own with `npm install --prefix <dir>`. The harness depends on Ajv 8, Draft 2020-12, `strict: false`. `@manifold/hooks` has no dependencies. Adding some makes `build` exit 4.

## Layout

| Path | Role |
| --- | --- |
| `spec/` | Schema and two specimen manifests. Valid means the file validates. Specimens are not buildable. |
| `bootloader/` | `manifold-bootloader`. Writes `bootloader/dist/<name>/`. |
| `runtime/` | Harness. Image command is `manifold --manifest manifest.json`. |
| `hooks/` | `@manifold/hooks@1.0.0`. Four in-process functions. |
| `citation-researcher/` | The runnable agent. |
| `workflow/` | Windmill CE flow that starts `citation-researcher:1.0.0`. |
| `registry/` | Local package registry. Separate from the bootloader. |
| `docs/swarm/` | Brief, shared contract, registry contract, build reports. |
| `docs/research/` | Per-project behavior. |
| `SECURITY.md` | Open security findings. |

The only build directory for an agent is `bootloader/dist/<manifest.name>/`. `dist/` is gitignored. There is no `citation-researcher/build/`.

## Commands

Install the two packages `build` copies from. A missing `runtime/node_modules` makes `build` exit 3.

```sh
npm install --prefix runtime
npm install --prefix bootloader
```

```sh
node bootloader/bin/manifold-bootloader validate --manifest spec/example/manifest.json
node bootloader/bin/manifold-bootloader validate --manifest citation-researcher/manifest.json
node bootloader/bin/manifold-bootloader build --manifest citation-researcher/manifest.json --engine dir
```

Root `npm test` runs these commands in this order:

```sh
npm test --prefix runtime
node --test bootloader/test/*.test.js
npm test --prefix hooks
npm test --prefix citation-researcher
node --test citation-researcher/test/golden.test.js
npm test --prefix registry
```

`bootloader/` has no `test` script. Invoke `node --test` on its files. `citation-researcher`'s `npm test` covers the manifest, the tool, and the fake model. The golden test is the separate command above. `npm run test:workflow` is `npm test --prefix workflow`. It needs a Docker daemon and skips when `docker info` fails. It tags a fixture image for the run and restores any previous `citation-researcher:1.0.0` tag. It is not part of `npm test`.

## Run contract

Exit 0 writes one compact JSON value and a newline on stdout, and nothing else. Any other exit leaves stdout empty. Diagnostics go to stderr.

Bootloader `build` exit codes: 0 wrote the dist directory (and tagged an image when the engine was `docker` or `podman`); 1 schema, meta-schema, or integrity failure; 2 bad arguments or an escaping path; 3 a required local file is missing, or `hooks/package.json` is not `@manifold/hooks@1.0.0`; 4 the manifest is schema-valid and uses a feature this bootloader does not install; 5 `--engine docker` or `--engine podman` was requested and that engine is missing, its daemon is down, or the image build failed. The dist directory is already written on exit 5. `validate` uses only 0, 1, and 2.

Harness exit codes: 0 the output schema accepted the candidate; 1 the loop started and failed; 2 the loop did not start. A missing `MANIFOLD_MODEL_CMD` and `--model-cmd` is exit 2. There is no provider client. `model.id` is sent to the local program.

## Working rules

- Keep new code as plain ESM in the package that owns the behavior. The bootloader does not compile the harness and does not run `npm install` inside the staged copy.
- Tests stay offline. Inject the model with `MANIFOLD_MODEL_CMD` or `--model-cmd`. Do not add a provider SDK or an HTTP client for model calls.
- Keep the bootloader on sibling folders. Do not make `validate` or `build` call `registry/`, npm, or a git forge.
- A local tool is an executable `run` next to its `usage` file. The harness spawns it with empty argv, that directory as cwd, and stdin `JSON.stringify(arguments) + "\n"`. The harness does not parse the tool README.
- Hooks are synchronous pure functions exported as `hooks[id]`. They do not write files, read the environment, or use the network. The harness applies returned messages, tool arguments, the log record, and output.
- `build` copies `manifest.json` byte for byte, the parent directory of each local tool `usage` file, `fixtures/` when it exists, `runtime/`, and `hooks/` into `node_modules/@manifold/hooks`. It leaves the agent's `test/` directory, its `README.md`, and `.git` directories behind.
- `policy.maxSteps` counts model calls. Hook and tool calls do not increment it. The citation-researcher manifest sets it to 8 and `toolChoice` to `auto`.
- Ajv checks a candidate against `output` before `before_return`. `check-output` runs only after that acceptance.
- Registry data lives in `registry/data` (gitignored) or `MANIFOLD_REGISTRY_DATA`. The default listen address is `127.0.0.1:4873`.

## Where to change what

| Task | Start here |
| --- | --- |
| Manifest field meaning | `spec/README.md`, then the schema. Do not edit `spec/` for an implementation change. |
| What `build` copies or refuses | `bootloader/lib/bootloader.js` (`assertBuildable`) and `docs/research/bootloader.md` |
| Loop, model protocol, tool spawn | `runtime/src/` and `docs/research/runtime.md` |
| Hook event and result shapes | `hooks/src/` and `docs/research/hooks.md` |
| The example agent's answers | `citation-researcher/` and `docs/research/citation-researcher.md` |
| The Windmill caller | `workflow/` and `docs/research/workflow.md` |
| Publish and install | `registry/README.md` and `docs/swarm/03-registry-contract.md` |
| An open security finding | `SECURITY.md`, then the cited file |
