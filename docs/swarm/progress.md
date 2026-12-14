# Swarm progress

- Research: complete. Notes in docs/research/.
- Contracts: locked in docs/swarm/01-contract.md. That file wins over the research notes.
- Resolved: in-process `hooks[id](event)` using the hooks event and result. Model switch is `MANIFOLD_MODEL_CMD`, defaulted by the image and the `bin/manifold` wrapper to `fixtures/fake-model`. Tool is `tools/citations/run` with JSON stdin. Build directory is `bootloader/dist/<name>/`. Workdir `/app`. Image `citation-researcher:1.0.0`. Plain ESM, Node >= 22. Workflow is Windmill and tests a fixture image.
- Plans: all five confirmed. Runtime plan matches the contract (plain ESM, in-process hooks, `MANIFOLD_MODEL_CMD`, Ajv before `before_return`).
- Implementation: hooks, runtime, bootloader, citation-researcher, and workflow are implemented. Bootloader suite re-ran 56 pass. Citation-researcher golden question passed through a dir build (`node --test citation-researcher/test/golden.test.js`).
- Reviews: all five clean. READMEs updated for workflow, runtime, hooks, bootloader, and citation-researcher.
- Documentation: complete.
