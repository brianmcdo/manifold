# ADR-004: Distill the manifest onto one policy, one stop flag, and pins that do not inherit

## Status

Accepted

## Date

2026-12-13

## Context

[ADR-001](001-one-container-one-step.md), [ADR-002](002-pins-and-secrets.md), and [ADR-003](003-bootloader-defaults.md) still hold: one manifest is one container and one step, a pin is immutable, secrets stay out of the file, and omitted fields take the bootloader’s defaults.

The field layout around those decisions had grown wrappers. `bounds`, `calling`, `context`, and `grants` were four objects for one set of optional knobs, and `maxSteps` was required whenever `bounds` was present. `stopTool` pointed at a tool id the bootloader then had to resolve. MCP `auth` restated the protocol as a scheme, and restated the `config` description as `auth.description`. `passConfig` and `scoped` copied variables into a child and then tried to keep secrets from riding along. `requires` listed `tools` even when `tools` or `providerTools` already said so. `goals` was required on every file, including files whose prompt was the whole instruction.

## Decision

`policy` holds `maxSteps`, `toolChoice`, `parallelToolCalls`, `history`, `pastTools`, `code`, and `files`. Each key is optional. Omit `maxSteps` for no manifest step cap. The engine’s wall-clock timeout stays separate.

A local tool, a package tool, or a skill sets `stop` to true when calling it ends the loop. At most one tool does. The harness then validates the result against `output`.

An MCP server names credentials with `config`. On `stdio` those names are variables in the server process. On `streamable-http` they are the names used to obtain an OAuth token, which is enough to mean OAuth. `oauth: true` with no names means the bootloader supplies the client. The manifest still holds no tokens.

A child manifest names its own `config`. The parent does not copy environment into it. `passConfig` and `scoped` are gone.

`model.images` is the capability the file must state. Tool calls are required when `tools` is non-empty or `providerTools` is set.

`goals` is optional. When it is present, the harness sends it before the prompt.

## Alternatives considered

### Leave the four objects and the pointer

The names matched the implementation areas inside a harness: loop, tool choice, context, sandbox.

An author setting a workspace mount had to learn a second object, and setting a stop tool forced a step cap. The behaviors are one policy.

Rejected. One object, same keys.

### Keep `auth.scheme`

Explicit, and able to say `none`.

`stdio` can only inject environment, and `streamable-http` can only use OAuth. The scheme repeated the protocol. The description repeated the `config` entry.

Rejected. The protocol and the name list are the expectation.

### Keep inheritance of config into child steps

`WIKI_LANG` could be declared once and copied, with `scoped` holding secrets back.

The rules for what may cross were a bootloader check of their own, and a secret’s safety depended on a flag staying true. Each package can name the environment it needs. The workflow already sets a variable on a step.

Rejected. Inheritance is gone. The setting remains, on the manifest that uses it.

### Keep `requires: ["tools"]`

An author could demand a tool-capable model before adding tools.

A file with tools, or with `providerTools`, already demands that. Images are the capability the file can need when no tool list shows it.

Rejected as a list. `images` remains.

## Consequences

- [example/manifest.full.json](../../example/manifest.full.json) uses `policy`, `stop`, `images`, and server `config`. It no longer carries `passConfig` or `scoped`.
- [example/manifest.json](../../example/manifest.json) is unchanged. `goals` remains there because those outcomes are not the prompt. A file may omit `goals`.
- The [field guide](../manifest.md#bootloader-checks) rejects two stop tools, a stop tool paired with `toolChoice` `none`, and `oauth: false` on an HTTP server that also lists `config`.
- [ADR-001](001-one-container-one-step.md), [ADR-002](002-pins-and-secrets.md), and [ADR-003](003-bootloader-defaults.md) keep their decisions. Their field names follow this layout.
