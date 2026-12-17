# Swarm brief

This repository is the Manifold agent manifest spec. Five sibling projects implement a minimal path a reader can run. Build order: bootloader, runtime, hooks, citation-researcher, workflow. Each later project uses the ones before it.

Do not edit `spec/`. The schema and the two examples are the contract.

## Read

- `docs/swarm/01-contract.md`
- `spec/schema/manifest.schema.json`
- `spec/example/manifest.json`
- `spec/example/manifest.full.json`
- `spec/README.md`
- the README in your own project folder

## Already fixed by the specimen

- Hook package: ecosystem `npm`, name `@manifold/hooks`, version `1.0.0`.
- Hook ids and events: `compact` / `before_model`, `redact-secrets` / `before_tool`, `log-tool` / `after_tool`, `check-output` / `before_return`.
- When a manifest pins the harness as git, the executable is `manifold` and the args are `--manifest manifest.json`.
- Package ecosystems the schema allows: `npm`, `pypi`, `cargo`, `conan`, `composer`.
- A manifest that omits `runtime` gets this repo's default harness.

## Local monorepo

Projects are siblings of `spec/`. A local build must work without publishing to npm or GitHub. Sibling folders are the local stand-in for those pins.

## v1 bar

A reader can validate a manifest, build an image (or a tested local equivalent when no container engine is present), run the harness against a fake model, execute the four hooks, and have one workflow caller start the citation-researcher image and keep the JSON result.

Tests must not call a real model. Inject the model.

Prefer the smallest design that satisfies the charter. Name non-goals. Child agents, OAuth, remote MCP, and registry publishing are out of v1 unless your project cannot meet its charter without them.

## Research document

Write only your assigned file. Do not edit other files. Do not commit. Do not implement.

Required sections:

1. What v1 does
2. What v1 does not do
3. Stack, and why
4. Exact interfaces other projects rely on (commands, filenames, function signatures, JSON shapes)
5. Files to create
6. How it is tested, with the test commands
7. Dependencies on the other four projects
8. Risks
