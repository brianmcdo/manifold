# Swarm progress

- Research: complete. Notes in docs/research/.
- Contracts: locked in docs/swarm/01-contract.md. That file wins over the research notes.
- Resolved: in-process `hooks[id](event)` using the hooks event and result. Model switch is `MANIFOLD_MODEL_CMD`, defaulted by the image and the `bin/manifold` wrapper to `fixtures/fake-model`. Tool is `tools/citations/run` with JSON stdin. Build directory is `bootloader/dist/<name>/`. Workdir `/app`. Image `citation-researcher:1.0.0`. Plain ESM, Node >= 22. Workflow is Windmill and tests a fixture image.
- Plans: all five confirmed. Runtime plan matches the contract (plain ESM, in-process hooks, `MANIFOLD_MODEL_CMD`, Ajv before `before_return`).
- Implementation: hooks, runtime, bootloader, citation-researcher, and workflow are implemented. Bootloader suite re-ran 56 pass. Citation-researcher golden question passed through a dir build (`node --test citation-researcher/test/golden.test.js`).
- Reviews: all five clean. READMEs updated for workflow, runtime, hooks, bootloader, and citation-researcher.
- Documentation: complete.

## Registry

- Brief: `docs/swarm/02-registry-brief.md`.
- Research: `docs/research/registry-server.md`, `docs/research/registry-web.md`, `docs/research/registry-cli.md`.
- Contract: `docs/swarm/03-registry-contract.md` wins over those notes.
- Resolved: in-memory tarball inspect, `POST /publish` multipart, auth file on every login, tarball filename `hooks-1.0.0.tgz`, modules under `registry/src/`.
- Plans: `docs/superpowers/plans/2026-12-13-registry-server.md`, `docs/superpowers/plans/2026-12-13-registry-web.md`, `docs/superpowers/plans/2026-12-13-registry-cli.md`.
- Implementation: server, web, and CLI. `node --test registry/test/*.test.js` — 92 pass.
- Reviews: web clean. Server and CLI medium findings fixed (tarball symlink and stale partial, sqlite symlink, `serve` with flags first, extract rollback when an entry is also a parent).
- Documentation: `registry/README.md` and the root README table.
