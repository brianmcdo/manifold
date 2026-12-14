# Bootloader

The packager. The command is `manifold-bootloader`. It validates a manifest against `spec/schema/manifest.schema.json` and, on `build`, writes `bootloader/dist/<name>/`. When Docker or Podman can build, it tags `<name>:<version>` from that directory. `--engine dir` writes the directory and does not call a daemon.

A local build finds this repo by walking up to `spec/schema/manifest.schema.json`. An omitted `runtime`, and the git pin `github` `manifold/runtime`, both use the sibling `runtime/` folder. The executable there is `runtime/bin/manifold`. A pin of npm `@manifold/hooks@1.0.0` is copied from the sibling `hooks/` folder. `validate` accepts the files in `spec/example/`. `build` of those files exits 4. The runnable manifest is `citation-researcher/manifest.json`.

The staged `bin/manifold` wrapper starts the harness with `--manifest manifest.json`. When `fixtures/fake-model` is present and `MANIFOLD_MODEL_CMD` is unset, the wrapper points that variable at the fixture.

```sh
npm install --prefix bootloader
node --test bootloader/test/*.test.js
```
