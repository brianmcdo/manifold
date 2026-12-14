# Runtime

Manifold's harness. The executable is `manifold` (`runtime/bin/manifold`). When a manifest omits `runtime`, the bootloader copies this folder and starts `manifold --manifest manifest.json` with the working directory set to the directory that contains `manifest.json`.

The program sends goals, then the prompt, then the input. It offers the tools the manifest installed, calls `@manifold/hooks` in process, and returns when the result validates against `output`. Stdin is the input JSON. Exit 0 writes one compact JSON value and a newline. Any other exit leaves stdout empty.

The model is a local program. Set `MANIFOLD_MODEL_CMD`, or pass `--model-cmd`. The image wrapper defaults that variable to `fixtures/fake-model` when that file is present. Tests do not call a provider.

```sh
npm install --prefix runtime
npm test --prefix runtime
```
