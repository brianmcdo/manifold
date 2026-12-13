# External projects

This repository is the spec. The projects below are separate, built in this order. Each later project uses the ones before it.

## Bootloader

The packager. It reads a `manifest.json`, validates it against [`schema/manifest.schema.json`](spec/schema/manifest.schema.json), and builds the container image. When a manifest omits `runtime`, this bootloader supplies the default harness.

## Runtime

Manifold's harness, the program the image starts. A manifest can pin a different harness. This project is the working one a reader can attach and run.

The harness sends goals, then the prompt, then the input. It offers the tools the manifest installed, runs the hooks, and returns when the result validates against `output`.

## Hooks

Four example hooks, the ones [`example/manifest.full.json`](spec/example/manifest.full.json) already names:

- **Compaction** (`compact`), on `before_model`.
- **Redact secrets** (`redact-secrets`), on `before_tool`.
- **Log tool** (`log-tool`), on `after_tool`.
- **Check output** (`check-output`), on `before_return`.

## Citation Researcher

The full example. Build the citation-researcher agent from the bootloader, the runtime, the hooks, and the manifest in this repository. It answers a question and returns findings a person can verify from the citations.

## Workflow

Run that built agent from a workflow engine. Windmill and n8n are the candidates. One example is enough: a caller that starts the image, passes the question, and keeps the JSON result.
