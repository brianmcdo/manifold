# Citation researcher

The runnable example agent. Its manifest is `citation-researcher/manifest.json`. `spec/example/` stays the specimen and is not what the bootloader builds.

`runtime` is omitted, so the bootloader supplies the sibling harness. The only tool is `citations` (`tools/citations/run`), which searches `fixtures/*.md`. `fixtures/fake-model` speaks the runtime model protocol. The four hooks are `@manifold/hooks@1.0.0`.

Stdin `{"question":"What does the compact hook do?"}` returns:

```json
{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}
```

The bootloader writes `bootloader/dist/citation-researcher/` and, when a container engine is available, tags `citation-researcher:1.0.0`. This folder has no `build/` directory.

```sh
npm test --prefix citation-researcher
node --test citation-researcher/test/golden.test.js
```

`npm test` covers the manifest, the tool, and the fake model. The golden test builds with `--engine dir` and runs the harness.
