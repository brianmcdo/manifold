# Bootloader

The packager. It reads a `manifest.json`, validates it against [`spec/schema/manifest.schema.json`](../spec/schema/manifest.schema.json), and builds the container image. When a manifest omits `runtime`, it supplies the default harness from [`runtime/`](../runtime/).

It hands that image to the later projects.

Still open: which manifest it builds, the language, and how a local build finds `runtime/` and `hooks/`.
