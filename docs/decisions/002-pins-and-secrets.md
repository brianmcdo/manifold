# ADR-002: Pins are immutable, and secrets stay out of the file

## Status

Accepted. [ADR-004](004-distill-the-manifest.md) names MCP credentials as `config` on the server.

## Date

2026-12-11

## Context

A bootloader has to rebuild the same image from the same manifest. The manifest is also a file people copy, review, and commit. If the pin can move, two builds diverge. If the file contains a token, the copy is a leak, and the image build has no business seeing it.

Git forges and package registries are the two places an author can point. A repository pin needs a file and a command inside it. A package pin needs a version the registry will still serve later.

## Decision

A git `ref` is a lowercase commit SHA, 40 or 64 hex digits. Tags and branches are not pins.

A package pin is `ecosystem`, `name`, and `version`. Optional `integrity` is an SRI digest the bootloader verifies. When `integrity` is omitted, the bootloader resolves `version` and records the digest in the image.

A git harness sets `command`, the executable the image starts. A child manifest lives at `path`, or at `manifest.json` in the root of the pin when `path` is omitted.

`config` holds names, types, and descriptions. The bootloader injects each value as an environment variable of that name. `secret` values live in the engine’s secret store. A server’s `config` names the entries that MCP server needs. The manifest contains no tokens.

## Alternatives considered

### Pin a tag or a branch

Short and readable, and movable. Two builds of one manifest can install different code. The image tag would no longer mean one tree.

Rejected as the pin. A bootloader may still resolve a tag while drafting a manifest. The committed file carries the commit it resolved.

### Require a digest on every package

The file would rebuild bit-for-bit without help from the image build.

It also makes every example and every small agent carry a hash the author has to refresh by hand. Package versions are already immutable on the registries this schema targets, with rare exceptions the image digest then catches.

Rejected as a requirement. `integrity` remains available when the author wants the check in the file. The bootloader records the resolved digest either way.

### Put tokens in the manifest, or in a sidecar of secrets committed beside it

Convenient for a single machine. The file can no longer be shared, and a secret copied into an image layer or a workflow export is a leak.

Rejected. The file names the variable. The bootloader supplies the value.

## Consequences

- Examples use full commit SHAs, including the short citation researcher.
- A git `runtime` without `command` is invalid. The bootloader does not guess an entrypoint.
- Two manifests that differ only by an unstated package digest can still be told apart after the build, because the image records the digest.
- A `config` description tells a person what to connect. The server’s `config` list tells the bootloader which names to inject. On an HTTP server, `oauth: true` with no names means the bootloader supplies the client.
